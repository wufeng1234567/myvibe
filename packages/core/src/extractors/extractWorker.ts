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
