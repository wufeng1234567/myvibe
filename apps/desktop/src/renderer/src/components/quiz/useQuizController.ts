/**
 * QuizView 主控制器：题库与轮次状态、快照恢复、模拟考试计时与交卷、
 * 主观题本轮重做与自评改评、背题/筛选/收藏/编辑/导入/错题导出与键盘快捷键。
 */
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from "vue";
import { QUIZ_BASE_TYPE_SHORT_LABELS, computeFilterableQuizTags } from "@myvibe/core/browser";
import type {
  QuizAnswerOutcome,
  QuizBankDetail,
  QuizBankProgressSummary,
  QuizBankSummary,
  QuizImportResult,
  QuizQuestion,
  QuizQuestionType,
  QuizSettings
} from "@myvibe/core";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { nextQuizShuffleSeed, reshuffleOptionKeys } from "../quizViewHelpers.js";
import { SELECT_QUIZ_BANK_EVENT } from "../common/globalSearchExtras.js";
import { favoriteIdsOf, quizBridge, type AnswerModeValue, type RoundSortValue, type WrongFilterValue } from "./quizBridge.js";
import { applySessionSnapshot, saveSessionSnapshotChain, type SnapshotRefs } from "./quizSnapshotStore.js";
import { openBankById, refreshBankProgress, removeBankById, runImportAction, loadBanksInto, errText, type NotifyFn } from "./quizBankActions.js";
import { createQuizItemActions } from "./useQuizItemActions.js";
import { createQuizWrongDrill } from "./useQuizWrongDrill.js";
import { createQuizExamAndExport, readSideCollapsed, writeSideCollapsed } from "./quizExamAndExport.js";
import type { ImportModalRequest } from "./quizIOActions.js";
import {
  buildAnswerSheetGroups, computeWrongBookStats, fillBlankCount, fillPayloadFor, fillSlotKey,
  findNextUnansweredIndex, formatElapsed, formatLastAnsweredAt, isQuestionAnswered,
  matchesKeyword, mergePreservedRoundState, questionWrongCount, questionWrongStatus, stepMatchingIndex
} from "./quizRoundHelpers.js";
import { useQuizKeyboard } from "./useQuizKeyboard.js";

type SettingsPatch = Partial<QuizSettings> & { selectedTypes?: string[] };
type StartReq = Parameters<Window["myvibe"]["startQuizRound"]>[0] & {
  types?: QuizQuestionType[]; tags?: string[]; favoriteOnly?: boolean; untouchedOnly?: boolean; missingAnswerOnly?: boolean;
  wrongStatus?: "all" | "still" | "recovered"; sortBy?: "wrong-desc" | "recent-desc" | "recent-asc";
};
const VALID_TYPES = new Set(["single", "multiple", "judge", "fill", "short"]);

export function useQuizController(notify: NotifyFn) {
  const loading = ref(false);
  const banks = ref<QuizBankSummary[]>([]);
  const selectedBankId = ref<string | null>(null); const detail = shallowRef<QuizBankDetail | null>(null);
  const progress = ref<QuizBankProgressSummary | null>(null);
  const settings = ref<QuizSettings>({
    shuffleQuestions: true, shuffleOptions: true, answerMode: "practice",
    viewMode: "waterfall", roundLimit: 0, lastBankId: "", selectedTypes: []
  });
  const roundLimit = ref(0); const viewMode = ref<"waterfall" | "single">("waterfall");
  const queue = ref<string[]>([]); const optionKeys = ref<Record<string, string[]>>({}); const cursor = ref(0);
  const answers = ref<Record<string, string[]>>({}); const fillAnswers = ref<Record<string, string>>({});
  const outcomes = ref<Record<string, QuizAnswerOutcome>>({}); const roundSeed = ref(0);
  const shortSubmittedIds = ref<string[]>([]); const examStartedAt = ref("");
  const examSubmitted = ref(false); const examElapsedSeconds = ref(0);
  const examSubmitting = ref(false); const exportingNote = ref(false); const savingEdit = ref(false);
  const wrongOnlyActive = ref(false); const waterfallScrollTop = ref(0);
  const snapshotRestoreTick = ref(0); const jumpScrollTick = ref(0);
  const tagFilter = ref(""); const keyword = ref(""); const roundNotice = ref("");
  const untouchedOnly = ref(false); const favoriteOnly = ref(false); const missingAnswerOnly = ref(false);
  const wrongFilter = ref<WrongFilterValue>(""); const sortBy = ref<RoundSortValue>("");
  const importModalOpen = ref(false); const exportModalOpen = ref(false);
  const exportDocsBusy = ref(false); const importBusy = ref(false);
  const importReceipt = ref<QuizImportResult | null>(null); const importError = ref("");
  const editingQuestion = ref<QuizQuestion | null>(null);
  const sideCollapsed = ref<boolean>(readSideCollapsed());
  watch(sideCollapsed, (val) => writeSideCollapsed(val));
  const submittingIds = new Set<string>();
  let snapshotChain: Promise<unknown> = Promise.resolve();
  let lastShuffledOptionKeys: Record<string, string[]> = {};

  const questionById = computed(() => new Map((detail.value?.questions ?? []).map((q) => [q.id, q])));
  const roundQuestions = computed(() => queue.value.map((id) => questionById.value.get(id)).filter((q): q is QuizQuestion => Boolean(q)));
  const currentQuestion = computed(() => roundQuestions.value[cursor.value] ?? null);
  const answerMode = computed<AnswerModeValue>(() => (["practice", "exam", "review"].includes(String(settings.value.answerMode)) ? String(settings.value.answerMode) : "practice") as AnswerModeValue);
  const isExam = computed(() => answerMode.value === "exam");
  const isReview = computed(() => answerMode.value === "review");
  const selectedTypes = ref<string[]>([]);
  const favoriteIds = computed(() => favoriteIdsOf(progress.value));
  const wrongBookIdSet = computed(() => new Set(progress.value?.wrongQuestionIds ?? []));
  const wrongStats = computed(() => detail.value ? computeWrongBookStats(detail.value.questions, progress.value?.records ?? {}) : { total: 0, stillWrong: 0, recovered: 0, byType: [] });
  const wrongCountFor = (qid: string) => questionWrongCount(progress.value?.records?.[qid]);
  const wrongStatusFor = (qid: string) => questionWrongStatus(progress.value?.records?.[qid]);
  const selectedTypesSet = computed(() => new Set(selectedTypes.value));
  const displayKeysFor = (q: QuizQuestion) => optionKeys.value[q.id] ?? q.options.map((o) => o.key);
  const isFavorite = (qid: string) => favoriteIds.value.includes(qid);
  const isInWrongBook = (qid: string) => wrongBookIdSet.value.has(qid);

  const matchedEntries = computed(() =>
    roundQuestions.value.map((q, i) => ({ q, i })).filter(({ q }) => matchesKeyword(q, keyword.value))
  );
  const visibleEntries = computed(() => {
    const entries = matchedEntries.value;
    if (viewMode.value === "waterfall") return entries;
    const cur = entries.find((e) => e.i === cursor.value);
    if (cur) return [cur];
    return keyword.value.trim() && entries.length > 0 ? [entries[0]] : [];
  });

  const isPendingQuestion = (id: string) => (questionById.value.get(id)?.answer.length ?? 0) === 0;
  const missingAnswerCount = computed(() => (detail.value?.questions ?? []).filter((q) => q.answer.length === 0).length);
  const roundMissingCount = computed(() => queue.value.filter((id) => isPendingQuestion(id)).length);
  const examGradableCount = computed(() => queue.value.filter((id) => !isPendingQuestion(id)).length);
  const examAnsweredCount = computed(() =>
    queue.value.filter((id) => {
      const q = questionById.value.get(id);
      return q && q.answer.length > 0 ? isQuestionAnswered(q, answers.value, fillAnswers.value) : false;
    }).length
  );
  const showSummary = computed(() => {
    if (queue.value.length === 0) return false;
    if (isExam.value) return examSubmitted.value;
    if (viewMode.value === "single" && cursor.value >= queue.value.length) return true;
    const gradable = queue.value.filter((id) => !isPendingQuestion(id));
    return gradable.length > 0 && gradable.every((id) => Boolean(outcomes.value[id]) && !outcomes.value[id]?.pendingAnswer);
  });
  const roundAnsweredCount = computed(() =>
    queue.value.filter((id) => {
      const q = questionById.value.get(id);
      if (!q || q.answer.length === 0) return false;
      const out = outcomes.value[id];
      if (out && !out.pendingAnswer) return true;
      if (shortSubmittedIds.value.includes(id)) return true;
      if (isExam.value && !examSubmitted.value) return isQuestionAnswered(q, answers.value, fillAnswers.value);
      return false;
    }).length
  );
  const roundCorrect = computed(() => queue.value.filter((id) => !outcomes.value[id]?.pendingAnswer && outcomes.value[id]?.correct === true).length);
  const roundWrong = computed(() => queue.value.filter((id) => !isPendingQuestion(id) && !outcomes.value[id]?.pendingAnswer && outcomes.value[id]?.correct === false).length);
  const roundAccuracy = computed(() => {
    const graded = roundCorrect.value + roundWrong.value;
    return graded > 0 ? Math.round((roundCorrect.value / graded) * 100) : 0;
  });
  const shortPendingAssess = computed(() => shortSubmittedIds.value.filter((id) => queue.value.includes(id) && !isPendingQuestion(id) && !outcomes.value[id]).length);
  const examElapsedText = computed(() => formatElapsed(examElapsedSeconds.value));
  const availableTags = computed(() => computeFilterableQuizTags(detail.value?.questions ?? []));
  const availableBaseTypes = computed(() => {
    const counts = new Map<QuizQuestionType, number>();
    for (const q of detail.value?.questions ?? []) counts.set(q.type, (counts.get(q.type) ?? 0) + 1);
    const order: QuizQuestionType[] = ["single", "multiple", "judge", "fill", "short"];
    return order
      .map((value) => ({ value, label: QUIZ_BASE_TYPE_SHORT_LABELS[value], count: counts.get(value) ?? 0 }))
      .filter((item) => item.count > 0);
  });
  // 与当前题库实际存在的题型求交集，避免题库变更后被已删除题型幽灵过滤成 0 题
  const effectiveSelectedTypes = computed(() => {
    const present = new Set<string>(availableBaseTypes.value.map((item) => item.value));
    return selectedTypes.value.filter((t) => present.has(t));
  });
  const answerSheetGroups = computed(() => buildAnswerSheetGroups(queue.value, questionById.value));
  const lastAnsweredText = computed(() => formatLastAnsweredAt(progress.value?.records ?? {}));

  async function persistSettings(patch: SettingsPatch): Promise<void> {
    settings.value = await window.myvibe.saveQuizSettings(toIpcPlain({ ...settings.value, ...patch }));
  }

  const wrongDrill = createQuizWrongDrill({
    detail, progress, questionById, queue, optionKeys, cursor, answers, fillAnswers, outcomes, shortSubmittedIds,
    roundSeed, wrongOnlyActive, waterfallScrollTop, roundNotice, isExam, examSubmitted, examStartedAt, examElapsedSeconds,
    untouchedOnly, missingAnswerOnly, hasActiveRoundProgress, isPendingQuestion, beginRound,
    rebuildCurrentOptionOrder, persistSnapshot, notify
  });
  const { redrawRound, retryRoundWrong } = wrongDrill;

  function resetFilterRefs(): void {
    if (keywordPersistTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(keywordPersistTimer);
      keywordPersistTimer = undefined;
    }
    // 同步推进基线，避免重置 keyword 触发防抖保存覆盖上一题库快照
    lastSnapshotKeyword = "";
    selectedTypes.value = [];
    tagFilter.value = "";
    keyword.value = "";
    untouchedOnly.value = false;
    favoriteOnly.value = false;
    missingAnswerOnly.value = false;
    wrongFilter.value = "";
    sortBy.value = "";
  }

  function resetSessionState(): void {
    resetFilterRefs();
    queue.value = []; optionKeys.value = {}; lastShuffledOptionKeys = {}; answers.value = {}; fillAnswers.value = {};
    outcomes.value = {}; shortSubmittedIds.value = []; cursor.value = 0;
    examSubmitted.value = false; examStartedAt.value = ""; examElapsedSeconds.value = 0; wrongOnlyActive.value = false; roundNotice.value = "";
    examAndExport.resetOvertimeNotified();
    wrongDrill.clearSaved();
  }

  let snapshotPersistTimer: number | undefined;

  function clearPendingSnapshotTimer(): void {
    if (snapshotPersistTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(snapshotPersistTimer);
      snapshotPersistTimer = undefined;
    }
    if (keywordPersistTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(keywordPersistTimer);
      keywordPersistTimer = undefined;
    }
  }

  function persistSnapshot(): void {
    clearPendingSnapshotTimer();
    if (getUiSessionState().quiz?.selectedBankId !== selectedBankId.value) {
      patchUiSessionState({ quiz: { selectedBankId: selectedBankId.value } });
    }
    snapshotChain = saveSessionSnapshotChain(snapshotRefs(), snapshotChain);
  }

  function schedulePersistSnapshot(delayMs = 400): void {
    if (typeof window === "undefined") {
      persistSnapshot();
      return;
    }
    clearPendingSnapshotTimer();
    snapshotPersistTimer = window.setTimeout(() => {
      snapshotPersistTimer = undefined;
      persistSnapshot();
    }, delayMs);
  }

  function flushPendingSnapshot(): void {
    let dirty = false;
    if (keywordPersistTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(keywordPersistTimer);
      keywordPersistTimer = undefined;
      dirty = true;
    }
    if (snapshotPersistTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(snapshotPersistTimer);
      snapshotPersistTimer = undefined;
      dirty = true;
    }
    if (dirty) persistSnapshot();
  }
  const snapshotRefs = (): SnapshotRefs => ({
    detail, settings, questionById, queue, optionKeys, cursor, answers, fillAnswers, outcomes, roundSeed,
    shortSubmittedIds, examStartedAt, examSubmitted, wrongOnlyActive,
    filters: { selectedTypes, tagFilter, keyword, untouchedOnly, favoriteOnly, missingAnswerOnly, wrongFilter, sortBy },
    wrongDrill: {
      getSavedNormalRound: wrongDrill.getSavedNormalRound,
      setSavedNormalRound: wrongDrill.setSavedNormalRound,
      getTouchedIds: wrongDrill.getTouchedIds,
      setTouchedIds: wrongDrill.setTouchedIds
    },
    waterfallScrollTop
  });

  const examAndExport = createQuizExamAndExport({
    detail, progress, settings, questionById, queue, optionKeys, answers, fillAnswers, outcomes, shortSubmittedIds,
    isExam, examStartedAt, examSubmitted, examSubmitting, examElapsedSeconds, examAnsweredCount, examGradableCount,
    wrongOnlyActive, exportingNote, exportModalOpen, exportDocsBusy,
    hasShortSubmitted, refreshProgressOnly, persistSnapshot, notify
  });
  const {
    examLimitMinutes, examCountdown, setExamLimitMinutes, calcElapsedSeconds,
    submitExam, handleExportDocuments, exportMistakes
  } = examAndExport;

  let lastSnapshotKeyword = "";
  let keywordPersistTimer: number | undefined;
  watch(keyword, (val) => {
    if (val === lastSnapshotKeyword || !detail.value || typeof window === "undefined") return;
    lastSnapshotKeyword = val;
    if (keywordPersistTimer !== undefined) window.clearTimeout(keywordPersistTimer);
    keywordPersistTimer = window.setTimeout(() => { keywordPersistTimer = undefined; persistSnapshot(); }, 250);
  });

  async function restoreSnapshot(bankId: string): Promise<boolean> {
    try {
      const snap = await window.myvibe.getQuizSession(bankId); roundNotice.value = "";
      if (!snap || !applySessionSnapshot(snap, snapshotRefs())) return false;
      lastSnapshotKeyword = keyword.value;
      examElapsedSeconds.value = examSubmitted.value && examStartedAt.value && snap.updatedAt
        ? Math.max(0, Math.floor((Date.parse(snap.updatedAt) - Date.parse(examStartedAt.value)) / 1000))
        : calcElapsedSeconds();
      if (roundLimit.value > 0 && queue.value.length !== roundLimit.value) {
        const clean = !examSubmitted.value && !Object.keys(answers.value).length && !Object.keys(fillAnswers.value).length && !Object.keys(outcomes.value).length && !shortSubmittedIds.value.length;
        if (clean) return false;
        roundNotice.value = `旧轮次 ${queue.value.length} 题`;
      }
      if (!optionKeys.value || Object.keys(optionKeys.value).length === 0) rebuildCurrentOptionOrder(false);
      snapshotRestoreTick.value += 1;
      return true;
    } catch {
      return false;
    }
  }

  async function beginRound(wrongOnly = false, opts: { preserveState?: boolean; ignoreFilters?: boolean } = {}): Promise<void> {
    if (!detail.value) return;
    try {
      const bankId = detail.value.meta.id;
      const preserveState = Boolean(opts.preserveState) && !isExam.value;
      const types = opts.ignoreFilters ? [] : effectiveSelectedTypes.value.filter((t): t is QuizQuestionType => VALID_TYPES.has(t));
      const req: StartReq = {
        bankId, mode: settings.value.shuffleQuestions ? "random" : "ordered",
        limit: roundLimit.value > 0 ? roundLimit.value : undefined, wrongOnly,
        shuffleOptions: settings.value.shuffleOptions,
        ...(preserveState && roundSeed.value > 0 ? { seed: roundSeed.value } : {}),
        ...(types.length > 0 ? { types } : {}),
        ...(!opts.ignoreFilters && tagFilter.value ? { tags: [tagFilter.value] } : {}),
        ...(!opts.ignoreFilters && favoriteOnly.value ? { favoriteOnly: true } : {}),
        ...(!opts.ignoreFilters && untouchedOnly.value ? { untouchedOnly: true } : {}),
        ...(!opts.ignoreFilters && missingAnswerOnly.value ? { missingAnswerOnly: true } : {}),
        ...(!opts.ignoreFilters && wrongFilter.value ? { wrongStatus: wrongFilter.value } : {}),
        ...(!opts.ignoreFilters && sortBy.value ? { sortBy: sortBy.value } : {})
      };
      const round = await window.myvibe.startQuizRound(toIpcPlain(req));
      if (detail.value?.meta.id !== bankId) return;
      if (preserveState) {
        const merged = mergePreservedRoundState({
          bankId, nextQueue: round.questionIds, prevQueue: queue.value, prevCursor: cursor.value,
          nextOptionKeys: round.optionKeys, prevOptionKeys: optionKeys.value, prevAnswers: answers.value,
          prevFillAnswers: fillAnswers.value, prevOutcomes: outcomes.value, prevShortSubmittedIds: shortSubmittedIds.value,
          questionById: questionById.value, progressRecords: progress.value?.records ?? {}
        });
        queue.value = round.questionIds; optionKeys.value = merged.optionKeys; roundSeed.value = round.seed;
        cursor.value = merged.cursor; answers.value = merged.answers; fillAnswers.value = merged.fillAnswers;
        outcomes.value = merged.outcomes; shortSubmittedIds.value = merged.shortSubmittedIds;
        wrongOnlyActive.value = wrongOnly; roundNotice.value = "";
      } else {
        queue.value = round.questionIds; optionKeys.value = round.optionKeys; roundSeed.value = round.seed; cursor.value = 0;
        answers.value = {}; fillAnswers.value = {}; outcomes.value = {}; shortSubmittedIds.value = [];
        wrongOnlyActive.value = wrongOnly; roundNotice.value = "";
        examSubmitted.value = false; examStartedAt.value = isExam.value ? new Date().toISOString() : "";
        examElapsedSeconds.value = 0; examAndExport.resetOvertimeNotified(); waterfallScrollTop.value = 0;
        rebuildCurrentOptionOrder(false);
      }
      persistSnapshot();
      if (round.questionIds.length === 0) notify(wrongOnly ? "目前没有符合条件的错题" : "当前筛选条件下没有题目");
    } catch (err) {
      notify(`抽题失败：${errText(err)}`, true);
    }
  }

  function rebuildCurrentOptionOrder(save = true, prevShuffled?: Record<string, string[]>): void {
    const next: Record<string, string[]> = {};
    queue.value.forEach((id, idx) => {
      const q = questionById.value.get(id);
      if (!q) return;
      const keys = q.options.map((o) => o.key);
      const avoid = prevShuffled ? [keys, ...(prevShuffled[id] ? [prevShuffled[id]] : [])] : [];
      next[id] = settings.value.shuffleOptions ? reshuffleOptionKeys(keys, (roundSeed.value || 1) + idx * 7919, avoid) : keys;
    });
    optionKeys.value = next;
    if (save) persistSnapshot();
  }

  async function selectBank(bankId: string): Promise<void> {
    if (detail.value) flushPendingSnapshot();
    if (selectedBankId.value !== bankId) {
      wrongDrill.clearSaved();
      lastShuffledOptionKeys = {};
    }
    patchUiSessionState({ quiz: { selectedBankId: bankId } });
    await openBankById(bankId, { selectedBankId, detail, progress, settings, persistSettings, resetFilters: resetFilterRefs, restoreSnapshot, beginRound, notify });
  }

  async function reloadBanks(): Promise<void> {
    await loadBanksInto(loading, banks, notify);
  }

  async function refreshProgressOnly(bankId: string): Promise<void> {
    if (detail.value?.meta.id !== bankId) return;
    await refreshBankProgress(bankId, progress, banks);
  }

  async function removeBank(b: QuizBankSummary): Promise<void> {
    if (typeof window.confirm === "function" && !window.confirm(`确认删除题库「${b.name}」？`)) return;
    clearPendingSnapshotTimer();
    await removeBankById(b.id, { selectedBankId, detail, progress, settings, persistSettings, resetFilters: resetFilterRefs, restoreSnapshot, beginRound, notify }, reloadBanks);
    if (!detail.value) resetSessionState();
    patchUiSessionState({ quiz: { selectedBankId: selectedBankId.value } });
  }

  async function setAnswerMode(mode: AnswerModeValue): Promise<void> {
    const prev = answerMode.value;
    if (prev === mode) return;
    const involvesExam = prev === "exam" || mode === "exam";
    if (involvesExam && hasActiveRoundProgress() && typeof window.confirm === "function") {
      if (!window.confirm("切换模拟考试模式将重新抽题并清空当前作答，确认继续？")) return;
    }
    try {
      await persistSettings({ answerMode: mode } as SettingsPatch);
      // 刷题 ↔ 背题 保留当前轮次与作答进度，仅切入/切出模拟考试才重抽
      if (involvesExam) { wrongDrill.clearSaved(); await beginRound(false); }
      else persistSnapshot();
    } catch (err) {
      notify(`保存答题模式失败：${errText(err)}`, true);
    }
  }

  async function setViewMode(mode: "waterfall" | "single"): Promise<void> {
    viewMode.value = mode;
    try { await persistSettings({ viewMode: mode }); } catch (err) { notify(`保存显示方式失败：${errText(err)}`, true); }
  }

  function hasActiveRoundProgress(): boolean {
    return !examSubmitted.value && (
      Object.keys(answers.value).length > 0 || Object.keys(fillAnswers.value).length > 0 ||
      Object.keys(outcomes.value).length > 0 || shortSubmittedIds.value.length > 0
    );
  }

  async function saveRoundLimit(): Promise<void> {
    if (isExam.value && hasActiveRoundProgress() && typeof window.confirm === "function") {
      if (!window.confirm("模拟考试中修改题量将重新抽题并清空当前作答，确认继续？")) {
        roundLimit.value = settings.value.roundLimit;
        return;
      }
    }
    try { await persistSettings({ roundLimit: roundLimit.value }); } catch (err) { notify(`保存题量设置失败：${errText(err)}`, true); }
    await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value });
  }

  async function toggleTypeFilter(t: QuizQuestionType): Promise<void> {
    const base = effectiveSelectedTypes.value;
    selectedTypes.value = base.includes(t) ? base.filter((x) => x !== t) : [...base, t];
    await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value });
  }

  async function toggleUntouchedFilter(): Promise<void> { untouchedOnly.value = !untouchedOnly.value; await beginRound(false, { preserveState: !isExam.value }); }
  async function toggleFavoriteFilter(): Promise<void> { favoriteOnly.value = !favoriteOnly.value; await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value }); }
  async function toggleMissingFilter(): Promise<void> { missingAnswerOnly.value = !missingAnswerOnly.value; await beginRound(false, { preserveState: !isExam.value }); }
  async function setTagFilter(tag: string): Promise<void> { tagFilter.value = tag; await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value }); }
  async function setWrongFilter(val: WrongFilterValue): Promise<void> { wrongFilter.value = val; await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value }); }
  async function setSortBy(val: RoundSortValue): Promise<void> { sortBy.value = val; await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value }); }
  async function onShuffleOptionsChange(): Promise<void> {
    const enabled = settings.value.shuffleOptions;
    if (!enabled) lastShuffledOptionKeys = { ...optionKeys.value };
    await persistSettings({ shuffleOptions: enabled });
    if (enabled) {
      roundSeed.value = nextQuizShuffleSeed(roundSeed.value);
      rebuildCurrentOptionOrder(true, lastShuffledOptionKeys);
      lastShuffledOptionKeys = { ...optionKeys.value };
    } else {
      rebuildCurrentOptionOrder(true);
    }
  }
  async function onShuffleQuestionsChange(): Promise<void> { await persistSettings({ shuffleQuestions: settings.value.shuffleQuestions }); await beginRound(wrongOnlyActive.value, { preserveState: !isExam.value }); }

  function canSubmitFor(q: QuizQuestion): boolean {
    if (isReview.value || q.answer.length === 0 || outcomes.value[q.id] || (isExam.value && !examSubmitted.value)) return false;
    if (q.type === "fill") return isQuestionAnswered(q, answers.value, fillAnswers.value);
    return (answers.value[q.id] || []).length > 0;
  }

  function toggleOptionFor(q: QuizQuestion, key: string): void {
    if (q.answer.length === 0 || isReview.value || outcomes.value[q.id] || submittingIds.has(q.id) || examSubmitting.value) return;
    if (isExam.value && examSubmitted.value) return;
    const prev = answers.value[q.id] || [];
    const next = q.type === "multiple" ? (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]) : [key];
    answers.value = { ...answers.value, [q.id]: next };
    persistSnapshot();
    if (answerMode.value === "practice" && (q.type === "single" || q.type === "judge")) void submitAnswerFor(q);
  }

  function updateFill(qid: string, value: string): void {
    fillAnswers.value = { ...fillAnswers.value, [qid]: value };
    schedulePersistSnapshot();
  }

  function updateBlank(qid: string, blankIndex: number, value: string): void {
    const q = questionById.value.get(qid);
    if (!q) return;
    const slot = fillSlotKey(qid, blankIndex, fillBlankCount(q));
    fillAnswers.value = { ...fillAnswers.value, [slot]: value };
    schedulePersistSnapshot();
  }

  async function submitAnswerFor(q: QuizQuestion): Promise<void> {
    if (!detail.value || !canSubmitFor(q) || submittingIds.has(q.id)) return;
    const bankId = detail.value.meta.id;
    submittingIds.add(q.id);
    try {
      const response = q.type === "fill" ? fillPayloadFor(q, fillAnswers.value) : Array.from(answers.value[q.id] || []);
      const outcome = await window.myvibe.submitQuizAnswer(toIpcPlain({ bankId, questionId: q.id, response }));
      if (detail.value?.meta.id !== bankId) return;
      if (!outcome.pendingAnswer) {
        outcomes.value = { ...outcomes.value, [q.id]: outcome };
        wrongDrill.markTouched(q.id);
      }
      await refreshProgressOnly(bankId);
      persistSnapshot();
    } catch (err) {
      notify(`提交失败：${errText(err)}`, true);
    } finally {
      submittingIds.delete(q.id);
    }
  }

  function hasShortSubmitted(qid: string): boolean {
    return shortSubmittedIds.value.includes(qid);
  }

  async function submitShortAnswer(q: QuizQuestion): Promise<void> {
    if (!detail.value || q.answer.length === 0 || submittingIds.has(q.id)) return;
    if (isExam.value && examSubmitted.value) return;
    if (hasShortSubmitted(q.id)) return;
    const text = (fillAnswers.value[q.id] || "").trim();
    if (!text) return;
    const bankId = detail.value.meta.id;
    submittingIds.add(q.id);
    try {
      await window.myvibe.submitQuizShortAnswer(toIpcPlain({ bankId, questionId: q.id, response: text }));
      if (detail.value?.meta.id !== bankId) return;
      shortSubmittedIds.value = [...shortSubmittedIds.value, q.id];
      wrongDrill.markTouched(q.id);
      const nextOut = { ...outcomes.value };
      delete nextOut[q.id];
      outcomes.value = nextOut;
      await refreshProgressOnly(bankId);
      persistSnapshot();
    } catch (err) {
      notify(`提交失败：${errText(err)}`, true);
    } finally {
      submittingIds.delete(q.id);
    }
  }

  function redoShort(q: QuizQuestion): void {
    wrongDrill.markTouched(q.id);
    shortSubmittedIds.value = shortSubmittedIds.value.filter((id) => id !== q.id);
    const next = { ...outcomes.value };
    delete next[q.id];
    outcomes.value = next;
    persistSnapshot();
  }

  async function selfAssessShort(q: QuizQuestion, correct: boolean): Promise<void> {
    if (!detail.value || submittingIds.has(q.id)) return;
    if (isExam.value && !examSubmitted.value) return;
    submittingIds.add(q.id);
    try {
      const bankId = detail.value.meta.id;
      if (!hasShortSubmitted(q.id) && (fillAnswers.value[q.id] || "").trim()) {
        await window.myvibe.submitQuizShortAnswer(toIpcPlain({ bankId, questionId: q.id, response: (fillAnswers.value[q.id] || "").trim() }));
        shortSubmittedIds.value = [...shortSubmittedIds.value, q.id];
      }
      const outcome = await quizBridge().selfAssessQuizShort(toIpcPlain({ bankId, questionId: q.id, correct }));
      if (detail.value?.meta.id !== bankId) return;
      outcomes.value = { ...outcomes.value, [q.id]: outcome };
      wrongDrill.markTouched(q.id);
      await refreshProgressOnly(bankId);
      persistSnapshot();
    } catch (err) {
      notify(`自评失败：${errText(err)}`, true);
    } finally {
      submittingIds.delete(q.id);
    }
  }

  async function removeFromWrongBook(q: QuizQuestion): Promise<void> {
    if (!detail.value) return;
    if (isExam.value && !examSubmitted.value) {
      notify("模拟考试进行中，请先交卷后再移出错题");
      return;
    }
    const bankId = detail.value.meta.id;
    try {
      await quizBridge().clearQuizWrongBook(toIpcPlain({ bankId, questionId: q.id }));
      if (detail.value?.meta.id !== bankId) return;
      if (wrongOnlyActive.value) {
        const removedIndex = queue.value.indexOf(q.id);
        if (removedIndex >= 0) {
          const oldCursor = cursor.value;
          queue.value = queue.value.filter((id) => id !== q.id);
          const nextAnswers = { ...answers.value }; delete nextAnswers[q.id]; answers.value = nextAnswers;
          const nextFill = { ...fillAnswers.value }; delete nextFill[q.id]; fillAnswers.value = nextFill;
          const nextOutcomes = { ...outcomes.value }; delete nextOutcomes[q.id]; outcomes.value = nextOutcomes;
          const nextOptionKeys = { ...optionKeys.value }; delete nextOptionKeys[q.id]; optionKeys.value = nextOptionKeys;
          shortSubmittedIds.value = shortSubmittedIds.value.filter((id) => id !== q.id);
          const nextCursor = removedIndex < oldCursor ? oldCursor - 1 : oldCursor;
          cursor.value = queue.value.length > 0 ? Math.max(0, Math.min(nextCursor, queue.value.length)) : 0;
        }
        wrongDrill.markTouched(q.id);
        persistSnapshot();
      }
      await refreshProgressOnly(bankId);
      notify("已移出错题本");
    } catch (err) {
      notify(`移出错题失败：${errText(err)}`, true);
    }
  }

  async function clearAllWrongBook(): Promise<void> {
    if (!detail.value) return;
    const count = progress.value?.wrongQuestionIds.length ?? 0;
    if (count === 0) { notify("目前没有错题"); return; }
    const examDiscard = wrongOnlyActive.value && isExam.value && !examSubmitted.value && hasActiveRoundProgress();
    if (typeof window.confirm === "function") {
      const warn = examDiscard ? "模拟考试尚未交卷，清空错题将重新抽题并丢弃当前作答。" : "";
      if (!window.confirm(`${warn}确认清空本库全部 ${count} 道错题？（答题正确率与收藏会保留）`)) return;
    }
    const bankId = detail.value.meta.id;
    try {
      const res = await quizBridge().clearQuizWrongBook(toIpcPlain({ bankId }));
      if (detail.value?.meta.id !== bankId) return;
      await refreshProgressOnly(bankId);
      if (wrongOnlyActive.value) await redrawRound(false);
      notify(`已清空 ${res.cleared} 道错题`);
    } catch (err) {
      notify(`清空错题失败：${errText(err)}`, true);
    }
  }

  async function clearRecoveredWrong(): Promise<void> {
    if (!detail.value) return;
    const count = wrongStats.value.recovered;
    if (count === 0) { notify("没有已改对的错题"); return; }
    if (typeof window.confirm === "function" && !window.confirm(`移出已改对的 ${count} 道错题？（保留答题记录与正确率）`)) return;
    const bankId = detail.value.meta.id;
    try {
      const res = await quizBridge().clearQuizWrongBook(toIpcPlain({ bankId, recoveredOnly: true }));
      if (detail.value?.meta.id !== bankId) return;
      await refreshProgressOnly(bankId);
      if (wrongOnlyActive.value || wrongFilter.value === "recovered") await beginRound(wrongOnlyActive.value, { preserveState: false });
      notify(`已移出 ${res.cleared} 道已改对错题`);
    } catch (err) {
      notify(`操作失败：${errText(err)}`, true);
    }
  }

  async function toggleFavorite(q: QuizQuestion): Promise<void> {
    if (!detail.value) return;
    const bankId = detail.value.meta.id;
    try {
      await quizBridge().toggleQuizFavorite(toIpcPlain({ bankId, questionId: q.id, favorite: !isFavorite(q.id) }));
      await refreshProgressOnly(bankId);
    } catch (err) {
      notify(`收藏操作失败：${errText(err)}`, true);
    }
  }

  const { saveEditedQuestion, deleteQuestion, redoQuestion, renameBank, exportBankJson } = createQuizItemActions({
    banks, detail, queue, optionKeys, cursor, answers, fillAnswers, outcomes, shortSubmittedIds,
    savingEdit, editingQuestion, refreshProgressOnly, persistSnapshot,
    onQuestionMutated: (qid) => wrongDrill.markTouched(qid),
    notify
  });

  function clearImportFeedback(): void {
    importReceipt.value = null;
    importError.value = "";
  }

  async function handleImportRequest(req: ImportModalRequest): Promise<void> {
    await runImportAction(req, { importBusy, importReceipt, importError, selectedBankId, reloadBanks, openBank: selectBank, refreshProgressOnly, notify });
  }

  async function clearProgress(): Promise<void> {
    if (!detail.value) return;
    if (typeof window.confirm === "function" && !window.confirm("确认清除这个题库的作答进度？收藏会保留。")) return;
    clearPendingSnapshotTimer();
    wrongDrill.clearSaved();
    await window.myvibe.resetQuizProgress(toIpcPlain({ bankId: detail.value.meta.id }));
    await refreshProgressOnly(detail.value.meta.id);
    await beginRound(false);
  }

  function scrollCardIntoView(index: number): void {
    if (viewMode.value === "waterfall" && index >= 0 && index < queue.value.length && typeof document !== "undefined") {
      jumpScrollTick.value += 1;
    }
  }
  function stepQuestion(delta: 1 | -1): void {
    if (keyword.value.trim()) {
      const indices = matchedEntries.value.map((e) => e.i);
      if (indices.length === 0) return;
      cursor.value = stepMatchingIndex(indices, cursor.value, delta, queue.value.length);
    } else {
      cursor.value = delta > 0 ? Math.min(queue.value.length, cursor.value + 1) : Math.max(0, cursor.value - 1);
    }
    persistSnapshot();
    scrollCardIntoView(cursor.value);
  }
  const nextQuestion = () => stepQuestion(1);
  const prevQuestion = () => stepQuestion(-1);
  function jumpToQuestion(index: number): void {
    if (index < 0 || index >= queue.value.length) return;
    cursor.value = index;
    persistSnapshot();
    scrollCardIntoView(index);
  }
  function syncWaterfallView(index: number, scrollTop: number): void {
    if (viewMode.value !== "waterfall") return;
    const nextTop = Number.isFinite(scrollTop) ? Math.max(0, Math.round(scrollTop)) : 0;
    const nextCursor = index >= 0 && index < queue.value.length ? index : -1;
    if (nextTop === waterfallScrollTop.value && (nextCursor < 0 || nextCursor === cursor.value)) return;
    waterfallScrollTop.value = nextTop;
    if (nextCursor >= 0) cursor.value = nextCursor;
    schedulePersistSnapshot();
  }
  function jumpNextUnanswered(statusOf: (qid: string) => string): void {
    const nextIdx = findNextUnansweredIndex(queue.value, cursor.value, statusOf);
    if (nextIdx >= 0) jumpToQuestion(nextIdx);
    else notify("本轮没有待作答的题了");
  }
  async function clearAllFilters(): Promise<void> {
    resetFilterRefs();
    await beginRound(false);
  }

  useQuizKeyboard({
    modalOpen: importModalOpen, editingOpen: computed(() => Boolean(editingQuestion.value) || exportModalOpen.value), viewMode, currentQuestion, displayKeys: displayKeysFor,
    canSubmitShort: (q) => !hasShortSubmitted(q.id) && Boolean((fillAnswers.value[q.id] || "").trim()) && !(isExam.value && examSubmitted.value),
    canSubmitObjective: (q) => answerMode.value === "practice" && canSubmitFor(q),
    prevQuestion, nextQuestion,
    submitShort: (q) => void submitShortAnswer(q), submitObjective: (q) => void submitAnswerFor(q),
    chooseOption: (q, key) => toggleOptionFor(q, key),
    closeModals: () => { importModalOpen.value = false; exportModalOpen.value = false; editingQuestion.value = null; }
  });

  onDeactivated(() => {
    flushPendingSnapshot();
  });

  // 全局搜索跳转题库事件挂在常驻控制器上，避免侧边栏收起卸载后监听失效
  const onSelectQuizBankEvent = (event: Event): void => {
    const bankId = (event as CustomEvent<unknown>).detail;
    if (typeof bankId === "string" && bankId) void selectBank(bankId);
  };
  onMounted(() => window.addEventListener(SELECT_QUIZ_BANK_EVENT, onSelectQuizBankEvent));

  onBeforeUnmount(() => {
    window.removeEventListener(SELECT_QUIZ_BANK_EVENT, onSelectQuizBankEvent);
    flushPendingSnapshot();
  });

  async function init(): Promise<void> {
    try {
      settings.value = await window.myvibe.getQuizSettings();
      viewMode.value = settings.value.viewMode;
      roundLimit.value = settings.value.roundLimit;
    } catch { /* ignore */ }
    await reloadBanks();
    const savedBankId = getUiSessionState().quiz?.selectedBankId || settings.value.lastBankId;
    const preferred = banks.value.find((b) => b.id === savedBankId);
    if (preferred) await selectBank(preferred.id);
    else if (banks.value[0]) await selectBank(banks.value[0].id);
  }

  return {
    loading, banks, selectedBankId, detail, progress, settings, roundLimit, viewMode, waterfallScrollTop, jumpScrollTick, snapshotRestoreTick, sideCollapsed,
    queue, optionKeys, cursor, answers, fillAnswers, outcomes, shortSubmittedIds, examSubmitted,
    examSubmitting, examElapsedText, examLimitMinutes, examCountdown, examAnsweredCount, examGradableCount, exportingNote, savingEdit, wrongOnlyActive, roundNotice,
    tagFilter, keyword, untouchedOnly, favoriteOnly, missingAnswerOnly, wrongFilter, sortBy, missingAnswerCount, roundMissingCount, importModalOpen, exportModalOpen, exportDocsBusy, importBusy, importReceipt, importError, editingQuestion,
    answerMode, isExam, isReview, selectedTypes, selectedTypesSet, favoriteIds, wrongStats, questionById, roundQuestions, currentQuestion, visibleEntries,
    showSummary, roundAnsweredCount, roundCorrect, roundWrong, roundAccuracy, shortPendingAssess, availableTags, availableBaseTypes, effectiveSelectedTypes, answerSheetGroups, lastAnsweredText,
    init, reloadBanks, selectBank, removeBank, renameBank, beginRound, redrawRound, retryRoundWrong, setAnswerMode, setViewMode, saveRoundLimit, setExamLimitMinutes,
    toggleTypeFilter, toggleUntouchedFilter, toggleFavoriteFilter, toggleMissingFilter, setTagFilter, setWrongFilter, setSortBy, onShuffleOptionsChange, onShuffleQuestionsChange,
    displayKeysFor, isFavorite, isInWrongBook, wrongCountFor, wrongStatusFor, hasShortSubmitted, canSubmitFor, toggleOptionFor, updateFill, updateBlank,
    submitAnswerFor, submitShortAnswer, redoShort, redoQuestion, selfAssessShort, submitExam, toggleFavorite,
    removeFromWrongBook, clearAllWrongBook, clearRecoveredWrong,
    saveEditedQuestion, deleteQuestion, exportBankJson, handleExportDocuments, clearImportFeedback, handleImportRequest, exportMistakes, clearProgress,
    nextQuestion, prevQuestion, jumpToQuestion, jumpNextUnanswered, clearAllFilters, syncWaterfallView, flushPendingSnapshot
  };
}
