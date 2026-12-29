/**
 * 「模拟面试」工作台状态控制器 Composable：
 * - 管理题库列表、当前会话、流式追问/评估进度、持久化模型与严格度设置、倒计时与复盘导出
 */
import type {
  GatewayModelInfo,
  InterviewCategory,
  InterviewDifficulty,
  InterviewMasteryStatus,
  InterviewQuestionDetail,
  InterviewQuestionListItem,
  InterviewSession,
  InterviewSettings,
  InterviewStreamProgress,
  InterviewStrictness
} from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { getCachedGatewayCatalog, warmGatewayCatalog } from "../../utils/workbenchSwrStore.js";
import { SELECT_INTERVIEW_QUESTION_EVENT } from "../common/globalSearchExtras.js";
import { buildInterviewTopicOptions, matchesInterviewTopic } from "./interviewTopicGroups.js";

const DIFFICULTY_ORDER: Record<InterviewDifficulty, number> = { easy: 0, medium: 1, hard: 2 };
const INTERVIEW_CATEGORY_VALUES: readonly InterviewCategory[] = [
  "engineering_boundary", "ai_engineering", "fullstack_core",
  "observability_security", "data_collection", "nestjs", "algo_handwrite", "system_design"
];
const INTERVIEW_DIFFICULTY_VALUES: readonly InterviewDifficulty[] = ["easy", "medium", "hard"];
const INTERVIEW_STATUS_VALUES: readonly InterviewMasteryStatus[] = ["unseen", "drilling", "needs_review", "mastered"];

function pickFilterValue<T extends string>(value: unknown, allowed: readonly T[]): T | "all" {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : "all";
}

function isFlashModelEntry(m: GatewayModelInfo): boolean {
  const hay = `${m.id} ${m.displayName}`.toLowerCase();
  if (/glm-5\.4|\b(pro|opus|ultra)\b/.test(hay) && !hay.includes("flash")) return false;
  return /flash|\blite\b|\bmini\b/.test(hay);
}

function isAbortError(err: unknown): boolean {
  if (err instanceof Error && err.name === "AbortError") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /AbortError|已取消当前生成/i.test(msg);
}

interface QuestionStreamState {
  requestId: string;
  kind: "reply" | "evaluate";
  phase: InterviewStreamProgress["phase"];
  content: string;
  reasoning: string;
  optimisticSession?: InterviewSession;
  prevSession?: InterviewSession | null;
  draftAnswer?: string;
}

export function useInterviewController(
  notify: (msg: string, isError?: boolean) => void,
  onJumpNote: (id: string) => void
) {
  const savedInterview = getUiSessionState().interview;
  const savedSelectedId = typeof savedInterview?.selectedId === "string" ? savedInterview.selectedId : "";
  const savedElapsed =
    typeof savedInterview?.inProgressElapsedSeconds === "number" && Number.isFinite(savedInterview.inProgressElapsedSeconds)
      ? Math.max(0, Math.round(savedInterview.inProgressElapsedSeconds))
      : 0;

  const questions = ref<InterviewQuestionListItem[]>([]);
  const listLoading = ref(false);
  const detailLoading = ref(false);
  const selectedId = ref(savedSelectedId);
  const detail = ref<InterviewQuestionDetail | null>(null);
  const activeSession = ref<InterviewSession | null>(null);

  const category = ref<InterviewCategory | "all">(pickFilterValue(savedInterview?.category, INTERVIEW_CATEGORY_VALUES));
  const difficulty = ref<InterviewDifficulty | "all">(pickFilterValue(savedInterview?.difficulty, INTERVIEW_DIFFICULTY_VALUES));
  const statusFilter = ref<InterviewMasteryStatus | "all">(pickFilterValue(savedInterview?.statusFilter, INTERVIEW_STATUS_VALUES));
  const selectedTags = ref<string[]>(Array.isArray(savedInterview?.selectedTags) ? [...savedInterview.selectedTags] : []);
  const query = ref(typeof savedInterview?.query === "string" ? savedInterview.query : "");
  const listCollapsed = ref(savedInterview?.listCollapsed === true);

  const settings = ref<InterviewSettings>({
    defaultModel: "",
    reasoningEffort: "",
    strictness: "pressure",
    timerMinutes: 3
  });
  const gatewayModels = ref<GatewayModelInfo[]>([]);

  function resolvePreferredFlashModelId(): string {
    const flashModels = gatewayModels.value.filter(isFlashModelEntry);
    const preferred = flashModels.find((m) => /deepseek/i.test(m.id)) ?? flashModels[0];
    return preferred?.id || gatewayModels.value[0]?.id || "";
  }

  function resolveModelReasoningLevels(modelId: string): string[] {
    const clean = modelId.trim();
    if (clean) {
      return gatewayModels.value.find((m) => m.id === clean)?.reasoningLevels ?? [];
    }
    const preferredId = resolvePreferredFlashModelId();
    if (preferredId) {
      return gatewayModels.value.find((m) => m.id === preferredId)?.reasoningLevels ?? [];
    }
    return ["low", "medium", "high"];
  }

  function pickConcreteEffort(levels: string[]): string {
    if (levels.length === 0) return "";
    if (levels.includes("high")) return "high";
    if (levels.includes("medium")) return "medium";
    return levels[0] || "";
  }

  const availableReasoningLevels = computed<string[]>(() =>
    resolveModelReasoningLevels(settings.value.defaultModel)
  );

  const draftAnswers = ref<Record<string, string>>({ ...(savedInterview?.draftAnswers ?? {}) });
  const draftAnswer = computed<string>({
    get: () => (selectedId.value ? (draftAnswers.value[selectedId.value] ?? "") : ""),
    set: (val) => {
      const id = selectedId.value;
      if (!id) return;
      const prev = draftAnswers.value[id] ?? "";
      if (prev === val) return;
      const next = { ...draftAnswers.value };
      if (val) next[id] = val;
      else delete next[id];
      draftAnswers.value = next;
    }
  });
  const exporting = ref(false);
  const generating = ref(false);
  const reportOpen = ref(savedInterview?.reportOpen === true);
  const generateModalOpen = ref(false);

  // 按题目 ID 隔离流式追问与评估状态，彻底杜绝切换会话时串流与跨题覆盖
  const questionStreams = ref<Record<string, QuestionStreamState>>({});
  const generateRequestId = ref("");
  const generatePhase = ref<InterviewStreamProgress["phase"] | "">("");

  const activeStream = computed(() =>
    selectedId.value ? (questionStreams.value[selectedId.value] ?? null) : null
  );
  const submitting = computed(() => activeStream.value?.kind === "reply");
  const evaluating = computed(() => activeStream.value?.kind === "evaluate");
  const streamKind = computed<InterviewStreamProgress["kind"] | "">(() =>
    generating.value ? "generate" : (activeStream.value?.kind ?? "")
  );
  const streamPhase = computed<InterviewStreamProgress["phase"] | "">(() =>
    generating.value ? generatePhase.value : (activeStream.value?.phase ?? "")
  );
  const streamContent = computed(() => activeStream.value?.content ?? "");
  const streamReasoning = computed(() => activeStream.value?.reasoning ?? "");

  const elapsedSeconds = ref(savedSelectedId ? savedElapsed : 0);
  const timerRunning = ref(false);
  let timerHandle: number | undefined;
  let resumeTimerOnActivate = false;
  let unsubscribeStream: (() => void) | null = null;
  let reqSeq = 0;
  const canceledRequestIds = new Set<string>();
  let pendingElapsedRestore: { id: string; seconds: number } | null =
    savedSelectedId && savedElapsed > 0 ? { id: savedSelectedId, seconds: savedElapsed } : null;
  let pendingReportRestoreId: string | null =
    savedInterview?.reportOpen === true && savedSelectedId ? savedSelectedId : null;

  function nextRequestId(prefix: string): string {
    reqSeq += 1;
    return `${prefix}_${Date.now().toString(36)}_${reqSeq}`;
  }

  const tagOptions = computed(() => buildInterviewTopicOptions(questions.value));
  const activeFilterCount = computed(
    () =>
      (category.value !== "all" ? 1 : 0) +
      (difficulty.value !== "all" ? 1 : 0) +
      (statusFilter.value !== "all" ? 1 : 0) +
      selectedTags.value.length
  );

  function toggleTag(tag: string): void {
    selectedTags.value = selectedTags.value.includes(tag)
      ? selectedTags.value.filter((t) => t !== tag)
      : [...selectedTags.value, tag];
  }

  function resetFilters(): void {
    category.value = "all";
    difficulty.value = "all";
    statusFilter.value = "all";
    selectedTags.value = [];
  }

  const filteredQuestions = computed(() => {
    const q = query.value.trim().toLowerCase();
    const activeTags = selectedTags.value;
    return questions.value
      .filter((item) => {
        if (category.value !== "all" && item.category !== category.value) return false;
        if (difficulty.value !== "all" && item.difficulty !== difficulty.value) return false;
        if (statusFilter.value !== "all" && item.status !== statusFilter.value) return false;
        if (activeTags.length > 0 && !activeTags.some((t) => matchesInterviewTopic(item.tags, t))) return false;
        if (q && !`${item.title} ${item.targetAbility} ${item.tags.join(" ")}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (DIFFICULTY_ORDER[a.difficulty] ?? 1) - (DIFFICULTY_ORDER[b.difficulty] ?? 1));
  });

  const isTimerTight = computed(() => elapsedSeconds.value >= (settings.value.timerMinutes || 3) * 60);

  function persistElapsedSeconds(): void {
    patchUiSessionState({ interview: { inProgressElapsedSeconds: elapsedSeconds.value } });
  }

  function startTimer(): void {
    if (timerRunning.value) return;
    resumeTimerOnActivate = false;
    timerRunning.value = true;
    timerHandle = window.setInterval(() => {
      elapsedSeconds.value += 1;
    }, 1000);
  }

  function stopTimer(persist = true): void {
    timerRunning.value = false;
    if (timerHandle !== undefined) {
      window.clearInterval(timerHandle);
      timerHandle = undefined;
    }
    if (persist) persistElapsedSeconds();
  }

  function resetTimer(): void {
    resumeTimerOnActivate = false;
    stopTimer(false);
    elapsedSeconds.value = 0;
    persistElapsedSeconds();
  }

  function persistInterviewCoreState(): void {
    patchUiSessionState({
      interview: {
        selectedId: selectedId.value || null,
        category: category.value,
        difficulty: difficulty.value,
        statusFilter: statusFilter.value,
        selectedTags: [...selectedTags.value],
        query: query.value,
        listCollapsed: listCollapsed.value,
        reportOpen: reportOpen.value
      }
    });
  }
  watch([selectedId, category, difficulty, statusFilter, selectedTags, query, listCollapsed, reportOpen], persistInterviewCoreState);
  watch(draftAnswers, () => patchUiSessionState({ interview: { draftAnswers: { ...draftAnswers.value } } }));

  async function loadModels(): Promise<void> {
    const cached = getCachedGatewayCatalog();
    if (cached?.ok) {
      gatewayModels.value = cached.models;
      return;
    }
    try {
      const cat = await warmGatewayCatalog();
      if (cat?.ok) gatewayModels.value = cat.models;
    } catch {
      // 网关未配置时静默忽略
    }
  }

  async function refreshList(preserveSelection = true): Promise<void> {
    listLoading.value = true;
    try {
      const items = await window.myvibe.listInterviewQuestions({});
      questions.value = items;
      const currentId = selectedId.value;
      if (preserveSelection && currentId && items.some((i) => i.id === currentId)) {
        if (!detail.value || detail.value.question.id !== currentId) await selectQuestion(currentId);
        return;
      }
      const firstTarget = filteredQuestions.value[0] ?? items[0];
      if (firstTarget) {
        await selectQuestion(firstTarget.id);
      } else {
        selectedId.value = "";
        detail.value = null;
        activeSession.value = null;
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      listLoading.value = false;
    }
  }

  async function selectQuestion(id: string): Promise<void> {
    selectedId.value = id;
    detailLoading.value = true;
    if (pendingReportRestoreId === id) pendingReportRestoreId = null;
    else reportOpen.value = false;
    const restoredElapsed = pendingElapsedRestore?.id === id ? pendingElapsedRestore.seconds : 0;
    pendingElapsedRestore = null;
    resetTimer();
    if (restoredElapsed > 0) {
      elapsedSeconds.value = restoredElapsed;
      persistElapsedSeconds();
    }
    const pending = questionStreams.value[id];
    activeSession.value = pending?.optimisticSession ?? null;
    try {
      const res = await window.myvibe.getInterviewDetail(id);
      // 防止快速连切题目时，先发出的慢请求覆盖当前选中的页面
      if (selectedId.value !== id) return;
      detail.value = res;
      const latestPending = questionStreams.value[id];
      if (latestPending?.optimisticSession) {
        activeSession.value = latestPending.optimisticSession;
      } else {
        const latest = res?.sessions[0] ?? null;
        activeSession.value = latest;
        if (latest?.evaluation) {
          elapsedSeconds.value = latest.elapsedSeconds;
          persistElapsedSeconds();
        } else if (restoredElapsed <= 0 && latest?.status === "in_progress") {
          elapsedSeconds.value = latest.elapsedSeconds || 0;
          persistElapsedSeconds();
        }
      }
      if (!activeSession.value?.evaluation) reportOpen.value = false;
    } catch (err) {
      if (selectedId.value === id) {
        notify(err instanceof Error ? err.message : String(err), true);
      }
    } finally {
      if (selectedId.value === id) {
        detailLoading.value = false;
      }
    }
  }

  function startFreshSession(): void {
    activeSession.value = null;
    reportOpen.value = false;
    draftAnswer.value = "";
    resetTimer();
    startTimer();
  }

  function selectSession(sessionId: string): void {
    if (submitting.value || evaluating.value) return;
    const target = detail.value?.sessions.find((s) => s.id === sessionId);
    if (!target) return;
    stopTimer(false);
    activeSession.value = target;
    elapsedSeconds.value = target.elapsedSeconds || 0;
    persistElapsedSeconds();
    if (!target.evaluation) reportOpen.value = false;
  }

  async function deleteSessionById(sessionId: string): Promise<void> {
    if (!sessionId || submitting.value || evaluating.value) return;
    const qId = detail.value?.question.id || selectedId.value;
    try {
      const res = await window.myvibe.deleteInterviewSession(sessionId);
      if (!res?.deleted) {
        notify("未找到可删除的历史会话", true);
        return;
      }
      await refreshList(true);
      if (qId && selectedId.value === qId) {
        const refreshed = await window.myvibe.getInterviewDetail(qId);
        if (selectedId.value === qId) {
          detail.value = refreshed;
          if (activeSession.value?.id === sessionId) {
            const fallback = refreshed?.sessions[0] ?? null;
            activeSession.value = fallback;
            stopTimer(false);
            elapsedSeconds.value = fallback?.elapsedSeconds || 0;
            persistElapsedSeconds();
            if (!fallback?.evaluation) reportOpen.value = false;
          }
        }
      }
      notify("已删除历史会话");
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    }
  }

  function cancelActiveStream(): void {
    const stream = activeStream.value;
    const qId = selectedId.value;
    if (!stream || !qId) return;
    const reqId = stream.requestId;
    canceledRequestIds.add(reqId);
    delete questionStreams.value[qId];
    if (stream.kind === "reply") {
      activeSession.value = stream.prevSession ?? null;
      if (!draftAnswer.value.trim() && stream.draftAnswer) draftAnswer.value = stream.draftAnswer;
    }
    void window.myvibe.cancelInterviewStream?.(reqId)?.catch(() => {});
    notify("已停止生成");
  }

  async function updateSettings(patch: Partial<InterviewSettings>): Promise<void> {
    const next = { ...settings.value, ...patch };
    settings.value = next;
    try {
      const saved = await window.myvibe.saveInterviewSettings(patch);
      // 合并本地补丁，避免旧主进程未重启时裁掉新增配置字段导致界面回弹
      settings.value = { ...next, ...saved, ...patch };
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    }
  }

  async function setStrictness(strictness: InterviewStrictness): Promise<void> {
    await updateSettings({ strictness });
  }

  async function setDefaultModel(defaultModel: string): Promise<void> {
    const targetLevels = resolveModelReasoningLevels(defaultModel);
    const currentEffort = (settings.value.reasoningEffort || "").trim();
    if (targetLevels.length === 0) {
      if (currentEffort) {
        await updateSettings({ defaultModel, reasoningEffort: "" });
        return;
      }
      await updateSettings({ defaultModel });
      return;
    }
    if (!currentEffort || !targetLevels.includes(currentEffort)) {
      await updateSettings({ defaultModel, reasoningEffort: pickConcreteEffort(targetLevels) });
      return;
    }
    await updateSettings({ defaultModel });
  }

  async function setReasoningEffort(reasoningEffort: string): Promise<void> {
    await updateSettings({ reasoningEffort });
  }

  async function submitAnswer(opts?: { answerOverride?: string; replaceLastTurn?: boolean }): Promise<void> {
    const answer = (opts?.answerOverride ?? draftAnswer.value).trim();
    const replaceLastTurn = opts?.replaceLastTurn === true;
    if (
      !answer ||
      !detail.value ||
      detailLoading.value ||
      detail.value.question.id !== selectedId.value ||
      submitting.value ||
      evaluating.value
    ) {
      return;
    }

    // 快照提交前的会话与题目 ID，供乐观更新回滚、隔离串流与失败恢复使用
    const prevSession = activeSession.value;
    const questionId = detail.value.question.id;
    const nowIso = new Date().toISOString();
    const reqId = nextRequestId("req");

    startTimer();
    persistElapsedSeconds();
    draftAnswer.value = "";
    const candidateTurn = {
      id: `opt_${Date.now()}`,
      role: "candidate" as const,
      content: answer,
      createdAt: nowIso
    };
    // 重生成时乐观裁掉末尾「候选人 + 面试官」两轮，与服务端替换语义保持一致
    const prevTurns = prevSession?.status === "in_progress" ? prevSession.turns : [];
    const canReplaceLast = replaceLastTurn && prevTurns.length >= 2 &&
      prevTurns[prevTurns.length - 1]?.role === "interviewer" && prevTurns[prevTurns.length - 2]?.role === "candidate";
    const optimisticSession: InterviewSession =
      !prevSession || prevSession.status !== "in_progress"
        ? {
            id: `opt_sess_${Date.now()}`,
            questionId,
            status: "in_progress",
            strictness: settings.value.strictness,
            turns: [
              {
                id: `opt_open_${Date.now()}`,
                role: "interviewer" as const,
                content: detail.value.question.prompt,
                createdAt: nowIso
              },
              candidateTurn
            ],
            startedAt: nowIso,
            updatedAt: nowIso,
            elapsedSeconds: elapsedSeconds.value
          }
        : {
            ...prevSession,
            turns: [...(canReplaceLast ? prevSession.turns.slice(0, -2) : prevSession.turns), candidateTurn],
            updatedAt: nowIso
          };

    activeSession.value = optimisticSession;
    questionStreams.value[questionId] = {
      requestId: reqId,
      kind: "reply",
      phase: "thinking",
      content: "",
      reasoning: "",
      optimisticSession,
      prevSession,
      ...(replaceLastTurn ? {} : { draftAnswer: answer })
    };

    // 会话 ID 必须基于快照，避免把乐观临时 ID 误传为后端 sessionId
    const existingId =
      prevSession && prevSession.status === "in_progress" ? prevSession.id : undefined;

    try {
      const res = await window.myvibe.submitInterviewTurn({
        questionId,
        sessionId: existingId,
        answer,
        strictness: settings.value.strictness,
        model: settings.value.defaultModel || undefined,
        reasoningEffort: settings.value.reasoningEffort || undefined,
        elapsedSeconds: elapsedSeconds.value,
        ...(replaceLastTurn ? { replaceLastTurn: true } : {}),
        requestId: reqId
      });
      if (canceledRequestIds.has(reqId)) return;
      await refreshList(true);
      if (selectedId.value === questionId) {
        activeSession.value = res.session;
        const refreshed = await window.myvibe.getInterviewDetail(questionId);
        if (selectedId.value === questionId && refreshed) detail.value = refreshed;
      }
    } catch (err) {
      const wasCanceled = canceledRequestIds.has(reqId) || isAbortError(err);
      // 仅当用户仍停留在原题且未恢复时回滚视图与输入框，避免误改其他题目的编辑区
      if (selectedId.value === questionId && activeSession.value === optimisticSession) {
        activeSession.value = prevSession;
        draftAnswer.value = "";
      }
      if (!wasCanceled) notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      canceledRequestIds.delete(reqId);
      if (questionStreams.value[questionId]?.requestId === reqId) {
        delete questionStreams.value[questionId];
      }
    }
  }

  async function regenerateLastReply(): Promise<void> {
    const session = activeSession.value;
    if (!session || session.status !== "in_progress" || submitting.value || evaluating.value) return;
    const turns = session.turns;
    const last = turns[turns.length - 1];
    const candidate = turns[turns.length - 2];
    if (!last || last.role !== "interviewer" || !candidate || candidate.role !== "candidate") return;
    // 交由服务端裁掉末尾旧问答后重新生成，避免本地后处理与持久化会话不一致
    await submitAnswer({ answerOverride: candidate.content, replaceLastTurn: true });
  }

  async function evaluateCurrentSession(): Promise<void> {
    if (!activeSession.value || evaluating.value || submitting.value) return;
    const targetSession = activeSession.value;
    const questionId = detail.value?.question.id || targetSession.questionId;
    const questionTitle = detail.value?.question.title || "";
    const reqId = nextRequestId("eval");

    stopTimer();
    questionStreams.value[questionId] = {
      requestId: reqId,
      kind: "evaluate",
      phase: "thinking",
      content: "",
      reasoning: ""
    };

    try {
      const res = await window.myvibe.evaluateInterviewSession({
        sessionId: targetSession.id,
        model: settings.value.defaultModel || undefined,
        reasoningEffort: settings.value.reasoningEffort || undefined,
        elapsedSeconds: elapsedSeconds.value,
        requestId: reqId
      });
      if (canceledRequestIds.has(reqId)) return;
      await refreshList(true);
      if (selectedId.value === questionId) {
        activeSession.value = res.session;
        reportOpen.value = true;
        const refreshed = await window.myvibe.getInterviewDetail(questionId);
        if (selectedId.value === questionId && refreshed) detail.value = refreshed;
        notify(`评估完成：${res.evaluation.overallScore} 分`);
      } else {
        notify(`「${questionTitle || "上一题"}」评估完成：${res.evaluation.overallScore} 分`);
      }
    } catch (err) {
      const wasCanceled = canceledRequestIds.has(reqId) || isAbortError(err);
      if (!wasCanceled) notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      canceledRequestIds.delete(reqId);
      if (questionStreams.value[questionId]?.requestId === reqId) {
        delete questionStreams.value[questionId];
      }
    }
  }

  async function handleGenerateQuestion(payload: {
    topic: string;
    category: InterviewCategory;
    difficulty: InterviewDifficulty;
  }): Promise<void> {
    if (generating.value) return;
    generating.value = true;
    const reqId = nextRequestId("gen");
    generateRequestId.value = reqId;
    generatePhase.value = "thinking";

    try {
      const res = await window.myvibe.generateInterviewQuestion({
        ...payload,
        model: settings.value.defaultModel || undefined,
        reasoningEffort: settings.value.reasoningEffort || undefined,
        requestId: reqId
      });
      generateModalOpen.value = false;
      await refreshList(true);
      await selectQuestion(res.question.id);
      notify(`已生成新题：${res.question.title}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      generating.value = false;
      if (generateRequestId.value === reqId) {
        generateRequestId.value = "";
        generatePhase.value = "";
      }
    }
  }

  async function deleteCustomQuestion(id: string): Promise<void> {
    const target = questions.value.find((q) => q.id === id);
    if (!target || target.sourceType !== "ai_generated") return;
    const curList = filteredQuestions.value;
    const idx = curList.findIndex((q) => q.id === id);
    const adjacent =
      (idx >= 0 ? (curList[idx + 1] ?? curList[idx - 1]) : undefined) ??
      questions.value.find((q) => q.id !== id);

    try {
      const res = await window.myvibe.deleteCustomInterviewQuestion(id);
      if (!res?.deleted) {
        notify("未找到可删除的自定义题目", true);
        return;
      }
      questions.value = questions.value.filter((q) => q.id !== id);
      if (questionStreams.value[id]) {
        const activeReqId = questionStreams.value[id].requestId;
        delete questionStreams.value[id];
        void window.myvibe.cancelInterviewStream?.(activeReqId).catch(() => {});
      }
      if (selectedId.value === id) {
        stopTimer();
        draftAnswer.value = "";
        reportOpen.value = false;
        if (adjacent) {
          await selectQuestion(adjacent.id);
        } else {
          selectedId.value = "";
          detail.value = null;
          activeSession.value = null;
          resetTimer();
        }
      }
      notify(`已删除题目：${target.title}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    }
  }

  async function exportCurrentPitfall(): Promise<void> {
    if (!activeSession.value || exporting.value) return;
    exporting.value = true;
    try {
      const saved = await window.myvibe.exportInterviewPitfall({
        sessionId: activeSession.value.id
      });
      notify(`已沉淀到踩坑笔记：${saved.title || saved.id || "复盘笔记"}`);
      if (saved.id) onJumpNote(saved.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true);
    } finally {
      exporting.value = false;
    }
  }

  const onSelectInterviewQuestion = (event: Event): void => {
    const id = (event as CustomEvent<unknown>).detail;
    if (typeof id === "string" && id) void selectQuestion(id);
  };

  onMounted(async () => {
    window.addEventListener(SELECT_INTERVIEW_QUESTION_EVENT, onSelectInterviewQuestion);
    unsubscribeStream = window.myvibe.onInterviewStreamProgress((progress) => {
      if (!progress.requestId) return;
      if (progress.kind === "generate") {
        if (progress.requestId !== generateRequestId.value) return;
        generatePhase.value = progress.phase;
        return;
      }
      for (const entry of Object.values(questionStreams.value)) {
        if (entry.requestId !== progress.requestId) continue;
        entry.phase = progress.phase;
        if (progress.partialContent) entry.content = progress.partialContent;
        if (progress.reasoningContent) entry.reasoning = progress.reasoningContent;
        break;
      }
    });
    try {
      const loaded = await window.myvibe.getInterviewSettings();
      settings.value = {
        ...settings.value,
        ...loaded,
        reasoningEffort: loaded.reasoningEffort ?? ""
      };
    } catch {
      // 使用默认设置
    }
    await Promise.all([refreshList(true), loadModels()]);
    // 首次进入或旧配置为空时，立即落盘具体的默认模型与思考强度（所选即所得，不显示虚无“默认”）
    if (gatewayModels.value.length > 0) {
      const patch: Partial<InterviewSettings> = {};
      const currentModel = settings.value.defaultModel.trim();
      const modelValid = Boolean(currentModel && gatewayModels.value.some((m) => m.id === currentModel));
      const effectiveModel = modelValid ? currentModel : resolvePreferredFlashModelId();
      if (effectiveModel && effectiveModel !== currentModel) {
        patch.defaultModel = effectiveModel;
      }
      const levels = resolveModelReasoningLevels(effectiveModel);
      const currentEffort = (settings.value.reasoningEffort || "").trim();
      if (levels.length > 0 && (!currentEffort || !levels.includes(currentEffort))) {
        patch.reasoningEffort = pickConcreteEffort(levels);
      } else if (levels.length === 0 && currentEffort) {
        patch.reasoningEffort = "";
      }
      if (Object.keys(patch).length > 0) {
        await updateSettings(patch);
      }
    }
  });

  onActivated(() => {
    if (resumeTimerOnActivate) {
      resumeTimerOnActivate = false;
      startTimer();
    }
  });

  onDeactivated(() => {
    resumeTimerOnActivate = timerRunning.value;
    stopTimer(true);
  });

  onBeforeUnmount(() => {
    resumeTimerOnActivate = false;
    stopTimer(true);
    window.removeEventListener(SELECT_INTERVIEW_QUESTION_EVENT, onSelectInterviewQuestion);
    unsubscribeStream?.();
  });

  return {
    questions, filteredQuestions, listLoading, detailLoading, selectedId, detail, activeSession, category, difficulty, statusFilter, selectedTags, tagOptions, activeFilterCount, query,
    toggleTag, resetFilters, listCollapsed, settings, gatewayModels, availableReasoningLevels, draftAnswer, submitting, evaluating, exporting, generating, reportOpen, generateModalOpen,
    streamContent, streamReasoning, streamPhase, streamKind, elapsedSeconds, timerRunning, isTimerTight, selectQuestion, selectSession, deleteSessionById, cancelActiveStream, startFreshSession,
    setStrictness, setDefaultModel, setReasoningEffort, submitAnswer, regenerateLastReply, evaluateCurrentSession, handleGenerateQuestion, deleteCustomQuestion, exportCurrentPitfall
  };
}
