/**
 * 模拟考试计时/倒计时/交卷与文档/错题导出编排，供 useQuizController 组合复用。
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type ComputedRef, type Ref } from "vue";
import type {
  QuizAnswerOutcome, QuizBankDetail, QuizBankProgressSummary,
  QuizExportFormat, QuizExportVariant, QuizQuestion, QuizSettings
} from "@myvibe/core";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { quizBridge } from "./quizBridge.js";
import { errText, type NotifyFn } from "./quizBankActions.js";
import { collectMistakeItems } from "./quizIOActions.js";
import { saveMistakesToPitfallNote } from "./quizMistakeNote.js";
import { fillPayloadFor, formatElapsed } from "./quizRoundHelpers.js";

export const EXAM_LIMIT_OPTIONS = [0, 15, 30, 45, 60] as const;
export const EXAM_LIMIT_STORAGE_KEY = "myvibe:quiz:exam-limit-min";
export const SIDE_COLLAPSED_STORAGE_KEY = "myvibe:quiz:side-collapsed";
const EXAM_WARNING_SECONDS = 300;
const VALID_EXAM_LIMITS = new Set<number>(EXAM_LIMIT_OPTIONS);

export interface ExamCountdown {
  text: string;
  remainingSeconds: number;
  isWarning: boolean;
  isOvertime: boolean;
}

export function normalizeExamLimit(minutes: number): number {
  const n = Number(minutes);
  return VALID_EXAM_LIMITS.has(n) ? n : 0;
}

export function readExamLimitMinutes(): number {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return 0;
  try {
    return normalizeExamLimit(Number(window.localStorage.getItem(EXAM_LIMIT_STORAGE_KEY)));
  } catch {
    return 0;
  }
}

export function writeExamLimitMinutes(minutes: number): number {
  const normalized = normalizeExamLimit(minutes);
  if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
    try {
      window.localStorage.setItem(EXAM_LIMIT_STORAGE_KEY, String(normalized));
    } catch { /* ignore storage quota errors */ }
  }
  return normalized;
}

export function readSideCollapsed(): boolean {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return false;
  try {
    return window.localStorage.getItem(SIDE_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSideCollapsed(collapsed: boolean): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return;
  try {
    window.localStorage.setItem(SIDE_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch { /* ignore storage quota errors */ }
}

/** 模拟考试倒计时格式化（不限时返回已用时长；<=5 分钟预警；<=0 进入超时提示） */
export function formatExamCountdown(elapsedSeconds: number, limitMinutes: number): ExamCountdown {
  const elapsed = Number.isFinite(elapsedSeconds) ? Math.max(0, Math.floor(elapsedSeconds)) : 0;
  const limit = Number.isFinite(limitMinutes) ? Math.max(0, Math.floor(limitMinutes)) : 0;
  if (limit <= 0) {
    return { text: formatElapsed(elapsed), remainingSeconds: 0, isWarning: false, isOvertime: false };
  }
  const diff = limit * 60 - elapsed;
  if (diff > 0) {
    return {
      text: `剩 ${formatElapsed(diff)}`,
      remainingSeconds: diff,
      isWarning: diff <= EXAM_WARNING_SECONDS,
      isOvertime: false
    };
  }
  return {
    text: `超时 +${formatElapsed(-diff)}`,
    remainingSeconds: diff,
    isWarning: false,
    isOvertime: true
  };
}

export interface QuizExamAndExportCtx {
  detail: Ref<QuizBankDetail | null>;
  progress: Ref<QuizBankProgressSummary | null>;
  settings: Ref<QuizSettings>;
  questionById: ComputedRef<Map<string, QuizQuestion>>;
  queue: Ref<string[]>;
  optionKeys: Ref<Record<string, string[]>>;
  answers: Ref<Record<string, string[]>>;
  fillAnswers: Ref<Record<string, string>>;
  outcomes: Ref<Record<string, QuizAnswerOutcome>>;
  shortSubmittedIds: Ref<string[]>;
  isExam: ComputedRef<boolean>;
  examStartedAt: Ref<string>;
  examSubmitted: Ref<boolean>;
  examSubmitting: Ref<boolean>;
  examElapsedSeconds: Ref<number>;
  examAnsweredCount: ComputedRef<number>;
  examGradableCount: ComputedRef<number>;
  wrongOnlyActive: Ref<boolean>;
  exportingNote: Ref<boolean>;
  exportModalOpen: Ref<boolean>;
  exportDocsBusy: Ref<boolean>;
  hasShortSubmitted: (qid: string) => boolean;
  refreshProgressOnly: (bankId: string) => Promise<void>;
  persistSnapshot: () => void;
  notify: NotifyFn;
}

export function createQuizExamAndExport(ctx: QuizExamAndExportCtx) {
  const examLimitMinutes = ref<number>(readExamLimitMinutes());
  let overtimeNotified = false;
  let timerId: ReturnType<typeof setInterval> | null = null;

  const examCountdown = computed(() => formatExamCountdown(ctx.examElapsedSeconds.value, examLimitMinutes.value));

  function setExamLimitMinutes(min: number): void {
    examLimitMinutes.value = writeExamLimitMinutes(min);
  }

  function calcElapsedSeconds(): number {
    const start = Date.parse(ctx.examStartedAt.value);
    return Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0;
  }

  function resetOvertimeNotified(): void {
    overtimeNotified = false;
  }

  watch(
    [ctx.isExam, ctx.examSubmitted, examLimitMinutes, () => examCountdown.value.isOvertime],
    ([inExam, submitted, limit, isOvertime]) => {
      if (!inExam || submitted || limit <= 0 || !isOvertime) {
        overtimeNotified = false;
        return;
      }
      if (!overtimeNotified) {
        overtimeNotified = true;
        ctx.notify("考试时间已到，请检查后交卷");
      }
    }
  );

  const startExamTimer = () => {
    if (timerId !== null) return;
    if (ctx.isExam.value && !ctx.examSubmitted.value) ctx.examElapsedSeconds.value = calcElapsedSeconds();
    timerId = setInterval(() => {
      if (ctx.isExam.value && !ctx.examSubmitted.value) ctx.examElapsedSeconds.value = calcElapsedSeconds();
    }, 1000);
  };
  const stopExamTimer = () => {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };
  onMounted(startExamTimer);
  onActivated(startExamTimer);
  onDeactivated(stopExamTimer);
  onBeforeUnmount(stopExamTimer);

  async function submitExam(): Promise<void> {
    if (!ctx.detail.value || !ctx.isExam.value || ctx.examSubmitted.value || ctx.examSubmitting.value) return;
    const unanswered = ctx.examGradableCount.value - ctx.examAnsweredCount.value;
    if (unanswered > 0 && typeof window.confirm === "function" && !window.confirm(`还有 ${unanswered} 道可判分题未作答，确认交卷？`)) return;
    ctx.examSubmitting.value = true;
    const bankId = ctx.detail.value.meta.id;
    let missingCount = 0;
    try {
      const batch: Array<{ questionId: string; response: string | string[] }> = [];
      for (const id of ctx.queue.value) {
        if (ctx.detail.value?.meta.id !== bankId) return;
        if (ctx.outcomes.value[id]) continue;
        const q = ctx.questionById.value.get(id);
        if (!q || q.answer.length === 0) continue;
        if (q.type === "short") {
          const text = (ctx.fillAnswers.value[id] || "").trim();
          if (text && !ctx.hasShortSubmitted(id)) {
            await window.myvibe.submitQuizShortAnswer(toIpcPlain({ bankId, questionId: id, response: text }));
            if (ctx.detail.value?.meta.id !== bankId) return;
            ctx.shortSubmittedIds.value = [...ctx.shortSubmittedIds.value, id];
          }
          continue;
        }
        const response = q.type === "fill" ? fillPayloadFor(q, ctx.fillAnswers.value) : Array.from(ctx.answers.value[id] || []);
        batch.push({ questionId: id, response });
      }
      // 交卷批量判分：一次 IPC + 一次 progress.json 原子写入
      if (batch.length > 0) {
        const res = await window.myvibe.submitQuizExam(toIpcPlain({ bankId, items: batch }));
        if (ctx.detail.value?.meta.id !== bankId) return;
        missingCount = res.missing?.length ?? 0;
        const next = { ...ctx.outcomes.value };
        for (const [qid, outcome] of Object.entries(res.outcomes)) {
          if (!outcome.pendingAnswer) next[qid] = outcome;
        }
        ctx.outcomes.value = next;
      }
      await ctx.refreshProgressOnly(bankId);
      ctx.examElapsedSeconds.value = calcElapsedSeconds();
      ctx.examSubmitted.value = true;
      ctx.persistSnapshot();
      ctx.notify("交卷完成，已生成成绩单");
      if (missingCount > 0) {
        ctx.notify(`有 ${missingCount} 道题未在题库中找到，已跳过判分`);
      }
    } catch (err) {
      ctx.notify(`交卷失败：${errText(err)}`, true);
    } finally {
      ctx.examSubmitting.value = false;
    }
  }

  async function handleExportDocuments(req: {
    scope: "round" | "bank";
    formats: QuizExportFormat[];
    variants: QuizExportVariant[];
  }): Promise<void> {
    if (!ctx.detail.value || ctx.exportDocsBusy.value) return;
    ctx.exportDocsBusy.value = true;
    try {
      const useRound = req.scope === "round" && ctx.queue.value.length > 0;
      const parts: string[] = [];
      if (useRound) {
        if (ctx.wrongOnlyActive.value) parts.push("错题专练");
        parts.push(ctx.settings.value.shuffleQuestions ? "随机顺序" : "原序");
        if (ctx.settings.value.shuffleOptions) parts.push("选项乱序");
      } else {
        parts.push("完整题库原序");
      }
      const res = await quizBridge().exportQuizDocuments(
        toIpcPlain({
          bankId: ctx.detail.value.meta.id,
          formats: req.formats,
          variants: req.variants,
          ...(useRound ? { questionIds: [...ctx.queue.value], optionKeys: { ...ctx.optionKeys.value } } : {}),
          orderLabel: parts.join(" · ")
        })
      );
      if (res.canceled) return;
      ctx.exportModalOpen.value = false;
      const warnHint = res.warnings.length > 0 ? `（${res.warnings.length} 条提示）` : "";
      ctx.notify(`已导出 ${res.files.length} 个文件${warnHint}`);
    } catch (err) {
      ctx.notify(`导出失败：${errText(err)}`, true);
    } finally {
      ctx.exportDocsBusy.value = false;
    }
  }

  function mistakeItems(scopeIds?: string[]) {
    return collectMistakeItems({
      questions: ctx.detail.value?.questions ?? [],
      scopeIds,
      fallbackWrongIds: ctx.progress.value?.wrongQuestionIds ?? [],
      outcomes: ctx.outcomes.value,
      answers: ctx.answers.value,
      fillAnswers: ctx.fillAnswers.value,
      optionKeys: ctx.optionKeys.value
    });
  }

  async function exportMistakes(scope: "bank" | "round" = "bank"): Promise<void> {
    if (!ctx.detail.value || ctx.exportingNote.value) return;
    const scopeIds = scope === "round" ? ctx.queue.value : undefined;
    const items = mistakeItems(scopeIds).filter((it) => scope !== "round" || it.q);
    if (items.length === 0) {
      ctx.notify("没有可导出的错题");
      return;
    }
    ctx.exportingNote.value = true;
    try {
      const { noteId, count } = await saveMistakesToPitfallNote(ctx.detail.value.meta, items);
      ctx.notify(`已导出 ${count} 道错题到经验笔记：${noteId}`);
    } catch (err) {
      ctx.notify(`导出失败：${errText(err)}`, true);
    } finally {
      ctx.exportingNote.value = false;
    }
  }

  return {
    examLimitMinutes,
    examCountdown,
    setExamLimitMinutes,
    calcElapsedSeconds,
    resetOvertimeNotified,
    submitExam,
    handleExportDocuments,
    mistakeItems,
    exportMistakes
  };
}
