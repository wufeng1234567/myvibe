/**
 * 悬浮抽屉三向（右边 / 底边 / 右下角）拖拽缩放组合式函数：
 * - 拖拽中通过 PointerCapture + requestAnimationFrame 直写目标元素 CSS 变量，零 Vue 响应式重渲染
 * - 松手/复位或键盘微调后写入会话状态（myvibe:pane-width:*），跨重启保留用户调好的尺寸
 */
import { computed, onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import {
  clampFloatingSize,
  computeFloatingMaxSize,
  computeNextFloatingSize,
  type FloatingResizeAxis
} from "../../utils/floatingResizeMath.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { LAYOUT_RESET_DOM_EVENT } from "./useResizablePane.js";

export interface FloatingResizableOptions {
  widthStorageKey: string;
  heightStorageKey: string;
  widthCssVar: string;
  heightCssVar: string;
  defaultWidth?: number;
  minWidth?: number;
  minHeight?: number;
  margin?: number;
  paneEl: Ref<HTMLElement | null>;
}

const RESIZING_BODY_CLASS_PREFIX = "mv-global-resizing-";

function readStoredDimension(key: string): number | null {
  try {
    const val = getUiSessionState().paneWidths?.[key];
    if (typeof val === "number" && Number.isFinite(val) && val > 0) return val;
  } catch {
    // 回退读取 localStorage
  }
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  } catch {
    return null;
  }
}

function writeStoredDimension(key: string, value: number | null): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, String(value));
    }
  } catch {
    // 存储受限时保留内存态
  }
  patchUiSessionState({ paneWidths: { [key]: value } });
}

export function useFloatingResizable(options: FloatingResizableOptions) {
  const defaultWidth = options.defaultWidth ?? 440;
  const minWidth = options.minWidth ?? 300;
  const minHeight = options.minHeight ?? 220;
  const margin = options.margin ?? 12;

  const initialW = readStoredDimension(options.widthStorageKey);
  const initialH = readStoredDimension(options.heightStorageKey);

  const hasCustomWidth = ref<boolean>(initialW !== null);
  const width = ref<number>(initialW !== null ? clampFloatingSize(initialW, minWidth, 1600, defaultWidth) : defaultWidth);
  const height = ref<number | null>(initialH !== null ? clampFloatingSize(initialH, minHeight, 1600, minHeight) : null);
  const dragBaseHeight = ref<number | null>(null);
  const activeAxis = ref<FloatingResizeAxis | null>(null);

  let activeCleanup: (() => void) | null = null;

  // 竖向/斜向拖拽首帧即锁为基于 top+height 定位，避免 bottom:12px 与自定义 height 冲突跳动
  const hasCustomHeight = computed(
    () => height.value !== null || activeAxis.value === "s" || activeAxis.value === "se"
  );

  const paneStyle = computed<Record<string, string>>(() => {
    const style: Record<string, string> = {};
    if (hasCustomWidth.value) style[options.widthCssVar] = `${width.value}px`;
    const resolvedH = height.value ?? dragBaseHeight.value;
    if (resolvedH !== null) style[options.heightCssVar] = `${resolvedH}px`;
    return style;
  });

  function measureDragContext(pane: HTMLElement) {
    const stage = pane.parentElement;
    const paneRect = pane.getBoundingClientRect();
    const stageRect = stage ? stage.getBoundingClientRect() : null;
    const stageWidth = stage ? stage.clientWidth : 0;
    const stageHeight = stage ? stage.clientHeight : 0;
    const leftOffset = stageRect ? Math.max(0, Math.round(paneRect.left - stageRect.left)) : margin;
    const topOffset = stageRect ? Math.max(0, Math.round(paneRect.top - stageRect.top)) : 50;
    return {
      startWidth: Math.max(80, Math.round(paneRect.width) || width.value),
      startHeight: Math.max(80, Math.round(paneRect.height) || height.value || minHeight),
      bounds: {
        stageWidth,
        stageHeight,
        topOffset,
        leftOffset,
        margin,
        minWidth,
        minHeight
      }
    };
  }

  function isFloatingActive(pane: HTMLElement | null): pane is HTMLElement {
    if (!pane || typeof window === "undefined") return false;
    return window.getComputedStyle(pane).position === "absolute";
  }

  function onResizeStart(axis: FloatingResizeAxis, e: PointerEvent): void {
    if (e.button !== 0) return;
    const pane = options.paneEl.value;
    if (!isFloatingActive(pane)) return;

    e.preventDefault();
    activeCleanup?.();

    const handle = e.currentTarget as HTMLElement | null;
    const pointerId = e.pointerId;
    if (handle?.setPointerCapture) {
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // 忽略合成事件或失焦异常
      }
    }

    const ctx = measureDragContext(pane);
    const preserveAutoHeight = height.value === null;
    if ((axis === "s" || axis === "se") && preserveAutoHeight) {
      dragBaseHeight.value = ctx.startHeight;
    }
    activeAxis.value = axis;
    const bodyClass = `${RESIZING_BODY_CLASS_PREFIX}${axis}`;
    document.body?.classList.add(bodyClass);

    const dragStart = {
      axis,
      startX: e.clientX,
      startY: e.clientY,
      startWidth: ctx.startWidth,
      startHeight: ctx.startHeight,
      bounds: ctx.bounds
    };

    let rafId = 0;
    let hasMoved = false;
    let latestWidth = ctx.startWidth;
    let latestHeight: number | null = preserveAutoHeight ? null : ctx.startHeight;

    const flushStyles = (w: number, h: number | null) => {
      if (axis === "e" || axis === "se") pane.style.setProperty(options.widthCssVar, `${w}px`);
      if (h !== null && (axis === "s" || axis === "se")) {
        pane.style.setProperty(options.heightCssVar, `${h}px`);
      }
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      const next = computeNextFloatingSize(dragStart, moveEvent.clientX, moveEvent.clientY, preserveAutoHeight);
      if (next.width === latestWidth && next.height === latestHeight) return;
      hasMoved = true;
      latestWidth = next.width;
      latestHeight = next.height;
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          flushStyles(latestWidth, latestHeight);
        });
      }
    };

    const cleanup = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      document.body?.classList.remove(bodyClass);
      if (handle?.hasPointerCapture?.(pointerId)) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          // 忽略已释放指针异常
        }
      }
      activeCleanup = null;
    };

    const onPointerEnd = () => {
      cleanup();
      dragBaseHeight.value = null;
      activeAxis.value = null;

      if (!hasMoved) return;
      flushStyles(latestWidth, latestHeight);
      if (axis === "e" || axis === "se") {
        width.value = latestWidth;
        hasCustomWidth.value = true;
        writeStoredDimension(options.widthStorageKey, latestWidth);
      }
      if ((axis === "s" || axis === "se") && latestHeight !== null) {
        height.value = latestHeight;
        writeStoredDimension(options.heightStorageKey, latestHeight);
      }
      window.dispatchEvent(new Event("resize"));
    };

    activeCleanup = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
  }

  function onStep(axis: FloatingResizeAxis, dx: number, dy: number): void {
    const pane = options.paneEl.value;
    if (!isFloatingActive(pane)) return;
    const ctx = measureDragContext(pane);
    const limits = computeFloatingMaxSize(ctx.bounds);

    if (axis === "e" || axis === "se") {
      const nextW = clampFloatingSize(ctx.startWidth + dx, limits.minWidth, limits.maxWidth, defaultWidth);
      width.value = nextW;
      hasCustomWidth.value = true;
      pane.style.setProperty(options.widthCssVar, `${nextW}px`);
      writeStoredDimension(options.widthStorageKey, nextW);
    }
    if ((axis === "s" || axis === "se") && dy !== 0) {
      const nextH = clampFloatingSize(ctx.startHeight + dy, limits.minHeight, limits.maxHeight, ctx.startHeight);
      height.value = nextH;
      pane.style.setProperty(options.heightCssVar, `${nextH}px`);
      writeStoredDimension(options.heightStorageKey, nextH);
    }
    window.dispatchEvent(new Event("resize"));
  }

  function resetSize(): void {
    const pane = options.paneEl.value;
    hasCustomWidth.value = false;
    width.value = defaultWidth;
    height.value = null;
    dragBaseHeight.value = null;
    pane?.style.removeProperty(options.widthCssVar);
    pane?.style.removeProperty(options.heightCssVar);
    writeStoredDimension(options.widthStorageKey, null);
    writeStoredDimension(options.heightStorageKey, null);
    window.dispatchEvent(new Event("resize"));
  }

  const onGlobalLayoutReset = () => resetSize();

  onMounted(() => {
    if (typeof window !== "undefined") {
      window.addEventListener(LAYOUT_RESET_DOM_EVENT, onGlobalLayoutReset);
    }
  });

  onBeforeUnmount(() => {
    if (typeof window !== "undefined") {
      window.removeEventListener(LAYOUT_RESET_DOM_EVENT, onGlobalLayoutReset);
    }
    activeCleanup?.();
    for (const axis of ["e", "s", "se"] as const) {
      document.body?.classList.remove(`${RESIZING_BODY_CLASS_PREFIX}${axis}`);
    }
  });

  return {
    activeAxis,
    hasCustomHeight,
    paneStyle,
    onResizeStart,
    onStep,
    resetSize
  };
}
