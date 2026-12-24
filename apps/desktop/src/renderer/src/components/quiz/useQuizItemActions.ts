/**
 * 刷题单题/题库管理动作（从 useQuizController 拆出，保持主控制器精简）：
 * 编辑题目（同步 optionKeys 并清旧判分）、删除题目、单题重做、题库重命名、导出 JSON 分享。
 */
import type { Ref } from "vue";
import type { QuizAnswerOutcome, QuizBankDetail, QuizBankSummary, QuizQuestion } from "@myvibe/core";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import {
  deleteQuestionAction,
  errText,
  exportBankJsonAction,
  renameBankAction,
  submitQuestionPatch,
  syncOptionKeysAfterEdit,
  type NotifyFn
} from "./quizBankActions.js";
import { downloadQuizJson } from "./quizTemplates.js";

export interface QuizItemActionsCtx {
  banks: Ref<QuizBankSummary[]>;
  detail: Ref<QuizBankDetail | null>;
  queue: Ref<string[]>;
  optionKeys: Ref<Record<string, string[]>>;
  cursor: Ref<number>;
  answers: Ref<Record<string, string[]>>;
  fillAnswers: Ref<Record<string, string>>;
  outcomes: Ref<Record<string, QuizAnswerOutcome>>;
  shortSubmittedIds: Ref<string[]>;
  savingEdit: Ref<boolean>;
  editingQuestion: Ref<QuizQuestion | null>;
  refreshProgressOnly: (bankId: string) => Promise<void>;
  persistSnapshot: () => void;
  onQuestionMutated?: (questionId: string) => void;
  notify: NotifyFn;
}

function clearQuestionEntries(ctx: QuizItemActionsCtx, qid: string): void {
  const nextAns = { ...ctx.answers.value }; delete nextAns[qid]; ctx.answers.value = nextAns;
  const nextOut = { ...ctx.outcomes.value }; delete nextOut[qid]; ctx.outcomes.value = nextOut;
  const nextFill: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.fillAnswers.value)) {
    if (k !== qid && !k.startsWith(`${qid}#`)) nextFill[k] = v;
  }
  ctx.fillAnswers.value = nextFill;
}

export function createQuizItemActions(ctx: QuizItemActionsCtx) {
  async function saveEditedQuestion(patch: Record<string, unknown>): Promise<void> {
    if (!ctx.detail.value || !ctx.editingQuestion.value || ctx.savingEdit.value) return;
    ctx.savingEdit.value = true;
    const bankId = ctx.detail.value.meta.id;
    try {
      const updated = await submitQuestionPatch(bankId, ctx.editingQuestion.value.id, patch);
      if (ctx.detail.value?.meta.id !== bankId) return;
      ctx.detail.value = {
        ...ctx.detail.value,
        questions: ctx.detail.value.questions.map((q) => (q.id === updated.id ? updated : q))
      };
      const syncedKeys = syncOptionKeysAfterEdit(
        ctx.optionKeys.value[updated.id],
        updated.options.map((o) => o.key)
      );
      ctx.optionKeys.value = { ...ctx.optionKeys.value, [updated.id]: syncedKeys };
      // 修正题干/选项/答案后清掉本轮旧判分结果，便于立刻重判
      if (ctx.outcomes.value[updated.id]) {
        const nextOut = { ...ctx.outcomes.value };
        delete nextOut[updated.id];
        ctx.outcomes.value = nextOut;
      }
      ctx.editingQuestion.value = null;
      ctx.persistSnapshot();
      ctx.notify("题目已更新，可重新作答判分");
    } catch (err) {
      ctx.notify(`保存题目失败：${errText(err)}`, true);
    } finally {
      ctx.savingEdit.value = false;
    }
  }

  async function deleteQuestion(q: QuizQuestion): Promise<void> {
    if (!ctx.detail.value || ctx.savingEdit.value) return;
    if (typeof window.confirm === "function" && !window.confirm("确认从题库永久删除这道题？")) return;
    ctx.savingEdit.value = true;
    const bankId = ctx.detail.value.meta.id;
    try {
      const res = await deleteQuestionAction(bankId, q.id);
      if (ctx.detail.value?.meta.id !== bankId) return;
      ctx.detail.value = {
        ...ctx.detail.value,
        meta: { ...ctx.detail.value.meta, questionCount: res.questionCount },
        questions: ctx.detail.value.questions.filter((item) => item.id !== q.id)
      };
      ctx.queue.value = ctx.queue.value.filter((id) => id !== q.id);
      ctx.shortSubmittedIds.value = ctx.shortSubmittedIds.value.filter((id) => id !== q.id);
      clearQuestionEntries(ctx, q.id);
      const nextOpt = { ...ctx.optionKeys.value }; delete nextOpt[q.id]; ctx.optionKeys.value = nextOpt;
      ctx.cursor.value = ctx.queue.value.length > 0 ? Math.min(ctx.cursor.value, ctx.queue.value.length - 1) : 0;
      ctx.editingQuestion.value = null;
      await ctx.refreshProgressOnly(bankId);
      ctx.persistSnapshot();
      ctx.notify("题目已删除");
    } catch (err) {
      ctx.notify(`删除题目失败：${errText(err)}`, true);
    } finally {
      ctx.savingEdit.value = false;
    }
  }

  async function redoQuestion(q: QuizQuestion): Promise<void> {
    if (!ctx.detail.value) return;
    const bankId = ctx.detail.value.meta.id;
    try {
      await window.myvibe.resetQuizProgress(toIpcPlain({ bankId, questionId: q.id }));
      if (ctx.detail.value?.meta.id !== bankId) return;
      clearQuestionEntries(ctx, q.id);
      ctx.shortSubmittedIds.value = ctx.shortSubmittedIds.value.filter((id) => id !== q.id);
      ctx.onQuestionMutated?.(q.id);
      await ctx.refreshProgressOnly(bankId);
      ctx.persistSnapshot();
    } catch (err) {
      ctx.notify(`重做失败：${errText(err)}`, true);
    }
  }

  async function renameBank(bankId: string, nextName: string): Promise<void> {
    const name = nextName.trim();
    if (!name) return;
    try {
      const updated = await renameBankAction(bankId, name);
      ctx.banks.value = ctx.banks.value.map((b) => (b.id === bankId ? { ...b, name: updated.name, updatedAt: updated.updatedAt } : b));
      if (ctx.detail.value?.meta.id === bankId) {
        ctx.detail.value = { ...ctx.detail.value, meta: updated };
      }
      ctx.notify(`已重命名为「${updated.name}」`);
    } catch (err) {
      ctx.notify(`重命名失败：${errText(err)}`, true);
    }
  }

  async function exportBankJson(): Promise<void> {
    if (!ctx.detail.value) return;
    try {
      const res = await exportBankJsonAction(ctx.detail.value.meta.id);
      downloadQuizJson(res.filename, res.data);
      const imgHint = res.imageCount > 0 ? `（含 ${res.imageCount} 张内嵌图片）` : "";
      const warnHint = res.warnings.length > 0 ? `，跳过 ${res.warnings.length} 张异常图片` : "";
      ctx.notify(`已导出 ${res.filename}${imgHint}${warnHint}`);
    } catch (err) {
      ctx.notify(`导出题库失败：${errText(err)}`, true);
    }
  }

  return { saveEditedQuestion, deleteQuestion, redoQuestion, renameBank, exportBankJson };
}
