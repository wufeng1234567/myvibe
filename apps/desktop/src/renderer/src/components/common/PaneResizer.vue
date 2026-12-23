<template>
  <div
    ref="rootRef"
    class="mv-pane-resizer"
    :class="[`is-${variant}`, { 'is-active': isResizing, 'is-disabled': disabled }]"
    role="separator"
    aria-orientation="vertical"
    :aria-label="title"
    :tabindex="disabled ? -1 : 0"
    :title="disabled ? '' : title"
    @pointerdown="onResizeStart"
    @dblclick="onReset"
    @keydown.left.prevent="onStep(props.reverse ? 20 : -20)"
    @keydown.right.prevent="onStep(props.reverse ? -20 : 20)"
    @keydown.home.prevent="onReset"
  />
</template>

<script setup lang="ts">
/**
 * 通用高性能分栏拖拽分隔条组件（PaneResizer）：
 * - 基于 PointerCapture + rAF 直写父容器 CSS 变量，拖拽零卡顿、不丢焦点、支持 iframe 场景
 * - 支持双击恢复默认宽度、键盘左右微调（← / → / Home）与按路由独立记忆宽度
 */
import { onMounted, ref } from "vue";
import { useResizablePane } from "./useResizablePane.js";

const props = withDefaults(
  defineProps<{
    storageKey: string;
    cssVar?: string;
    defaultWidth?: number;
    minWidth?: number;
    maxWidth?: number;
    minOppositeWidth?: number;
    clearVarOnReset?: boolean;
    disabled?: boolean;
    variant?: "line" | "gap";
    targetSelector?: string;
    reverse?: boolean;
    title?: string;
  }>(),
  {
    cssVar: "--list-pane-width",
    defaultWidth: 332,
    minWidth: 240,
    maxWidth: 640,
    minOppositeWidth: 340,
    clearVarOnReset: false,
    disabled: false,
    variant: "line",
    reverse: false,
    title: "拖拽调整栏宽（双击恢复默认）"
  }
);

const rootRef = ref<HTMLElement | null>(null);

const { isResizing, applyInitialStyle, onResizeStart, stepWidth, resetWidth } = useResizablePane({
  storageKey: props.storageKey,
  cssVar: props.cssVar,
  defaultWidth: props.defaultWidth,
  minWidth: props.minWidth,
  maxWidth: props.maxWidth,
  minOppositeWidth: props.minOppositeWidth,
  clearVarOnReset: props.clearVarOnReset,
  disabled: () => props.disabled,
  hostEl: () => rootRef.value?.parentElement ?? null,
  targetSelector: props.targetSelector,
  reverse: props.reverse
});

function onStep(delta: number) {
  stepWidth(delta, rootRef.value?.parentElement ?? null);
}

function onReset() {
  resetWidth(rootRef.value?.parentElement ?? null);
}

onMounted(() => {
  applyInitialStyle(rootRef.value?.parentElement ?? null);
});
</script>

<style>
/* 外置 7px/14px 热区不占视觉体积；中心 2px 导轨平时隐形，悬停或拖拽时柔和显色 */
.mv-pane-resizer {
  flex: none;
  position: relative;
  cursor: col-resize;
  touch-action: none;
  outline: none;
}

.mv-pane-resizer.is-line {
  width: 7px;
  margin-left: -4px;
  margin-right: -3px;
  z-index: 15;
}

.mv-pane-resizer.is-gap {
  width: 14px;
  margin: 0;
  z-index: 6;
}

.mv-pane-resizer::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: transparent;
  transition: background 0.14s ease;
}

.mv-pane-resizer:hover::after,
.mv-pane-resizer:focus-visible::after {
  background: rgba(22, 29, 41, 0.26);
}

html[data-theme="dark"] .mv-pane-resizer:hover::after,
html[data-theme="dark"] .mv-pane-resizer:focus-visible::after {
  background: rgba(230, 236, 245, 0.28);
}

.mv-pane-resizer.is-active::after {
  background: var(--btn-ink, #161d29);
}

.mv-pane-resizer.is-disabled {
  display: none;
  pointer-events: none;
}

/* 拖拽期间全局锁死双箭头光标、禁止选字，并临时屏蔽内嵌预览框吞噬指针事件 */
body.mv-global-col-resizing {
  cursor: col-resize !important;
  user-select: none !important;
}

body.mv-global-col-resizing iframe,
body.mv-global-col-resizing embed,
body.mv-global-col-resizing object,
body.mv-global-col-resizing webview {
  pointer-events: none !important;
}
</style>
