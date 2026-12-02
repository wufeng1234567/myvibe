<template>
  <div class="app-shell" :class="{ 'is-collapsed': collapsed }">
    <aside class="sidebar" @transitionend="onSidebarTransitionEnd">
      <div
        class="sidebar-brand"
        role="button"
        tabindex="0"
        :title="collapsed ? '展开侧边栏 (拾叶 · MyVibe)' : '收起侧边栏'"
        @click="toggleCollapse"
        @keydown.enter.prevent="toggleCollapse"
        @keydown.space.prevent="toggleCollapse"
      >
        <div class="brand-mark">叶</div>
        <div class="brand-text">
          <div class="brand-title">拾叶 · MyVibe</div>
          <div class="brand-sub">v{{ status?.version || '0.1.1' }}</div>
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
          <span class="nav-icon">{{ tab.icon }}</span>
          <span class="nav-label">{{ tab.label }}</span>
          <span v-if="tab.count !== null" class="nav-badge">{{ tab.count }}</span>
        </button>
      </nav>
    </aside>

    <main class="main-area">
      <header class="topbar">
        <div class="breadcrumb">
          <span>拾叶 · MyVibe</span>
          <span>/</span>
          <span>{{ currentTabLabel }}</span>
        </div>
        <div class="status-pill" :title="status?.root || ''">
          轮子 {{ status?.totalBricks ?? 0 }} · 笔记 {{ status?.totalNotes ?? 0 }} · 文件
          {{ status?.totalVaultFiles ?? 0 }}
        </div>
      </header>

      <section class="workspace-body">
        <VaultView v-if="activeTab === 'vault'" @refresh-status="refreshStatus" @notify="showToast" />
        <BricksView v-else-if="activeTab === 'bricks'" @refresh-status="refreshStatus" @notify="showToast" />
        <NotesView v-else-if="activeTab === 'notes'" @refresh-status="refreshStatus" @notify="showToast" />
        <ExportView v-else @refresh-status="refreshStatus" @notify="showToast" />
      </section>
    </main>

    <div v-if="toast" class="toast" :class="{ 'is-error': toastIsError }">{{ toast }}</div>
  </div>
</template>

<script setup lang="ts">
import type { WorkbenchStatus } from "@myvibe/core";
import { computed, onMounted, ref } from "vue";
import BricksView from "./components/BricksView.vue";
import ExportView from "./components/ExportView.vue";
import NotesView from "./components/NotesView.vue";
import VaultView from "./components/VaultView.vue";
import { runWithErrorToast } from "./utils/errorToast.js";

type TabId = "vault" | "bricks" | "notes" | "export";

const activeTab = ref<TabId>("vault");
const collapsed = ref<boolean>(localStorage.getItem("myvibe:sidebar-collapsed") === "1");
const status = ref<WorkbenchStatus | null>(null);
const toast = ref("");
const toastIsError = ref(false);
let toastTimer: number | undefined;

const navTabs = computed(() => [
  { id: "vault" as const, icon: "📁", label: "文件台", count: status.value?.totalVaultFiles ?? 0 },
  { id: "bricks" as const, icon: "🧱", label: "代码轮子", count: status.value?.totalBricks ?? 0 },
  { id: "notes" as const, icon: "📘", label: "经验笔记", count: status.value?.totalNotes ?? 0 },
  { id: "export" as const, icon: "🛡️", label: "导入导出与红灯自检", count: null }
]);

const currentTabLabel = computed(
  () => navTabs.value.find((t) => t.id === activeTab.value)?.label || "文件台"
);

function toggleCollapse() {
  collapsed.value = !collapsed.value;
  localStorage.setItem("myvibe:sidebar-collapsed", collapsed.value ? "1" : "0");
}

function onSidebarTransitionEnd(e: TransitionEvent) {
  if (e.propertyName === "width") {
    window.dispatchEvent(new Event("resize"));
  }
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
