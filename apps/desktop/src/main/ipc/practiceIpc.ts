/**
 * 「古法编程」(`practice`) Electron 宿主流式出题 IPC 注册模块：
 * - 承载需向渲染进程广播流式出题进度事件（`PRACTICE_GEN_PROGRESS_EVENT`）的 `PRACTICE_GENERATE` 通道
 * - 其余无状态核心通道已由 `createCoreIpcHandlers` 统一提供
 */
import { generatePracticeFromSources, type GeneratePracticeProgress } from "@myvibe/core";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import { IPC_CHANNELS } from "../../shared/ipcContract.js";

export interface PracticeIpcDeps {
  root: string;
  broadcastPracticeGenProgress: (progress: GeneratePracticeProgress) => void;
}

/** 注册需要主进程流式广播出题进度的古法编程 IPC 通道 */
export function registerPracticeIpc(handleIpc: HandleIpcFn, deps: PracticeIpcDeps): void {
  handleIpc(IPC_CHANNELS.PRACTICE_GENERATE, (payload) =>
    generatePracticeFromSources(deps.root, payload, (progress) =>
      deps.broadcastPracticeGenProgress(progress)
    )
  );
}
