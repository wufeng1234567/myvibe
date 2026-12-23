/**
 * 「模拟面试」(`interview`) Electron 宿主流式追问/评分/出题 IPC 注册模块：
 * - 承载需向渲染进程广播流式进度事件（`INTERVIEW_STREAM_PROGRESS_EVENT`）的 3 条 AI 通道
 * - 其余无状态存储通道由 `createCoreIpcHandlers` 统一提供
 */
import {
  evaluateInterviewSession,
  generateInterviewQuestion,
  submitInterviewTurn,
  type InterviewStreamProgress
} from "@myvibe/core";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import { IPC_CHANNELS } from "../../shared/ipcContract.js";

export interface InterviewIpcDeps {
  root: string;
  broadcastInterviewProgress: (progress: InterviewStreamProgress) => void;
}

/** 注册需要主进程流式广播 AI 面试进度的 IPC 通道 */
export function registerInterviewIpc(handleIpc: HandleIpcFn, deps: InterviewIpcDeps): void {
  handleIpc(IPC_CHANNELS.INTERVIEW_SUBMIT_TURN, (payload) =>
    submitInterviewTurn(deps.root, payload, (progress) => deps.broadcastInterviewProgress(progress))
  );
  handleIpc(IPC_CHANNELS.INTERVIEW_EVALUATE, (payload) =>
    evaluateInterviewSession(deps.root, payload, (progress) => deps.broadcastInterviewProgress(progress))
  );
  handleIpc(IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION, (payload) =>
    generateInterviewQuestion(deps.root, payload, (progress) => deps.broadcastInterviewProgress(progress))
  );
}
