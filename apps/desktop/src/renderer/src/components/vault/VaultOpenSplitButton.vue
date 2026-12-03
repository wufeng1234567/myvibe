<template>
  <div ref="rootRef" class="open-split">
    <!-- 主按钮：直接打开（默认打开方式；图标即实际调用的应用图标） -->
    <button
      type="button"
      class="open-split-main"
      :disabled="busy"
      :title="mainTitle"
      @click="openDefault"
    >
      <span class="open-split-icon">
        <img v-if="defaultIcon" :src="defaultIcon" alt="" />
        <LineIcon v-else name="external" :size="14" />
      </span>
      <span class="open-split-label">打开</span>
    </button>

    <!-- 右侧箭头：下拉切换其他打开方式 -->
    <button
      type="button"
      class="open-split-caret"
      :disabled="busy"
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
 * - 主按钮：直接以默认方式打开；按钮图标 = 实际会被调用的应用图标（默认系统关联时取文件关联图标，自选默认时取该 exe 图标）
 * - 右侧箭头：下拉列出「系统默认关联 / 本地已登记程序 / 选择本地程序 / 系统打开方式面板」
 * 通过 `@open-default / @open-with-app / @pick-custom / @system-dialog` 交由父级统一调用原生打开动作。
 */
import type { OpenerOption } from "../../../../shared/ipcContract.js";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const props = defineProps<{
  assetId: string;
  ext?: string;
}>();

const emit = defineEmits<{
  (e: "open-default"): void;
  (e: "open-with-app", appPath: string): void;
  (e: "pick-custom"): void;
  (e: "system-dialog"): void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const menuOpen = ref(false);
const busy = ref(false);
const options = ref<OpenerOption[]>([]);
const defaultOption = ref<OpenerOption | null>(null);

const defaultIcon = computed(() => defaultOption.value?.iconDataUrl || "");
const mainTitle = computed(() =>
  defaultOption.value ? `打开（${defaultOption.value.appName}）` : "打开"
);

async function loadOptions() {
  if (!props.assetId) return;
  try {
    const res = await window.myvibe.resolveOpenWith(props.assetId);
    options.value = res.options;
    defaultOption.value = res.default;
  } catch {
    const fallback: OpenerOption = {
      key: "system",
      kind: "system",
      appName: "系统默认关联",
      isDefault: true
    };
    options.value = [fallback];
    defaultOption.value = fallback;
  }
}

async function toggleMenu() {
  if (menuOpen.value) {
    menuOpen.value = false;
    return;
  }
  busy.value = true;
  await loadOptions();
  busy.value = false;
  menuOpen.value = true;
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
    void loadOptions();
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
