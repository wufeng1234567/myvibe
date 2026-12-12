<template>
  <div ref="rootRef" class="open-split">
    <!-- 主按钮：直接打开（默认打开方式；图标即实际调用的应用图标） -->
    <button type="button" class="open-split-main" :title="mainTitle" @click="openDefault">
      <span class="open-split-icon">
        <img v-if="defaultIcon" :src="defaultIcon" alt="" />
        <LineIcon v-else :name="fallbackIcon || 'external'" :size="14" />
      </span>
      <span class="open-split-label">打开</span>
    </button>

    <!-- 右侧箭头：下拉切换其他打开方式 -->
    <button
      type="button"
      class="open-split-caret"
      title="选择其他打开方式"
      @click.stop="toggleMenu"
    >
      <LineIcon name="chevron-down" :size="12" />
    </button>

    <div v-if="menuOpen" class="open-split-menu" role="menu">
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
 * - 进入页面即在后台预热该后缀的「打开方式」列表（图标提取全部在子进程完成，不阻塞主线程），
 *   因此下拉菜单点开即为就绪列表，无需任何“正在读取”提示；
 * - 主按钮直接打开默认方式；图标取默认应用 logo（未就绪时用文件类型图标占位）；
 * - 列表按后缀缓存（内存 + 主进程磁盘缓存），同类型文件秒显。
 */
import type { OpenerOption } from "../../../../shared/ipcContract.js";
import { computed, onDeactivated, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";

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
const options = ref<OpenerOption[]>([]);
const defaultOption = ref<OpenerOption | null>(null);

// 按后缀缓存，进入不同文件时直接复用，避免重复请求
const optionsCache = new Map<string, OpenerOption[]>();
const defaultOptionCache = new Map<string, OpenerOption>();
const inFlight = new Set<string>();

const defaultIcon = computed(() => defaultOption.value?.iconDataUrl || "");
const mainTitle = computed(() =>
  defaultOption.value ? `打开（${defaultOption.value.appName}）` : "打开"
);

function extKey(): string {
  return (props.ext || "").toLowerCase();
}

function seedFromCache(): void {
  const key = extKey();
  options.value = key ? optionsCache.get(key) || [] : [];
  defaultOption.value = key ? defaultOptionCache.get(key) || null : null;
}

/** 从主进程读「已解析缓存」瞬时回显（无枚举/子进程），返回是否已新鲜可用 */
async function seedFromCached(): Promise<boolean> {
  const key = extKey();
  if (!key) return false;
  try {
    const res = await window.myvibe.cachedOpenWith(key);
    if (!res) return false;
    optionsCache.set(key, res.options);
    defaultOptionCache.set(key, res.default);
    options.value = res.options;
    defaultOption.value = res.default;
    return !res.stale;
  } catch {
    return false;
  }
}

/** 后台预热/加载该后缀的打开方式（图标与枚举均在主进程子进程中完成，不阻塞 UI） */
async function ensureLoaded(force = false): Promise<void> {
  const key = extKey();
  if (!key || !props.assetId) return;
  if (!force && inFlight.has(key)) return;
  if (!force && optionsCache.has(key)) {
    seedFromCache();
    return;
  }
  inFlight.add(key);
  try {
    const res = await window.myvibe.resolveOpenWith(props.assetId);
    optionsCache.set(key, res.options);
    defaultOptionCache.set(key, res.default);
    options.value = res.options;
    defaultOption.value = res.default;
  } catch {
    // 保留现有展示
  } finally {
    inFlight.delete(key);
  }
}

function toggleMenu() {
  if (menuOpen.value) {
    menuOpen.value = false;
    return;
  }
  menuOpen.value = true;
  // 若已预热好则立即展示；否则后台补齐（不显示加载文案）
  void ensureLoaded();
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
    const key = extKey();
    if (key && optionsCache.has(key)) {
      // 本会话已缓存，直接显示
      seedFromCache();
      return;
    }
    // 先清空，再尝试用主进程持久化缓存瞬时回显真实图标，最后按需后台刷新
    options.value = [];
    defaultOption.value = null;
    void (async () => {
      const fresh = await seedFromCached();
      if (!fresh) void ensureLoaded(true);
    })();
  },
  { immediate: true }
);

// KeepAlive 切走时解绑全局监听并收起菜单，避免后台页面响应点击/Esc
useActiveDomListeners(() => {
  document.addEventListener("mousedown", onDocMouseDown);
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    document.removeEventListener("mousedown", onDocMouseDown);
    window.removeEventListener("keydown", onKeyDown, true);
  };
});

onDeactivated(() => {
  menuOpen.value = false;
});
</script>
