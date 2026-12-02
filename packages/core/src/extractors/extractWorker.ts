/**
 * Node Worker 线程入口：在后台线程中隔离执行重格式文件提取，避免阻塞 Electron 主进程事件循环。
 */
import { parentPort } from "node:worker_threads";
import { extractFileText } from "./extractText.js";

interface WorkerRequest {
  id: number;
  filePath: string;
}

if (parentPort) {
  const port = parentPort;
  port.on("message", async (msg: WorkerRequest) => {
    try {
      const result = await extractFileText(msg.filePath);
      port.postMessage({ id: msg.id, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      port.postMessage({ id: msg.id, error: message });
    }
  });
}
