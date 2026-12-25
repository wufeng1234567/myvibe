/**
 * 「古法编程」(`practice`) 工作台核心状态控制器：
 * - 管理题库筛选/检索、会话状态持久化（uiSessionState）、单调序号防竞态加载与 600ms 防抖草稿落盘
 * - 管理倒计时器、KeepAlive 失活自动暂停/冲刷、沙箱判题调度、盲打重挑战状态机与快捷键绑定
 */
import { clampEditorFontSize } from "../../utils/editorFontSize.js";
import type {
  PracticeCategory, PracticeDifficulty, PracticeJudgeResult, PracticeProblemDetail,
  PracticeProblemListItem, PracticeProgressStatus, PracticeSettings, PracticeSourceType
} from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { runWithErrorToast, type NotifyFn } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { buildPracticeDiagnosticSummary, createAsyncSelectionRaceGuard, formatMmSs, pickNextUntriedId } from "./practiceAsyncGuard.js";

export type PracticeCategoryFilter = "all" | PracticeCategory;
export type PracticeDifficultyFilter = "all" | PracticeDifficulty;
export type PracticeSourceTypeFilter = "all" | PracticeSourceType;
export type PracticeStatusFilter = "all" | PracticeProgressStatus;
export type PracticeDetailTab = "prompt" | "solution" | "submissions";

export const PRACTICE_CATEGORY_LABELS: Record<PracticeCategory, string> = {
  ts_basics: "TS 基础", node_engineering: "Node 工程", algorithm: "算法"
};
export const PRACTICE_DIFFICULTY_LABELS: Record<PracticeDifficulty, string> = {
  easy: "简单", medium: "中等", hard: "困难"
};
export const PRACTICE_STATUS_LABELS: Record<PracticeProgressStatus, string> = {
  unsolved: "未做", solved: "已通过", solution_viewed: "待盲打", blind_mastered: "盲打通关"
};
export const PRACTICE_JUDGE_STATUS_LABELS: Record<PracticeJudgeResult["status"], string> = {
  passed: "全部通过", compile_error: "编译与规范拦截", wrong_answer: "答案不匹配",
  runtime_error: "运行异常", timeout: "运行超时"
};

export interface UsePracticeControllerOptions { notify: NotifyFn; onRefreshStatus?: () => void; }

export function usePracticeController(options: UsePracticeControllerOptions) {
  const { notify, onRefreshStatus } = options;
  const saved = getUiSessionState().practice;

  const selectedProblemId = ref<string | null>(saved?.selectedProblemId ?? null);
  const category = ref<PracticeCategoryFilter>(saved?.category ?? "all");
  const difficulty = ref<PracticeDifficultyFilter>(saved?.difficulty ?? "all");
  const sourceType = ref<PracticeSourceTypeFilter>(saved?.sourceType ?? "all");
  const statusFilter = ref<PracticeStatusFilter>(saved?.statusFilter ?? "all");
  const searchQuery = ref<string>(saved?.searchQuery ?? "");
  const detailTab = ref<PracticeDetailTab>(saved?.detailTab ?? "prompt");
  const timerDurationMin = ref<number>(saved?.timerDurationMin ?? 30);
  const listCollapsed = ref<boolean>(saved?.listCollapsed ?? false);
  const problemDrawerOpen = ref<boolean>(saved?.problemDrawerOpen ?? true);
  const problemDrawerMode = ref<"floating" | "docked">(saved?.problemDrawerMode ?? "floating");
  const editorFullscreen = ref<boolean>(saved?.editorFullscreen ?? false);
  const workspaceMode = ref<"guide" | "problems" | "scratchpad">(saved?.workspaceMode ?? "problems");
  const GUIDE_LESSON_STORAGE_KEY = "myvibe:practice:guide:lesson-id";
  const loadGuideLessonId = (): string => {
    try { return window.localStorage.getItem(GUIDE_LESSON_STORAGE_KEY) || "ts-01-basics"; } catch { return "ts-01-basics"; }
  };
  const activeGuideLessonId = ref<string>(loadGuideLessonId());
  const pendingScratchpadSnippet = ref<{ seq: number; code: string; strictTs: boolean; autoRun: boolean } | null>(null);
  let snippetSeq = 0;

  const problems = ref<PracticeProblemListItem[]>([]);
  const settings = ref<PracticeSettings | null>(null);
  const detail = ref<PracticeProblemDetail | null>(null);
  const listLoading = ref(false);
  const detailLoading = ref(false);

  const code = ref("");
  const judging = ref(false);
  const judgeResult = ref<PracticeJudgeResult | null>(null);
  const judgeModeTag = ref<"dryRun" | "submit">("dryRun");
  const judgeDrawerOpen = ref<boolean>(saved?.judgeDrawerOpen ?? false);
  const timerRunning = ref(false);
  const elapsedSeconds = ref(0);
  const exportingPitfall = ref(false);
  const lastExportedNoteId = ref<string | null>(null);
  const lastSubmissionId = ref<string | undefined>(undefined);

  let sessionSettled = false;
  let skipFirstActivation = true;
  const asyncGuard = createAsyncSelectionRaceGuard();
  let listSeq = 0;
  let judgeOutcomeEpoch = 0;
  let draftSaveTimer: number | undefined;
  let timerInterval: number | undefined;
  let dirtyDraft = false;
  let draftProblemId: string | null = null;
  let overtimeNotified = false;

  const filteredProblems = computed(() => {
    const q = searchQuery.value.trim().toLowerCase();
    return problems.value.filter((p) => {
      if (category.value !== "all" && p.category !== category.value) return false;
      if (difficulty.value !== "all" && p.difficulty !== difficulty.value) return false;
      if (sourceType.value !== "all" && p.sourceType !== sourceType.value) return false;
      if (statusFilter.value !== "all" && p.status !== statusFilter.value) return false;
      if (q && !`${p.id} ${p.title} ${p.summary} ${p.tags.join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  const isOvertime = computed(
    () => timerDurationMin.value > 0 && elapsedSeconds.value > timerDurationMin.value * 60
  );

  const formattedTimer = computed(() => {
    if (timerDurationMin.value <= 0) return formatMmSs(elapsedSeconds.value);
    const limitSec = timerDurationMin.value * 60;
    return elapsedSeconds.value > limitSec
      ? `+${formatMmSs(elapsedSeconds.value - limitSec)}`
      : formatMmSs(limitSec - elapsedSeconds.value);
  });

  function persistSession(): void {
    if (!sessionSettled) return;
    patchUiSessionState({
      practice: {
        selectedProblemId: selectedProblemId.value, category: category.value, difficulty: difficulty.value,
        sourceType: sourceType.value, statusFilter: statusFilter.value, searchQuery: searchQuery.value,
        detailTab: detailTab.value, timerDurationMin: timerDurationMin.value, listCollapsed: listCollapsed.value,
        problemDrawerOpen: problemDrawerOpen.value, problemDrawerMode: problemDrawerMode.value,
        editorFullscreen: editorFullscreen.value, judgeDrawerOpen: judgeDrawerOpen.value,
        workspaceMode: workspaceMode.value
      }
    });
  }

  watch(
    [selectedProblemId, category, difficulty, sourceType, statusFilter, searchQuery,
      detailTab, timerDurationMin, listCollapsed, problemDrawerOpen, problemDrawerMode,
      editorFullscreen, judgeDrawerOpen, workspaceMode],
    persistSession
  );

  function clearDraftTimer(): void {
    if (draftSaveTimer !== undefined) { window.clearTimeout(draftSaveTimer); draftSaveTimer = undefined; }
  }

  function clearTimerInterval(): void {
    if (timerInterval !== undefined) { window.clearInterval(timerInterval); timerInterval = undefined; }
  }

  function pauseTimer(): void { timerRunning.value = false; clearTimerInterval(); }

  function startTimer(): void {
    if (timerRunning.value) return;
    timerRunning.value = true;
    clearTimerInterval();
    timerInterval = window.setInterval(() => {
      elapsedSeconds.value += 1;
      if (timerDurationMin.value > 0 && !overtimeNotified && elapsedSeconds.value >= timerDurationMin.value * 60) {
        overtimeNotified = true;
        notify("倒计时结束，可继续编写或提交判题");
      }
    }, 1000);
  }

  function toggleTimer(): void { if (timerRunning.value) pauseTimer(); else startTimer(); }
  function resetTimer(): void {
    pauseTimer();
    elapsedSeconds.value = 0;
    overtimeNotified = false;
    const targetId = selectedProblemId.value;
    if (targetId && detail.value?.problem.id === targetId) {
      void window.myvibe.savePracticeDraft(targetId, code.value, 0).catch(() => {});
    }
  }
  function toggleProblemDrawerMode(): void {
    problemDrawerMode.value = problemDrawerMode.value === "floating" ? "docked" : "floating";
  }
  function setWorkspaceMode(mode: "guide" | "problems" | "scratchpad"): void {
    if (workspaceMode.value === mode) return;
    if (workspaceMode.value === "problems" && mode !== "problems") {
      pauseTimer();
      void flushDraftSave();
    }
    workspaceMode.value = mode;
  }
  function setActiveGuideLessonId(id: string): void {
    activeGuideLessonId.value = id;
    try { window.localStorage.setItem(GUIDE_LESSON_STORAGE_KEY, id); } catch { /* ignore */ }
  }
  function openGuideLesson(lessonId: string): void {
    setActiveGuideLessonId(lessonId);
    setWorkspaceMode("guide");
  }
  function trySnippetInScratchpad(snippet: { code: string; strictTs: boolean }): void {
    snippetSeq += 1;
    pendingScratchpadSnippet.value = { seq: snippetSeq, code: snippet.code, strictTs: snippet.strictTs, autoRun: true };
    setWorkspaceMode("scratchpad");
  }
  function clearPendingSnippet(seq: number): void {
    if (pendingScratchpadSnippet.value?.seq === seq) pendingScratchpadSnippet.value = null;
  }
  function openProblemFromGuide(problemId: string): void {
    setWorkspaceMode("problems");
    problemDrawerOpen.value = true;
    void selectProblem(problemId);
  }
  function setTimerDuration(min: number): void {
    const clean = Number.isFinite(min) ? Math.max(0, Math.min(180, Math.round(min))) : 30;
    timerDurationMin.value = clean;
    overtimeNotified = clean > 0 && elapsedSeconds.value >= clean * 60;
  }

  async function flushDraftSave(): Promise<void> {
    clearDraftTimer();
    if (!dirtyDraft || !draftProblemId) return;
    const targetId = draftProblemId;
    const draftText = code.value;
    const elapsed = elapsedSeconds.value;
    dirtyDraft = false;

    try {
      await window.myvibe.savePracticeDraft(targetId, draftText, elapsed);
      const starter = detail.value?.problem.id === targetId ? detail.value.problem.starterCode : undefined;
      if (starter !== undefined) {
        problems.value = problems.value.map((item) =>
          item.id === targetId ? { ...item, hasDraft: Boolean(draftText && draftText !== starter) } : item
        );
      }
    } catch {
      // 静默忽略切题/删除过程中的草稿持久化瞬态异常
    }
  }

  function scheduleDraftSave(targetId: string): void {
    dirtyDraft = true;
    draftProblemId = targetId;
    clearDraftTimer();
    draftSaveTimer = window.setTimeout(() => void flushDraftSave(), 600);
  }

  function updateCode(nextCode: string): void {
    if (detailLoading.value || judging.value) return;
    code.value = nextCode;
    if (!selectedProblemId.value) return;
    scheduleDraftSave(selectedProblemId.value);
  }

  function loadSubmissionCode(nextCode: string): void {
    if (detailLoading.value || judging.value || !detail.value) return;
    const targetId = selectedProblemId.value ?? detail.value.problem.id;
    code.value = nextCode;
    scheduleDraftSave(targetId);
    notify("已载入该次提交代码");
  }

  async function refreshProblemsList(): Promise<PracticeProblemListItem[] | undefined> {
    const seq = ++listSeq;
    const res = await runWithErrorToast(notify, () => window.myvibe.listPracticeProblems());
    if (seq !== listSeq) return undefined;
    if (res) problems.value = res;
    return res;
  }

  async function refreshActiveDetail(targetId: string, resetToStarter = false): Promise<void> {
    if (detailLoading.value || selectedProblemId.value !== targetId) return;
    const ticket = asyncGuard.beginRefresh();
    const refreshed = await runWithErrorToast(notify, () => window.myvibe.getPracticeDetail(targetId));
    if (!asyncGuard.canApplyRefresh(ticket) || selectedProblemId.value !== targetId || !refreshed) return;
    detail.value = refreshed;
    if (resetToStarter) code.value = refreshed.problem.starterCode;
  }

  function resetJudgeOutcomeState(): void {
    judgeOutcomeEpoch += 1;
    judgeResult.value = null; judgeDrawerOpen.value = false;
    lastExportedNoteId.value = null; lastSubmissionId.value = undefined;
  }

  function clearSelectionState(): void {
    pauseTimer(); resetJudgeOutcomeState();
    selectedProblemId.value = null; detail.value = null; code.value = "";
  }

  async function selectFirstAvailable(list: PracticeProblemListItem[], excludeId?: string): Promise<void> {
    const first =
      filteredProblems.value.find((p) => p.id !== excludeId) ?? list.find((p) => p.id !== excludeId);
    if (first) await selectProblem(first.id, { force: true, triedIds: excludeId ? new Set([excludeId]) : undefined });
    else clearSelectionState();
  }

  async function selectProblem(id: string, opts?: { force?: boolean; triedIds?: Set<string> }): Promise<boolean> {
    if (!opts?.force && !detailLoading.value && id === selectedProblemId.value && detail.value?.problem.id === id) {
      return true;
    }

    const seq = asyncGuard.beginSelect();
    detailLoading.value = true;
    let redirected = false;

    try {
      await flushDraftSave();
      if (!asyncGuard.isSelectActive(seq)) return false;

      const res = await runWithErrorToast(notify, () => window.myvibe.getPracticeDetail(id));
      if (!asyncGuard.isSelectActive(seq)) return false;
      if (res === undefined) return false;

      if (res === null) {
        if (draftProblemId === id) { clearDraftTimer(); dirtyDraft = false; draftProblemId = null; }
        const { nextId, triedIds } = pickNextUntriedId(
          id, [...filteredProblems.value, ...problems.value].map((p) => p.id), opts?.triedIds
        );
        if (nextId) {
          redirected = true;
          return await selectProblem(nextId, { force: true, triedIds });
        }
        clearSelectionState();
        patchUiSessionState({ practice: { selectedProblemId: null } });
        return false;
      }

      if (detail.value && res.problem.id !== detail.value.problem.id) { pauseTimer(); resetJudgeOutcomeState(); }

      selectedProblemId.value = res.problem.id;
      clearDraftTimer(); dirtyDraft = false; draftProblemId = res.problem.id;
      detail.value = res;
      code.value = res.progress.draftCode || res.problem.starterCode;
      elapsedSeconds.value = res.progress.lastElapsedSeconds || 0;
      overtimeNotified = timerDurationMin.value > 0 && elapsedSeconds.value >= timerDurationMin.value * 60;
      return true;
    } finally {
      detailLoading.value = asyncGuard.finishSelect(seq, redirected);
    }
  }

  async function loadInitial(): Promise<void> {
    listLoading.value = true;
    try {
      const [listRes, settingsRes] = await Promise.all([
        runWithErrorToast(notify, () => window.myvibe.listPracticeProblems()),
        runWithErrorToast(notify, () => window.myvibe.getPracticeSettings())
      ]);
      if (listRes) problems.value = listRes;
      if (settingsRes) {
        settings.value = settingsRes;
        if (saved?.timerDurationMin === undefined) timerDurationMin.value = settingsRes.defaultTimerMin;
      }

      const candidateId = selectedProblemId.value;
      if (candidateId && problems.value.some((p) => p.id === candidateId)) {
        await selectProblem(candidateId, { force: true });
      } else {
        await selectFirstAvailable(problems.value);
      }
    } finally {
      listLoading.value = false;
      sessionSettled = true;
      persistSession();
    }
  }

  async function refreshOnActivate(): Promise<void> {
    const [listRes, settingsRes] = await Promise.all([
      refreshProblemsList(),
      runWithErrorToast(notify, () => window.myvibe.getPracticeSettings())
    ]);
    if (settingsRes) settings.value = settingsRes;
    if (!listRes) return;
    if (!selectedProblemId.value || !listRes.some((p) => p.id === selectedProblemId.value)) {
      await selectFirstAvailable(listRes);
    }
  }

  async function runJudge(dryRun: boolean): Promise<void> {
    const targetProblemId = selectedProblemId.value;
    if (!targetProblemId || !detail.value || judging.value || detailLoading.value) return;
    const submittedCode = code.value;
    const elapsed = elapsedSeconds.value;
    const wasBlindActive = Boolean(detail.value.progress.blindRetryActive);

    judgeOutcomeEpoch += 1;
    judging.value = true;
    judgeModeTag.value = dryRun ? "dryRun" : "submit";
    lastExportedNoteId.value = null;
    lastSubmissionId.value = undefined;
    try {
      await flushDraftSave();
      if (detailLoading.value || selectedProblemId.value !== targetProblemId) return;
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.judgePractice(toIpcPlain({
          problemId: targetProblemId, code: submittedCode, dryRun, elapsedSeconds: elapsed,
          ...(settings.value ? { strictTypeCheck: settings.value.strictTypeCheck } : {})
        }))
      );
      if (!res) return;
      if (detailLoading.value || selectedProblemId.value !== targetProblemId) {
        if (!dryRun) { await refreshProblemsList(); onRefreshStatus?.(); }
        return;
      }

      if (!dryRun && code.value !== submittedCode) {
        try { await window.myvibe.savePracticeDraft(targetProblemId, code.value, elapsedSeconds.value); }
        catch { /* 忽略并发草稿回写瞬态异常 */ }
      }

      judgeResult.value = res.judgeResult;
      lastSubmissionId.value = res.submission?.id;
      judgeDrawerOpen.value = true;

      if (!dryRun) {
        await refreshActiveDetail(targetProblemId);
        await refreshProblemsList();
        onRefreshStatus?.();
        if (detailLoading.value || selectedProblemId.value !== targetProblemId) return;
        if (res.judgeResult.passed) {
          pauseTimer();
          notify(
            wasBlindActive && res.progress?.status === "blind_mastered"
              ? "盲打通关！已独立掌握本题"
              : "全部测试用例通过！"
          );
        } else {
          notify(res.judgeResult.status === "compile_error" ? "编译与规范校验未通过，请查看下方诊断" : "判题未通过，请查看下方用例详情", true);
        }
      } else if (res.judgeResult.passed) {
        notify("可见用例试跑通过（未计入正式提交）");
      }
    } finally {
      judging.value = false;
    }
  }

  async function runProgressMutation(
    fn: (id: string) => Promise<unknown>,
    opts: { resetDraftState?: boolean; resetCode?: boolean; afterSuccess?: () => void; message: string }
  ): Promise<void> {
    if (!selectedProblemId.value || judging.value || detailLoading.value) return;
    const targetId = selectedProblemId.value;
    if (opts.resetDraftState) {
      clearDraftTimer();
      dirtyDraft = false;
    }
    const prog = await runWithErrorToast(notify, () => fn(targetId));
    if (!prog || detailLoading.value || selectedProblemId.value !== targetId) return;

    await refreshActiveDetail(targetId, Boolean(opts.resetCode));
    if (detailLoading.value || selectedProblemId.value !== targetId) return;
    opts.afterSuccess?.();
    await refreshProblemsList();
    notify(opts.message);
  }

  function resetDraft(): Promise<void> {
    return runProgressMutation((id) => window.myvibe.resetPracticeDraft(id), {
      resetDraftState: true, resetCode: true,
      afterSuccess: () => { resetTimer(); resetJudgeOutcomeState(); },
      message: "已重置为初始代码模板"
    });
  }

  function unlockSolution(): Promise<void> {
    return runProgressMutation((id) => window.myvibe.markPracticeSolutionViewed(id), {
      message: "已解锁参考答案（已记录查看状态，须清空盲打通过方能通关）"
    });
  }

  function startBlindRetry(): Promise<void> {
    return runProgressMutation((id) => window.myvibe.startPracticeBlindRetry(id), {
      resetDraftState: true, resetCode: true,
      afterSuccess: () => { detailTab.value = "prompt"; resetJudgeOutcomeState(); resetTimer(); startTimer(); },
      message: "已清空代码，开始盲打挑战"
    });
  }

  async function exportPitfallNote(reflection?: string): Promise<string | null> {
    const targetProblemId = selectedProblemId.value;
    if (!targetProblemId || !detail.value || exportingPitfall.value) return null;
    const exportEpoch = judgeOutcomeEpoch;
    exportingPitfall.value = true;
    try {
      const jr = judgeResult.value;
      const diag = buildPracticeDiagnosticSummary(jr, jr ? (PRACTICE_JUDGE_STATUS_LABELS[jr.status] || jr.status) : "");
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.exportPracticePitfall(toIpcPlain({
          problemId: targetProblemId,
          ...(lastSubmissionId.value ? { submissionId: lastSubmissionId.value } : {}),
          ...(reflection?.trim() ? { reflection: reflection.trim() } : {}),
          failedCode: code.value,
          ...(diag ? { diagnosticSummary: diag } : {})
        }))
      );
      if (!res) return null;
      const noteId = res.id || `pitfalls/practice-${targetProblemId}`;
      if (selectedProblemId.value === targetProblemId && exportEpoch === judgeOutcomeEpoch) {
        lastExportedNoteId.value = noteId;
      }
      onRefreshStatus?.();
      notify("已写入错题本（经验笔记），可点击查看");
      return noteId;
    } finally {
      exportingPitfall.value = false;
    }
  }

  async function handleProblemsGenerated(problemIds: string[]): Promise<void> {
    await refreshProblemsList();
    if (problemIds[0]) {
      await selectProblem(problemIds[0], { force: true });
      detailTab.value = "prompt"; problemDrawerOpen.value = true;
    }
  }

  let fontSizeSaveSeq = 0;
  async function setEditorFontSize(nextSize: number): Promise<void> {
    const safeSize = clampEditorFontSize(nextSize, settings.value?.editorFontSize);
    if (settings.value?.editorFontSize === safeSize) return;
    const prev = settings.value;
    if (prev) settings.value = { ...prev, editorFontSize: safeSize };
    const seq = ++fontSizeSaveSeq;
    try {
      const saved = await window.myvibe.savePracticeSettings({ editorFontSize: safeSize });
      if (seq === fontSizeSaveSeq) settings.value = saved;
    } catch {
      if (seq === fontSizeSaveSeq && prev) settings.value = prev;
    }
  }
  function updatePracticeSettings(saved: PracticeSettings): void { settings.value = saved; }

  async function deleteCustomProblem(id: string): Promise<void> {
    const target = problems.value.find((p) => p.id === id);
    if (!target || target.sourceType !== "ai_generated") return;
    const curList = filteredProblems.value;
    const idx = curList.findIndex((p) => p.id === id);
    const adjacent = (idx >= 0 ? curList[idx + 1] ?? curList[idx - 1] : undefined) ?? problems.value.find((p) => p.id !== id);
    if (selectedProblemId.value === id) { clearDraftTimer(); dirtyDraft = false; pauseTimer(); }

    const res = await runWithErrorToast(notify, () => window.myvibe.deleteCustomPracticeProblem(id));
    if (!res?.deleted) return;
    problems.value = problems.value.filter((p) => p.id !== id);
    if (selectedProblemId.value === id) {
      if (adjacent) {
        detail.value = null; resetJudgeOutcomeState();
        await selectProblem(adjacent.id, { force: true });
      } else { clearSelectionState(); }
    }
    notify("已删除 AI 自定义题目");
  }

  function resetFilters(): void {
    category.value = "all"; difficulty.value = "all"; sourceType.value = "all";
    statusFilter.value = "all"; searchQuery.value = "";
  }

  function onPracticeKeyDown(e: KeyboardEvent): void {
    if (workspaceMode.value !== "problems") return;
    if (e.isComposing || Boolean(document.querySelector(".modal-mask, .mv-lightbox-backdrop"))) return;
    if (e.key === "Escape") {
      if (problemDrawerOpen.value && (problemDrawerMode.value === "floating" || window.innerWidth <= 1120)) {
        e.preventDefault();
        problemDrawerOpen.value = false;
        return;
      }
      if (editorFullscreen.value) {
        e.preventDefault();
        editorFullscreen.value = false;
        return;
      }
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat && e.key.toLowerCase() === "q") {
      e.preventDefault();
      problemDrawerOpen.value = !problemDrawerOpen.value;
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "Enter") {
      e.preventDefault();
      void runJudge(!e.shiftKey);
    }
  }

  useActiveDomListeners(() => {
    window.addEventListener("keydown", onPracticeKeyDown);
    return () => window.removeEventListener("keydown", onPracticeKeyDown);
  });

  onMounted(() => void loadInitial());
  onActivated(() => { if (skipFirstActivation) { skipFirstActivation = false; return; } void refreshOnActivate(); });
  onDeactivated(() => { pauseTimer(); void flushDraftSave(); });
  onBeforeUnmount(() => { clearTimerInterval(); clearDraftTimer(); void flushDraftSave(); });

  return {
    selectedProblemId, category, difficulty, sourceType, statusFilter, searchQuery,
    detailTab, timerDurationMin, listCollapsed, problemDrawerOpen, problemDrawerMode, editorFullscreen,
    workspaceMode, activeGuideLessonId, pendingScratchpadSnippet,
    problems, filteredProblems, settings, detail, listLoading, detailLoading, code, judging,
    judgeResult, judgeModeTag, judgeDrawerOpen, timerRunning, elapsedSeconds,
    isOvertime, formattedTimer, exportingPitfall, lastExportedNoteId,
    selectProblem, updateCode, loadSubmissionCode, refreshProblemsList, runJudge, resetDraft, unlockSolution,
    startBlindRetry, deleteCustomProblem, resetFilters, toggleTimer, resetTimer, setTimerDuration,
    toggleProblemDrawerMode, setWorkspaceMode, setActiveGuideLessonId, openGuideLesson,
    trySnippetInScratchpad, clearPendingSnippet, openProblemFromGuide,
    exportPitfallNote, handleProblemsGenerated, setEditorFontSize, updatePracticeSettings
  };
}
