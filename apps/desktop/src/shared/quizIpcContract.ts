/**
 * 「题库刷题」(`quiz`) 模块独立 IPC 通信契约子模块：
 * 仅允许 `import type` 引入 `@myvibe/core` 类型，避免预加载脚本打包引入 Node 运行时依赖。
 */
import type {
  QuizAnswerOutcome,
  QuizBankDetail,
  QuizBankMeta,
  QuizBankProgressSummary,
  QuizBankSummary,
  QuizClearWrongResult,
  QuizDeleteQuestionResult,
  QuizExportBankResult,
  QuizExportBatchPayload,
  QuizExportBatchResult,
  QuizFavoriteToggleResult,
  QuizImportResult,
  QuizQuestion,
  QuizQuestionPatch,
  QuizQuestionType,
  QuizRound,
  QuizSessionSnapshot,
  QuizSettings,
  QuizShortSubmitResult
} from "@myvibe/core";

export const QUIZ_IPC_CHANNELS = {
  QUIZ_LIST: "quiz:list",
  QUIZ_GET_BANK: "quiz:getBank",
  QUIZ_IMPORT_BANK: "quiz:importBank",
  QUIZ_APPEND_QUESTIONS: "quiz:appendQuestions",
  QUIZ_UPDATE_QUESTION: "quiz:updateQuestion",
  QUIZ_DELETE_QUESTION: "quiz:deleteQuestion",
  QUIZ_EXPORT_BANK: "quiz:exportBank",
  QUIZ_EXPORT_DOCUMENTS: "quiz:exportDocuments",
  QUIZ_UPDATE_BANK_META: "quiz:updateBankMeta",
  QUIZ_START_ROUND: "quiz:startRound",
  QUIZ_SUBMIT_ANSWER: "quiz:submitAnswer",
  QUIZ_SUBMIT_EXAM: "quiz:submitExam",
  QUIZ_SUBMIT_SHORT_ANSWER: "quiz:submitShortAnswer",
  QUIZ_SELF_ASSESS_SHORT: "quiz:selfAssessShort",
  QUIZ_TOGGLE_FAVORITE: "quiz:toggleFavorite",
  QUIZ_GET_PROGRESS: "quiz:getProgress",
  QUIZ_RESET_PROGRESS: "quiz:resetProgress",
  QUIZ_CLEAR_WRONG_BOOK: "quiz:clearWrongBook",
  QUIZ_DELETE_BANK: "quiz:deleteBank",
  QUIZ_GET_SETTINGS: "quiz:getSettings",
  QUIZ_SAVE_SETTINGS: "quiz:saveSettings",
  QUIZ_GET_SESSION: "quiz:getSession",
  QUIZ_SAVE_SESSION: "quiz:saveSession",
  QUIZ_CLEAR_SESSION: "quiz:clearSession"
} as const;

export interface QuizStartRoundIpcPayload {
  bankId: string;
  mode?: "random" | "ordered";
  limit?: number;
  wrongOnly?: boolean;
  wrongStatus?: "all" | "still" | "recovered";
  sortBy?: "wrong-desc" | "recent-desc" | "recent-asc";
  types?: QuizQuestionType[];
  tags?: string[];
  favoriteOnly?: boolean;
  untouchedOnly?: boolean;
  missingAnswerOnly?: boolean;
  seed?: number;
  shuffleOptions?: boolean;
}

/** 导入题库载荷（bankId 与 core 的 id 等价） */
export interface QuizImportBankIpcPayload {
  bankId?: string;
  name: string;
  description?: string;
  sourceFile?: string;
  tags?: string[];
  replace?: boolean;
  allowMissingAnswer?: boolean;
  questions: unknown[];
}

export interface QuizIpcContract {
  [QUIZ_IPC_CHANNELS.QUIZ_LIST]: { args: []; result: QuizBankSummary[] };
  [QUIZ_IPC_CHANNELS.QUIZ_GET_BANK]: { args: [bankId: string]; result: QuizBankDetail | null };
  [QUIZ_IPC_CHANNELS.QUIZ_IMPORT_BANK]: {
    args: [payload: QuizImportBankIpcPayload];
    result: QuizImportResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_APPEND_QUESTIONS]: {
    args: [payload: { bankId: string; questions: unknown[]; allowMissingAnswer?: boolean }];
    result: QuizImportResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_UPDATE_QUESTION]: {
    args: [payload: { bankId: string; questionId: string; patch: QuizQuestionPatch }];
    result: QuizQuestion;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_DELETE_QUESTION]: {
    args: [payload: { bankId: string; questionId: string }];
    result: QuizDeleteQuestionResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_EXPORT_BANK]: {
    args: [payload: { bankId: string; embedImages?: boolean }];
    result: QuizExportBankResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_EXPORT_DOCUMENTS]: {
    args: [payload: QuizExportBatchPayload];
    result: QuizExportBatchResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_UPDATE_BANK_META]: {
    args: [payload: { bankId: string; name?: string; description?: string; tags?: string[] }];
    result: QuizBankMeta;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_START_ROUND]: { args: [payload: QuizStartRoundIpcPayload]; result: QuizRound };
  [QUIZ_IPC_CHANNELS.QUIZ_SUBMIT_ANSWER]: {
    args: [payload: { bankId: string; questionId: string; response: string | string[] }];
    result: QuizAnswerOutcome;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_SUBMIT_EXAM]: {
    args: [
      payload: {
        bankId: string;
        items: Array<{ questionId: string; response: string | string[] }>;
      }
    ];
    result: { outcomes: Record<string, QuizAnswerOutcome>; missing: string[] };
  };
  [QUIZ_IPC_CHANNELS.QUIZ_SUBMIT_SHORT_ANSWER]: {
    args: [payload: { bankId: string; questionId: string; response: string }];
    result: QuizShortSubmitResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_SELF_ASSESS_SHORT]: {
    args: [payload: { bankId: string; questionId: string; correct: boolean }];
    result: QuizAnswerOutcome;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_TOGGLE_FAVORITE]: {
    args: [payload: { bankId: string; questionId: string; favorite?: boolean }];
    result: QuizFavoriteToggleResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_GET_PROGRESS]: {
    args: [bankId: string];
    result: QuizBankProgressSummary | null;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_RESET_PROGRESS]: {
    args: [payload: { bankId?: string; questionId?: string }];
    result: { reset: number };
  };
  [QUIZ_IPC_CHANNELS.QUIZ_CLEAR_WRONG_BOOK]: {
    args: [payload: { bankId: string; questionId?: string; recoveredOnly?: boolean }];
    result: QuizClearWrongResult;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_DELETE_BANK]: { args: [bankId: string]; result: { deleted: boolean } };
  [QUIZ_IPC_CHANNELS.QUIZ_GET_SETTINGS]: { args: []; result: QuizSettings };
  [QUIZ_IPC_CHANNELS.QUIZ_SAVE_SETTINGS]: { args: [patch: Partial<QuizSettings>]; result: QuizSettings };
  [QUIZ_IPC_CHANNELS.QUIZ_GET_SESSION]: { args: [bankId: string]; result: QuizSessionSnapshot | null };
  [QUIZ_IPC_CHANNELS.QUIZ_SAVE_SESSION]: {
    args: [snapshot: QuizSessionSnapshot];
    result: QuizSessionSnapshot;
  };
  [QUIZ_IPC_CHANNELS.QUIZ_CLEAR_SESSION]: { args: [bankId: string]; result: { cleared: boolean } };
}
