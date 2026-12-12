/**
 * 项目级 Agent 规则文件与本地 Git 仓库管理 Composable：
 * - 管理项目作用域下的仓库发现、下拉筛选、手工选目录 / Web 路径弹窗、项目规则文件列表及切换防竞态加载
 */
import type {
  AgentRuleBackupEntry,
  DiscoveredGitRepo,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey
} from "@myvibe/core";
import { computed, nextTick, ref, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { recordRecentVisit } from "../../utils/workbenchSwrStore.js";
import {
  formatCompactPath,
  isProjectFileKey,
  projectStatusLabel,
  type ScopeMode
} from "./agentRuleHelpers.js";

export interface UseAgentProjectRulesOptions {
  isElectron: boolean;
  initialRepoPath?: string;
  initialFileKey?: string;
  scopeMode: Ref<ScopeMode>;
  query: Ref<string>;
  content: Ref<string>;
  editBuffer: Ref<string>;
  detailLoading: Ref<boolean>;
  editing: Ref<boolean>;
  backups: Ref<AgentRuleBackupEntry[]>;
  historyPopoverOpen: Ref<boolean>;
  notify: (msg: string, isError?: boolean) => void;
  focusRepoFilter: () => void;
  loadBackups: () => Promise<void>;
}

export function useAgentProjectRules(opts: UseAgentProjectRulesOptions) {
  const localGitRepos = ref<DiscoveredGitRepo[]>([]);
  const selectedRepoPath = ref(
    typeof opts.initialRepoPath === "string" ? opts.initialRepoPath : ""
  );
  const projectEntries = ref<ProjectAgentRuleEntry[]>([]);
  const selectedProjectFileKey = ref<ProjectRuleFileKey | "">(
    isProjectFileKey(opts.initialFileKey) ? opts.initialFileKey : ""
  );

  const projectListLoading = ref(false);
  const repoPopoverOpen = ref(false);
  const repoFilterQuery = ref("");
  const webRepoModalOpen = ref(false);
  const webRepoPathDraft = ref("");
  const webRepoInputRef = ref<HTMLInputElement | null>(null);

  let projectSelectSeq = 0;

  const selectedRepo = computed<DiscoveredGitRepo | null>(() => {
    if (!selectedRepoPath.value) return null;
    const hit = localGitRepos.value.find((r) => r.path === selectedRepoPath.value);
    if (hit) return hit;
    const parts = selectedRepoPath.value.replace(/[\\/]+$/, "").split(/[\\/]/);
    return {
      name: parts[parts.length - 1] || selectedRepoPath.value,
      path: selectedRepoPath.value
    };
  });

  const filteredLocalRepos = computed(() => {
    const q = repoFilterQuery.value.trim().toLowerCase();
    if (!q) return localGitRepos.value;
    return localGitRepos.value.filter((r) => `${r.name} ${r.path}`.toLowerCase().includes(q));
  });

  const filteredProjectEntries = computed(() => {
    const q = opts.query.value.trim().toLowerCase();
    if (!q) return projectEntries.value;
    return projectEntries.value.filter((e) =>
      `${e.fileKey} ${e.fileName} ${e.clientHint} ${e.filePath}`.toLowerCase().includes(q)
    );
  });

  const selectedProjectEntry = computed(
    () => projectEntries.value.find((e) => e.fileKey === selectedProjectFileKey.value) || null
  );

  function recordProjectRuleVisit(entry: ProjectAgentRuleEntry) {
    recordRecentVisit({
      uid: `project-rule:${entry.repoPath}::${entry.fileKey}`,
      kind: "project-rule",
      id: entry.fileKey,
      title: entry.fileKey,
      sub: `${entry.repoName} · ${formatCompactPath(entry.filePath)}`,
      badge: projectStatusLabel(entry),
      repoPath: entry.repoPath,
      fileKey: entry.fileKey
    });
  }

  async function selectProjectFile(fileKey: ProjectRuleFileKey, record = false, silent = false) {
    const repoPath = selectedRepoPath.value;
    if (!repoPath) return;
    const seq = ++projectSelectSeq;
    const switching = selectedProjectFileKey.value !== fileKey;
    if (!silent) {
      opts.editing.value = false;
      opts.historyPopoverOpen.value = false;
      opts.backups.value = [];
    }
    selectedProjectFileKey.value = fileKey;
    if (!silent && (switching || opts.content.value === "")) {
      opts.detailLoading.value = true;
    }
    if (switching || !silent) void opts.loadBackups();

    const prevContent = opts.content.value;
    try {
      const detail = await runWithErrorToast(opts.notify, () =>
        window.myvibe.readProjectRuleFile(repoPath, fileKey)
      );
      if (!detail) return;
      if (selectedRepoPath.value === repoPath) {
        projectEntries.value = projectEntries.value.map((e) =>
          e.fileKey === detail.entry.fileKey ? detail.entry : e
        );
      }
      if (seq !== projectSelectSeq) return;
      if (
        opts.scopeMode.value === "project" &&
        selectedRepoPath.value === repoPath &&
        selectedProjectFileKey.value === fileKey &&
        !opts.editing.value
      ) {
        if (opts.content.value !== detail.content) {
          opts.content.value = detail.content;
          opts.editBuffer.value = detail.content;
        }
        if (silent && !switching && detail.content !== prevContent) void opts.loadBackups();
      }
      if (record && selectedRepoPath.value === repoPath && selectedProjectFileKey.value === fileKey) {
        recordProjectRuleVisit(detail.entry);
      }
    } finally {
      if (seq === projectSelectSeq && selectedProjectFileKey.value === fileKey) {
        opts.detailLoading.value = false;
      }
    }
  }

  async function loadLocalRepos(autoSelect = true) {
    try {
      const repos = await window.myvibe.listLocalGitRepos();
      localGitRepos.value = repos;
      if (autoSelect && !selectedRepoPath.value && repos.length > 0) {
        selectedRepoPath.value = repos[0].path;
      }
    } catch {
      // 忽略自动发现异常
    }
  }

  async function loadProjectEntries(repoPath: string, preserveSelected = true, silent = false) {
    if (!repoPath) {
      projectEntries.value = [];
      selectedProjectFileKey.value = "";
      opts.backups.value = [];
      return;
    }
    if (!silent && projectEntries.value.length === 0) projectListLoading.value = true;
    try {
      const list = await runWithErrorToast(opts.notify, () =>
        window.myvibe.listProjectRuleFiles(repoPath)
      );
      if (!list || selectedRepoPath.value !== repoPath) return;
      projectEntries.value = list;
      projectListLoading.value = false;

      const visible = filteredProjectEntries.value.length > 0 ? filteredProjectEntries.value : list;
      const nextKey =
        preserveSelected &&
        selectedProjectFileKey.value &&
        list.some((e) => e.fileKey === selectedProjectFileKey.value)
          ? selectedProjectFileKey.value
          : (visible.find((e) => e.fileExists) || visible[0])?.fileKey || "";
      if (nextKey && opts.scopeMode.value === "project") {
        await selectProjectFile(nextKey, false, silent);
      }
    } finally {
      projectListLoading.value = false;
    }
  }

  async function initProjectScope() {
    const hadSaved = Boolean(selectedRepoPath.value);
    await loadLocalRepos(true);
    if (!selectedRepoPath.value) return;
    try {
      const list = await window.myvibe.listProjectRuleFiles(selectedRepoPath.value);
      projectEntries.value = list;
      const visible = filteredProjectEntries.value.length > 0 ? filteredProjectEntries.value : list;
      const nextKey =
        (selectedProjectFileKey.value && list.some((e) => e.fileKey === selectedProjectFileKey.value)
          ? selectedProjectFileKey.value
          : (visible.find((e) => e.fileExists) || visible[0])?.fileKey) || "";
      if (nextKey && opts.scopeMode.value === "project") await selectProjectFile(nextKey);
    } catch (err) {
      if (hadSaved && localGitRepos.value.length > 0 && selectedRepoPath.value !== localGitRepos.value[0].path) {
        selectedRepoPath.value = localGitRepos.value[0].path;
        await loadProjectEntries(selectedRepoPath.value, false);
      } else {
        opts.notify(err instanceof Error ? err.message : String(err), true);
      }
    }
  }

  async function toggleRepoPopover() {
    const next = !repoPopoverOpen.value;
    repoPopoverOpen.value = next;
    if (next) {
      repoFilterQuery.value = "";
      void loadLocalRepos(false);
      await nextTick();
      opts.focusRepoFilter();
    }
  }

  async function selectRepo(repoPath: string) {
    repoPopoverOpen.value = false;
    opts.editing.value = false;
    opts.historyPopoverOpen.value = false;
    selectedRepoPath.value = repoPath;
    projectEntries.value = [];
    selectedProjectFileKey.value = "";
    opts.content.value = "";
    opts.editBuffer.value = "";
    opts.backups.value = [];
    await loadProjectEntries(repoPath, false);
  }

  async function pickOtherRepoFolder() {
    repoPopoverOpen.value = false;
    if (!opts.isElectron) {
      webRepoPathDraft.value = selectedRepoPath.value || "";
      webRepoModalOpen.value = true;
      await nextTick();
      webRepoInputRef.value?.focus();
      return;
    }
    const dir = await runWithErrorToast(opts.notify, () =>
      window.myvibe.pickDirectory("选择本地项目文件夹")
    );
    if (dir) await selectRepo(dir);
  }

  async function submitWebRepoPath() {
    const dir = webRepoPathDraft.value.trim();
    if (!dir) return;
    webRepoModalOpen.value = false;
    await selectRepo(dir);
  }

  return {
    localGitRepos,
    selectedRepoPath,
    selectedRepo,
    filteredLocalRepos,
    projectEntries,
    filteredProjectEntries,
    selectedProjectFileKey,
    selectedProjectEntry,
    projectListLoading,
    repoPopoverOpen,
    repoFilterQuery,
    webRepoModalOpen,
    webRepoPathDraft,
    webRepoInputRef,
    recordProjectRuleVisit,
    selectProjectFile,
    loadLocalRepos,
    loadProjectEntries,
    initProjectScope,
    toggleRepoPopover,
    selectRepo,
    pickOtherRepoFolder,
    submitWebRepoPath
  };
}
