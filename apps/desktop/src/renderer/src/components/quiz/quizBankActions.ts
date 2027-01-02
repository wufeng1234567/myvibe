/**
 * 题库加载/切换/删除与导入回执的异步流程辅助（由 useQuizController 传入响应式引用）。
 */
import type { Ref } from "vue";
import type { QuizBankDetail, QuizBankProgressSummary, QuizBankSummary, QuizImportResult, QuizSettings } from "@myvibe/core";
import { quizBridge } from "./quizBridge.js";
import { executeImportRequest, type ImportModalRequest } from "./quizIOActions.js";

export type NotifyFn = (msg: string, isError?: boolean) => void;

export function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function loadBanksInto(loading: Ref<boolean>, banks: Ref<QuizBankSummary[]>, notify: NotifyFn): Promise<void> {
  loading.value = true;
  try {
    banks.value = await window.myvibe.listQuizBanks();
  } catch (err) {
    notify(`读取题库失败：${errText(err)}`, true);
  } finally {
    loading.value = false;
  }
}

export async function refreshBankProgress(bankId: string, progress: Ref<QuizBankProgressSummary | null>, banks: Ref<QuizBankSummary[]>): Promise<void> {
  progress.value = await window.myvibe.getQuizProgress(bankId);
  banks.value = await window.myvibe.listQuizBanks();
}

export interface OpenBankCtx {
  selectedBankId: Ref<string | null>;
  detail: Ref<QuizBankDetail | null>;
  progress: Ref<QuizBankProgressSummary | null>;
  settings: Ref<QuizSettings>;
  persistSettings: (patch: Partial<QuizSettings>) => Promise<void>;
  resetFilters?: () => void;
  restoreSnapshot: (bankId: string) => Promise<boolean>;
  beginRound: (wrongOnly?: boolean) => Promise<void>;
  notify: NotifyFn;
}

let openBankSeq = 0;

export async function openBankById(bankId: string, ctx: OpenBankCtx): Promise<void> {
  const seq = ++openBankSeq;
  const isStale = () => seq !== openBankSeq || ctx.selectedBankId.value !== bankId;
  ctx.selectedBankId.value = bankId;
  try {
    const bankDetail = await window.myvibe.getQuizBank(bankId);
    if (isStale()) return;
    ctx.detail.value = bankDetail;
    // 切换目标题库后立即清空上一库的筛选态，避免无快照新库继承旧筛选或界面闪烁
    ctx.resetFilters?.();

    const bankProgress = await window.myvibe.getQuizProgress(bankId);
    if (isStale()) return;
    ctx.progress.value = bankProgress;

    await ctx.persistSettings({ lastBankId: bankId });
    if (isStale()) return;

    const restored = await ctx.restoreSnapshot(bankId);
    if (isStale()) return;

    if (!restored) await ctx.beginRound(false);
  } catch (err) {
    if (isStale()) return;
    ctx.notify(`打开题库失败：${errText(err)}`, true);
  }
}

export async function removeBankById(bankId: string, ctx: OpenBankCtx, onBanksChanged: () => Promise<void>): Promise<void> {
  try {
    await window.myvibe.deleteQuizBank(bankId);
    if (ctx.selectedBankId.value === bankId) {
      ctx.selectedBankId.value = null;
      ctx.detail.value = null;
      ctx.progress.value = null;
    }
    await onBanksChanged();
    if (!ctx.selectedBankId.value && ctx.detail.value === null) {
      const next = await window.myvibe.listQuizBanks();
      if (next[0]) await openBankById(next[0].id, ctx);
    }
  } catch (err) {
    ctx.notify(`删除题库失败：${errText(err)}`, true);
  }
}

export interface ImportActionCtx {
  importBusy: Ref<boolean>;
  importReceipt: Ref<QuizImportResult | null>;
  importError: Ref<string>;
  selectedBankId: Ref<string | null>;
  reloadBanks: () => Promise<void>;
  openBank: (bankId: string) => Promise<void>;
  refreshProgressOnly: (bankId: string) => Promise<void>;
  notify: NotifyFn;
}

export async function runImportAction(req: ImportModalRequest, ctx: ImportActionCtx): Promise<void> {
  if (ctx.importBusy.value) return;
  ctx.importBusy.value = true;
  ctx.importError.value = "";
  try {
    const res = await executeImportRequest(req);
    ctx.importReceipt.value = res;
    await ctx.reloadBanks();
    if (req.kind === "append") {
      await ctx.refreshProgressOnly(req.bankId);
      if (ctx.selectedBankId.value === req.bankId) await ctx.openBank(req.bankId);
      ctx.notify(`已追加 ${res.imported} 题，保留原进度`);
    } else {
      if (res.bank?.id) await ctx.openBank(res.bank.id);
      ctx.notify(`导入完成：成功 ${res.imported} 题，丢弃 ${res.dropped} 题`);
    }
  } catch (err) {
    ctx.importError.value = errText(err);
    ctx.notify(`导入失败：${errText(err)}`, true);
  } finally {
    ctx.importBusy.value = false;
  }
}

export async function submitQuestionPatch(
  bankId: string,
  questionId: string,
  patch: { stem?: string; options?: unknown; answer?: unknown; explanation?: string; tags?: string[]; source?: string }
) {
  return quizBridge().updateQuizQuestion({ bankId, questionId, patch });
}

export function syncOptionKeysAfterEdit(prevKeys: string[] | undefined, nextKeys: string[]): string[] {
  if (!prevKeys || prevKeys.length === 0) return nextKeys;
  const nextSet = new Set(nextKeys);
  const kept = prevKeys.filter((k) => nextSet.has(k));
  const keptSet = new Set(kept);
  const added = nextKeys.filter((k) => !keptSet.has(k));
  return [...kept, ...added];
}

export async function deleteQuestionAction(bankId: string, questionId: string) {
  return quizBridge().deleteQuizQuestion({ bankId, questionId });
}

export async function exportBankJsonAction(bankId: string) {
  return quizBridge().exportQuizBank({ bankId, embedImages: true });
}

export async function renameBankAction(bankId: string, name: string) {
  return quizBridge().updateQuizBankMeta({ bankId, name });
}
