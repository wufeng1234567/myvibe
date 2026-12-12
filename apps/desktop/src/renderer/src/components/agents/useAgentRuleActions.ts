/**
 * Agent 规则编辑、画像热同步、Diff 预览、历史恢复与剪贴板操作 Composable：
 * - 统一处理全局规则与项目规则的保存、同步切换、历史回滚和双栏 Diff 对比
 * - 自动清理路径/全文复制提示定时器
 */
import type {
  AgentGlobalRuleEntry,
  AgentRuleBackupEntry,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey
} from "@myvibe/core";
import { nextTick, onBeforeUnmount, ref, type ComputedRef, type Ref } from "vue";
import {
  setCachedAgentContent,
  updateCachedAgentEntry,
  warmAgentRulesStore
} from "../../utils/agentRulesStore.js";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { formatFileSize } from "../../utils/i18nLabels.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { warmAllProjectRules } from "../../utils/workbenchSwrStore.js";
import {
  backupReasonLabel,
  formatBackupTime,
  type ActiveRuleMeta,
  type RuleDiffOverlay,
  type ScopeMode
} from "./agentRuleHelpers.js";

export interface UseAgentRuleActionsOptions {
  scopeMode: Ref<ScopeMode>;
  entries: Ref<AgentGlobalRuleEntry[]>;
  selectedId: Ref<string>;
  selectedEntry: ComputedRef<AgentGlobalRuleEntry | null>;
  installedCount: ComputedRef<number>;
  projectEntries: Ref<ProjectAgentRuleEntry[]>;
  selectedRepoPath: Ref<string>;
  selectedProjectFileKey: Ref<ProjectRuleFileKey | "">;
  selectedProjectEntry: ComputedRef<ProjectAgentRuleEntry | null>;
  activeMeta: ComputedRef<ActiveRuleMeta | null>;
  content: Ref<string>;
  editBuffer: Ref<string>;
  editing: Ref<boolean>;
  backups: Ref<AgentRuleBackupEntry[]>;
  historyPopoverOpen: Ref<boolean>;
  notify: (msg: string, isError?: boolean) => void;
  refreshStatus: () => void;
  catalogUpdated: (installedCount: number) => void;
  focusEditor: () => void;
  loadBackups: () => Promise<void>;
}

export function useAgentRuleActions(opts: UseAgentRuleActionsOptions) {
  const saving = ref(false);
  const togglingSync = ref(false);
  const copiedPath = ref(false);
  const copiedContent = ref(false);
  const restoringBackupId = ref("");
  const diffOverlay = ref<RuleDiffOverlay | null>(null);
  const diffLoading = ref(false);
  const diffApplying = ref(false);

  let pathCopyTimer: number | undefined;
  let contentCopyTimer: number | undefined;

  function startEdit() {
    if (!opts.activeMeta.value?.editable) return;
    opts.historyPopoverOpen.value = false;
    diffOverlay.value = null;
    opts.editBuffer.value = opts.content.value;
    opts.editing.value = true;
    void nextTick(() => opts.focusEditor());
  }

  function cancelEdit() {
    opts.editing.value = false;
    opts.editBuffer.value = opts.content.value;
  }

  async function saveRule() {
    const meta = opts.activeMeta.value;
    if (!meta?.editable || saving.value) return;
    saving.value = true;
    const nextContent = opts.editing.value ? opts.editBuffer.value : opts.content.value;
    try {
      if (opts.scopeMode.value === "global") {
        const target = opts.selectedEntry.value;
        if (!target) return;
        const detail = await runWithErrorToast(opts.notify, () =>
          window.myvibe.saveAgentRuleFile(toIpcPlain({ agentId: target.id, content: nextContent }))
        );
        if (!detail) return;
        opts.content.value = detail.content;
        opts.editBuffer.value = detail.content;
        opts.editing.value = false;
        updateCachedAgentEntry(detail.entry);
        setCachedAgentContent(detail.entry.id, detail.content);
        opts.entries.value = opts.entries.value.map((e) => (e.id === detail.entry.id ? detail.entry : e));
        opts.catalogUpdated(opts.installedCount.value);
        opts.refreshStatus();
        void opts.loadBackups();
        opts.notify(`已保存：${detail.entry.name}`);
        return;
      }

      const projectTarget = opts.selectedProjectEntry.value;
      if (!projectTarget || !opts.selectedRepoPath.value) return;
      const detail = await runWithErrorToast(opts.notify, () =>
        window.myvibe.saveProjectRuleFile(
          toIpcPlain({
            repoPath: opts.selectedRepoPath.value,
            fileKey: projectTarget.fileKey,
            content: nextContent
          })
        )
      );
      if (!detail) return;
      opts.content.value = detail.content;
      opts.editBuffer.value = detail.content;
      opts.editing.value = false;
      opts.projectEntries.value = opts.projectEntries.value.map((e) =>
        e.fileKey === detail.entry.fileKey ? detail.entry : e
      );
      opts.refreshStatus();
      void warmAllProjectRules({ forceRefresh: true }).catch(() => {});
      void opts.loadBackups();
      opts.notify(`已保存：${detail.entry.fileKey}`);
    } finally {
      saving.value = false;
    }
  }

  async function toggleSync(forceEnabled?: boolean) {
    const meta = opts.activeMeta.value;
    if (!meta?.syncSupported || togglingSync.value) return;
    togglingSync.value = true;
    try {
      const nextEnabled = typeof forceEnabled === "boolean" ? forceEnabled : !meta.syncEnabled;
      if (opts.scopeMode.value === "global") {
        const target = opts.selectedEntry.value;
        if (!target) return;
        const res = await runWithErrorToast(opts.notify, () =>
          window.myvibe.toggleAgentRuleSync(toIpcPlain({ agentId: target.id, enabled: nextEnabled }))
        );
        if (!res) return;
        opts.entries.value = res.entries;
        opts.content.value = res.detail.content;
        opts.editBuffer.value = res.detail.content;
        diffOverlay.value = null;
        updateCachedAgentEntry(res.detail.entry);
        setCachedAgentContent(res.detail.entry.id, res.detail.content);
        opts.catalogUpdated(opts.installedCount.value);
        opts.refreshStatus();
        void opts.loadBackups();
        opts.notify(nextEnabled ? `已开启 ${target.name} 画像同步` : `已关闭 ${target.name} 画像同步`);
        return;
      }

      const projectTarget = opts.selectedProjectEntry.value;
      if (!projectTarget || !opts.selectedRepoPath.value) return;
      const res = await runWithErrorToast(opts.notify, () =>
        window.myvibe.toggleProjectRuleSync(
          toIpcPlain({
            repoPath: opts.selectedRepoPath.value,
            fileKey: projectTarget.fileKey,
            enabled: nextEnabled
          })
        )
      );
      if (!res) return;
      opts.projectEntries.value = res.entries;
      opts.content.value = res.detail.content;
      opts.editBuffer.value = res.detail.content;
      diffOverlay.value = null;
      opts.refreshStatus();
      void warmAllProjectRules({ forceRefresh: true }).catch(() => {});
      void opts.loadBackups();
      opts.notify(
        nextEnabled ? `已开启 ${projectTarget.fileKey} 画像同步` : `已关闭 ${projectTarget.fileKey} 画像同步`
      );
    } finally {
      togglingSync.value = false;
    }
  }

  async function restoreBackup(backupId: string) {
    if (restoringBackupId.value) return;
    restoringBackupId.value = backupId;
    try {
      if (opts.scopeMode.value === "global") {
        const target = opts.selectedEntry.value;
        if (!target) return;
        const res = await runWithErrorToast(opts.notify, () =>
          window.myvibe.restoreRuleBackup(toIpcPlain({ backupId, agentId: target.id }))
        );
        if (!res) return;
        opts.content.value = res.content;
        opts.editBuffer.value = res.content;
        opts.backups.value = res.backups;
        opts.historyPopoverOpen.value = false;
        diffOverlay.value = null;
        setCachedAgentContent(target.id, res.content);
        const list = await warmAgentRulesStore({ forceRefresh: true }).catch(() => null);
        if (list) {
          opts.entries.value = list;
          opts.catalogUpdated(opts.installedCount.value);
        }
        opts.refreshStatus();
        opts.notify("已恢复历史备份");
        return;
      }

      const projectTarget = opts.selectedProjectEntry.value;
      if (!projectTarget || !opts.selectedRepoPath.value) return;
      const res = await runWithErrorToast(opts.notify, () =>
        window.myvibe.restoreRuleBackup(
          toIpcPlain({ backupId, repoPath: opts.selectedRepoPath.value, fileKey: projectTarget.fileKey })
        )
      );
      if (!res) return;
      opts.content.value = res.content;
      opts.editBuffer.value = res.content;
      opts.backups.value = res.backups;
      opts.historyPopoverOpen.value = false;
      diffOverlay.value = null;
      const list = await window.myvibe.listProjectRuleFiles(opts.selectedRepoPath.value).catch(() => null);
      if (list) opts.projectEntries.value = list;
      opts.refreshStatus();
      void warmAllProjectRules({ forceRefresh: true }).catch(() => {});
      opts.notify("已恢复历史备份");
    } finally {
      restoringBackupId.value = "";
    }
  }

  function currentRuleTarget():
    | { agentId: string }
    | { repoPath: string; fileKey: ProjectRuleFileKey }
    | null {
    if (opts.scopeMode.value === "global") {
      return opts.selectedEntry.value ? { agentId: opts.selectedEntry.value.id } : null;
    }
    if (!opts.selectedRepoPath.value || !opts.selectedProjectEntry.value) return null;
    return { repoPath: opts.selectedRepoPath.value, fileKey: opts.selectedProjectEntry.value.fileKey };
  }

  function ruleTargetKey(): string {
    return opts.scopeMode.value === "global"
      ? `g:${opts.selectedId.value}`
      : `p:${opts.selectedRepoPath.value}::${opts.selectedProjectFileKey.value}`;
  }

  async function openBackupDiff(bk: AgentRuleBackupEntry) {
    const target = currentRuleTarget();
    if (!target || diffLoading.value) return;
    const key = ruleTargetKey();
    diffLoading.value = true;
    try {
      const detail = await runWithErrorToast(opts.notify, () =>
        window.myvibe.readRuleBackup(toIpcPlain({ backupId: bk.backupId, ...target }))
      );
      if (!detail || ruleTargetKey() !== key) return;
      opts.historyPopoverOpen.value = false;
      diffOverlay.value = {
        mode: "backup",
        title: `历史快照 ${formatBackupTime(bk.createdAt)}`,
        subtitle: `${backupReasonLabel(bk.reason)} · ${formatFileSize(bk.sizeBytes)}`,
        beforeText: opts.content.value,
        afterText: detail.content,
        backupId: bk.backupId
      };
    } finally {
      diffLoading.value = false;
    }
  }

  async function openSyncPreview() {
    const meta = opts.activeMeta.value;
    const target = currentRuleTarget();
    if (!meta?.syncSupported || !target || diffLoading.value) return;
    const key = ruleTargetKey();
    const enabledNext = !meta.syncEnabled || !meta.hasSyncedBlock;
    diffLoading.value = true;
    try {
      const res = await runWithErrorToast(opts.notify, () =>
        window.myvibe.previewRuleSync(toIpcPlain({ ...target, enabled: enabledNext }))
      );
      if (!res || ruleTargetKey() !== key) return;
      opts.historyPopoverOpen.value = false;
      diffOverlay.value = {
        mode: "sync",
        title: enabledNext ? "同步常驻画像后的变更" : "移除同步块后的变更",
        subtitle: meta.fileName,
        beforeText: res.currentContent,
        afterText: res.nextContent,
        syncEnabledNext: enabledNext
      };
    } finally {
      diffLoading.value = false;
    }
  }

  async function confirmDiffOverlay() {
    const overlay = diffOverlay.value;
    if (!overlay || diffApplying.value) return;
    diffApplying.value = true;
    try {
      if (overlay.mode === "backup" && overlay.backupId) await restoreBackup(overlay.backupId);
      else if (overlay.mode === "sync") await toggleSync(overlay.syncEnabledNext ?? true);
    } finally {
      diffApplying.value = false;
    }
  }

  async function copyPath(filePath: string) {
    try {
      await navigator.clipboard.writeText(filePath);
      copiedPath.value = true;
      if (pathCopyTimer) window.clearTimeout(pathCopyTimer);
      pathCopyTimer = window.setTimeout(() => {
        copiedPath.value = false;
      }, 1500);
      opts.notify(`已复制路径：${filePath}`);
    } catch {
      opts.notify("写入剪贴板失败", true);
    }
  }

  async function copyRuleContent() {
    if (!opts.content.value) return;
    try {
      await navigator.clipboard.writeText(opts.content.value);
      copiedContent.value = true;
      if (contentCopyTimer) window.clearTimeout(contentCopyTimer);
      contentCopyTimer = window.setTimeout(() => {
        copiedContent.value = false;
      }, 1500);
      opts.notify("已复制规则全文");
    } catch {
      opts.notify("写入剪贴板失败", true);
    }
  }

  async function revealCurrentRule() {
    if (opts.scopeMode.value === "global") {
      const target = opts.selectedEntry.value;
      if (target) await runWithErrorToast(opts.notify, () => window.myvibe.revealAgentRuleFile(target.id));
      return;
    }
    const projectTarget = opts.selectedProjectEntry.value;
    if (projectTarget && opts.selectedRepoPath.value) {
      await runWithErrorToast(opts.notify, () =>
        window.myvibe.revealProjectRuleFile(opts.selectedRepoPath.value, projectTarget.fileKey)
      );
    }
  }

  async function copyL0ForCursor() {
    try {
      const l0 = await window.myvibe.compilePersonaPreview(toIpcPlain({ mode: "l0" }));
      const text = l0?.promptBlock || "";
      if (!text) {
        opts.notify("暂无常驻画像规则可复制", true);
        return;
      }
      await navigator.clipboard.writeText(text);
      opts.notify("已复制常驻画像规则，可粘贴至 Cursor Rules");
    } catch {
      opts.notify("复制常驻画像规则失败", true);
    }
  }

  onBeforeUnmount(() => {
    if (pathCopyTimer) window.clearTimeout(pathCopyTimer);
    if (contentCopyTimer) window.clearTimeout(contentCopyTimer);
  });

  return {
    saving,
    togglingSync,
    copiedPath,
    copiedContent,
    restoringBackupId,
    diffOverlay,
    diffLoading,
    diffApplying,
    startEdit,
    cancelEdit,
    saveRule,
    toggleSync,
    restoreBackup,
    openBackupDiff,
    openSyncPreview,
    confirmDiffOverlay,
    copyPath,
    copyRuleContent,
    revealCurrentRule,
    copyL0ForCursor
  };
}
