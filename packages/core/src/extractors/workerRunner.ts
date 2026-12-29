/**
 * Worker 线程提取调度器：
 * - 轻文本直接主线程快速读取，免去进程间通信开销
 * - 重格式（.docx/.pdf/.html）投递到按需创建的 Worker 单例，空闲自动 unref 防止测试/CLI 挂死
 * - 校验证件实例身份，防止旧 Worker 异步退出误伤新 Worker 任务队列
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { type ExtractionResult, extractFileText, isHeavyExtractExt } from "./extractText.js";

interface WorkerResponse {
  id: number;
  result?: ExtractionResult;
  error?: string;
}

interface PendingTask {
  resolve: (value: ExtractionResult) => void;
  timer: NodeJS.Timeout;
  filePath: string;
  retried?: boolean;
}

const TASK_TIMEOUT_MS = 30_000;

let activeWorker: Worker | null = null;
let nextTaskId = 1;
const pendingTasks = new Map<number, PendingTask>();

function settleWorkerFailure(reason: string): void {
  const errorMessage = String(reason || "worker failure").replace(/\s+/g, " ").trim().slice(0, 240);
  for (const [taskId, task] of pendingTasks.entries()) {
    clearTimeout(task.timer);
    pendingTasks.delete(taskId);
    task.resolve({ indexStatus: "error", fullText: "", chunks: [], errorMessage });
  }
  if (activeWorker) {
    const w = activeWorker;
    activeWorker = null;
    void w.terminate().catch(() => {});
  }
}

/**
 * 单任务超时处理：仅失败当前超时任务并销毁卡死的 Worker 单例，
 * 其余并发任务一次性迁移到全新 Worker 重试，避免整批连坐失败。
 */
function handleTaskTimeout(id: number): void {
  const timedOut = pendingTasks.get(id);
  if (!timedOut) return;
  clearTimeout(timedOut.timer);
  pendingTasks.delete(id);
  timedOut.resolve({
    indexStatus: "error",
    fullText: "",
    chunks: [],
    errorMessage: "Extraction timed out (30s)"
  });

  // 分离并销毁卡死的 Worker
  if (activeWorker) {
    const hungWorker = activeWorker;
    activeWorker = null;
    void hungWorker.terminate().catch(() => {});
  }

  // 其余未超时任务迁移到新 Worker 重试；已重试过或重建失败则直接失败，防止死循环
  let freshWorker: Worker | null = null;
  let spawnFailed = false;
  for (const [taskId, task] of [...pendingTasks.entries()]) {
    if (task.retried) {
      clearTimeout(task.timer);
      pendingTasks.delete(taskId);
      task.resolve({
        indexStatus: "error",
        fullText: "",
        chunks: [],
        errorMessage: "Extraction worker failed after retry"
      });
      continue;
    }
    task.retried = true;
    if (!freshWorker && !spawnFailed) {
      try {
        freshWorker = getOrCreateWorker();
      } catch {
        spawnFailed = true;
      }
    }
    if (!freshWorker) {
      clearTimeout(task.timer);
      pendingTasks.delete(taskId);
      task.resolve({
        indexStatus: "error",
        fullText: "",
        chunks: [],
        errorMessage: "Extraction worker respawn failed"
      });
      continue;
    }
    const worker = freshWorker;
    // 迁移到新 Worker 后重置超时计时器，避免紧随超时任务的健康任务立刻再次误触发超时
    clearTimeout(task.timer);
    task.timer = setTimeout(() => {
      handleTaskTimeout(taskId);
    }, TASK_TIMEOUT_MS);
    worker.ref();
    worker.postMessage({ id: taskId, filePath: task.filePath });
  }
}

function getOrCreateWorker(): Worker {
  if (activeWorker) return activeWorker;

  const workerUrl = new URL("./extractWorker.js", import.meta.url);
  if (!fs.existsSync(fileURLToPath(workerUrl))) {
    throw new Error("Compiled extractWorker.js not present; fallback to inline extraction.");
  }
  const worker = new Worker(workerUrl);

  worker.on("message", (msg: WorkerResponse) => {
    // 忽略已替换/已销毁旧 Worker 延迟到达的消息，避免污染迁移后的任务队列
    if (activeWorker !== worker) return;
    const task = pendingTasks.get(msg.id);
    if (!task) return;
    clearTimeout(task.timer);
    pendingTasks.delete(msg.id);

    if (pendingTasks.size === 0) {
      worker.unref();
    }

    if (msg.error || !msg.result) {
      const errorMessage = String(msg.error || "Worker returned empty extraction result")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 240);
      task.resolve({ indexStatus: "error", fullText: "", chunks: [], errorMessage });
      return;
    }
    task.resolve(msg.result);
  });

  worker.on("error", (err) => {
    // 忽略已替换/已销毁的旧 Worker 延迟到达的报错，避免误伤新队列
    if (activeWorker !== worker) return;
    settleWorkerFailure(err.message);
  });

  worker.on("exit", (code) => {
    // 若当前活跃实例已切换，直接跳过旧实例的异步 exit 回调
    if (activeWorker !== worker) return;
    activeWorker = null;
    if (code !== 0 && pendingTasks.size > 0) {
      settleWorkerFailure(`worker exited with code ${code}`);
    }
  });

  worker.unref();
  activeWorker = worker;
  return worker;
}

/**
 * 对外暴露的文件文本提取入口：重格式自动入后台 Worker，轻文本直接进程内读取。
 */
export async function extractFileInBackground(filePath: string): Promise<ExtractionResult> {
  const ext = path.extname(filePath).toLowerCase();
  if (!isHeavyExtractExt(ext)) {
    return extractFileText(filePath);
  }

  return new Promise<ExtractionResult>((resolve) => {
    let worker: Worker;
    try {
      worker = getOrCreateWorker();
    } catch {
      void extractFileText(filePath).then(resolve);
      return;
    }

    const id = nextTaskId;
    nextTaskId += 1;

    const timer = setTimeout(() => handleTaskTimeout(id), TASK_TIMEOUT_MS);

    pendingTasks.set(id, { resolve, timer, filePath });
    worker.ref();
    worker.postMessage({ id, filePath });
  });
}

export async function terminateExtractWorker(): Promise<void> {
  if (!activeWorker && pendingTasks.size === 0) return;
  for (const [taskId, task] of pendingTasks.entries()) {
    clearTimeout(task.timer);
    pendingTasks.delete(taskId);
    task.resolve({ indexStatus: "error", fullText: "", chunks: [], errorMessage: "Extraction worker terminated" });
  }
  if (activeWorker) {
    const worker = activeWorker;
    activeWorker = null;
    await worker.terminate().catch(() => {});
  }
}
