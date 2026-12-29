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

/** 注册需要主进程流式广播 AI 面试进度的 IPC 通道，并支持按 requestId 主动中止流 */
export function registerInterviewIpc(handleIpc: HandleIpcFn, deps: InterviewIpcDeps): void {
  const activeStreams = new Map<string, AbortController>();

  async function runTrackedStream<T>(
    requestId: string | undefined,
    task: (signal?: AbortSignal) => Promise<T>
  ): Promise<T> {
    const id = typeof requestId === "string" ? requestId.trim() : "";
    if (!id) return task(undefined);
    const prev = activeStreams.get(id);
    if (prev) {
      activeStreams.delete(id);
      prev.abort();
    }
    const controller = new AbortController();
    activeStreams.set(id, controller);
    try {
      return await task(controller.signal);
    } finally {
      if (activeStreams.get(id) === controller) {
        activeStreams.delete(id);
      }
    }
  }

  handleIpc(IPC_CHANNELS.INTERVIEW_SUBMIT_TURN, (payload) =>
    runTrackedStream(payload.requestId, (signal) =>
      submitInterviewTurn(
        deps.root,
        payload,
        (progress) => deps.broadcastInterviewProgress(progress),
        signal
      )
    )
  );
  handleIpc(IPC_CHANNELS.INTERVIEW_EVALUATE, (payload) =>
    runTrackedStream(payload.requestId, (signal) =>
      evaluateInterviewSession(
        deps.root,
        payload,
        (progress) => deps.broadcastInterviewProgress(progress),
        signal
      )
    )
  );
  handleIpc(IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION, (payload) =>
    runTrackedStream(payload.requestId, (signal) =>
      generateInterviewQuestion(
        deps.root,
        payload,
        (progress) => deps.broadcastInterviewProgress(progress),
        signal
      )
    )
  );
  handleIpc(IPC_CHANNELS.INTERVIEW_CANCEL_STREAM, (requestId) => {
    const id = typeof requestId === "string" ? requestId.trim() : "";
    const controller = id ? activeStreams.get(id) : undefined;
    if (!controller) return { canceled: false };
    activeStreams.delete(id);
    controller.abort();
    return { canceled: true };
  });
}
