<template>
  <div class="tray-shell">
    <TrayHeader :mode="mode" @set-mode="setMode" @open="openMain" />

    <template v-if="mode === 'search'">
      <div class="tray-search">
        <span class="tray-search-icon"><LineIcon name="search" :size="15" /></span>
        <input
          ref="searchEl"
          v-model="query"
          class="tray-search-input"
          type="text"
          placeholder="搜索文件、笔记、积木"
          spellcheck="false"
          autocomplete="off"
        />
        <span v-if="data.searching.value" class="tray-search-spin" />
        <button v-else-if="query" type="button" class="tray-search-clear" data-tip="清空 · Esc" @click="clearQuery">
          <LineIcon name="x" :size="13" />
        </button>
      </div>

      <div v-if="isSearchEmpty" class="tray-empty-line">没有找到匹配内容</div>

      <TrayResultList
        v-if="visibleGroups.length"
        ref="listRef"
        :groups="visibleGroups"
        :active-key="activeKey"
        :query="listQuery"
        @hover="activeKey = $event"
        @activate="activate"
        @toggle-pin="togglePin"
        @reveal="reveal"
        @open-in-main="(item) => activate(item, true)"
      />
      <div v-else-if="showVaultEmpty" class="tray-empty">
        <LineIcon name="folder-plus" :size="22" />
        <span class="tray-empty-title">文件台还是空的</span>
        <button type="button" class="tray-outline-btn" @click="openMain({ tab: 'vault' })">打开文件台</button>
      </div>
      <div v-else-if="data.loadError.value && !query" class="tray-empty">
        <LineIcon name="alert" :size="20" />
        <span class="tray-empty-title">{{ data.loadError.value }}</span>
        <button type="button" class="tray-outline-btn" @click="refreshNow(true)">重试</button>
      </div>
      <div v-else class="tray-fill" />
    </template>

    <TrayCapture
      v-else
      ref="captureRef"
      :save="data.captureText"
      :recent="data.captureItems.value"
      @open-saved="(id) => openMain({ tab: 'vault', vaultId: id })"
    />

    <TrayStatusBar
      :persona="data.persona"
      :gateway="data.gateway"
      @open="(tab) => openMain({ tab })"
      @reflect="data.reflectNow"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 拾叶 · MyVibe 托盘快捷小窗（372×500）：
 * - 搜索：唤起即聚焦，置顶 / 最近文件 / 最近笔记一屏直达，输入即全文检索，↑↓ 选择、Enter 打开、Shift+Enter 主窗口查看
 * - 速记：Tab 切换，Ctrl+Enter 存入文件台「速记」
 * - 底栏：画像待整理与网关连通状态；Esc 清空或收起
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { TrayOpenMainPayload } from "../../../../shared/ipcContract.js";
import LineIcon from "../icons/LineIcon.vue";
import { mountGlobalMicroTip } from "../../utils/microTip.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import TrayCapture from "./TrayCapture.vue";
import TrayHeader from "./TrayHeader.vue";
import TrayResultList from "./TrayResultList.vue";
import TrayStatusBar from "./TrayStatusBar.vue";
import type { TrayItem, TrayMode } from "./trayModel.js";
import { useTrayData } from "./useTrayData.js";
import "./tray.css";

const MODE_KEY = "myvibe.tray.mode";
const SEARCH_DEBOUNCE_MS = 120;
const REFRESH_DEDUPE_MS = 500;

const data = useTrayData();

const initialMode: TrayMode = (() => {
  try {
    return window.localStorage.getItem(MODE_KEY) === "capture" ? "capture" : "search";
  } catch {
    return "search";
  }
})();

const mode = ref<TrayMode>(initialMode);
const query = ref("");
const activeKey = ref("");
const searchEl = ref<HTMLInputElement | null>(null);
const listRef = ref<InstanceType<typeof TrayResultList> | null>(null);
const captureRef = ref<InstanceType<typeof TrayCapture> | null>(null);

const hasQuery = computed(() => query.value.trim().length > 0);
/** 输入后、结果返回前继续展示上一轮结果，避免列表闪烁 */
const showingSearch = computed(() => hasQuery.value && data.searchedQuery.value !== "");
const visibleGroups = computed(() =>
  hasQuery.value ? (showingSearch.value ? data.searchGroups.value : []) : data.defaultGroups.value
);
const listQuery = computed(() => (hasQuery.value ? data.searchedQuery.value : ""));
const flatItems = computed<TrayItem[]>(() => visibleGroups.value.flatMap((g) => g.items));
const isSearchEmpty = computed(
  () =>
    hasQuery.value &&
    showingSearch.value &&
    !data.searching.value &&
    data.searchGroups.value.every((g) => g.id === "more")
);
const showVaultEmpty = computed(
  () => !hasQuery.value && data.defaultLoaded.value && !data.loadError.value && data.defaultGroups.value.length === 0
);

watch(flatItems, (items) => {
  if (!items.some((i) => i.key === activeKey.value)) activeKey.value = items[0]?.key || "";
});

let searchTimer: number | undefined;
watch(query, (value) => {
  window.clearTimeout(searchTimer);
  if (!value.trim()) {
    void data.runSearch("");
    activeKey.value = flatItems.value[0]?.key || "";
    listRef.value?.scrollToTop();
    return;
  }
  searchTimer = window.setTimeout(() => {
    void data.runSearch(value).then(() => {
      activeKey.value = flatItems.value[0]?.key || "";
      listRef.value?.scrollToTop();
    });
  }, SEARCH_DEBOUNCE_MS);
});

watch(mode, (value) => {
  try {
    window.localStorage.setItem(MODE_KEY, value);
  } catch {
    // 忽略本地存储失败
  }
});

function focusPrimary(selectAll = false): void {
  void nextTick(() => {
    if (mode.value === "search") {
      const el = searchEl.value;
      if (!el) return;
      el.focus();
      if (selectAll) el.select();
    } else {
      captureRef.value?.focus();
    }
  });
}

function setMode(next: TrayMode): void {
  mode.value = next;
  focusPrimary(next === "search");
}

function clearQuery(): void {
  query.value = "";
  focusPrimary();
}

function hideTray(): void {
  void window.myvibe.hideTrayWindow();
}

function openMain(payload?: TrayOpenMainPayload): void {
  void window.myvibe.openMainWorkbench(payload ? toIpcPlain(payload) : undefined);
  hideTray();
}

function activate(item: TrayItem, inMain = false): void {
  switch (item.kind) {
    case "file":
      if (inMain) {
        openMain({ tab: "vault", vaultId: item.id });
      } else {
        void window.myvibe.openAsset(item.id);
        hideTray();
      }
      break;
    case "note":
      openMain({ tab: "notes", noteId: item.id });
      break;
    case "brick":
      openMain({ tab: "bricks", brickId: item.id });
      break;
    case "action":
      openMain({ openGlobalSearch: true });
      break;
  }
}

async function togglePin(item: TrayItem): Promise<void> {
  if (item.kind !== "file") return;
  try {
    await window.myvibe.toggleVaultFilePin(item.id, !item.pinned);
  } finally {
    await data.refreshDefault();
    if (hasQuery.value) await data.runSearch(query.value);
    focusPrimary();
  }
}

function reveal(item: TrayItem): void {
  if (item.kind !== "file") return;
  void window.myvibe.revealAsset(item.id);
  hideTray();
}

function moveActive(delta: number): void {
  const items = flatItems.value;
  if (!items.length) return;
  const idx = items.findIndex((i) => i.key === activeKey.value);
  const next = idx < 0 ? 0 : (idx + delta + items.length) % items.length;
  activeKey.value = items[next].key;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;

  if (event.key === "Escape") {
    event.preventDefault();
    if (mode.value === "search" && query.value) clearQuery();
    else hideTray();
    return;
  }

  if (event.key === "Tab" && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    setMode(mode.value === "search" ? "capture" : "search");
    return;
  }

  if (mode.value !== "search") return;

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    moveActive(event.key === "ArrowDown" ? 1 : -1);
    return;
  }

  if (event.key === "Enter") {
    const item = flatItems.value.find((i) => i.key === activeKey.value);
    if (!item) return;
    event.preventDefault();
    activate(item, event.shiftKey);
  }
}

let lastRefreshAt = 0;
function refreshNow(force = false): void {
  const now = Date.now();
  if (!force && now - lastRefreshAt < REFRESH_DEDUPE_MS) return;
  lastRefreshAt = now;
  void data.refreshAll();
  if (hasQuery.value) void data.runSearch(query.value);
}

function onWindowFocus(): void {
  refreshNow();
  captureRef.value?.clearResult();
  focusPrimary(true);
}

function onVisibility(): void {
  if (document.visibilityState === "visible") onWindowFocus();
}

let stopMicroTip: (() => void) | null = null;
let stopPersonaUpdated: (() => void) | null = null;
let stopReflectProgress: (() => void) | null = null;

onMounted(() => {
  stopMicroTip = mountGlobalMicroTip();
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("focus", onWindowFocus);
  document.addEventListener("visibilitychange", onVisibility);
  stopPersonaUpdated =
    window.myvibe.onPersonaUpdated?.(() => {
      void data.refreshPersona();
    }) ?? null;
  stopReflectProgress =
    window.myvibe.onPersonaReflectProgress?.((trace) => {
      data.applyTrace(trace);
      if (trace.status !== "running") void data.refreshPersona();
    }) ?? null;
  refreshNow(true);
  focusPrimary();
});

onBeforeUnmount(() => {
  window.clearTimeout(searchTimer);
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("focus", onWindowFocus);
  document.removeEventListener("visibilitychange", onVisibility);
  stopPersonaUpdated?.();
  stopReflectProgress?.();
  stopMicroTip?.();
});
</script>

<style scoped>
.tray-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  background: #ffffff;
  color: #121721;
  box-shadow: inset 0 0 0 1px #e4e7ec;
}

.tray-search {
  flex: none;
  position: relative;
  display: flex;
  align-items: center;
  height: 50px;
  padding: 0 14px;
  border-bottom: 1px solid #eef0f3;
}

.tray-search-icon {
  display: inline-flex;
  color: #8c929f;
}

.tray-search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  margin-left: 10px;
  border: 0;
  outline: none;
  background: transparent;
  font: inherit;
  font-size: 14px;
  color: #121721;
  user-select: text;
}

.tray-search-input::placeholder {
  color: #a3a8b3;
}

.tray-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #8c929f;
  cursor: pointer;
}

.tray-search-clear:hover {
  background: #eceef1;
  color: #161d29;
}

.tray-search-spin {
  width: 12px;
  height: 12px;
  margin-right: 6px;
  border: 1.5px solid #e4e7ec;
  border-top-color: #585e6a;
  border-radius: 50%;
  animation: tray-app-spin 0.8s linear infinite;
}

.tray-empty-line {
  flex: none;
  padding: 14px 16px 2px;
  font-size: 12.5px;
  color: #8c929f;
}

.tray-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding-bottom: 24px;
  color: #a3a8b3;
}

.tray-empty-title {
  font-size: 13px;
  color: #585e6a;
}

.tray-outline-btn {
  height: 28px;
  padding: 0 14px;
  border: 1px solid #d3d6de;
  border-radius: 6px;
  background: #ffffff;
  color: #161d29;
  font: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
}

.tray-outline-btn:hover {
  border-color: #161d29;
}

.tray-fill {
  flex: 1 1 auto;
}

@keyframes tray-app-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
