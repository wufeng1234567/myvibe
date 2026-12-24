/**
 * 刷题现场快照序列化与恢复（含 shortSubmittedIds / examStartedAt / examSubmitted）。
 * 主观题是否已提交只看本轮快照 shortSubmittedIds，绝不回退全局 attempts。
 */
import type { Ref } from "vue";
import type { QuizAnswerOutcome, QuizBankDetail, QuizQuestion, QuizSessionSnapshot, QuizSettings } from "@myvibe/core";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { toSnapshotWithExtras, type SnapshotExtras } from "./quizBridge.js";

export interface SnapshotRefs {
  detail: Ref<QuizBankDetail | null>;
  settings: Ref<QuizSettings>;
  questionById: Ref<Map<string, QuizQuestion>>;
  queue: Ref<string[]>;
  optionKeys: Ref<Record<string, string[]>>;
  cursor: Ref<number>;
  answers: Ref<Record<string, string[]>>;
  fillAnswers: Ref<Record<string, string>>;
  outcomes: Ref<Record<string, QuizAnswerOutcome>>;
  roundSeed: Ref<number>;
  shortSubmittedIds: Ref<string[]>;
  examStartedAt: Ref<string>;
  examSubmitted: Ref<boolean>;
  wrongOnlyActive: Ref<boolean>;
}

export function buildSessionSnapshot(s: SnapshotRefs): QuizSessionSnapshot | null {
  if (!s.detail.value) return null;
  return toSnapshotWithExtras({
    bankId: s.detail.value.meta.id,
    questionIds: [...s.queue.value],
    optionKeys: { ...s.optionKeys.value },
    answers: { ...s.answers.value },
    fillAnswers: { ...s.fillAnswers.value },
    outcomes: { ...s.outcomes.value },
    cursor: s.cursor.value,
    seed: s.roundSeed.value,
    mode: s.settings.value.shuffleQuestions ? "random" : "ordered",
    updatedAt: new Date().toISOString()
  }, {
    shortSubmittedIds: [...s.shortSubmittedIds.value],
    examStartedAt: s.examStartedAt.value,
    examSubmitted: s.examSubmitted.value,
    wrongOnly: s.wrongOnlyActive.value
  });
}

export function applySessionSnapshot(snap: QuizSessionSnapshot, s: SnapshotRefs): boolean {
  if (snap.questionIds.length === 0) return false;
  const originalIds = [...snap.questionIds];
  const curId = originalIds[Math.min(Math.max(snap.cursor ?? 0, 0), originalIds.length - 1)];
  s.queue.value = s.settings.value.shuffleQuestions
    ? originalIds
    : [...originalIds].sort((a, b) => (s.questionById.value.get(a)?.order ?? 0) - (s.questionById.value.get(b)?.order ?? 0));
  s.optionKeys.value = snap.optionKeys ?? {};
  s.answers.value = snap.answers ?? {};
  s.fillAnswers.value = snap.fillAnswers ?? {};
  s.outcomes.value = (snap.outcomes ?? {}) as Record<string, QuizAnswerOutcome>;
  s.roundSeed.value = snap.seed ?? 0;
  s.cursor.value = Math.max(0, s.queue.value.indexOf(curId));
  const extra = snap as QuizSessionSnapshot & SnapshotExtras;
  s.shortSubmittedIds.value = Array.isArray(extra.shortSubmittedIds) ? [...extra.shortSubmittedIds] : [];
  s.examStartedAt.value = extra.examStartedAt ?? "";
  s.examSubmitted.value = Boolean(extra.examSubmitted);
  s.wrongOnlyActive.value = Boolean(extra.wrongOnly);
  return true;
}

export function saveSessionSnapshotChain(s: SnapshotRefs, prev: Promise<unknown>): Promise<unknown> {
  const snap = buildSessionSnapshot(s);
  if (!snap) return prev;
  return prev.then(() => window.myvibe.saveQuizSession(toIpcPlain(snap))).catch(() => null);
}
