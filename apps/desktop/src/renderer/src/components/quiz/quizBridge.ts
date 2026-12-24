/**
 * 前端访问 quiz 冻结桥接方法的轻量类型封装。
 * 与 preload / core 最终签名严格一致，同时允许并行开发期前后端文件先后落地。
 */
import type {
  QuizAnswerOutcome,
  QuizBankMeta,
  QuizBankProgressSummary,
  QuizClearWrongResult,
  QuizDeleteQuestionResult,
  QuizExportBankResult,
  QuizExportBatchPayload,
  QuizExportBatchResult,
  QuizImportResult,
  QuizQuestion,
  QuizSessionSnapshot,
  QuizSettings
} from "@myvibe/core";

export interface QuizBridgeExtras {
  selfAssessQuizShort(payload: { bankId: string; questionId: string; correct: boolean }): Promise<QuizAnswerOutcome>;
  toggleQuizFavorite(payload: {
    bankId: string;
    questionId: string;
    favorite?: boolean;
  }): Promise<{ bankId: string; questionId: string; favorite: boolean }>;
  importQuizBank(payload: {
    bankId?: string;
    name: string;
    description?: string;
    sourceFile?: string;
    tags?: string[];
    replace?: boolean;
    allowMissingAnswer?: boolean;
    questions: unknown[];
  }): Promise<QuizImportResult>;
  appendQuizQuestions(payload: {
    bankId: string;
    questions: unknown[];
    allowMissingAnswer?: boolean;
  }): Promise<QuizImportResult>;
  updateQuizQuestion(payload: {
    bankId: string;
    questionId: string;
    patch: {
      stem?: string;
      options?: unknown;
      answer?: unknown;
      explanation?: string;
      tags?: string[];
      source?: string;
    };
  }): Promise<QuizQuestion>;
  deleteQuizQuestion(payload: { bankId: string; questionId: string }): Promise<QuizDeleteQuestionResult>;
  exportQuizBank(payload: { bankId: string; embedImages?: boolean }): Promise<QuizExportBankResult>;
  exportQuizDocuments(payload: QuizExportBatchPayload): Promise<QuizExportBatchResult>;
  updateQuizBankMeta(payload: { bankId: string; name?: string; description?: string; tags?: string[] }): Promise<QuizBankMeta>;
  clearQuizWrongBook(payload: { bankId: string; questionId?: string }): Promise<QuizClearWrongResult>;
}

export type SnapshotExtras = {
  shortSubmittedIds?: string[];
  examStartedAt?: string;
  examSubmitted?: boolean;
  wrongOnly?: boolean;
};

export type AnswerModeValue = "practice" | "exam" | "review";

export function quizBridge(): Window["myvibe"] & QuizBridgeExtras {
  return window.myvibe as Window["myvibe"] & QuizBridgeExtras;
}

export function selectedTypesOf(settings: QuizSettings): string[] {
  const raw = (settings as QuizSettings & { selectedTypes?: unknown }).selectedTypes;
  return Array.isArray(raw) ? raw.map(String) : [];
}

export function favoriteIdsOf(progress: QuizBankProgressSummary | null): string[] {
  if (!progress) return [];
  const direct = (progress as QuizBankProgressSummary & { favoriteQuestionIds?: unknown }).favoriteQuestionIds;
  if (Array.isArray(direct)) return direct.map(String);
  return Object.values(progress.records ?? {})
    .filter((r) => (r as { favorite?: boolean }).favorite === true)
    .map((r) => r.questionId);
}

export function toSnapshotWithExtras(snap: QuizSessionSnapshot, extra: SnapshotExtras): QuizSessionSnapshot {
  return { ...snap, ...extra } as QuizSessionSnapshot;
}
