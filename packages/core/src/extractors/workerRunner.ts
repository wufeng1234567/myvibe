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

function getOrCreateWorker(): Worker {
  if (activeWorker) return activeWorker;

  const workerUrl = new URL("./extractWorker.js", import.meta.url);
  if (!fs.existsSync(fileURLToPath(workerUrl))) {
    throw new Error("Compiled extractWorker.js not present; fallback to inline extraction.");
  }
  const worker = new Worker(workerUrl);

  worker.on("message", (msg: WorkerResponse) => {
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

    const timer = setTimeout(() => {
      pendingTasks.delete(id);
      settleWorkerFailure("extraction timeout");
      resolve({ indexStatus: "error", fullText: "", chunks: [], errorMessage: "Extraction timed out (30s)" });
    }, TASK_TIMEOUT_MS);

    pendingTasks.set(id, { resolve, timer });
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
