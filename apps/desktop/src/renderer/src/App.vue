<template>
  <div class="window-frame">
    <!-- 42px 极简一体化顶栏：4 核心页签直达 +「更多」管控收纳 + 弹性拖拽留白 +「设置」下拉 -->
    <AppTopNav
      :active-tab="activeTab"
      :is-electron="isElectron"
      :version="status?.version"
      :persona-count="personaBadgeCount"
      :persona-error="personaErrorActive"
      :agents-count="agentInstalledCount"
      :ai-count="gatewayModelCount"
      :has-update="hasAppUpdate"
      :update-phase="updatePhase"
      :overlay-open="globalSearchOpen"
      @select-tab="activeTab = $event"
      @open-search="globalSearchOpen = true"
      @open-mcp="mcpConnectOpen = true"
      @reset-layout="handleResetLayout"
      @check-update="onCheckUpdate"
      @notify="showToast"
    />

    <div class="app-shell">
      <main class="main-area">
        <section class="workspace-body" @click="bindMarkdownImageLightbox">
          <!-- 10 个主页面常驻缓存：切页保留滚动/筛选/编辑态，跳转仍经 props 的 seq 驱动 -->
          <KeepAlive :max="12">
            <VaultView
              v-if="activeTab === 'vault'"
              key="vault"
              :external-jump="vaultJump"
              :quick-note-refresh-seq="quickNoteRefreshSeq"
              :quick-note-organize-seq="quickNoteOrganizeSeq"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @draft-note="onDraftNoteFromVault"
              @practice-from-vault="onJumpPracticeFromVault"
              @jump-note="onJumpNote"
              @jump-ai="activeTab = 'ai'"
            />
            <BricksView
              v-else-if="activeTab === 'bricks'"
              key="bricks"
              :focus-target-id="brickTargetId"
              :focus-seq="brickJumpSeq"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @jump-note="onJumpNote"
            />
            <NotesView
              v-else-if="activeTab === 'notes'"
              key="notes"
              :focus-target-id="noteTargetId"
              :focus-seq="noteJumpSeq"
              :draft-seed="noteDraftSeed"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @jump-brick="onJumpBrick"
            />
            <PracticeView
              v-else-if="activeTab === 'practice'"
              key="practice"
              :focus-jump="practiceJump"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @jump-vault="onJumpVault"
              @jump-note="onJumpNote"
              @jump-ai="activeTab = 'ai'"
            />
            <InterviewView
              v-else-if="activeTab === 'interview'"
              key="interview"
              @notify="showToast"
              @jump-note="onJumpNote"
            />
            <QuizView
              v-else-if="activeTab === 'quiz'"
              key="quiz"
              @notify="showToast"
            />
            <PersonaView
              v-else-if="activeTab === 'persona'"
              key="persona"
              :focus-jump="personaJump"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @jump-ai="activeTab = 'ai'"
              @jump-note="onJumpNote"
              @jump-agents="(id) => (id ? onJumpAgent(id) : (activeTab = 'agents'))"
            />
            <AgentRulesView
              v-else-if="activeTab === 'agents'"
              key="agents"
              :focus-agent-id="agentTargetId"
              :focus-seq="agentJumpSeq"
              :focus-project-jump="agentProjectJump"
              @notify="showToast"
              @refresh-status="refreshStatus"
              @catalog-updated="agentInstalledCount = $event"
            />
            <AiGatewayView
              v-else-if="activeTab === 'ai'"
              key="ai"
              :focus-model-id="aiTargetModelId"
              :focus-seq="aiJumpSeq"
              @notify="showToast"
              @catalog-updated="gatewayModelCount = $event"
            />
            <ExportView
              v-else
              key="export"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @jump-vault="onJumpVault"
              @jump-brick="onJumpBrick"
              @jump-note="onJumpNote"
              @jump-persona="activeTab = 'persona'"
              @jump-ai="activeTab = 'ai'"
            />
          </KeepAlive>
        </section>
      </main>
    </div>

    <GlobalSearchModal
      :visible="globalSearchOpen"
      @close="globalSearchOpen = false"
      @jump-vault="onJumpVault"
      @jump-note="onJumpNote"
      @jump-brick="onJumpBrick"
      @select-dialogue="onSelectDialogue"
      @jump-persona="onJumpPersona"
      @jump-agent="onJumpAgent"
      @jump-project-rule="onJumpProjectRule"
      @jump-ai="onJumpAi"
    />

    <ImageLightbox />

    <AppUpdateBanner
      :open-seq="updateOpenSeq"
      @update-available="hasAppUpdate = $event"
      @phase-change="updatePhase = $event"
      @notify="showToast"
    />

    <McpConnectModal :visible="mcpConnectOpen" @close="mcpConnectOpen = false" @notify="showToast" />

    <div v-if="toast" class="toast" :class="{ 'is-error': toastIsError }">{{ toast }}</div>
  </div>
</template>

<script setup lang="ts">
/**
 * 拾叶 · MyVibe 主布局壳：
 * - 自适应桌面 Electron 无边框顶栏与纯浏览器调试视图
 * - 全局主导航收敛至顶部 `AppTopNav`（无常驻左侧边栏，释放全宽内容视口）
 */
import type { GatewayCatalogResult, PersonaOverview, ProjectRuleFileKey, WorkbenchStatus } from "@myvibe/core";
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppTopNav from "./components/common/AppTopNav.vue";
import AppUpdateBanner from "./components/common/AppUpdateBanner.vue";
import McpConnectModal from "./components/common/McpConnectModal.vue";
import GlobalSearchModal from "./components/common/GlobalSearchModal.vue";
import ImageLightbox from "./components/common/ImageLightbox.vue";
import TabLoadingSkeleton from "./components/common/TabLoadingSkeleton.vue";
import type { NoteDraftSeed } from "./components/VaultView.vue";

// 按页签懒加载 10 个重视图，首屏仅加载当前激活页签，切换首次加载时展示结构骨架屏避免白屏闪烁
const VaultView = defineAsyncComponent({ loader: () => import("./components/VaultView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const BricksView = defineAsyncComponent({ loader: () => import("./components/BricksView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const NotesView = defineAsyncComponent({ loader: () => import("./components/NotesView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const PracticeView = defineAsyncComponent({ loader: () => import("./components/PracticeView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const InterviewView = defineAsyncComponent({ loader: () => import("./components/InterviewView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const QuizView = defineAsyncComponent({ loader: () => import("./components/QuizView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const PersonaView = defineAsyncComponent({ loader: () => import("./components/PersonaView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const AgentRulesView = defineAsyncComponent({ loader: () => import("./components/AgentRulesView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const AiGatewayView = defineAsyncComponent({ loader: () => import("./components/AiGatewayView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
const ExportView = defineAsyncComponent({ loader: () => import("./components/ExportView.vue"), loadingComponent: TabLoadingSkeleton, delay: 40 });
import { resetAllLayoutProportions } from "./components/common/useResizablePane.js";
import { getCachedAgentEntries, warmAgentRulesStore } from "./utils/agentRulesStore.js";
import { runWithErrorToast } from "./utils/errorToast.js";
import { bindMarkdownImageLightbox, closeGlobalLightbox } from "./utils/lightboxBus.js";
import { mountGlobalMicroTip } from "./utils/microTip.js";
import { getUiSessionState, patchUiSessionState } from "./utils/uiSessionStore.js";
import {
  getCachedGatewayCatalog, getCachedPersonaOverview, getCachedStatus,
  warmAllProjectRules, warmGatewayCatalog, warmPersonaOverview, warmWorkbenchStatus
} from "./utils/workbenchSwrStore.js";

type TabId = "vault" | "bricks" | "notes" | "practice" | "interview" | "quiz" | "persona" | "agents" | "ai" | "export";

function gatewayCountOf(cat: GatewayCatalogResult | null): number | null {
  return cat?.ok ? cat.totalCount : null;
}

function personaBadgeOf(ov: PersonaOverview | null): number | null {
  if (!ov) return null;
  const pending = ov.totalPendingCount ?? ov.runtime.pendingCount;
  return pending > 0 ? pending : ov.coreBulletCount > 0 ? ov.coreBulletCount : null;
}

function personaErrorOf(ov: PersonaOverview | null): boolean {
  return Boolean(ov?.runtime.lastErrorCode && ov.runtime.lastErrorCode !== "NONE");
}

const isElectron = window.myvibe.isElectron !== false;
if (typeof document !== "undefined") {
  document.documentElement.classList.toggle("is-electron", isElectron);
}
const VALID_TAB_IDS = new Set<TabId>([
  "vault", "bricks", "notes", "practice", "interview", "quiz", "persona", "agents", "ai", "export"
]);
const storedTab = getUiSessionState().activeTab;
const activeTab = ref<TabId>(storedTab && VALID_TAB_IDS.has(storedTab) ? storedTab : "vault");
watch(activeTab, (nextTab) => {
  patchUiSessionState({ activeTab: nextTab });
});
// 冷启动先读 SWR 缓存首帧直出（版本号/计数），避免假版本号与空徽标闪烁
const initialCachedPersona = getCachedPersonaOverview();
const status = ref<WorkbenchStatus | null>(getCachedStatus());
const hasAppUpdate = ref(false);
const updatePhase = ref("idle");
const updateOpenSeq = ref(0);
const mcpConnectOpen = ref(false);
const toast = ref("");
const toastIsError = ref(false);
const globalSearchOpen = ref(false);
const vaultJump = ref<{ id: string; query?: string; locator?: string; seq: number } | null>(null);
const noteTargetId = ref<string | null>(null);
const noteJumpSeq = ref(0);
const noteDraftSeed = ref<(NoteDraftSeed & { seq: number }) | null>(null);
const brickTargetId = ref<string | null>(null);
const brickJumpSeq = ref(0);
const practiceJump = ref<{ vaultId?: string; vaultTitle?: string; openGenerateModal?: boolean; seq: number } | null>(null);
const personaJump = ref<{ itemId: string; tab: "rules" | "candidates"; seq: number } | null>(null);
const agentTargetId = ref<string | null>(null);
const agentJumpSeq = ref(0);
const agentProjectJump = ref<{ repoPath: string; fileKey: ProjectRuleFileKey; seq: number } | null>(null);
const aiTargetModelId = ref<string | null>(null);
const aiJumpSeq = ref(0);
const quickNoteRefreshSeq = ref(0);
const quickNoteOrganizeSeq = ref(0);
const initialCachedAgents = getCachedAgentEntries();
const gatewayModelCount = ref<number | null>(gatewayCountOf(getCachedGatewayCatalog()));
const personaBadgeCount = ref<number | null>(personaBadgeOf(initialCachedPersona));
const agentInstalledCount = ref<number | null>(
  initialCachedAgents.length > 0
    ? initialCachedAgents.filter((e) => e.clientInstalled || e.fileExists).length
    : null
);
const personaErrorActive = ref(personaErrorOf(initialCachedPersona));
let jumpSeq = 0;
let toastTimer: number | undefined;
let secondaryBadgesTimer: number | undefined;
let stopPersonaListener: (() => void) | undefined;
let stopMicroTip: (() => void) | undefined;
let stopLayoutResetListener: (() => void) | undefined;
let stopNavigateTabListener: (() => void) | undefined;
let stopTrayJumpListener: (() => void) | undefined;
let stopQuickNoteSavedListener: (() => void) | undefined;

function showToast(msg: string, isError = false) {
  toast.value = msg;
  toastIsError.value = isError;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = "";
    toastIsError.value = false;
  }, isError ? 4200 : 2800);
}

async function refreshActiveStatus() {
  const res = await runWithErrorToast(showToast, () => warmWorkbenchStatus({ forceRefresh: true }));
  if (res) status.value = res;
}

// 次级顶栏徽标（模型网关 / 画像 / Agent 规则）不阻塞当前激活页签首屏，可单独延后拉取
function refreshSecondaryBadges(forceRefresh = false): void {
  void warmGatewayCatalog()
    .then((cat) => {
      const count = gatewayCountOf(cat);
      if (count !== null) gatewayModelCount.value = count;
    })
    .catch(() => {});
  void warmPersonaOverview({ forceRefresh })
    .then((ov) => {
      personaErrorActive.value = personaErrorOf(ov);
      personaBadgeCount.value = personaBadgeOf(ov);
    })
    .catch(() => {});
  void warmAgentRulesStore()
    .then((list) => {
      agentInstalledCount.value = list.filter((e) => e.clientInstalled || e.fileExists).length;
    })
    .catch(() => {});
}

async function refreshStatus() {
  await refreshActiveStatus();
  refreshSecondaryBadges(true);
  // 静默预热全部项目级规则，Ctrl+K 打开即可命中
  void warmAllProjectRules().catch(() => {});
}

function onJumpVault(payload: { id: string; query?: string; locator?: string }) {
  activeTab.value = "vault";
  vaultJump.value = { id: payload.id, query: payload.query ?? "", locator: payload.locator, seq: ++jumpSeq };
}

function onJumpNote(id: string) {
  noteDraftSeed.value = null;
  noteTargetId.value = id;
  noteJumpSeq.value = ++jumpSeq;
  activeTab.value = "notes";
}

function onJumpBrick(id: string) {
  brickTargetId.value = id;
  brickJumpSeq.value = ++jumpSeq;
  activeTab.value = "bricks";
}

async function onSelectDialogue(payload: {
  title: string;
  copyText: string;
  conversationUri?: string;
}) {
  try {
    await navigator.clipboard.writeText(payload.copyText);
    showToast(payload.conversationUri ? "已复制历史对话摘要与会话链接" : "已复制历史对话摘要");
  } catch {
    showToast(payload.conversationUri ? `会话链接：${payload.conversationUri}` : payload.title);
  }
}

function onJumpPersona(payload: { itemId: string; tab: "rules" | "candidates" }) {
  personaJump.value = { itemId: payload.itemId, tab: payload.tab, seq: ++jumpSeq };
  activeTab.value = "persona";
}

function onJumpAgent(agentId: string) {
  agentProjectJump.value = null;
  agentTargetId.value = agentId;
  agentJumpSeq.value = ++jumpSeq;
  activeTab.value = "agents";
}

function onJumpProjectRule(payload: { repoPath: string; fileKey: ProjectRuleFileKey }) {
  agentTargetId.value = null;
  agentProjectJump.value = { repoPath: payload.repoPath, fileKey: payload.fileKey, seq: ++jumpSeq };
  activeTab.value = "agents";
}

function onJumpAi(modelId: string) {
  aiTargetModelId.value = modelId;
  aiJumpSeq.value = ++jumpSeq;
  activeTab.value = "ai";
}

function onDraftNoteFromVault(seed: NoteDraftSeed) {
  noteTargetId.value = null;
  noteDraftSeed.value = { ...seed, seq: ++jumpSeq };
  activeTab.value = "notes";
}

function onJumpPracticeFromVault(payload: { vaultId: string; vaultTitle: string }) {
  practiceJump.value = {
    vaultId: payload.vaultId,
    vaultTitle: payload.vaultTitle,
    openGenerateModal: true,
    seq: ++jumpSeq
  };
  activeTab.value = "practice";
}

function handleResetLayout() {
  resetAllLayoutProportions();
  showToast("已恢复默认分栏比例");
}

function onCheckUpdate() {
  if (hasAppUpdate.value || ["available", "downloading", "downloaded"].includes(updatePhase.value)) {
    updateOpenSeq.value += 1;
    return;
  }
  updateOpenSeq.value += 1;
  void runWithErrorToast(showToast, async () => {
    const res = await window.myvibe.checkForUpdates();
    if (res?.phase === "dev") {
      showToast("开发模式下不自动检测更新，打包安装后自动启用");
    } else if (res?.phase === "not-available") {
      showToast(`当前已是最新版本 (v${res.currentVersion})`);
    }
    return res;
  });
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (document.querySelector('[data-practice-generating="true"], [data-quick-note-organizing="true"]')) return;
    globalSearchOpen.value = !globalSearchOpen.value;
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "0" || e.code === "Digit0")) {
    e.preventDefault();
    handleResetLayout();
  }
}

// 切换路由或打开顶部搜索框时收起图片灯箱，避免灯箱高 z-index 压住全局搜索框
watch([activeTab, globalSearchOpen], ([nextTab, searchOpen], [prevTab]) => {
  if (searchOpen || nextTab !== prevTab) {
    closeGlobalLightbox();
  }
});

onMounted(() => {
  window.addEventListener("keydown", onGlobalKeyDown);
  stopMicroTip = mountGlobalMicroTip();
  stopPersonaListener = window.myvibe.onPersonaUpdated(() => {
    void refreshStatus();
  });
  stopLayoutResetListener = window.myvibe.onLayoutReset?.(() => {
    handleResetLayout();
  });
  stopNavigateTabListener = window.myvibe.onNavigateTab?.((tab) => {
    if (VALID_TAB_IDS.has(tab)) {
      activeTab.value = tab;
    }
  });
  stopTrayJumpListener = window.myvibe.onTrayJump?.((payload) => {
    if (payload.vaultId) {
      onJumpVault({ id: payload.vaultId });
    } else if (payload.noteId) {
      onJumpNote(payload.noteId);
    } else if (payload.brickId) {
      onJumpBrick(payload.brickId);
    } else if (payload.tab && VALID_TAB_IDS.has(payload.tab)) {
      activeTab.value = payload.tab;
    }
    if (payload.openQuickNoteOrganize) {
      activeTab.value = "vault";
      quickNoteOrganizeSeq.value += 1;
    }
    if (payload.openGlobalSearch) {
      globalSearchOpen.value = true;
    }
  });
  stopQuickNoteSavedListener = window.myvibe.onQuickNoteSaved?.(() => {
    quickNoteRefreshSeq.value += 1;
    void refreshStatus();
  });
  // 冷启动优先保障当前激活页签首屏 IPC，次级徽标计数延后 300ms 拉取
  secondaryBadgesTimer = window.setTimeout(() => {
    secondaryBadgesTimer = undefined;
    refreshSecondaryBadges();
    void warmAllProjectRules().catch(() => {});
  }, 300);
  void refreshActiveStatus();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeyDown);
  stopMicroTip?.();
  stopPersonaListener?.();
  stopLayoutResetListener?.();
  stopNavigateTabListener?.();
  stopTrayJumpListener?.();
  stopQuickNoteSavedListener?.();
  if (toastTimer) window.clearTimeout(toastTimer);
  if (secondaryBadgesTimer) window.clearTimeout(secondaryBadgesTimer);
});
</script>
