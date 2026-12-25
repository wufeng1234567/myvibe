<template>
  <div ref="personaRootRef" class="persona-page">
    <PersonaToolbar
      :overview="overview"
      :ai-config="aiConfig"
      :text-models="textModels"
      :local-reflection-model="localReflectionModel"
      :local-persona-effort="localPersonaEffort"
      :active-model="activePersonaModelObj"
      :local-git-repos="localGitRepos"
      :scanning-git="scanningGit"
      :has-trace="Boolean(activeTrace)"
      :trace-open="traceOpen"
      :is-reflecting="isReflecting"
      :reflecting-button-label="reflectingButtonLabel"
      @toggle-capture="toggleCaptureEnabled"
      @change-mode="changeCaptureMode"
      @change-reflection-model="changeReflectionModel"
      @change-effort="changePersonaEffort"
      @open-repo-popover="refreshLocalGitRepos"
      @scan-repo="runGitScan"
      @pick-other-repo="pickOtherGitRepo"
      @toggle-trace="traceOpen = !traceOpen"
      @reflect-now="triggerReflectNow"
      @jump-ai="emit('jump-ai')"
    />

    <PersonaTracePanel
      v-if="traceOpen && activeTrace"
      v-model:tab="traceTab"
      :trace="activeTrace"
      :phase-label="tracePhaseLabel"
      :elapsed-text="traceElapsedText"
      @copy="copyTraceForAi"
      @close="traceOpen = false"
    />

    <!-- 双栏白盒画像主工作区 -->
    <div class="persona-split">
      <PersonaQueuePane
        v-model:left-tab="leftTab"
        v-model:obs-raw-edit="obsRawEdit"
        v-model:obs-markdown-draft="obsMarkdownDraft"
        :overview="overview"
        :saving-md="savingMd"
        :syncing-sessions="syncingSessions"
        :highlighted-item-id="highlightedItemId"
        :active-trace="activeTrace"
        :is-electron="isElectron"
        :unexcluded-git-repos="unexcludedGitRepos"
        @save-obs="saveObsMd"
        @sync-sessions="syncSessionsManual"
        @clear-inbox="clearInboxAll"
        @promote="promoteCandidate"
        @remove-candidate="removeCandidate"
        @remove-turn="removeDialogueTurn"
        @remove-inbox-item="removeInboxItem"
        @preview-attachments="openAttachmentPreview"
        @open-latest-trace="openLatestTracePrompt"
        @add-excluded="addExcludedPath"
        @pick-excluded-dir="pickExcludedDir"
        @remove-excluded="removeExcludedPath"
        @quick-exclude="quickExcludeRepo"
      />

      <PaneResizer
        storage-key="myvibe:pane-width:persona"
        css-var="--persona-left-width"
        variant="gap"
        :default-width="440"
        :min-width="300"
        :max-width="720"
        :min-opposite-width="380"
        clear-var-on-reset
      />

      <PersonaProfilePane
        v-model:view-mode="rightViewMode"
        v-model:profile-markdown-draft="profileMarkdownDraft"
        :overview="overview"
        :l0-preview="l0Preview"
        :l1-preview="l1Preview"
        :header-badge-tip="headerBadgeTip"
        :synced-rule-label="syncedRuleLabel"
        :adding-rule="addingRule"
        :editing-rule-id="editingRuleId"
        :saving-rule="savingRule"
        :saving-md="savingMd"
        :highlighted-item-id="highlightedItemId"
        :clear-filters-seq="clearFiltersSeq"
        :sim-intent="simIntent"
        :sim-cwd="simCwd"
        :local-git-repos="localGitRepos"
        @update:sim-intent="onSimIntentInput"
        @update:sim-cwd="onSimCwdChange"
        @switch-ai-view="switchToAiView"
        @jump-synced-agent="jumpToSyncedAgent"
        @toggle-add-rule="toggleAddRuleForm"
        @open-data-folder="openDataFolder"
        @save-profile-md="saveProfileMd"
        @save-rule="saveRuleForm"
        @cancel-add="addingRule = false"
        @cancel-edit="editingRuleId = ''"
        @toggle-pin="togglePinRule"
        @start-edit="startEditRule"
        @remove-rule="removeProfileRule"
        @jump-note="(id) => emit('jump-note', id)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 双核白盒开发者画像控制中心（壳层）：
 * - 持有画像总览 / 草稿 / Tab 等页面级状态，协调 IPC 写操作与 KeepAlive 生命周期
 * - 展示与交互拆分至 persona/ 下的 Toolbar / TracePanel / QueuePane / ProfilePane 等子组件
 * - 提炼追踪、模型配置、AI 视角预览分别由 usePersona* 组合式承载
 *
 * KeepAlive 约定：页面隐藏期间 `onPersonaUpdated` / 提炼完成事件不再触发 IPC 重载，
 * 仅记录 `pendingExternalRefresh`，在 `onActivated` 时一次性补刷。
 */
import type {
  DiscoveredGitRepo,
  PersonaOverview,
  PersonaProfileItem,
  UpsertPersonaRulePayload
} from "@myvibe/core";
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { getCachedAgentEntries, warmAgentRulesStore } from "../utils/agentRulesStore.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { openGlobalLightbox } from "../utils/lightboxBus.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import {
  getCachedPersonaOverview,
  setCachedPersonaOverview,
  warmPersonaOverview
} from "../utils/workbenchSwrStore.js";
import PaneResizer from "./common/PaneResizer.vue";
import PersonaProfilePane from "./persona/PersonaProfilePane.vue";
import PersonaQueuePane from "./persona/PersonaQueuePane.vue";
import PersonaToolbar from "./persona/PersonaToolbar.vue";
import PersonaTracePanel from "./persona/PersonaTracePanel.vue";
import { resolveDraftScope, resolveAgentIdForSyncedPath, type RuleFormDraft } from "./persona/personaFormatters.js";
import { usePersonaAiSim } from "./persona/usePersonaAiSim.js";
import { usePersonaModelConfig } from "./persona/usePersonaModelConfig.js";
import { usePersonaOverviewActions } from "./persona/usePersonaOverviewActions.js";
import { usePersonaReflection } from "./persona/usePersonaReflection.js";

const isElectron = window.myvibe.isElectron !== false;

const props = defineProps<{
  focusJump?: { itemId: string; tab: "rules" | "candidates"; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "jump-ai"): void;
  (e: "jump-note", id: string): void;
  (e: "jump-agents", agentId?: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

// ───────────────────────── 页面级状态 ─────────────────────────

// SWR 首帧：画像总览直接取缓存，避免首屏闪空
const initialOverview = getCachedPersonaOverview();
const overview = ref<PersonaOverview | null>(initialOverview);

const savedPersonaState = getUiSessionState().persona;
const leftTab = ref<"candidates" | "inbox" | "excluded">(savedPersonaState?.leftTab || "candidates");
const rightViewMode = ref<"rules" | "ai" | "markdown">(savedPersonaState?.rightViewMode || "rules");
watch([leftTab, rightViewMode], ([lt, rvm]) => {
  patchUiSessionState({ persona: { leftTab: lt, rightViewMode: rvm } });
});

const personaRootRef = ref<HTMLElement | null>(null);
const personaLeftBodyRef = ref<HTMLElement | null>(null);
const personaRightBodyRef = ref<HTMLElement | null>(null);
watch(
  [personaRootRef, leftTab, rightViewMode],
  ([root]) => {
    const bodies = root ? root.querySelectorAll<HTMLElement>(".persona-pane-body") : [];
    const left = bodies[0] ?? null;
    const right = bodies[1] ?? null;
    if (personaLeftBodyRef.value !== left) personaLeftBodyRef.value = left;
    if (personaRightBodyRef.value !== right) personaRightBodyRef.value = right;
  },
  { flush: "post" }
);
useScrollAnchor(() => `persona:left:${leftTab.value}`, personaLeftBodyRef);
useScrollAnchor(() => `persona:right:${rightViewMode.value}`, personaRightBodyRef);

const obsRawEdit = ref(false);
const profileMarkdownDraft = ref(initialOverview?.profileMarkdown ?? "");
const obsMarkdownDraft = ref(initialOverview?.observationsMarkdown ?? "");
const savingMd = ref(false);
const scanningGit = ref(false);
const syncingSessions = ref(false);
const addingRule = ref(false);
const editingRuleId = ref("");
const savingRule = ref(false);
const localGitRepos = ref<DiscoveredGitRepo[]>([]);
const highlightedItemId = ref("");
const clearFiltersSeq = ref(0);
let highlightTimer: number | undefined;

// ───────────────────────── 组合式 ─────────────────────────

const {
  aiConfig,
  textModels,
  localReflectionModel,
  localPersonaEffort,
  activePersonaModelObj,
  refreshGatewayCatalog,
  changeReflectionModel,
  changePersonaEffort
} = usePersonaModelConfig({ overview, notify, patchConfig });

const {
  isReflecting,
  traceOpen,
  traceTab,
  activeTrace,
  traceElapsedText,
  tracePhaseLabel,
  reflectingButtonLabel,
  stopReflectTimer,
  openLatestTracePrompt,
  triggerReflectNow,
  copyTraceForAi,
  applyReflectProgress
} = usePersonaReflection({ overview, notify, reload, refreshStatus: () => emit("refresh-status") });

const { simIntent, simCwd, l0Preview, l1Preview, refreshAiSimPreview, scheduleAiSimPreview, disposeAiSim } =
  usePersonaAiSim();

const {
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
} = usePersonaOverviewActions({
  overview,
  notify,
  syncDrafts,
  refreshStatus: () => emit("refresh-status"),
  refreshAiSimPreview,
  patchConfig
});

// ───────────────────────── 派生状态 ─────────────────────────

const syncedFiles = computed(() => (overview.value?.syncedRuleFiles || []).filter((f) => f.synced));

const syncedRuleLabel = computed(() => {
  const synced = syncedFiles.value;
  if (synced.length === 0) return "";
  if (synced.length > 1) return `已同步 ${synced.length} 端`;
  const match = synced[0].label.match(/\(([^)]+)\)/);
  return `已同步 ${match ? match[1] : synced[0].label}`;
});

const headerBadgeTip = computed(() => {
  if (syncedFiles.value.length === 0) {
    return "常驻层每次对话自动生效，扩展规则按任务场景与技术栈动态召回";
  }
  return `已热同步至：${syncedFiles.value.map((f) => f.label).join(" / ")}`;
});

const unexcludedGitRepos = computed(() => {
  const excludedSet = new Set(
    (overview.value?.config.excludedWorkspaces || []).map((p) => p.toLowerCase())
  );
  return localGitRepos.value.filter((r) => !excludedSet.has(r.path.toLowerCase()));
});

// ───────────────────────── 数据加载 ─────────────────────────

function syncDrafts(ov: PersonaOverview) {
  overview.value = ov;
  setCachedPersonaOverview(ov);
  profileMarkdownDraft.value = ov.profileMarkdown;
  obsMarkdownDraft.value = ov.observationsMarkdown;
}

async function reload() {
  const [ov, cfg, repos] = await Promise.all([
    runWithErrorToast(notify, () => warmPersonaOverview({ forceRefresh: true })),
    window.myvibe.getAiConfig().catch(() => null),
    window.myvibe.listLocalGitRepos().catch(() => [])
  ]);
  if (ov) syncDrafts(ov);
  if (cfg) aiConfig.value = cfg;
  if (Array.isArray(repos)) {
    localGitRepos.value = repos;
    if (!simCwd.value && repos.length > 0) {
      const preferred = repos.find((r) => r.name.toLowerCase() === "myvibe") || repos[0];
      simCwd.value = preferred.path;
    }
  }
  void refreshAiSimPreview();
  refreshGatewayCatalog();
}

async function refreshLocalGitRepos() {
  try {
    localGitRepos.value = await window.myvibe.listLocalGitRepos();
  } catch {
    // 忽略自动发现异常
  }
}

async function patchConfig(patch: Record<string, unknown>, okMsg?: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.savePersonaConfig(toIpcPlain(patch)));
  if (!ov) return;
  syncDrafts(ov);
  emit("refresh-status");
  if (okMsg) notify(okMsg);
}

// ───────────────────────── 采集配置 ─────────────────────────

async function toggleCaptureEnabled() {
  const current = overview.value?.config.enabled ?? true;
  await patchConfig(
    { enabled: !current },
    !current ? "已开启潜移默化开发画像记录" : "已关闭开发画像记录与注入"
  );
}

async function changeCaptureMode(mode: "auto" | "review") {
  await patchConfig({ enabled: true, mode }, mode === "auto" ? "已切换为自动跨会话晋升" : "已切换为半自动待确认模式");
}

// ───────────────────────── 同步跳转 / 附件预览 ─────────────────────────

/** 依据已加载的 Agent 规则条目动态匹配已同步规则文件所属客户端，再跳转到「Agent 规则」页 */
async function jumpToSyncedAgent() {
  const firstPath = syncedFiles.value[0]?.path || "";
  let entries = getCachedAgentEntries();
  if (entries.length === 0) entries = await warmAgentRulesStore().catch(() => []);
  emit("jump-agents", resolveAgentIdForSyncedPath(firstPath, entries));
}

function openAttachmentPreview(names: string[], startIndex = 0) {
  if (!names || names.length === 0) return;
  const items = names.map((name) => {
    const ext = name.includes(".") ? name.split(".").pop()?.toUpperCase() : "";
    return {
      src: window.myvibe.getPersonaAttachmentUrl(name),
      title: name,
      sub: ext ? `${ext} 图片` : "对话截图"
    };
  });
  openGlobalLightbox(items, startIndex);
}

// ───────────────────────── AI 视角 ─────────────────────────

function switchToAiView() {
  rightViewMode.value = "ai";
  void refreshAiSimPreview();
}

function onSimIntentInput(v: string) {
  simIntent.value = v;
  scheduleAiSimPreview();
}

function onSimCwdChange(v: string) {
  simCwd.value = v;
  void refreshAiSimPreview();
}

// ───────────────────────── 长期画像规则 ─────────────────────────

function toggleAddRuleForm() {
  if (addingRule.value && rightViewMode.value === "rules") {
    addingRule.value = false;
    return;
  }
  editingRuleId.value = "";
  addingRule.value = true;
  rightViewMode.value = "rules";
}

function startEditRule(item: PersonaProfileItem) {
  addingRule.value = false;
  editingRuleId.value = item.id;
}

async function saveRuleForm(mode: "add" | "edit", draft: RuleFormDraft) {
  if (savingRule.value) return;
  const cleanRule = draft.rule.trim();
  if (!cleanRule) {
    notify("请填写规则正文", true);
    return;
  }
  if (mode === "edit" && !editingRuleId.value) return;

  const payload: UpsertPersonaRulePayload = {
    ...(mode === "edit" ? { id: editingRuleId.value } : {}),
    dimension: draft.dimension,
    scope: resolveDraftScope(draft),
    rule: cleanRule,
    when: draft.when.trim(),
    dont: draft.dont.trim(),
    pinned: draft.pinned
  };

  savingRule.value = true;
  try {
    const ov = await applyOverviewAction(() => window.myvibe.upsertPersonaRule(toIpcPlain(payload)));
    if (!ov) return;
    if (mode === "add") {
      addingRule.value = false;
      notify("已新增画像规则并同步各端");
    } else {
      editingRuleId.value = "";
      notify("已更新画像规则并同步各端");
    }
    emit("refresh-status");
    await refreshAiSimPreview();
  } finally {
    savingRule.value = false;
  }
}

async function removeProfileRule(itemId: string) {
  const ov = await applyOverviewAction(() => window.myvibe.deletePersonaProfileRule(itemId), {
    refreshStatus: true,
    preview: true,
    message: "已删除该条画像规则并同步规则文件"
  });
  if (ov && editingRuleId.value === itemId) editingRuleId.value = "";
}

// ───────────────────────── 原文 Markdown ─────────────────────────

async function saveProfileMd() {
  savingMd.value = true;
  try {
    const ov = await applyOverviewAction(
      () => window.myvibe.savePersonaMarkdown("profile", profileMarkdownDraft.value),
      { refreshStatus: true, preview: true, message: "核心画像 PROFILE.md 已保存并生效" }
    );
    if (ov) rightViewMode.value = "rules";
  } finally {
    savingMd.value = false;
  }
}

async function saveObsMd() {
  savingMd.value = true;
  try {
    const ov = await applyOverviewAction(
      () => window.myvibe.savePersonaMarkdown("observations", obsMarkdownDraft.value),
      { message: "观察候选池 OBSERVATIONS.md 已保存" }
    );
    if (ov) obsRawEdit.value = false;
  } finally {
    savingMd.value = false;
  }
}

// ───────────────────────── 会话采集 ─────────────────────────

async function syncSessionsSilent() {
  if (syncingSessions.value) return;
  syncingSessions.value = true;
  try {
    const report = await window.myvibe.syncPersonaAgentSessions();
    if (report && report.importedTurns > 0) {
      await reload();
      emit("refresh-status");
    }
  } catch {
    // 静默采集失败不阻塞页面展示
  } finally {
    syncingSessions.value = false;
  }
}

async function syncSessionsManual() {
  if (syncingSessions.value) return;
  syncingSessions.value = true;
  try {
    const report = await runWithErrorToast(notify, () => window.myvibe.syncPersonaAgentSessions());
    if (!report) return;
    if (report.importedTurns > 0) {
      await reload();
      emit("refresh-status");
      notify(`已扫描 ${report.scannedFiles} 个会话文件，新增 ${report.importedTurns} 轮`);
    } else {
      notify("会话已是最新，暂无新增");
    }
  } finally {
    syncingSessions.value = false;
  }
}

// ───────────────────────── 忽略目录 / Git 项目提取 ─────────────────────────

async function runGitScan(dirPath: string) {
  scanningGit.value = true;
  try {
    const res = await runWithErrorToast(notify, () => window.myvibe.scanGitRepoHabits(dirPath));
    await reload();
    emit("refresh-status");
    if (res) {
      notify(`已扫描 ${res.scannedCommits} 条提交并写入 ${res.queuedSignals} 条线索，可点击「立即提炼」`);
      if (res.queuedSignals > 0) leftTab.value = "inbox";
    }
  } finally {
    scanningGit.value = false;
  }
}

async function pickOtherGitRepo() {
  const dir = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择其他 Git 项目文件夹"));
  if (dir) await runGitScan(dir);
}

async function openDataFolder() {
  await runWithErrorToast(notify, () => window.myvibe.openDataDir());
}

// ───────────────────────── 快捷键 / 跳转高亮 ─────────────────────────

function onPersonaKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    if (rightViewMode.value === "markdown") {
      e.preventDefault();
      void saveProfileMd();
    } else if (leftTab.value === "candidates" && obsRawEdit.value) {
      e.preventDefault();
      void saveObsMd();
    }
  }
}

watch(
  () => props.focusJump?.seq,
  () => {
    const jump = props.focusJump;
    if (!jump) return;
    if (jump.tab === "candidates") {
      leftTab.value = "candidates";
      obsRawEdit.value = false;
    } else {
      rightViewMode.value = "rules";
      clearFiltersSeq.value++;
    }
    highlightedItemId.value = jump.itemId;
    if (highlightTimer) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      highlightedItemId.value = "";
    }, 2200);
    void nextTick(() => {
      document
        .getElementById(`persona-item-${jump.itemId}`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  },
  { immediate: true }
);

// 仅在本页活跃时监听全局键盘：KeepAlive 后台页不再吞掉 Ctrl+S
useActiveDomListeners(() => {
  window.addEventListener("keydown", onPersonaKeyDown);
  return () => window.removeEventListener("keydown", onPersonaKeyDown);
});

// ───────────────────────── 生命周期 / KeepAlive 刷新门控 ─────────────────────────

/** 原文编辑中（PROFILE.md / OBSERVATIONS.md）时禁止后台刷新覆盖草稿 */
function isEditingRawMarkdown(): boolean {
  return rightViewMode.value === "markdown" || obsRawEdit.value;
}

let stopPersonaWatch: (() => void) | undefined;
let stopReflectProgress: (() => void) | undefined;
// 首次挂载时 onActivated 紧随 onMounted 触发，跳过以免重复拉取
let skipFirstActivation = true;
// KeepAlive 活跃标记：后台期间收到的外部更新只记脏，回到前台再一次性补刷
let isActive = true;
let pendingExternalRefresh = false;

/** 外部（主进程 / 后台提炼）触发的刷新请求：后台页仅记脏，前台页遇原文编辑则跳过 */
function requestExternalRefresh() {
  if (!isActive) {
    pendingExternalRefresh = true;
    return;
  }
  if (!isEditingRawMarkdown()) void reload();
}

onMounted(() => {
  isActive = true;
  stopPersonaWatch = window.myvibe.onPersonaUpdated(requestExternalRefresh);
  stopReflectProgress = window.myvibe.onPersonaReflectProgress((trace) => {
    if (applyReflectProgress(trace)) requestExternalRefresh();
  });
  void reload();
  void syncSessionsSilent();
});

onDeactivated(() => {
  isActive = false;
});

// KeepAlive 回到本页：补刷后台期间错过的更新，否则静默刷新总览（原文编辑中跳过，避免覆盖草稿）
onActivated(() => {
  isActive = true;
  if (skipFirstActivation) {
    skipFirstActivation = false;
    return;
  }
  if (isEditingRawMarkdown()) return;
  if (pendingExternalRefresh) {
    pendingExternalRefresh = false;
    void reload();
    return;
  }
  void warmPersonaOverview({ forceRefresh: true })
    .then((ov) => {
      if (!isEditingRawMarkdown()) syncDrafts(ov);
    })
    .catch(() => {});
  refreshGatewayCatalog();
});

onBeforeUnmount(() => {
  stopReflectTimer();
  disposeAiSim();
  if (highlightTimer) window.clearTimeout(highlightTimer);
  stopPersonaWatch?.();
  stopReflectProgress?.();
});
</script>
