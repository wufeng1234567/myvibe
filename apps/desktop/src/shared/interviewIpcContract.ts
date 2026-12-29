/**
 * 「模拟面试」(`interview`) 模块独立 IPC 通信契约子模块：
 * - 拆分独立契约文件以控制 `ipcContract.ts` 总行数远离 800 行阈值
 * - 仅允许 `import type` 引入 `@myvibe/core` 类型，避免预加载脚本打包引入 Node 运行时依赖
 */
import type {
  ExportInterviewPitfallPayload,
  InterviewEvaluatePayload,
  InterviewEvaluation,
  InterviewGenerateQuestionPayload,
  InterviewMasteryStatus,
  InterviewProgressRecord,
  InterviewQuestion,
  InterviewQuestionDetail,
  InterviewQuestionListFilters,
  InterviewQuestionListItem,
  InterviewSession,
  InterviewSettings,
  InterviewSubmitTurnPayload,
  SaveNoteResult
} from "@myvibe/core";

export const INTERVIEW_IPC_CHANNELS = {
  INTERVIEW_LIST: "interview:list",
  INTERVIEW_GET_DETAIL: "interview:getDetail",
  INTERVIEW_SUBMIT_TURN: "interview:submitTurn",
  INTERVIEW_EVALUATE: "interview:evaluate",
  INTERVIEW_GENERATE_QUESTION: "interview:generateQuestion",
  INTERVIEW_DELETE_CUSTOM: "interview:deleteCustom",
  INTERVIEW_DELETE_SESSION: "interview:deleteSession",
  INTERVIEW_UPDATE_MASTERY: "interview:updateMastery",
  INTERVIEW_EXPORT_PITFALL: "interview:exportPitfall",
  INTERVIEW_GET_SETTINGS: "interview:getSettings",
  INTERVIEW_SAVE_SETTINGS: "interview:saveSettings",
  INTERVIEW_CANCEL_STREAM: "interview:cancelStream"
} as const;

export const INTERVIEW_STREAM_PROGRESS_EVENT = "interview:streamProgress";

export interface InterviewIpcContract {
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_LIST]: {
    args: [filters?: InterviewQuestionListFilters];
    result: InterviewQuestionListItem[];
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_GET_DETAIL]: {
    args: [questionId: string];
    result: InterviewQuestionDetail | null;
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_SUBMIT_TURN]: {
    args: [payload: InterviewSubmitTurnPayload];
    result: { session: InterviewSession; model: string };
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_EVALUATE]: {
    args: [payload: InterviewEvaluatePayload];
    result: { session: InterviewSession; evaluation: InterviewEvaluation; model: string };
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION]: {
    args: [payload: InterviewGenerateQuestionPayload];
    result: { question: InterviewQuestion; model: string };
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_DELETE_CUSTOM]: {
    args: [questionId: string];
    result: { deleted: boolean };
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_DELETE_SESSION]: {
    args: [sessionId: string];
    result: { deleted: boolean };
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_UPDATE_MASTERY]: {
    args: [questionId: string, status: InterviewMasteryStatus];
    result: InterviewProgressRecord;
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_EXPORT_PITFALL]: {
    args: [payload: ExportInterviewPitfallPayload];
    result: SaveNoteResult;
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_GET_SETTINGS]: {
    args: [];
    result: InterviewSettings;
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_SAVE_SETTINGS]: {
    args: [patch: Partial<InterviewSettings>];
    result: InterviewSettings;
  };
  [INTERVIEW_IPC_CHANNELS.INTERVIEW_CANCEL_STREAM]: {
    args: [requestId: string];
    result: { canceled: boolean };
  };
}
