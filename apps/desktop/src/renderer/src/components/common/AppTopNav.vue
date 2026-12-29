<template>
  <header class="topbar" :class="{ 'is-browser': !isElectron }">
    <div class="topbar-left">
      <div class="topbar-brand" title="拾叶 · MyVibe">
        <span class="topbar-brand-mark" aria-hidden="true">
          <svg viewBox="0 0 256 256" width="22" height="22" fill="none">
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
        </span>
        <span class="topbar-brand-title">拾叶</span>
      </div>

      <span class="topbar-sep" aria-hidden="true" />

      <nav class="topbar-nav" aria-label="主工作区导航">
        <button
          v-for="tab in primaryTabs"
          :key="tab.id"
          type="button"
          :data-tab-id="tab.id"
          class="topbar-tab nav-item"
          :class="{ active: activeTab === tab.id }"
          @click="selectTab(tab.id, $event)"
        >
          {{ tab.label }}
        </button>
      </nav>

      <span class="topbar-sep is-subtle" aria-hidden="true" />

      <div ref="moreAnchorRef" class="topbar-dropdown-anchor">
        <button
          type="button"
          data-testid="topbar-more-btn"
          class="topbar-tab topbar-more-btn"
          :class="{ active: Boolean(activeSecondaryTab) || openMenu === 'more' }"
          aria-haspopup="menu"
          :aria-expanded="openMenu === 'more'"
          :data-tip="personaError ? '画像提炼异常，点击查看系统管控项' : '开发画像、Agent 规则、模型网关与备份安检'"
          @click="toggleMenu('more', $event)"
        >
          <span>{{ activeSecondaryTab ? activeSecondaryTab.label : "更多" }}</span>
          <span v-if="personaError" class="topbar-alert-dot" aria-label="画像提炼异常" />
          <LineIcon name="chevron-down" :size="12" />
        </button>

        <div v-if="openMenu === 'more'" class="topbar-popover is-more" role="menu" aria-label="系统与管控">
          <button
            v-for="item in secondaryTabs"
            :key="item.id"
            type="button"
            role="menuitem"
            :data-tab-id="item.id"
            class="topbar-menu-item nav-item"
            :class="{ active: activeTab === item.id }"
            @click="selectTab(item.id, $event)"
          >
            <LineIcon :name="item.icon" :size="14" />
            <span class="topbar-menu-label">{{ item.label }}</span>
            <span v-if="item.alert" class="topbar-menu-alert">异常</span>
            <span v-else-if="item.count !== null" class="topbar-menu-badge">{{ item.count }}</span>
          </button>
        </div>
      </div>
    </div>

    <div class="topbar-drag-spacer" aria-hidden="true" />

    <div class="topbar-actions">
      <button
        type="button"
        data-testid="topbar-search-btn"
        class="topbar-search-btn"
        data-tip="全局搜索 (Ctrl+K)"
        @click="onClickSearch"
      >
        <LineIcon name="search" :size="13" />
        <span class="topbar-search-text">搜索</span>
        <kbd class="topbar-kbd">Ctrl K</kbd>
      </button>

      <button
        type="button"
        data-testid="topbar-theme-btn"
        class="topbar-theme-btn"
        :data-tip="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
        :aria-label="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
        @click="toggleTheme"
      >
        <LineIcon :name="theme === 'dark' ? 'sun' : 'moon'" :size="14" />
      </button>

      <div ref="settingsAnchorRef" class="topbar-dropdown-anchor">
        <button
          type="button"
          data-testid="topbar-settings-btn"
          class="topbar-settings-btn"
          :class="{ active: openMenu === 'settings' }"
          aria-haspopup="menu"
          :aria-expanded="openMenu === 'settings'"
          aria-label="应用与视图设置"
          @click="toggleMenu('settings', $event)"
        >
          <LineIcon name="settings" :size="14" />
          <span class="topbar-settings-text">设置</span>
        </button>

        <div v-if="openMenu === 'settings'" class="topbar-popover is-settings" role="menu" aria-label="应用与视图设置">
          <button
            v-if="isElectron"
            type="button"
            role="menuitem"
            class="topbar-menu-item"
            @click="triggerOpenQuickNote"
          >
            <span class="topbar-menu-label">随手记小窗</span>
            <kbd class="topbar-menu-kbd">Alt+Shift+N</kbd>
          </button>
          <button
            v-if="isElectron && winCtxSupported"
            type="button"
            role="menuitem"
            class="topbar-menu-item"
            data-tip="右键桌面或文件夹空白区快速打开随手记"
            @click="toggleWinContextMenu"
          >
            <span class="topbar-menu-label">桌面右键「随手记」</span>
            <kbd class="topbar-menu-kbd">{{ winCtxEnabled ? "已开启" : "未开启" }}</kbd>
          </button>
          <div v-if="isElectron" class="topbar-popover-sep" />
          <button type="button" role="menuitem" class="topbar-menu-item" @click="triggerResetLayout">
            <span class="topbar-menu-label">恢复默认比例</span>
            <kbd class="topbar-menu-kbd">Ctrl+Shift+0</kbd>
          </button>
          <button type="button" role="menuitem" class="topbar-menu-item" @click="triggerOpenDataDir">
            <span class="topbar-menu-label">打开本地数据目录</span>
          </button>
          <button
            v-if="isElectron"
            type="button"
            role="menuitem"
            class="topbar-menu-item"
            @click="triggerOpenMcpConnect"
          >
            <span class="topbar-menu-label">接入 DSH（MCP）</span>
          </button>
          <button
            v-if="isElectron"
            type="button"
            role="menuitem"
            class="topbar-menu-item"
            @click="triggerCheckUpdate"
          >
            <span class="topbar-menu-label">{{ updateMenuLabel }}</span>
            <span v-if="updateMenuBadge" class="topbar-menu-alert">{{ updateMenuBadge }}</span>
          </button>

          <div v-if="isElectron" class="topbar-zoom-row" @mousedown.stop>
            <span class="topbar-zoom-label">界面缩放</span>
            <div class="topbar-zoom-ctrl">
              <button
                type="button"
                class="topbar-zoom-btn"
                :disabled="zoomPercent <= 50"
                aria-label="缩小界面"
                @click="runWindowAction('zoomOut', false)"
              >
                -
              </button>
              <button
                type="button"
                class="topbar-zoom-val"
                data-tip="恢复 100%"
                @click="runWindowAction('resetZoom', false)"
              >
                {{ zoomPercent }}%
              </button>
              <button
                type="button"
                class="topbar-zoom-btn"
                :disabled="zoomPercent >= 200"
                aria-label="放大界面"
                @click="runWindowAction('zoomIn', false)"
              >
                +
              </button>
            </div>
          </div>

          <div class="topbar-popover-sep" />

          <button type="button" role="menuitem" class="topbar-menu-item" @click="triggerReload">
            <span class="topbar-menu-label">重新加载界面</span>
            <kbd class="topbar-menu-kbd">Ctrl+R</kbd>
          </button>
          <button
            v-if="isElectron"
            type="button"
            role="menuitem"
            class="topbar-menu-item"
            @click="runWindowAction('toggleDevTools', true)"
          >
            <span class="topbar-menu-label">开发者工具</span>
            <kbd class="topbar-menu-kbd">F12</kbd>
          </button>

          <template v-if="isElectron">
            <div class="topbar-popover-sep" />
            <button type="button" role="menuitem" class="topbar-menu-item" @click="runWindowAction('hideToTray', true)">
              <span class="topbar-menu-label">隐藏到托盘</span>
            </button>
            <button type="button" role="menuitem" class="topbar-menu-item is-danger" @click="runWindowAction('quit', true)">
              <span class="topbar-menu-label">退出拾叶</span>
              <kbd class="topbar-menu-kbd">Alt+F4</kbd>
            </button>
          </template>

          <div class="topbar-popover-foot">
            拾叶 · MyVibe{{ version ? ` v${version}` : "" }}{{ !isElectron ? " · 浏览器模式" : "" }}
          </div>
        </div>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
/**
 * 拾叶 · MyVibe 极简顶栏导航与设置中心：
 * - 4+1 主次分层（4 核心高频区直达 +「更多」收纳管控项），最大化释放横向创作空间
 * - 保留独立弹性拖拽区与上沿 6px 原生拉伸热区，浮层显式关闭拖拽并自动避让全屏灯箱/搜索弹窗
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { WindowActionKey } from "../../../shared/ipcContract.js";
import type { DesktopTabId } from "../../../shared/uiSessionState.js";
import { runWithErrorToast } from "../../utils/errorToast.js";
import type { LineIconName } from "../../utils/i18nLabels.js";
import { useTheme } from "../../utils/themeStore.js";
import LineIcon from "../icons/LineIcon.vue";

const { theme, toggleTheme } = useTheme();

const props = defineProps<{
  activeTab: DesktopTabId;
  isElectron: boolean;
  version?: string;
  personaCount: number | null;
  personaError: boolean;
  agentsCount: number | null;
  aiCount: number | null;
  hasUpdate?: boolean;
  updatePhase?: string;
  overlayOpen?: boolean;
}>();

const emit = defineEmits<{
  (e: "select-tab", tab: DesktopTabId): void;
  (e: "open-search"): void;
  (e: "open-mcp"): void;
  (e: "reset-layout"): void;
  (e: "check-update"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const moreAnchorRef = ref<HTMLElement | null>(null);
const settingsAnchorRef = ref<HTMLElement | null>(null);
const openMenu = ref<"more" | "settings" | null>(null);
const zoomPercent = ref(100);
const winCtxSupported = ref(false);
const winCtxEnabled = ref(false);
let unmounted = false;

const primaryTabs: ReadonlyArray<{ id: DesktopTabId; label: string }> = [
  { id: "vault", label: "文件台" },
  { id: "bricks", label: "代码轮子" },
  { id: "notes", label: "经验笔记" },
  { id: "practice", label: "古法编程" },
  { id: "interview", label: "模拟面试" },
  { id: "quiz", label: "刷题" }
];

const secondaryTabs = computed<
  Array<{ id: DesktopTabId; icon: LineIconName; label: string; count: number | null; alert: boolean }>
>(() => [
  { id: "persona", icon: "user", label: "开发画像", count: props.personaCount, alert: props.personaError },
  { id: "agents", icon: "terminal", label: "Agent 规则", count: props.agentsCount, alert: false },
  { id: "ai", icon: "sparkles", label: "模型网关", count: props.aiCount, alert: false },
  { id: "export", icon: "shield", label: "备份与安检", count: null, alert: false }
]);

const activeSecondaryTab = computed(
  () => secondaryTabs.value.find((item) => item.id === props.activeTab) ?? null
);

const updateMenuLabel = computed(() =>
  props.updatePhase === "checking" ? "检查中…" : "检查更新"
);
const updateMenuBadge = computed(() => {
  if (props.updatePhase === "checking") return "";
  if (props.updatePhase === "downloaded") return "待重启安装";
  if (props.hasUpdate || props.updatePhase === "available") return "有新版";
  return "";
});

async function syncZoomPercent(): Promise<void> {
  if (!props.isElectron) return;
  try {
    const res = await window.myvibe.windowAction("getZoom");
    if (!unmounted && typeof res?.zoomPercent === "number") {
      zoomPercent.value = res.zoomPercent;
    }
  } catch {
    // 忽略缩放查询异常
  }
}

async function syncWinContextMenuStatus(): Promise<void> {
  if (!props.isElectron) return;
  try {
    const st = await window.myvibe.getWinContextMenuStatus();
    if (!unmounted && st) {
      winCtxSupported.value = Boolean(st.supported);
      winCtxEnabled.value = Boolean(st.enabled);
    }
  } catch {
    // 忽略右键菜单状态查询异常
  }
}

function triggerOpenQuickNote(): void {
  openMenu.value = null;
  void runWithErrorToast((msg, isErr) => emit("notify", msg, isErr), () => window.myvibe.openQuickNoteWindow());
}

async function toggleWinContextMenu(): Promise<void> {
  const next = !winCtxEnabled.value;
  const res = await runWithErrorToast(
    (msg, isErr) => emit("notify", msg, isErr),
    () => window.myvibe.setWinContextMenuEnabled(next)
  );
  if (!unmounted && res) {
    winCtxSupported.value = Boolean(res.supported);
    winCtxEnabled.value = Boolean(res.enabled);
    if (res.error) {
      emit("notify", res.error, true);
    } else {
      emit("notify", res.enabled ? "已开启 Windows 桌面右键「拾叶 · 随手记」" : "已关闭 Windows 桌面右键入口");
    }
  }
}

function toggleMenu(target: "more" | "settings", event?: MouseEvent): void {
  if (event && event.detail > 0) {
    (event.currentTarget as HTMLElement | null)?.blur?.();
  }
  if (props.overlayOpen || document.querySelector(".global-search-mask, .mv-lightbox-backdrop, .modal-mask")) {
    openMenu.value = null;
    return;
  }
  const next = openMenu.value === target ? null : target;
  openMenu.value = next;
  if (next === "settings") {
    void syncZoomPercent();
    void syncWinContextMenuStatus();
  }
}

function selectTab(tab: DesktopTabId, event?: MouseEvent): void {
  if (event && event.detail > 0) {
    (event.currentTarget as HTMLElement | null)?.blur?.();
  }
  openMenu.value = null;
  emit("select-tab", tab);
}

function onClickSearch(): void {
  openMenu.value = null;
  emit("open-search");
}

function triggerResetLayout(): void {
  openMenu.value = null;
  emit("reset-layout");
}

function triggerOpenDataDir(): void {
  openMenu.value = null;
  void runWithErrorToast((msg, isErr) => emit("notify", msg, isErr), () => window.myvibe.openDataDir());
}

function triggerOpenMcpConnect(): void {
  openMenu.value = null;
  emit("open-mcp");
}

function triggerCheckUpdate(): void {
  openMenu.value = null;
  emit("check-update");
}

function triggerReload(): void {
  openMenu.value = null;
  if (props.isElectron) {
    void runWindowAction("reload", false);
  } else {
    window.location.reload();
  }
}

async function runWindowAction(action: WindowActionKey, closeAfter: boolean): Promise<void> {
  if (closeAfter) openMenu.value = null;
  const res = await runWithErrorToast(
    (msg, isErr) => emit("notify", msg, isErr),
    () => window.myvibe.windowAction(action)
  );
  if (!unmounted && res) {
    if (!res.ok) emit("notify", "窗口操作未能生效", true);
    if (typeof res.zoomPercent === "number") {
      zoomPercent.value = res.zoomPercent;
    }
  }
}

function onOutsideMouseDown(e: MouseEvent): void {
  if (!openMenu.value) return;
  const target = e.target as Node | null;
  if (target && (moreAnchorRef.value?.contains(target) || settingsAnchorRef.value?.contains(target))) return;
  openMenu.value = null;
}

function onWindowKeyDown(e: KeyboardEvent): void {
  if (!openMenu.value || e.isComposing || e.key !== "Escape") return;
  if (document.querySelector(".global-search-mask, .mv-lightbox-backdrop, .modal-mask")) return;
  e.preventDefault();
  e.stopPropagation();
  openMenu.value = null;
}

function onWindowBlur(): void {
  openMenu.value = null;
}

watch(() => props.activeTab, (nextTab) => {
  openMenu.value = null;
  const focused = document.activeElement as HTMLElement | null;
  if (focused?.classList.contains("topbar-tab") && focused.dataset.tabId !== nextTab) {
    focused.blur();
  }
});
watch(() => props.overlayOpen, (open) => {
  if (open) openMenu.value = null;
});

onMounted(() => {
  window.addEventListener("mousedown", onOutsideMouseDown, true);
  window.addEventListener("keydown", onWindowKeyDown, true);
  window.addEventListener("blur", onWindowBlur);
});

onBeforeUnmount(() => {
  unmounted = true;
  window.removeEventListener("mousedown", onOutsideMouseDown, true);
  window.removeEventListener("keydown", onWindowKeyDown, true);
  window.removeEventListener("blur", onWindowBlur);
});
</script>

<style scoped>
.topbar-tab:focus,
.topbar-search-btn:focus,
.topbar-theme-btn:focus,
.topbar-settings-btn:focus {
  outline: none;
}

.topbar-tab:not(.active):not(:hover) {
  background: transparent;
  color: var(--text-2);
}

.topbar-tab:focus-visible,
.topbar-search-btn:focus-visible,
.topbar-theme-btn:focus-visible,
.topbar-settings-btn:focus-visible {
  outline: 2px solid var(--btn-ink);
  outline-offset: -2px;
}

.topbar-tab.active {
  background: var(--bg-active);
  color: var(--text-1);
  font-weight: 600;
}
</style>
