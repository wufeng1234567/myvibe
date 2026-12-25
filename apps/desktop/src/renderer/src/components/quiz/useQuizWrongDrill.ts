/**
 * 错题专练进出状态机（从 useQuizController 拆出，保持主控制器精简）：
 * - 进入错题专练前暂存正常练习现场，不篡改用户持久化筛选设置
 * - 退出错题专练时还原正常练习现场，并强制用最新 progressRecords 同步重练过的题目状态
 * - 重开 / 切换题库 / 切模式时提供 clear() 防止跨题库串写
 */
import type { Ref } from "vue";
import type {
  QuizAnswerOutcome,
  QuizBankDetail,
  QuizBankProgressSummary,
  QuizQuestion
} from "@myvibe/core";
import { mergePreservedRoundState } from "./quizRoundHelpers.js";
import type { NotifyFn } from "./quizBankActions.js";
import type { QuizSavedNormalRound } from "./quizBridge.js";

export type SavedNormalRound = QuizSavedNormalRound;

export interface QuizWrongDrillCtx {
  detail: Ref<QuizBankDetail | null>;
  progress: Ref<QuizBankProgressSummary | null>;
  questionById: Ref<Map<string, QuizQuestion>>;
  queue: Ref<string[]>;
  optionKeys: Ref<Record<string, string[]>>;
  cursor: Ref<number>;
  answers: Ref<Record<string, string[]>>;
  fillAnswers: Ref<Record<string, string>>;
  outcomes: Ref<Record<string, QuizAnswerOutcome>>;
  shortSubmittedIds: Ref<string[]>;
  roundSeed: Ref<number>;
  wrongOnlyActive: Ref<boolean>;
  roundNotice: Ref<string>;
  isExam: Ref<boolean>;
  examSubmitted: Ref<boolean>;
  examStartedAt: Ref<string>;
  examElapsedSeconds: Ref<number>;
  untouchedOnly: Ref<boolean>;
  missingAnswerOnly: Ref<boolean>;
  /** 可选：错题专练轮次切换时同步重置瀑布流滚动位置记忆 */
  waterfallScrollTop?: Ref<number>;
  hasActiveRoundProgress: () => boolean;
  isPendingQuestion: (id: string) => boolean;
  beginRound: (wrongOnly?: boolean, opts?: { preserveState?: boolean; ignoreFilters?: boolean }) => Promise<void>;
  rebuildCurrentOptionOrder: (save?: boolean) => void;
  persistSnapshot: () => void;
  notify: NotifyFn;
}

export function createQuizWrongDrill(ctx: QuizWrongDrillCtx) {
  const touchedIds = new Set<string>();
  let savedNormalRound: SavedNormalRound | null = null;

  function cloneSavedRound(saved: SavedNormalRound): SavedNormalRound {
    const cloneKeys = (src: Record<string, string[]> | undefined): Record<string, string[]> =>
      Object.fromEntries(Object.entries(src ?? {}).map(([k, v]) => [k, Array.isArray(v) ? [...v] : []]));
    return {
      bankId: saved.bankId,
      queue: Array.isArray(saved.queue) ? [...saved.queue] : [],
      optionKeys: cloneKeys(saved.optionKeys),
      cursor: Number.isFinite(saved.cursor) ? Math.max(0, Math.floor(saved.cursor)) : 0,
      answers: cloneKeys(saved.answers),
      fillAnswers: { ...(saved.fillAnswers ?? {}) },
      outcomes: { ...(saved.outcomes ?? {}) },
      shortSubmittedIds: Array.isArray(saved.shortSubmittedIds) ? [...saved.shortSubmittedIds] : [],
      roundSeed: Number.isFinite(saved.roundSeed) ? saved.roundSeed : 0
    };
  }

  function getSavedNormalRound(): SavedNormalRound | null {
    return savedNormalRound ? cloneSavedRound(savedNormalRound) : null;
  }

  function setSavedNormalRound(saved: SavedNormalRound | null): void {
    savedNormalRound = saved ? cloneSavedRound(saved) : null;
  }

  function getTouchedIds(): string[] {
    return [...touchedIds];
  }

  function setTouchedIds(ids: string[]): void {
    touchedIds.clear();
    if (!Array.isArray(ids)) return;
    for (const id of ids) if (typeof id === "string" && id) touchedIds.add(id);
  }

  function markTouched(qid: string): void {
    if (ctx.wrongOnlyActive.value) touchedIds.add(qid);
  }

  function clearSaved(): void {
    savedNormalRound = null;
    touchedIds.clear();
  }

  function snapshotNormalRound(): void {
    if (!ctx.detail.value || ctx.wrongOnlyActive.value || ctx.isExam.value) return;
    savedNormalRound = {
      bankId: ctx.detail.value.meta.id,
      queue: [...ctx.queue.value],
      optionKeys: Object.fromEntries(Object.entries(ctx.optionKeys.value).map(([k, v]) => [k, [...v]])),
      cursor: ctx.cursor.value,
      answers: Object.fromEntries(Object.entries(ctx.answers.value).map(([k, v]) => [k, [...v]])),
      fillAnswers: { ...ctx.fillAnswers.value },
      outcomes: { ...ctx.outcomes.value },
      shortSubmittedIds: [...ctx.shortSubmittedIds.value],
      roundSeed: ctx.roundSeed.value
    };
  }

  async function exitWrongDrill(): Promise<void> {
    if (!ctx.detail.value) return;
    const bankId = ctx.detail.value.meta.id;
    const touchedCount = touchedIds.size;
    if (savedNormalRound && savedNormalRound.bankId === bankId && !ctx.isExam.value) {
      const saved = savedNormalRound;
      const validIds = saved.queue.filter((id) => ctx.questionById.value.has(id));
      const merged = mergePreservedRoundState({
        bankId,
        nextQueue: validIds,
        prevQueue: saved.queue,
        prevCursor: saved.cursor,
        nextOptionKeys: saved.optionKeys,
        prevOptionKeys: saved.optionKeys,
        prevAnswers: saved.answers,
        prevFillAnswers: saved.fillAnswers,
        prevOutcomes: saved.outcomes,
        prevShortSubmittedIds: saved.shortSubmittedIds,
        questionById: ctx.questionById.value,
        progressRecords: ctx.progress.value?.records ?? {},
        overrideIds: touchedIds
      });
      ctx.queue.value = validIds;
      ctx.optionKeys.value = merged.optionKeys;
      ctx.cursor.value = merged.cursor;
      ctx.answers.value = merged.answers;
      ctx.fillAnswers.value = merged.fillAnswers;
      ctx.outcomes.value = merged.outcomes;
      ctx.shortSubmittedIds.value = merged.shortSubmittedIds;
      ctx.roundSeed.value = saved.roundSeed;
      ctx.wrongOnlyActive.value = false;
      ctx.roundNotice.value = "";
      if (ctx.waterfallScrollTop) ctx.waterfallScrollTop.value = 0;
      clearSaved();
      ctx.persistSnapshot();
      ctx.notify(touchedCount > 0 ? "已返回正常练习，并同步错题重练结果" : "已返回正常练习");
      return;
    }
    if (ctx.isExam.value && !ctx.examSubmitted.value && typeof window.confirm === "function") {
      if (!window.confirm("模拟考试尚未交卷，返回正常练习将丢弃当前考试进度，确认继续？")) return;
    }
    clearSaved();
    await ctx.beginRound(false, { preserveState: false });
  }

  async function redrawRound(wrongOnly = false): Promise<void> {
    if (!wrongOnly && ctx.wrongOnlyActive.value) {
      await exitWrongDrill();
      return;
    }
    if (wrongOnly) {
      if (ctx.hasActiveRoundProgress() && !ctx.wrongOnlyActive.value && ctx.isExam.value && typeof window.confirm === "function") {
        if (!window.confirm("模拟考试中切换「刷错题」将清空当前未交卷作答，确认继续？")) return;
      }
      snapshotNormalRound();
      touchedIds.clear();
      await ctx.beginRound(true, { ignoreFilters: ctx.untouchedOnly.value || ctx.missingAnswerOnly.value });
      const totalWrong = ctx.progress.value?.wrongQuestionIds.length ?? 0;
      if (ctx.queue.value.length === 0 && totalWrong > 0) {
        await ctx.beginRound(true, { ignoreFilters: true });
        ctx.notify(`原筛选下无错题，已载入全部 ${ctx.queue.value.length} 道错题`);
      }
      return;
    }
    const unsubmittedExam = ctx.isExam.value && !ctx.examSubmitted.value;
    if ((ctx.hasActiveRoundProgress() || unsubmittedExam) && typeof window.confirm === "function") {
      if (!window.confirm(unsubmittedExam ? "模拟考试尚未交卷，重新抽题将丢弃当前考试进度，确认继续？" : "重新抽题将清空本轮当前的作答记录，确认继续？")) return;
    }
    clearSaved();
    await ctx.beginRound(false);
  }

  async function retryRoundWrong(): Promise<void> {
    const wrongIds = ctx.queue.value.filter(
      (id) => !ctx.isPendingQuestion(id) && !ctx.outcomes.value[id]?.pendingAnswer && ctx.outcomes.value[id]?.correct === false
    );
    if (wrongIds.length === 0) { ctx.notify("本轮没有错题"); return; }
    snapshotNormalRound();
    touchedIds.clear();
    ctx.queue.value = wrongIds;
    ctx.roundSeed.value = (Date.now() & 0x7fffffff) || 1;
    ctx.cursor.value = 0;
    ctx.answers.value = {};
    ctx.fillAnswers.value = {};
    ctx.outcomes.value = {};
    ctx.shortSubmittedIds.value = [];
    ctx.wrongOnlyActive.value = true;
    ctx.roundNotice.value = "";
    ctx.examSubmitted.value = false;
    ctx.examStartedAt.value = ctx.isExam.value ? new Date().toISOString() : "";
    ctx.examElapsedSeconds.value = 0;
    if (ctx.waterfallScrollTop) ctx.waterfallScrollTop.value = 0;
    ctx.rebuildCurrentOptionOrder(false);
    ctx.persistSnapshot();
  }

  return {
    markTouched, clearSaved, redrawRound, retryRoundWrong,
    getSavedNormalRound, setSavedNormalRound, getTouchedIds, setTouchedIds
  };
}
