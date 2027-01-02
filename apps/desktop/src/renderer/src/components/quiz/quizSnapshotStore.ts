/**
 * 刷题现场快照序列化与恢复（含 shortSubmittedIds / examStartedAt / examSubmitted /
 * filters / savedNormalRound / touchedIds / waterfallScrollTop）。
 * 主观题是否已提交只看本轮快照 shortSubmittedIds，绝不回退全局 attempts。
 */
import type { Ref } from "vue";
import type { QuizAnswerOutcome, QuizBankDetail, QuizQuestion, QuizSessionSnapshot, QuizSettings } from "@myvibe/core";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { toSnapshotWithExtras, type QuizSnapshotFilters, type QuizSavedNormalRound, type RoundSortValue, type SnapshotExtras, type WrongFilterValue } from "./quizBridge.js";
import { reconcileSnapshotAnswers, reconcileSnapshotOptionKeys, reconcileSnapshotOutcomes } from "./quizRoundHelpers.js";

export interface SnapshotFilterRefs {
  selectedTypes?: Ref<string[]>;
  tagFilter: Ref<string>;
  keyword: Ref<string>;
  untouchedOnly: Ref<boolean>;
  favoriteOnly: Ref<boolean>;
  missingAnswerOnly: Ref<boolean>;
  wrongFilter?: Ref<WrongFilterValue>;
  sortBy?: Ref<RoundSortValue>;
}

export interface SnapshotWrongDrillRefs {
  getSavedNormalRound: () => QuizSavedNormalRound | null;
  setSavedNormalRound: (saved: QuizSavedNormalRound | null) => void;
  getTouchedIds: () => string[];
  setTouchedIds: (ids: string[]) => void;
}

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
  filters?: SnapshotFilterRefs;
  wrongDrill?: SnapshotWrongDrillRefs;
  waterfallScrollTop?: Ref<number>;
}

function buildFilters(f: SnapshotFilterRefs): QuizSnapshotFilters {
  return {
    ...(f.selectedTypes ? { selectedTypes: [...f.selectedTypes.value] } : {}),
    tagFilter: f.tagFilter.value,
    keyword: f.keyword.value,
    untouchedOnly: Boolean(f.untouchedOnly.value),
    favoriteOnly: Boolean(f.favoriteOnly.value),
    missingAnswerOnly: Boolean(f.missingAnswerOnly.value),
    ...(f.wrongFilter && f.wrongFilter.value ? { wrongFilter: f.wrongFilter.value } : {}),
    ...(f.sortBy && f.sortBy.value ? { sortBy: f.sortBy.value } : {})
  };
}

function applyFilters(f: SnapshotFilterRefs, raw: QuizSnapshotFilters | undefined): void {
  if (f.selectedTypes) {
    f.selectedTypes.value = Array.isArray(raw?.selectedTypes) ? raw.selectedTypes.map(String) : [];
  }
  f.tagFilter.value = raw?.tagFilter ?? "";
  f.keyword.value = raw?.keyword ?? "";
  f.untouchedOnly.value = Boolean(raw?.untouchedOnly);
  f.favoriteOnly.value = Boolean(raw?.favoriteOnly);
  f.missingAnswerOnly.value = Boolean(raw?.missingAnswerOnly);
  if (f.wrongFilter) {
    const wf = raw?.wrongFilter;
    f.wrongFilter.value = wf === "all" || wf === "still" || wf === "recovered" ? wf : "";
  }
  if (f.sortBy) {
    const sb = raw?.sortBy;
    f.sortBy.value = sb === "wrong-desc" || sb === "recent-desc" || sb === "recent-asc" ? sb : "";
  }
}

export function buildSessionSnapshot(s: SnapshotRefs): QuizSessionSnapshot | null {
  if (!s.detail.value) return null;
  const extras: SnapshotExtras = {
    shortSubmittedIds: [...s.shortSubmittedIds.value],
    examStartedAt: s.examStartedAt.value,
    examSubmitted: s.examSubmitted.value,
    wrongOnly: s.wrongOnlyActive.value
  };
  if (s.filters) extras.filters = buildFilters(s.filters);
  if (s.wrongDrill) {
    extras.savedNormalRound = s.wrongDrill.getSavedNormalRound();
    extras.touchedIds = s.wrongDrill.getTouchedIds();
  }
  if (s.waterfallScrollTop) {
    const rawTop = Number(s.waterfallScrollTop.value);
    extras.waterfallScrollTop = Number.isFinite(rawTop) ? Math.max(0, Math.round(rawTop)) : 0;
  }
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
  }, extras);
}

export function applySessionSnapshot(snap: QuizSessionSnapshot, s: SnapshotRefs): boolean {
  if (snap.questionIds.length === 0) return false;
  const originalIds = [...snap.questionIds];
  const curId = originalIds[Math.min(Math.max(snap.cursor ?? 0, 0), originalIds.length - 1)];
  s.queue.value = s.settings.value.shuffleQuestions
    ? originalIds
    : [...originalIds].sort((a, b) => (s.questionById.value.get(a)?.order ?? 0) - (s.questionById.value.get(b)?.order ?? 0));
  s.optionKeys.value = reconcileSnapshotOptionKeys(snap.optionKeys, s.questionById.value, s.queue.value);
  s.answers.value = reconcileSnapshotAnswers(snap.answers, s.questionById.value);
  s.fillAnswers.value = snap.fillAnswers ?? {};
  s.outcomes.value = reconcileSnapshotOutcomes(
    snap.outcomes as Record<string, QuizAnswerOutcome> | undefined,
    s.questionById.value
  );
  s.roundSeed.value = snap.seed ?? 0;
  s.cursor.value = Math.max(0, s.queue.value.indexOf(curId));
  const extra = snap as QuizSessionSnapshot & SnapshotExtras;
  s.shortSubmittedIds.value = Array.isArray(extra.shortSubmittedIds) ? [...extra.shortSubmittedIds] : [];
  s.examStartedAt.value = extra.examStartedAt ?? "";
  s.examSubmitted.value = Boolean(extra.examSubmitted);
  s.wrongOnlyActive.value = Boolean(extra.wrongOnly);
  if (s.filters) applyFilters(s.filters, extra.filters);
  if (s.wrongDrill) {
    s.wrongDrill.setSavedNormalRound(extra.savedNormalRound ?? null);
    s.wrongDrill.setTouchedIds(Array.isArray(extra.touchedIds) ? [...extra.touchedIds] : []);
  }
  if (s.waterfallScrollTop) {
    const rawTop = Number(extra.waterfallScrollTop);
    s.waterfallScrollTop.value = Number.isFinite(rawTop) && rawTop > 0 ? Math.round(rawTop) : 0;
  }
  return true;
}

export function saveSessionSnapshotChain(s: SnapshotRefs, prev: Promise<unknown>): Promise<unknown> {
  const snap = buildSessionSnapshot(s);
  if (!snap) return prev;
  return prev.then(() => window.myvibe.saveQuizSession(toIpcPlain(snap))).catch(() => null);
}
