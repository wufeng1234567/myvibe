import path from "node:path";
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
  for (const [taskId, task] of pendingTasks.entries()) {
    clearTimeout(task.timer);
    pendingTasks.delete(taskId);
    task.resolve({ indexStatus: "error", fullText: "", chunks: [] });
  }
  if (activeWorker) {
    const w = activeWorker;
    activeWorker = null;
    void w.terminate().catch(() => {});
  }
  void reason;
}

function getOrCreateWorker(): Worker {
  if (activeWorker) return activeWorker;

  const workerUrl = new URL("./extractWorker.js", import.meta.url);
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
      task.resolve({ indexStatus: "error", fullText: "", chunks: [] });
      return;
    }
    task.resolve(msg.result);
  });

  worker.on("error", (err) => {
    if (activeWorker !== worker) return;
    settleWorkerFailure(err.message);
  });

  worker.on("exit", (code) => {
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
 * Extract document text: light text & unsupported files run directly in-process to skip IPC,
 * while heavy formats (.docx, .pdf, .html, .htm) run in a dedicated worker thread with unref idle cleanup.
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
      resolve({ indexStatus: "error", fullText: "", chunks: [] });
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
    task.resolve({ indexStatus: "error", fullText: "", chunks: [] });
  }
  if (activeWorker) {
    const worker = activeWorker;
    activeWorker = null;
    await worker.terminate().catch(() => {});
  }
}
