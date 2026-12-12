/**
 * 「古法编程」(`practice`) 模块独立 IPC 通信契约子模块：
 * - 拆分独立契约文件以控制 `ipcContract.ts` 总行数远离 800 行阈值
 * - 仅允许 `import type` 引入 `@myvibe/core` 类型，避免预加载脚本打包引入 Node 运行时依赖
 */
import type {
  ExportPracticePitfallPayload,
  GeneratePracticePayload,
  GeneratePracticeResult,
  JudgeAndRecordPracticeInput,
  JudgeAndRecordPracticeResult,
  PracticeProblemDetail,
  PracticeProblemListFilters,
  PracticeProblemListItem,
  PracticeProgressRecord,
  PracticeScratchpadResult,
  PracticeScratchpadRunInput,
  PracticeSettings,
  SaveNoteResult
} from "@myvibe/core";

export const PRACTICE_IPC_CHANNELS = {
  PRACTICE_LIST: "practice:list",
  PRACTICE_GET_DETAIL: "practice:getDetail",
  PRACTICE_SAVE_DRAFT: "practice:saveDraft",
  PRACTICE_RESET_DRAFT: "practice:resetDraft",
  PRACTICE_JUDGE: "practice:judge",
  PRACTICE_MARK_SOLUTION_VIEWED: "practice:markSolutionViewed",
  PRACTICE_START_BLIND_RETRY: "practice:startBlindRetry",
  PRACTICE_EXPORT_PITFALL: "practice:exportPitfall",
  PRACTICE_DELETE_CUSTOM: "practice:deleteCustom",
  PRACTICE_GET_SETTINGS: "practice:getSettings",
  PRACTICE_SAVE_SETTINGS: "practice:saveSettings",
  PRACTICE_GENERATE: "practice:generate",
  PRACTICE_RUN_SCRATCHPAD: "practice:runScratchpad"
} as const;

export const PRACTICE_GEN_PROGRESS_EVENT = "practice:genProgress";

export interface PracticeIpcContract {
  [PRACTICE_IPC_CHANNELS.PRACTICE_LIST]: {
    args: [filters?: PracticeProblemListFilters];
    result: PracticeProblemListItem[];
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_GET_DETAIL]: {
    args: [problemId: string];
    result: PracticeProblemDetail | null;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_SAVE_DRAFT]: {
    args: [problemId: string, code: string, elapsedSeconds?: number];
    result: PracticeProgressRecord;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_RESET_DRAFT]: {
    args: [problemId: string];
    result: PracticeProgressRecord;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_JUDGE]: {
    args: [input: JudgeAndRecordPracticeInput];
    result: JudgeAndRecordPracticeResult;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_MARK_SOLUTION_VIEWED]: {
    args: [problemId: string];
    result: PracticeProgressRecord;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_START_BLIND_RETRY]: {
    args: [problemId: string];
    result: PracticeProgressRecord;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_EXPORT_PITFALL]: {
    args: [payload: ExportPracticePitfallPayload];
    result: SaveNoteResult;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_DELETE_CUSTOM]: {
    args: [problemId: string];
    result: { deleted: boolean };
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_GET_SETTINGS]: {
    args: [];
    result: PracticeSettings;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_SAVE_SETTINGS]: {
    args: [patch: Partial<PracticeSettings>];
    result: PracticeSettings;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_GENERATE]: {
    args: [payload: GeneratePracticePayload];
    result: GeneratePracticeResult;
  };
  [PRACTICE_IPC_CHANNELS.PRACTICE_RUN_SCRATCHPAD]: {
    args: [input: PracticeScratchpadRunInput];
    result: PracticeScratchpadResult;
  };
}
