/**
 * 画像总览「写操作」组合式：把「调用 IPC → 同步草稿 → 刷新状态 / 提示」的重复流程收敛为 `applyOverviewAction`，
 * 并基于它提供候选采纳 / 移除、待提炼队列清理、规则置顶、忽略目录维护等动作，供 PersonaView 壳层装配。
 */
import type { PersonaOverview } from "@myvibe/core";
import type { Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";

export interface PersonaOverviewActionsDeps {
  overview: Ref<PersonaOverview | null>;
  notify: (msg: string, isError?: boolean) => void;
  /** 用最新总览覆盖本地状态、SWR 缓存与 Markdown 草稿 */
  syncDrafts: (ov: PersonaOverview) => void;
  refreshStatus: () => void;
  refreshAiSimPreview: () => Promise<void>;
  patchConfig: (patch: Record<string, unknown>, okMsg?: string) => Promise<void>;
}

export interface OverviewActionOptions {
  refreshStatus?: boolean;
  preview?: boolean;
  message?: string;
}

export function usePersonaOverviewActions(deps: PersonaOverviewActionsDeps) {
  const { overview, notify, syncDrafts, refreshStatus, refreshAiSimPreview, patchConfig } = deps;

  /** 执行一次返回新总览的画像写操作；失败时由 runWithErrorToast 统一提示并返回 null */
  async function applyOverviewAction(
    action: () => Promise<PersonaOverview | null | undefined>,
    opts: OverviewActionOptions = {}
  ): Promise<PersonaOverview | null> {
    const ov = await runWithErrorToast(notify, action);
    if (!ov) return null;
    syncDrafts(ov);
    if (opts.refreshStatus) refreshStatus();
    if (opts.preview) void refreshAiSimPreview();
    if (opts.message) notify(opts.message);
    return ov;
  }

  async function togglePinRule(itemId: string) {
    await applyOverviewAction(() => window.myvibe.togglePersonaRulePin(itemId), {
      refreshStatus: true,
      preview: true
    });
  }

  async function promoteCandidate(id: string) {
    await applyOverviewAction(() => window.myvibe.promotePersonaCandidate(id), {
      refreshStatus: true,
      message: "已固化为核心开发者画像并同步常驻注入"
    });
  }

  async function removeCandidate(id: string) {
    await applyOverviewAction(() => window.myvibe.deletePersonaCandidate(id), { message: "已移除该观察候选" });
  }

  async function removeInboxItem(id: string) {
    await applyOverviewAction(() => window.myvibe.deletePersonaInboxItem(id), { refreshStatus: true });
  }

  async function removeDialogueTurn(turnId: string) {
    await applyOverviewAction(() => window.myvibe.deletePersonaTurn(turnId), { refreshStatus: true });
  }

  async function clearInboxAll() {
    await applyOverviewAction(() => window.myvibe.clearPersonaInbox(), {
      refreshStatus: true,
      message: "已清空待提炼队列"
    });
  }

  async function addExcludedPath(dirPath: string) {
    const p = dirPath.trim();
    if (!p || !overview.value) return;
    const next = [...new Set([...overview.value.config.excludedWorkspaces, p])];
    await patchConfig({ excludedWorkspaces: next }, "已添加忽略目录");
  }

  async function pickExcludedDir() {
    const dir = await runWithErrorToast(notify, () =>
      window.myvibe.pickDirectory("选择要排除画像学习的目录")
    );
    if (dir) await addExcludedPath(dir);
  }

  async function removeExcludedPath(dir: string) {
    if (!overview.value) return;
    const next = overview.value.config.excludedWorkspaces.filter((d) => d !== dir);
    await patchConfig({ excludedWorkspaces: next }, "已取消忽略目录");
  }

  async function quickExcludeRepo(dirPath: string) {
    if (!overview.value) return;
    const next = [...new Set([...overview.value.config.excludedWorkspaces, dirPath])];
    await patchConfig({ excludedWorkspaces: next }, `已忽略项目：${dirPath}`);
  }

  return {
    applyOverviewAction,
    togglePinRule,
    promoteCandidate,
    removeCandidate,
    removeInboxItem,
    removeDialogueTurn,
    clearInboxAll,
    addExcludedPath,
    pickExcludedDir,
    removeExcludedPath,
    quickExcludeRepo
  };
}
