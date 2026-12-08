<template>
  <div class="window-frame">
    <!-- 自定义 38px 顶部标题栏：Electron 下保留桌面中文菜单与右控区避让，纯浏览器下铺满展示 -->
    <header class="titlebar" :class="{ 'is-browser': !isElectron }">
      <template v-if="isElectron">
        <div class="titlebar-menus">
          <button type="button" class="titlebar-menu-btn" @click="openMenu('app', $event)">应用</button>
          <button type="button" class="titlebar-menu-btn" @click="openMenu('edit', $event)">编辑</button>
          <button type="button" class="titlebar-menu-btn" @click="openMenu('view', $event)">视图</button>
          <button
            type="button"
            class="titlebar-menu-btn"
            data-tip="恢复侧边栏与分栏默认宽度 (Ctrl+Shift+0)"
            @click="handleResetLayout"
          >
            默认比例
          </button>
        </div>
        <span class="titlebar-sep" aria-hidden="true" />
      </template>
      <template v-else>
        <div class="titlebar-menus">
          <button
            type="button"
            class="titlebar-menu-btn"
            data-tip="恢复侧边栏与分栏默认宽度 (Ctrl+Shift+0)"
            @click="handleResetLayout"
          >
            默认比例
          </button>
        </div>
        <span class="titlebar-sep" aria-hidden="true" />
      </template>
      <div class="breadcrumb">
        <span class="breadcrumb-muted">拾叶 · MyVibe</span>
        <span class="breadcrumb-muted">/</span>
        <span>{{ currentTabLabel }}</span>
      </div>
      <button
        v-if="personaErrorActive"
        type="button"
        class="titlebar-persona-warn"
        data-tip="点击查看画像提炼异常原因"
        @click="activeTab = 'persona'"
      >
        <LineIcon name="alert" :size="12" />
        <span>画像提炼异常</span>
      </button>
      <button
        type="button"
        class="titlebar-search-btn"
        :class="{ 'is-electron-end': isElectron }"
        title="全局搜索文件、笔记与代码轮子 (Ctrl+K)"
        @click="globalSearchOpen = true"
      >
        <LineIcon name="search" :size="13" />
        <span>全局搜索</span>
        <kbd class="titlebar-kbd">Ctrl K</kbd>
      </button>
      <span v-if="!isElectron" class="env-pill">浏览器实时调试模式</span>
    </header>

    <div
      ref="shellRef"
      class="app-shell"
      :class="{ 'is-collapsed': collapsed, 'is-resizing': isResizing }"
      :style="{ '--sidebar-width': `${sidebarWidth}px` }"
    >
      <!-- 侧边栏严格遵守 prefs/admin-sidebar：仅顶部品牌区触发折叠，展开态支持高性能拖拽拉伸，收起态锁死禁拖 -->
      <aside class="sidebar" @transitionend="onSidebarTransitionEnd">
        <div
          class="sidebar-brand"
          role="button"
          tabindex="0"
          :title="collapsed ? '展开侧边栏（拾叶 · MyVibe）' : '收起侧边栏'"
          @click="toggleCollapse"
          @keydown.enter.prevent="toggleCollapse"
          @keydown.space.prevent="toggleCollapse"
        >
          <div class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 256 256" width="30" height="30" fill="none">
              <rect x="6" y="6" width="244" height="244" rx="64" fill="#161D29" stroke="#3A4350" stroke-width="6" />
              <path
                d="M66 190 C66 108 118 62 191 61 C191 138 142 189 66 190 Z"
                stroke="#FFFFFF"
                stroke-width="18"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M70 186 C106 146 140 118 180 94"
                stroke="#FFFFFF"
                stroke-width="18"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <circle cx="181" cy="182" r="20" fill="#FFFFFF" />
            </svg>
          </div>
          <div class="brand-text">
            <div class="brand-title-row">
              <span class="brand-title">拾叶</span>
              <span class="brand-tag">MYVIBE</span>
            </div>
            <div class="brand-sub">{{ status?.version ? `v${status.version}` : '' }}</div>
          </div>
        </div>

        <nav class="sidebar-nav">
          <button
            v-for="tab in navTabs"
            :key="tab.id"
            class="nav-item"
            :class="{ active: activeTab === tab.id }"
            :title="collapsed ? tab.label : ''"
            @click="activeTab = tab.id"
          >
            <span class="nav-icon"><LineIcon :name="tab.icon" :size="16" /></span>
            <span class="nav-label">{{ tab.label }}</span>
            <span v-if="tab.count !== null" class="nav-badge">{{ tab.count }}</span>
          </button>
        </nav>
      </aside>

      <!-- 高性能手动拖拽拉伸热区（仅展开态可用；收起态锁定窄栏禁止拖拽） -->
      <div
        v-if="!collapsed"
        class="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整侧边栏宽度"
        title="拖拽调整侧边栏宽度（双击恢复默认）"
        @pointerdown="onResizeStart"
        @dblclick="resetSidebarWidth"
      />

      <main class="main-area">
        <section class="workspace-body" @click="bindMarkdownImageLightbox">
          <!-- 7 个主页面常驻缓存：切页保留滚动/筛选/编辑态，跳转仍经 props 的 seq 驱动 -->
          <KeepAlive :max="7">
            <VaultView
              v-if="activeTab === 'vault'"
              key="vault"
              :external-jump="vaultJump"
              @refresh-status="refreshStatus"
              @notify="showToast"
              @draft-note="onDraftNoteFromVault"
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

    <div v-if="toast" class="toast" :class="{ 'is-error': toastIsError }">{{ toast }}</div>
  </div>
</template>

<script setup lang="ts">
/**
 * 拾叶 · MyVibe 主布局壳：
 * - 自适应桌面 Electron 标题栏与纯浏览器调试视图
 * - 侧边栏严格遵守 prefs/admin-sidebar（顶部 Logo 折叠、展开态 rAF 拉伸、收起态锁定禁拖）
 */
import type { GatewayCatalogResult, PersonaOverview, ProjectRuleFileKey, WorkbenchStatus } from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { AppMenuKey } from "../../shared/ipcContract.js";
import AiGatewayView from "./components/AiGatewayView.vue";
import AgentRulesView from "./components/AgentRulesView.vue";
import BricksView from "./components/BricksView.vue";
import GlobalSearchModal from "./components/common/GlobalSearchModal.vue";
import ImageLightbox from "./components/common/ImageLightbox.vue";
import ExportView from "./components/ExportView.vue";
import LineIcon from "./components/icons/LineIcon.vue";
import NotesView from "./components/NotesView.vue";
import PersonaView from "./components/PersonaView.vue";
import VaultView, { type NoteDraftSeed } from "./components/VaultView.vue";
import { resetAllLayoutProportions } from "./components/common/useResizablePane.js";
import { useResizableSidebar } from "./composables/useResizableSidebar.js";
import { getCachedAgentEntries, warmAgentRulesStore } from "./utils/agentRulesStore.js";
import { runWithErrorToast } from "./utils/errorToast.js";
import type { LineIconName } from "./utils/i18nLabels.js";
import { bindMarkdownImageLightbox, closeGlobalLightbox } from "./utils/lightboxBus.js";
import { mountGlobalMicroTip } from "./utils/microTip.js";
import { getUiSessionState, patchUiSessionState } from "./utils/uiSessionStore.js";
import {
  getCachedGatewayCatalog,
  getCachedPersonaOverview,
  getCachedStatus,
  warmAllProjectRules,
  warmGatewayCatalog,
  warmPersonaOverview,
  warmWorkbenchStatus
} from "./utils/workbenchSwrStore.js";

type TabId = "vault" | "bricks" | "notes" | "persona" | "agents" | "ai" | "export";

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
const VALID_TAB_IDS = new Set<TabId>(["vault", "bricks", "notes", "persona", "agents", "ai", "export"]);
const storedTab = getUiSessionState().activeTab;
const activeTab = ref<TabId>(storedTab && VALID_TAB_IDS.has(storedTab) ? storedTab : "vault");
watch(activeTab, (nextTab) => {
  patchUiSessionState({ activeTab: nextTab });
});
const {
  shellRef,
  collapsed,
  isResizing,
  sidebarWidth,
  toggleCollapse,
  onResizeStart,
  resetSidebarWidth
} = useResizableSidebar();
// 冷启动先读 SWR 缓存首帧直出（版本号/计数），避免假版本号与空徽标闪烁
const initialCachedPersona = getCachedPersonaOverview();
const status = ref<WorkbenchStatus | null>(getCachedStatus());
const toast = ref("");
const toastIsError = ref(false);
const globalSearchOpen = ref(false);
const vaultJump = ref<{ id: string; query?: string; locator?: string; seq: number } | null>(null);
const noteTargetId = ref<string | null>(null);
const noteJumpSeq = ref(0);
const noteDraftSeed = ref<(NoteDraftSeed & { seq: number }) | null>(null);
const brickTargetId = ref<string | null>(null);
const brickJumpSeq = ref(0);
const personaJump = ref<{ itemId: string; tab: "rules" | "candidates"; seq: number } | null>(null);
const agentTargetId = ref<string | null>(null);
const agentJumpSeq = ref(0);
const agentProjectJump = ref<{ repoPath: string; fileKey: ProjectRuleFileKey; seq: number } | null>(null);
const aiTargetModelId = ref<string | null>(null);
const aiJumpSeq = ref(0);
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
let stopPersonaListener: (() => void) | undefined;
let stopMicroTip: (() => void) | undefined;
let stopLayoutResetListener: (() => void) | undefined;

const navTabs = computed<Array<{ id: TabId; icon: LineIconName; label: string; count: number | null }>>(() => [
  { id: "vault", icon: "folder", label: "文件台", count: status.value?.totalVaultFiles ?? 0 },
  { id: "bricks", icon: "blocks", label: "代码轮子", count: status.value?.totalBricks ?? 0 },
  { id: "notes", icon: "book", label: "经验笔记", count: status.value?.totalNotes ?? 0 },
  { id: "persona", icon: "user", label: "开发画像", count: personaBadgeCount.value },
  { id: "agents", icon: "terminal", label: "Agent 规则", count: agentInstalledCount.value },
  { id: "ai", icon: "sparkles", label: "模型网关", count: gatewayModelCount.value },
  { id: "export", icon: "shield", label: "备份与安检", count: null }
]);

const currentTabLabel = computed(
  () => navTabs.value.find((t) => t.id === activeTab.value)?.label || "文件台"
);

function onSidebarTransitionEnd(e: TransitionEvent) {
  if (e.propertyName === "width") {
    window.dispatchEvent(new Event("resize"));
  }
}

function openMenu(menuKey: AppMenuKey, event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null;
  const rect = el?.getBoundingClientRect();
  void runWithErrorToast(showToast, () =>
    window.myvibe.popupMenu(menuKey, rect ? rect.left : undefined, rect ? rect.bottom + 4 : undefined)
  );
}

function showToast(msg: string, isError = false) {
  toast.value = msg;
  toastIsError.value = isError;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = "";
    toastIsError.value = false;
  }, isError ? 4200 : 2800);
}

async function refreshStatus() {
  const res = await runWithErrorToast(showToast, () => warmWorkbenchStatus({ forceRefresh: true }));
  if (res) status.value = res;
  void warmGatewayCatalog()
    .then((cat) => {
      const count = gatewayCountOf(cat);
      if (count !== null) gatewayModelCount.value = count;
    })
    .catch(() => {});
  void warmPersonaOverview()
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

function handleResetLayout() {
  resetAllLayoutProportions();
  showToast("已恢复默认分栏比例");
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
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
  void refreshStatus();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeyDown);
  stopMicroTip?.();
  stopPersonaListener?.();
  stopLayoutResetListener?.();
  if (toastTimer) window.clearTimeout(toastTimer);
});
</script>
