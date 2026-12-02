<template>
  <div class="window-frame">
    <!-- 自定义 38px 顶部标题栏：全中文菜单触发器 + 面包屑 + 防右侧原生窗口按钮裁切的状态胶囊 -->
    <header class="titlebar">
      <div class="titlebar-menus">
        <button type="button" class="titlebar-menu-btn" @click="openMenu('app', $event)">应用</button>
        <button type="button" class="titlebar-menu-btn" @click="openMenu('edit', $event)">编辑</button>
        <button type="button" class="titlebar-menu-btn" @click="openMenu('view', $event)">视图</button>
      </div>
      <span class="titlebar-sep" aria-hidden="true" />
      <div class="breadcrumb">
        <span class="breadcrumb-muted">拾叶 · MyVibe</span>
        <span class="breadcrumb-muted">/</span>
        <span>{{ currentTabLabel }}</span>
      </div>
      <div class="status-pill" :title="status?.root ? `数据目录：${status.root}` : ''">
        轮子 {{ status?.totalBricks ?? 0 }} · 笔记 {{ status?.totalNotes ?? 0 }} · 文件
        {{ status?.totalVaultFiles ?? 0 }}
      </div>
    </header>

    <div
      ref="shellRef"
      class="app-shell"
      :class="{ 'is-collapsed': collapsed, 'is-resizing': isResizing }"
      :style="{ '--sidebar-width': `${sidebarWidth}px` }"
    >
      <!-- 侧边栏严格遵守 prefs/admin-sidebar：仅顶部品牌区触发折叠，无额外箭头与底部冗余用户卡片 -->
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
            <div class="brand-sub">v{{ status?.version || '0.1.2' }}</div>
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
        <section class="workspace-body">
          <VaultView v-if="activeTab === 'vault'" @refresh-status="refreshStatus" @notify="showToast" />
          <BricksView v-else-if="activeTab === 'bricks'" @refresh-status="refreshStatus" @notify="showToast" />
          <NotesView v-else-if="activeTab === 'notes'" @refresh-status="refreshStatus" @notify="showToast" />
          <ExportView v-else @refresh-status="refreshStatus" @notify="showToast" />
        </section>
      </main>
    </div>

    <div v-if="toast" class="toast" :class="{ 'is-error': toastIsError }">{{ toast }}</div>
  </div>
</template>

<script setup lang="ts">
/**
 * 拾叶 · MyVibe 主布局壳：
 * - 顶部 38px 全中文自绘标题栏（替换原生英文 File/Edit/View 菜单条）
 * - 侧边栏严格遵守 prefs/admin-sidebar（仅顶部 .sidebar-brand 触发折叠，无多余箭头/底部用户区）
 */
import type { WorkbenchStatus } from "@myvibe/core";
import { computed, onMounted, ref } from "vue";
import type { AppMenuKey } from "../../shared/ipcContract.js";
import BricksView from "./components/BricksView.vue";
import ExportView from "./components/ExportView.vue";
import LineIcon, { type LineIconName } from "./components/icons/LineIcon.vue";
import NotesView from "./components/NotesView.vue";
import VaultView from "./components/VaultView.vue";
import { useResizableSidebar } from "./composables/useResizableSidebar.js";
import { runWithErrorToast } from "./utils/errorToast.js";

type TabId = "vault" | "bricks" | "notes" | "export";

const activeTab = ref<TabId>("vault");
const {
  shellRef,
  collapsed,
  isResizing,
  sidebarWidth,
  toggleCollapse,
  onResizeStart,
  resetSidebarWidth
} = useResizableSidebar();
const status = ref<WorkbenchStatus | null>(null);
const toast = ref("");
const toastIsError = ref(false);
let toastTimer: number | undefined;

const navTabs = computed<Array<{ id: TabId; icon: LineIconName; label: string; count: number | null }>>(() => [
  { id: "vault", icon: "folder", label: "文件台", count: status.value?.totalVaultFiles ?? 0 },
  { id: "bricks", icon: "blocks", label: "代码轮子", count: status.value?.totalBricks ?? 0 },
  { id: "notes", icon: "book", label: "经验笔记", count: status.value?.totalNotes ?? 0 },
  { id: "export", icon: "shield", label: "备份与安检", count: null }
]);

const currentTabLabel = computed(
  () => navTabs.value.find((t) => t.id === activeTab.value)?.label || "文件台"
);

function onSidebarTransitionEnd(e: TransitionEvent) {
  // 侧边栏折叠动画完成后主动派发 resize，确保右侧面板自适应组件同步重排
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
  const res = await runWithErrorToast(showToast, () => window.myvibe.getStatus());
  if (res) status.value = res;
}

onMounted(() => {
  void refreshStatus();
});
</script>
