<template>
  <Teleport to="body">
    <div
      v-if="state.visible && currentItem"
      class="mv-lightbox-backdrop"
      :class="{ 'is-electron': isElectron }"
      role="dialog"
      aria-modal="true"
      aria-label="图片原图预览灯箱"
      @mousedown.self="pointerDownOnBackdrop = true"
      @click.self="onBackdropClick"
    >
      <!-- 顶部紧凑工具栏：文件名 + 计数 + 缩放控制 + 关闭 -->
      <div class="mv-lightbox-toolbar" @click.stop>
        <div class="mv-lightbox-meta">
          <span class="mv-lightbox-title" :title="currentItem.title">{{ currentItem.title }}</span>
          <span v-if="currentItem.sub" class="mv-lightbox-sub">{{ currentItem.sub }}</span>
          <span v-if="hasMultiple" class="mv-lightbox-counter">
            {{ state.activeIndex + 1 }} / {{ state.items.length }}
          </span>
        </div>

        <div class="mv-lightbox-actions">
          <button
            type="button"
            class="mv-lightbox-tool-btn"
            data-tip="缩小 (-)"
            aria-label="缩小 (-)"
            :disabled="scale <= MIN_SCALE"
            @click="adjustScale(-0.25)"
          >
            −
          </button>
          <button
            type="button"
            class="mv-lightbox-tool-btn is-reset"
            data-tip="重置 1:1 (0)"
            aria-label="重置 1:1 (0)"
            @click="resetTransform"
          >
            {{ scale === 1 ? "1:1" : `${Math.round(scale * 100)}%` }}
          </button>
          <button
            type="button"
            class="mv-lightbox-tool-btn"
            data-tip="放大 (+)"
            aria-label="放大 (+)"
            :disabled="scale >= MAX_SCALE"
            @click="adjustScale(0.25)"
          >
            +
          </button>
          <button
            type="button"
            class="mv-lightbox-tool-btn is-close"
            data-tip="关闭 (Esc)"
            aria-label="关闭 (Esc)"
            @click="closeGlobalLightbox"
          >
            <LineIcon name="x" :size="15" />
          </button>
        </div>
      </div>

      <!-- 中央主图舞台：支持滚轮缩放、单击 1x/2x 切换与放大拖拽平移 -->
      <div
        class="mv-lightbox-stage"
        @mousedown.self="pointerDownOnBackdrop = true"
        @click.self="onBackdropClick"
        @wheel.prevent="onWheelZoom"
      >
        <button
          v-if="hasMultiple"
          type="button"
          class="mv-lightbox-nav is-prev"
          data-tip="上一张 (←)"
          aria-label="上一张 (←)"
          @click.stop="stepIndex(-1)"
        >
          <LineIcon name="chevron-left" :size="22" />
        </button>

        <img
          :src="currentItem.src"
          :alt="currentItem.title"
          class="mv-lightbox-img"
          :class="{ 'is-dragging': isDragging, 'is-zoomed': scale > 1.01 }"
          :style="imgTransformStyle"
          draggable="false"
          @pointerdown="onImgPointerDown"
          @pointermove="onImgPointerMove"
          @pointerup="onImgPointerUp"
          @pointercancel="onImgPointerCancel"
          @click.stop="onImgClick"
        />

        <button
          v-if="hasMultiple"
          type="button"
          class="mv-lightbox-nav is-next"
          data-tip="下一张 (→)"
          aria-label="下一张 (→)"
          @click.stop="stepIndex(1)"
        >
          <LineIcon name="chevron-right" :size="22" />
        </button>
      </div>

      <!-- 多图底部缩略图条：自动平滑居中当前图 -->
      <div v-if="hasMultiple" class="mv-lightbox-strip-wrap" @click.stop>
        <div class="mv-lightbox-strip">
          <button
            v-for="(item, idx) in state.items"
            :key="`${idx}-${item.src}`"
            :ref="(el) => setThumbRef(idx, el)"
            type="button"
            class="mv-lightbox-thumb"
            :class="{ 'is-active': idx === state.activeIndex }"
            :title="item.title"
            @click="setGlobalLightboxIndex(idx)"
          >
            <img :src="item.src" :alt="item.title" loading="lazy" draggable="false" />
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 全局图片灯箱弹窗：
 * - 订阅 `lightboxBus`，支持全应用 Markdown / Word 内嵌图片与文件台图片原图放大浏览
 * - 支持滚轮缩放（0.5x ~ 4x）、单击 1x/2x 快速切换、放大拖拽平移、左右切换与底部缩略图条联动
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  closeGlobalLightbox,
  setGlobalLightboxIndex,
  useGlobalLightboxState
} from "../../utils/lightboxBus.js";
import LineIcon from "../icons/LineIcon.vue";

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;

const isElectron = window.myvibe?.isElectron !== false;
const state = useGlobalLightboxState();
const currentItem = computed(() => state.items[state.activeIndex] || null);
const hasMultiple = computed(() => state.items.length > 1);

const scale = ref(1);
const pan = ref({ x: 0, y: 0 });
const isDragging = ref(false);
const pointerDownOnBackdrop = ref(false);

let activePointerId: number | null = null;
let dragStartX = 0;
let dragStartY = 0;
let panOriginX = 0;
let panOriginY = 0;
let pointerMoved = false;
let suppressNextClick = false;

const thumbEls = new Map<number, HTMLElement>();

function setThumbRef(idx: number, el: unknown) {
  if (el instanceof HTMLElement) {
    thumbEls.set(idx, el);
  } else {
    thumbEls.delete(idx);
  }
}

const imgTransformStyle = computed(() => ({
  transform: `translate3d(${pan.value.x}px, ${pan.value.y}px, 0) scale(${scale.value})`
}));

function resetTransform() {
  scale.value = 1;
  pan.value = { x: 0, y: 0 };
  isDragging.value = false;
  activePointerId = null;
}

function clampScale(next: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 100) / 100));
}

function adjustScale(delta: number) {
  const next = clampScale(scale.value + delta);
  scale.value = next;
  if (next <= 1) {
    pan.value = { x: 0, y: 0 };
  }
}

function stepIndex(delta: number) {
  const len = state.items.length;
  if (len <= 1) return;
  const next = (state.activeIndex + delta + len) % len;
  setGlobalLightboxIndex(next);
}

function onBackdropClick() {
  if (!pointerDownOnBackdrop.value) return;
  pointerDownOnBackdrop.value = false;
  closeGlobalLightbox();
}

function onWheelZoom(e: WheelEvent) {
  const step = e.deltaY < 0 ? 0.2 : -0.2;
  adjustScale(step);
}

function onImgPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  pointerDownOnBackdrop.value = false;
  activePointerId = e.pointerId;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  panOriginX = pan.value.x;
  panOriginY = pan.value.y;
  pointerMoved = false;
  suppressNextClick = false;

  if (scale.value > 1.01) {
    isDragging.value = true;
    (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
  }
}

function onImgPointerMove(e: PointerEvent) {
  if (activePointerId !== e.pointerId) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  if (!pointerMoved && Math.hypot(dx, dy) > 4) {
    pointerMoved = true;
  }
  if (isDragging.value && pointerMoved) {
    pan.value = {
      x: panOriginX + dx,
      y: panOriginY + dy
    };
  }
}

function finishPointer(e: PointerEvent) {
  if (activePointerId !== e.pointerId) return;
  if (pointerMoved && isDragging.value) {
    suppressNextClick = true;
  }
  isDragging.value = false;
  activePointerId = null;
  (e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId);
}

function onImgPointerUp(e: PointerEvent) {
  finishPointer(e);
}

function onImgPointerCancel(e: PointerEvent) {
  finishPointer(e);
}

function onImgClick() {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  if (scale.value > 1.05) {
    resetTransform();
  } else {
    scale.value = 2;
    pan.value = { x: 0, y: 0 };
  }
}

async function scrollActiveThumbIntoView() {
  await nextTick();
  const el = thumbEls.get(state.activeIndex);
  el?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
}

watch(
  () => [state.visible, state.activeIndex] as const,
  ([visible]) => {
    resetTransform();
    pointerDownOnBackdrop.value = false;
    if (!visible) {
      thumbEls.clear();
      return;
    }
    void scrollActiveThumbIntoView();
  }
);

function onWindowKeyDown(e: KeyboardEvent) {
  if (!state.visible) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    closeGlobalLightbox();
    return;
  }
  if (e.key === "ArrowLeft" && hasMultiple.value) {
    e.preventDefault();
    e.stopPropagation();
    stepIndex(-1);
    return;
  }
  if (e.key === "ArrowRight" && hasMultiple.value) {
    e.preventDefault();
    e.stopPropagation();
    stepIndex(1);
    return;
  }
  if (e.key === "+" || e.key === "=") {
    e.preventDefault();
    e.stopPropagation();
    adjustScale(0.25);
    return;
  }
  if (e.key === "-") {
    e.preventDefault();
    e.stopPropagation();
    adjustScale(-0.25);
    return;
  }
  if (e.key === "0") {
    e.preventDefault();
    e.stopPropagation();
    resetTransform();
  }
}

onMounted(() => {
  window.addEventListener("keydown", onWindowKeyDown, true);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onWindowKeyDown, true);
  thumbEls.clear();
});
</script>
