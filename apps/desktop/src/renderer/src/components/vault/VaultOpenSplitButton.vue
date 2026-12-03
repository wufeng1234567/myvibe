<template>
  <div ref="rootRef" class="open-split">
    <!-- 主按钮：直接打开（默认打开方式；图标即实际调用的应用图标，惰性取默认，不触发枚举） -->
    <button type="button" class="open-split-main" :title="mainTitle" @click="openDefault">
      <span class="open-split-icon">
        <img v-if="defaultIcon" :src="defaultIcon" alt="" />
        <LineIcon v-else :name="fallbackIcon || 'external'" :size="14" />
      </span>
      <span class="open-split-label">打开</span>
    </button>

    <!-- 右侧箭头：下拉切换其他打开方式（菜单秒开，内部异步加载系统应用） -->
    <button
      type="button"
      class="open-split-caret"
      title="选择其他打开方式"
      @click.stop="toggleMenu"
    >
      <LineIcon name="chevron-down" :size="12" />
    </button>

    <div v-if="menuOpen" class="open-split-menu" role="menu">
      <div v-if="loading && options.length === 0" class="open-split-loading">
        <span class="open-split-spinner" aria-hidden="true" />
        正在读取可用应用…
      </div>

      <button
        v-for="opt in options"
        :key="opt.key"
        type="button"
        class="open-split-item"
        :class="{ 'is-default': opt.isDefault }"
        @click="choose(opt)"
      >
        <span class="open-split-item-icon">
          <img v-if="opt.iconDataUrl" :src="opt.iconDataUrl" alt="" />
          <LineIcon v-else :name="opt.kind === 'system' ? 'external' : 'app-window'" :size="14" />
        </span>
        <span class="open-split-item-name">{{ opt.appName }}</span>
        <span v-if="opt.isDefault" class="open-split-item-tag">默认</span>
      </button>

      <div class="open-split-sep" />

      <button type="button" class="open-split-item" @click="pickCustom">
        <span class="open-split-item-icon"><LineIcon name="plus" :size="14" /></span>
        <span class="open-split-item-name">选择本地程序…</span>
      </button>
      <button v-if="isElectron" type="button" class="open-split-item" @click="systemDialog">
        <span class="open-split-item-icon"><LineIcon name="app-window" :size="14" /></span>
        <span class="open-split-item-name">系统打开方式面板…</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件「打开」分体按钮（Open-with Split Button）：
 * - 主按钮：直接以默认方式打开；图标取「轻量默认」（用户首选程序 或 文件关联图标），不触发注册表枚举，避免选中文件即卡顿
 * - 右侧箭头：点击后菜单**立即弹出**，再异步枚举系统已关联应用（含图标/名称，默认排第一），加载态期间显示「正在读取可用应用…」
 * 通过 `@open-default / @open-with-app / @pick-custom / @system-dialog` 交由父级统一调用原生打开动作。
 */
import type { OpenerOption } from "../../../../shared/ipcContract.js";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const props = defineProps<{
  assetId: string;
  ext?: string;
  /** 默认图标未就绪时显示的文件类型图标名（LineIcon name） */
  fallbackIcon?: string;
}>();

const emit = defineEmits<{
  (e: "open-default"): void;
  (e: "open-with-app", appPath: string): void;
  (e: "pick-custom"): void;
  (e: "system-dialog"): void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const menuOpen = ref(false);
const loading = ref(false);
const options = ref<OpenerOption[]>([]);
const defaultOption = ref<OpenerOption | null>(null);

// 按后缀缓存「默认打开方式（含图标）」，避免进入每个文件都去主进程取图标导致瞬间卡顿
const defaultOptionCache = new Map<string, OpenerOption>();

const defaultIcon = computed(() => defaultOption.value?.iconDataUrl || "");
const mainTitle = computed(() =>
  defaultOption.value ? `打开（${defaultOption.value.appName}）` : "打开"
);

/** 完整枚举（系统已关联应用 + 用户登记程序），仅在展开下拉时按需调用 */
async function loadOptions() {
  if (!props.assetId) return;
  loading.value = true;
  try {
    const res = await window.myvibe.resolveOpenWith(props.assetId);
    options.value = res.options;
    defaultOption.value = res.default;
    const cacheKey = (props.ext || res.ext || "").toLowerCase();
    if (cacheKey) defaultOptionCache.set(cacheKey, res.default);
  } catch {
    if (options.value.length === 0) {
      options.value = [
        { key: "system", kind: "system", appName: "系统默认关联", isDefault: true }
      ];
      defaultOption.value = options.value[0];
    }
  } finally {
    loading.value = false;
  }
}

function toggleMenu() {
  if (menuOpen.value) {
    menuOpen.value = false;
    return;
  }
  // 菜单先秒开，再异步加载，避免首次点击等待枚举造成卡顿感
  menuOpen.value = true;
  void loadOptions();
}

function openDefault() {
  emit("open-default");
}

function choose(opt: OpenerOption) {
  menuOpen.value = false;
  if (opt.kind === "custom" && opt.appPath) {
    emit("open-with-app", opt.appPath);
  } else {
    emit("open-default");
  }
}

function pickCustom() {
  menuOpen.value = false;
  emit("pick-custom");
}

function systemDialog() {
  menuOpen.value = false;
  emit("system-dialog");
}

function onDocMouseDown(e: MouseEvent) {
  if (!menuOpen.value) return;
  const target = e.target as Node | null;
  if (rootRef.value && target && !rootRef.value.contains(target)) {
    menuOpen.value = false;
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && menuOpen.value) {
    menuOpen.value = false;
  }
}

watch(
  () => props.assetId,
  () => {
    menuOpen.value = false;
    options.value = [];
    // 进入页面零 IPC：优先用同后缀已缓存的默认图标，否则先显示通用图标
    const cacheKey = (props.ext || "").toLowerCase();
    defaultOption.value = cacheKey ? defaultOptionCache.get(cacheKey) || null : null;
  },
  { immediate: true }
);

onMounted(() => {
  document.addEventListener("mousedown", onDocMouseDown);
  window.addEventListener("keydown", onKeyDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener("mousedown", onDocMouseDown);
  window.removeEventListener("keydown", onKeyDown, true);
});
</script>
