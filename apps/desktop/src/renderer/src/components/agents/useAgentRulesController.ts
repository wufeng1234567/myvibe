/**
 * Agent 规则工作台核心状态与业务控制器 Composable：
 * - 统一协调全局客户端规则与 `useAgentProjectRules` / `useAgentRuleActions` 子控制器
 * - 遵循 KeepAlive 活跃态节流（失活期间标记 pendingExternalRefresh，回到页面时再补偿刷新）
 * - 以 uiSessionStore 为跨重启会话状态唯一数据源
 */
import type { AgentGlobalRuleEntry, AgentRuleBackupEntry, ProjectRuleFileKey } from "@myvibe/core";
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch
} from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import {
  getCachedAgentContent,
  getCachedAgentEntries,
  setCachedAgentContent,
  sortAgentRuleEntries,
  updateCachedAgentEntry,
  warmAgentRulesStore
} from "../../utils/agentRulesStore.js";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { renderMarkdown } from "../../utils/markdown.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { recordRecentVisit } from "../../utils/workbenchSwrStore.js";
import {
  resolveAgentIcon,
  resolveProjectRuleIcon,
  type ActiveRuleMeta,
  type AgentFilterMode,
  type ScopeMode
} from "./agentRuleHelpers.js";
import { useAgentProjectRules } from "./useAgentProjectRules.js";
import { useAgentRuleActions } from "./useAgentRuleActions.js";

export interface AgentRulesControllerProps {
  focusAgentId?: string | null;
  focusSeq?: number;
  focusProjectJump?: { repoPath: string; fileKey: ProjectRuleFileKey; seq: number } | null;
}

export interface AgentRulesControllerHooks {
  notify: (msg: string, isError?: boolean) => void;
  refreshStatus: () => void;
  catalogUpdated: (installedCount: number) => void;
  focusEditor: () => void;
  focusRepoFilter: () => void;
  containsRepoWrap: (target: Node | null) => boolean;
  containsHistoryWrap: (target: Node | null) => boolean;
}

export function useAgentRulesController(
  props: AgentRulesControllerProps,
  hooks: AgentRulesControllerHooks
) {
  const isElectron = window.myvibe.isElectron !== false;
  const savedAgentsState = getUiSessionState().agents;

  const scopeMode = ref<ScopeMode>(
    savedAgentsState?.scopeMode === "project" ? "project" : "global"
  );

  const cachedInitEntries = getCachedAgentEntries();
  const sortedInitEntries = sortAgentRuleEntries(cachedInitEntries);
  const installedInitPool = sortedInitEntries.filter((e) => e.clientInstalled || e.fileExists);
  const defaultInitEntry =
    (props.focusAgentId && cachedInitEntries.find((e) => e.id === props.focusAgentId)) ||
    (savedAgentsState?.selectedId && cachedInitEntries.find((e) => e.id === savedAgentsState.selectedId)) ||
    installedInitPool[0] ||
    sortedInitEntries[0] ||
    null;
  const initialSelectedAgentId =
    props.focusAgentId || defaultInitEntry?.id || savedAgentsState?.selectedId || "";
  const initialCachedText = initialSelectedAgentId
    ? getCachedAgentContent(initialSelectedAgentId)
    : undefined;

  const entries = ref<AgentGlobalRuleEntry[]>(cachedInitEntries);
  const selectedId = ref(initialSelectedAgentId);
  const content = ref(initialCachedText ?? "");
  const editBuffer = ref(initialCachedText ?? "");
  const listLoading = ref(cachedInitEntries.length === 0);
  const detailLoading = ref(
    Boolean(scopeMode.value === "global" && initialSelectedAgentId && initialCachedText === undefined)
  );
  const editing = ref(false);
  const viewMode = ref<"rendered" | "raw">(
    savedAgentsState?.viewMode === "raw" ? "raw" : "rendered"
  );
  const filterMode = ref<AgentFilterMode>(savedAgentsState?.filterMode || "installed");
  const query = ref(savedAgentsState?.query ?? "");
  const isComposing = ref(false);
  const immersive = ref(Boolean(savedAgentsState?.immersive));
  const scanning = ref(false);
  const backups = ref<AgentRuleBackupEntry[]>([]);
  const historyPopoverOpen = ref(false);

  let stopPersonaWatch: (() => void) | undefined;
  let backupLoadSeq = 0;
  let agentSelectSeq = 0;
  let isActive = true;
  let pendingExternalRefresh = false;
  let skipFirstActivation = true;
  let silentRefreshInflight = false;

  const sortedEntries = computed(() => sortAgentRuleEntries(entries.value));
  const installedCount = computed(
    () => sortedEntries.value.filter((e) => e.clientInstalled || e.fileExists).length
  );
  const configuredCount = computed(
    () => sortedEntries.value.filter((e) => e.fileExists && (e.sizeBytes > 0 || !e.editable)).length
  );
  const syncedCount = computed(() => sortedEntries.value.filter((e) => e.syncEnabled).length);

  const filteredEntries = computed(() => {
    let pool = sortedEntries.value;
    if (filterMode.value === "installed") {
      const installed = pool.filter((e) => e.clientInstalled || e.fileExists);
      if (installed.length > 0) pool = installed;
    } else if (filterMode.value === "configured") {
      pool = pool.filter((e) => e.fileExists && (e.sizeBytes > 0 || !e.editable));
    } else if (filterMode.value === "synced") {
      pool = pool.filter((e) => e.syncEnabled);
    }
    const q = query.value.trim().toLowerCase();
    if (!q) return pool;
    return pool.filter((e) =>
      `${e.name} ${e.fileName} ${e.filePath} ${e.scopeNote} ${(e.detectedForms || []).join(" ")}`
        .toLowerCase()
        .includes(q)
    );
  });

  const selectedEntry = computed(
    () => entries.value.find((e) => e.id === selectedId.value) || null
  );

  const projectScope = useAgentProjectRules({
    isElectron,
    initialRepoPath: savedAgentsState?.selectedRepoPath,
    initialFileKey: savedAgentsState?.selectedProjectFileKey,
    scopeMode,
    query,
    content,
    editBuffer,
    detailLoading,
    editing,
    backups,
    historyPopoverOpen,
    notify: hooks.notify,
    focusRepoFilter: hooks.focusRepoFilter,
    loadBackups: () => loadBackups()
  });
  projectScope.repoFilterQuery.value = savedAgentsState?.repoFilterQuery ?? "";

  watch(
    [
      scopeMode,
      projectScope.selectedRepoPath,
      selectedId,
      projectScope.selectedProjectFileKey,
      filterMode,
      viewMode,
      immersive,
      query,
      projectScope.repoFilterQuery
    ],
    ([scope, repo, agentId, fileKey, filter, vMode, imm, q, repoQ]) => {
      patchUiSessionState({
        agents: {
          scopeMode: scope,
          selectedRepoPath: repo,
          selectedId: agentId,
          selectedProjectFileKey: fileKey,
          filterMode: filter,
          viewMode: vMode,
          immersive: imm,
          query: q,
          repoFilterQuery: repoQ
        }
      });
    }
  );

  const activeMeta = computed<ActiveRuleMeta | null>(() => {
    if (scopeMode.value === "global") {
      const entry = selectedEntry.value;
      if (!entry) return null;
      return {
        iconSrc: resolveAgentIcon(entry),
        title: entry.name,
        badges: entry.detectedForms || [],
        subtitle: entry.scopeNote,
        editable: entry.editable,
        fileExists: entry.fileExists,
        syncSupported: entry.syncSupported,
        syncEnabled: entry.syncEnabled,
        hasSyncedBlock: entry.hasSyncedBlock,
        fileName: entry.fileName,
        filePath: entry.filePath,
        sizeBytes: entry.sizeBytes
      };
    }
    const entry = projectScope.selectedProjectEntry.value;
    if (!entry) return null;
    return {
      iconSrc: resolveProjectRuleIcon(entry.fileKey),
      title: entry.fileKey,
      badges: [],
      subtitle: entry.clientHint,
      editable: true,
      fileExists: entry.fileExists,
      syncSupported: true,
      syncEnabled: entry.syncEnabled,
      hasSyncedBlock: entry.hasSyncedBlock,
      fileName: entry.fileName,
      filePath: entry.filePath,
      sizeBytes: entry.sizeBytes
    };
  });

  const actions = useAgentRuleActions({
    scopeMode,
    entries,
    selectedId,
    selectedEntry,
    installedCount,
    projectEntries: projectScope.projectEntries,
    selectedRepoPath: projectScope.selectedRepoPath,
    selectedProjectFileKey: projectScope.selectedProjectFileKey,
    selectedProjectEntry: projectScope.selectedProjectEntry,
    activeMeta,
    content,
    editBuffer,
    editing,
    backups,
    historyPopoverOpen,
    notify: hooks.notify,
    refreshStatus: hooks.refreshStatus,
    catalogUpdated: hooks.catalogUpdated,
    focusEditor: hooks.focusEditor,
    loadBackups: () => loadBackups()
  });

  const contentLineCount = computed(() => (content.value ? content.value.split(/\r?\n/).length : 0));

  // 预览模式下临时剥离独立行同步锚点注释，避免 markdown-it 将注释转义为可见字符
  const renderedHtml = computed(() => {
    const cleaned = (content.value || "").replace(/^\s*<!--[\s\S]*?-->\s*$/gm, "").trim();
    return cleaned ? renderMarkdown(cleaned) : "";
  });

  function clearSelection() {
    if (scopeMode.value === "global") selectedId.value = "";
    else projectScope.selectedProjectFileKey.value = "";
    backups.value = [];
    historyPopoverOpen.value = false;
  }

  async function loadBackups() {
    const seq = ++backupLoadSeq;
    if (scopeMode.value === "global") {
      const entry = selectedEntry.value;
      if (!entry || !entry.editable) {
        backups.value = [];
        return;
      }
      try {
        const list = await window.myvibe.listRuleBackups(toIpcPlain({ agentId: entry.id }));
        if (seq === backupLoadSeq && scopeMode.value === "global" && selectedId.value === entry.id) {
          backups.value = list;
        }
      } catch {
        if (seq === backupLoadSeq) backups.value = [];
      }
      return;
    }

    const repoPath = projectScope.selectedRepoPath.value;
    const fileKey = projectScope.selectedProjectFileKey.value;
    if (!repoPath || !fileKey) {
      backups.value = [];
      return;
    }
    try {
      const list = await window.myvibe.listRuleBackups(toIpcPlain({ repoPath, fileKey }));
      if (
        seq === backupLoadSeq &&
        scopeMode.value === "project" &&
        projectScope.selectedRepoPath.value === repoPath &&
        projectScope.selectedProjectFileKey.value === fileKey
      ) {
        backups.value = list;
      }
    } catch {
      if (seq === backupLoadSeq) backups.value = [];
    }
  }

  async function selectAgent(
    agentId: string,
    opts: { forceRead?: boolean; silent?: boolean; record?: boolean } = {}
  ) {
    const { forceRead = false, silent = false, record = false } = opts;
    const seq = ++agentSelectSeq;
    const switching = selectedId.value !== agentId;
    const cachedText = getCachedAgentContent(agentId);
    const hasVisibleContent = !switching && (content.value !== "" || cachedText !== undefined);

    if (!silent) {
      editing.value = false;
      historyPopoverOpen.value = false;
    }
    selectedId.value = agentId;

    if (cachedText !== undefined && !forceRead) {
      if (content.value !== cachedText) {
        content.value = cachedText;
        editBuffer.value = cachedText;
      }
      detailLoading.value = false;
    } else if (!silent && !hasVisibleContent) {
      if (cachedText === undefined) content.value = "";
      detailLoading.value = true;
    }

    if (switching || !silent) void loadBackups();

    const prevContent = content.value;
    try {
      const detail = await runWithErrorToast(hooks.notify, () =>
        window.myvibe.readAgentRuleFile(agentId)
      );
      if (!detail) return;
      updateCachedAgentEntry(detail.entry);
      setCachedAgentContent(detail.entry.id, detail.content);
      entries.value = entries.value.map((e) => (e.id === detail.entry.id ? detail.entry : e));
      if (seq !== agentSelectSeq) return;
      if (scopeMode.value === "global" && selectedId.value === agentId && !editing.value) {
        if (content.value !== detail.content) {
          content.value = detail.content;
          editBuffer.value = detail.content;
        }
        if (silent && !switching && detail.content !== prevContent) void loadBackups();
      }
      if (record && selectedId.value === agentId) {
        recordRecentVisit({
          uid: `agent:${detail.entry.id}`,
          kind: "agent",
          id: detail.entry.id,
          title: detail.entry.name,
          sub: detail.entry.filePath,
          badge: detail.entry.syncEnabled ? "已同步" : detail.entry.fileName
        });
      }
    } finally {
      if (seq === agentSelectSeq && selectedId.value === agentId) {
        detailLoading.value = false;
      }
    }
  }

  async function loadEntries(
    preserveSelected = true,
    opts: { refreshIcons?: boolean; silent?: boolean } = {}
  ) {
    const silent = Boolean(opts.silent);
    const refreshIcons = Boolean(opts.refreshIcons);
    if (!silent && entries.value.length === 0) listLoading.value = true;
    try {
      const list = await runWithErrorToast(hooks.notify, () =>
        warmAgentRulesStore({ forceRefresh: refreshIcons || silent, refreshIcons, skipPrefetch: true })
      );
      if (!list) return;
      entries.value = list;
      hooks.catalogUpdated(installedCount.value);
      listLoading.value = false;

      const visible = filteredEntries.value.length > 0 ? filteredEntries.value : sortedEntries.value;
      const nextId =
        preserveSelected && selectedId.value && list.some((e) => e.id === selectedId.value)
          ? selectedId.value
          : visible[0]?.id || "";
      if (nextId && scopeMode.value === "global") {
        await selectAgent(nextId, { silent, forceRead: refreshIcons || silent });
      }
    } finally {
      listLoading.value = false;
    }
  }

  async function switchScope(mode: ScopeMode) {
    if (scopeMode.value === mode) return;
    editing.value = false;
    projectScope.repoPopoverOpen.value = false;
    historyPopoverOpen.value = false;
    backups.value = [];
    scopeMode.value = mode;
    if (mode === "global") {
      if (entries.value.length === 0) await loadEntries(true);
      else if (selectedId.value) await selectAgent(selectedId.value);
      else {
        const visible = filteredEntries.value.length > 0 ? filteredEntries.value : sortedEntries.value;
        if (visible[0]) await selectAgent(visible[0].id);
      }
      return;
    }
    await projectScope.initProjectScope();
  }

  async function refreshCurrentScope() {
    if (scanning.value) return;
    scanning.value = true;
    try {
      if (scopeMode.value === "global") {
        await loadEntries(true, { refreshIcons: true });
        hooks.notify(`已扫描本机，共检测到 ${installedCount.value} 款 Agent`);
      } else {
        await projectScope.loadLocalRepos(true);
        if (projectScope.selectedRepoPath.value) {
          await projectScope.loadProjectEntries(projectScope.selectedRepoPath.value, true);
        }
        hooks.notify("已刷新项目规则状态");
      }
    } finally {
      scanning.value = false;
    }
  }

  function onDocumentPointerDown(e: MouseEvent) {
    const target = e.target as Node | null;
    if (!target) return;
    if (projectScope.repoPopoverOpen.value && !hooks.containsRepoWrap(target)) {
      projectScope.repoPopoverOpen.value = false;
    }
    if (historyPopoverOpen.value && !hooks.containsHistoryWrap(target)) {
      historyPopoverOpen.value = false;
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      if (editing.value && activeMeta.value?.editable) {
        e.preventDefault();
        void actions.saveRule();
      }
      return;
    }
    if (e.key === "Escape") {
      if (projectScope.webRepoModalOpen.value) {
        e.preventDefault();
        projectScope.webRepoModalOpen.value = false;
      } else if (historyPopoverOpen.value) {
        e.preventDefault();
        historyPopoverOpen.value = false;
      } else if (actions.diffOverlay.value && !actions.diffApplying.value) {
        e.preventDefault();
        actions.diffOverlay.value = null;
      } else if (projectScope.repoPopoverOpen.value) {
        e.preventDefault();
        projectScope.repoPopoverOpen.value = false;
      } else if (immersive.value) {
        e.preventDefault();
        immersive.value = false;
      } else if (editing.value && editBuffer.value === content.value) {
        e.preventDefault();
        actions.cancelEdit();
      }
    }
  }

  watch(
    () => props.focusSeq,
    async () => {
      const targetId = props.focusAgentId;
      if (!targetId) return;
      if (scopeMode.value !== "global") scopeMode.value = "global";
      if (entries.value.length === 0) await loadEntries(false);
      const found = entries.value.find((e) => e.id === targetId);
      if (found) {
        if (!found.clientInstalled && !found.fileExists) filterMode.value = "all";
        else if (
          (filterMode.value === "synced" && !found.syncEnabled) ||
          (filterMode.value === "configured" && (!found.fileExists || found.sizeBytes === 0))
        ) {
          filterMode.value = "installed";
        }
        await selectAgent(targetId, { record: true });
        await nextTick();
        document.getElementById(`agent-card-${targetId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    },
    { immediate: true }
  );

  watch(
    [scopeMode, selectedId, projectScope.selectedRepoPath, projectScope.selectedProjectFileKey, editing],
    () => {
      actions.diffOverlay.value = null;
    }
  );

  watch(
    () => props.focusProjectJump?.seq,
    async () => {
      const jump = props.focusProjectJump;
      if (!jump) return;
      if (scopeMode.value !== "project") scopeMode.value = "project";
      editing.value = false;
      projectScope.repoPopoverOpen.value = false;
      const repoChanged = projectScope.selectedRepoPath.value !== jump.repoPath;
      if (repoChanged) {
        projectScope.selectedRepoPath.value = jump.repoPath;
        projectScope.projectEntries.value = [];
        content.value = "";
        editBuffer.value = "";
        backups.value = [];
      }
      projectScope.selectedProjectFileKey.value = jump.fileKey;
      if (projectScope.localGitRepos.value.length === 0) void projectScope.loadLocalRepos(false);
      if (repoChanged || projectScope.projectEntries.value.length === 0) {
        await projectScope.loadProjectEntries(jump.repoPath, true);
        const hit = projectScope.projectEntries.value.find((e) => e.fileKey === jump.fileKey);
        if (hit) projectScope.recordProjectRuleVisit(hit);
      } else {
        await projectScope.selectProjectFile(jump.fileKey, true);
      }
      await nextTick();
      document.getElementById(`project-card-${jump.fileKey}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    },
    { immediate: true }
  );

  useActiveDomListeners(() => {
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onDocumentPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onDocumentPointerDown);
    };
  });

  async function triggerSilentRefresh() {
    if (editing.value || silentRefreshInflight) return;
    silentRefreshInflight = true;
    try {
      if (scopeMode.value === "global") await loadEntries(true, { silent: true });
      else if (projectScope.selectedRepoPath.value) {
        await projectScope.loadProjectEntries(projectScope.selectedRepoPath.value, true, true);
      }
    } finally {
      silentRefreshInflight = false;
    }
  }

  onMounted(() => {
    isActive = true;
    stopPersonaWatch = window.myvibe.onPersonaUpdated(() => {
      if (!isActive) {
        pendingExternalRefresh = true;
        return;
      }
      void triggerSilentRefresh();
    });
    if (scopeMode.value === "project") void projectScope.initProjectScope();
    void loadEntries(true);
  });

  onActivated(() => {
    isActive = true;
    if (skipFirstActivation) {
      skipFirstActivation = false;
      if (!pendingExternalRefresh) return;
    }
    pendingExternalRefresh = false;
    void triggerSilentRefresh();
  });

  onDeactivated(() => {
    isActive = false;
    projectScope.repoPopoverOpen.value = false;
    historyPopoverOpen.value = false;
  });

  onBeforeUnmount(() => {
    stopPersonaWatch?.();
  });

  return {
    isElectron,
    scopeMode,
    entries,
    selectedId,
    content,
    editBuffer,
    listLoading,
    detailLoading,
    editing,
    viewMode,
    filterMode,
    query,
    isComposing,
    immersive,
    scanning,
    backups,
    historyPopoverOpen,
    sortedEntries,
    installedCount,
    configuredCount,
    syncedCount,
    filteredEntries,
    activeMeta,
    contentLineCount,
    renderedHtml,
    clearSelection,
    switchScope,
    refreshCurrentScope,
    selectAgent,
    ...projectScope,
    ...actions
  };
}
