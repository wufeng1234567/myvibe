/**
 * 高性能可复用分栏拖拽调宽组合式函数（PointerCapture + requestAnimationFrame 合帧直写 CSS 变量）：
 * - 按下热区时仅读取 1 次真实渲染宽度与容器上限，拖拽过程中零 DOM 回流读取、零 Vue 响应式重渲染、零存储写入
 * - 拖拽态为 body 挂载 `mv-global-col-resizing`，锁定全局光标与禁用文本选中并屏蔽内嵌 iframe/embed 指针吞噬
 * - 仅在松手（pointerup / pointercancel）或复位时写入一次 localStorage 并派发一次 window resize 事件
 */
import { isRef, onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import {
  getUiSessionState,
  patchUiSessionState,
  resetUiLayoutSessionState
} from "../../utils/uiSessionStore.js";

export const LAYOUT_RESET_DOM_EVENT = "myvibe:reset-layout-proportions";
const activePaneResetters = new Set<() => void>();

/** 一键清空侧栏与所有分栏拖拽持久化宽度，并立刻还原为默认布局比例 */
export function resetAllLayoutProportions(): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (
          key === "myvibe:sidebar-width" ||
          key === "myvibe:sidebar-collapsed" ||
          key?.startsWith("myvibe:pane-width:")
        ) {
          toRemove.push(key);
        }
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k);
      }
    }
  } catch {
    // 忽略本地存储清理异常
  }
  resetUiLayoutSessionState();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LAYOUT_RESET_DOM_EVENT));
  }
  for (const resetFn of activePaneResetters) {
    resetFn();
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("resize"));
  }
}

export interface ResizablePaneOptions {
  /** localStorage 持久化键名 */
  storageKey: string;
  /** 写入宿主元素的 CSS 自定义属性名，默认 `--list-pane-width` */
  cssVar?: string;
  /** 默认宽度（px），默认 332 */
  defaultWidth?: number;
  /** 最小宽度（px），默认 240 */
  minWidth?: number;
  /** 最大宽度（px），默认 640 */
  maxWidth?: number;
  /** 对侧区域需保留的最小宽度（px），避免窄屏下把详情区挤没，默认 340 */
  minOppositeWidth?: number;
  /** 未手动拖拽过（或双击复位）时移除 CSS 变量以便回退百分比布局 */
  clearVarOnReset?: boolean;
  /** 是否禁用拖拽与复位（如侧边栏收起态） */
  disabled?: Ref<boolean> | (() => boolean) | boolean;
  /** 写入 CSS 变量的宿主容器，缺省时使用返回 `hostRef` 或热区父元素 */
  hostEl?: Ref<HTMLElement | null> | (() => HTMLElement | null);
  /** 用于按下瞬间读取当前实际宽度的目标面板选择器，缺省时取热区相邻兄弟节点（reverse=true 时取下一个） */
  targetSelector?: string;
  /** 右侧面板反向拖拽：左拖变宽、右拖变窄，默认 false */
  reverse?: boolean;
}

const GLOBAL_RESIZING_BODY_CLASS = "mv-global-col-resizing";

function clampWidth(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  const hi = Math.max(min, max);
  return Math.min(hi, Math.max(min, Math.round(value)));
}

function readStoredWidth(storageKey: string): number | null {
  try {
    const state = getUiSessionState();
    const sessionVal =
      storageKey === "myvibe:sidebar-width"
        ? state.sidebarWidth
        : state.paneWidths?.[storageKey];
    if (typeof sessionVal === "number" && Number.isFinite(sessionVal) && sessionVal > 0) {
      return sessionVal;
    }
  } catch {
    // 回退 localStorage 读取
  }
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

function writeStoredWidth(storageKey: string, width: number): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(storageKey, String(width));
    }
  } catch {
    // 存储受限时保留内存状态
  }
  if (storageKey === "myvibe:sidebar-width") {
    patchUiSessionState({ sidebarWidth: width });
  } else {
    patchUiSessionState({ paneWidths: { [storageKey]: width } });
  }
}

function removeStoredWidth(storageKey: string): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(storageKey);
    }
  } catch {
    // 忽略存储删除异常
  }
  if (storageKey === "myvibe:sidebar-width") {
    patchUiSessionState({ sidebarWidth: null });
  } else {
    patchUiSessionState({ paneWidths: { [storageKey]: null } });
  }
}

export function useResizablePane(options: ResizablePaneOptions) {
  const cssVar = options.cssVar || "--list-pane-width";
  const defaultWidth = options.defaultWidth ?? 332;
  const minWidth = options.minWidth ?? 240;
  const maxWidth = options.maxWidth ?? 640;
  const minOppositeWidth = options.minOppositeWidth ?? 340;
  const clearVarOnReset = Boolean(options.clearVarOnReset);
  const reverse = Boolean(options.reverse);

  const initialStored = readStoredWidth(options.storageKey);
  const hasStoredWidth = ref<boolean>(initialStored !== null);
  const width = ref<number>(
    initialStored !== null
      ? clampWidth(initialStored, minWidth, maxWidth, defaultWidth)
      : defaultWidth
  );
  const hostRef = ref<HTMLElement | null>(null);
  const isResizing = ref<boolean>(false);

  let activeCleanup: (() => void) | null = null;

  function isDisabled(): boolean {
    const d = options.disabled;
    if (typeof d === "function") return Boolean(d());
    if (isRef(d)) return Boolean(d.value);
    return Boolean(d);
  }

  function resolveHost(fallbackParent?: HTMLElement | null): HTMLElement | null {
    const h = options.hostEl;
    if (typeof h === "function") return h() || hostRef.value || fallbackParent || null;
    if (isRef(h)) return h.value || hostRef.value || fallbackParent || null;
    return hostRef.value || fallbackParent || null;
  }

  function applyInitialStyle(el?: HTMLElement | null): void {
    const host = el || resolveHost();
    if (!host) return;
    if (hasStoredWidth.value || !clearVarOnReset) {
      host.style.setProperty(cssVar, `${width.value}px`);
    }
  }

  function onResizeStart(e: PointerEvent): void {
    if (e.button !== 0 || isDisabled()) return;

    const handle = e.currentTarget as HTMLElement | null;
    const host = resolveHost(handle?.parentElement);
    if (!host) return;

    e.preventDefault();
    activeCleanup?.();

    const pointerId = e.pointerId;
    if (handle?.setPointerCapture) {
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // 忽略合成事件或失焦异常
      }
    }

    // 仅在按下瞬间读取 1 次真实渲染宽度与容器可用空间，彻底避免 pointermove 期间触发布局抖动
    const hostWidth = host.clientWidth;
    const effectiveMax =
      hostWidth > 0 ? Math.max(minWidth, Math.min(maxWidth, hostWidth - minOppositeWidth)) : maxWidth;
    const targetEl = (
      options.targetSelector
        ? host.querySelector(options.targetSelector)
        : reverse
          ? handle?.nextElementSibling
          : handle?.previousElementSibling
    ) as HTMLElement | null;
    const measured = targetEl ? Math.round(targetEl.getBoundingClientRect().width) : width.value;
    const startWidth = clampWidth(
      measured > 0 ? measured : width.value,
      minWidth,
      effectiveMax,
      defaultWidth
    );
    const startX = e.clientX;

    let rafId = 0;
    let latestWidth = startWidth;
    let hasMoved = false;

    isResizing.value = true;
    host.classList.add("is-pane-resizing");
    document.body?.classList.add(GLOBAL_RESIZING_BODY_CLASS);

    const flushWidth = (w: number) => {
      host.style.setProperty(cssVar, `${w}px`);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (isDisabled()) return;
      const rawDelta = moveEvent.clientX - startX;
      const signedDelta = reverse ? -rawDelta : rawDelta;
      const next = clampWidth(
        startWidth + signedDelta,
        minWidth,
        effectiveMax,
        defaultWidth
      );
      if (next === latestWidth) return;
      hasMoved = true;
      latestWidth = next;

      // 每帧最多调度 1 次 CSS 变量更新，保持高刷屏幕下 120fps+ 跟手度
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          flushWidth(latestWidth);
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
      host.classList.remove("is-pane-resizing");
      document.body?.classList.remove(GLOBAL_RESIZING_BODY_CLASS);

      if (handle?.hasPointerCapture?.(pointerId)) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          // 忽略已释放状态
        }
      }
      activeCleanup = null;
    };

    const onPointerEnd = () => {
      cleanup();
      isResizing.value = false;

      if (!isDisabled() && hasMoved) {
        flushWidth(latestWidth);
        width.value = latestWidth;
        hasStoredWidth.value = true;
        writeStoredWidth(options.storageKey, latestWidth);
        window.dispatchEvent(new Event("resize"));
      }
    };

    activeCleanup = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
  }

  function stepWidth(delta: number, fallbackParent?: HTMLElement | null): void {
    if (isDisabled()) return;
    const host = resolveHost(fallbackParent);
    const hostWidth = host ? host.clientWidth : 0;
    const effectiveMax =
      hostWidth > 0 ? Math.max(minWidth, Math.min(maxWidth, hostWidth - minOppositeWidth)) : maxWidth;
    const targetEl = (
      host && options.targetSelector ? host.querySelector(options.targetSelector) : null
    ) as HTMLElement | null;
    const base = targetEl ? Math.round(targetEl.getBoundingClientRect().width) : width.value;
    const next = clampWidth((base > 0 ? base : width.value) + delta, minWidth, effectiveMax, defaultWidth);
    width.value = next;
    hasStoredWidth.value = true;
    host?.style.setProperty(cssVar, `${next}px`);
    writeStoredWidth(options.storageKey, next);
    window.dispatchEvent(new Event("resize"));
  }

  function resetWidth(fallbackParent?: HTMLElement | null, force = false): void {
    if (!force && isDisabled()) return;
    const host = resolveHost(fallbackParent);
    width.value = defaultWidth;
    if (clearVarOnReset) {
      hasStoredWidth.value = false;
      removeStoredWidth(options.storageKey);
      host?.style.removeProperty(cssVar);
    } else {
      hasStoredWidth.value = true;
      writeStoredWidth(options.storageKey, defaultWidth);
      host?.style.setProperty(cssVar, `${defaultWidth}px`);
    }
    window.dispatchEvent(new Event("resize"));
  }

  const forceResetFromGlobal = () => {
    resetWidth(undefined, true);
  };

  onMounted(() => {
    activePaneResetters.add(forceResetFromGlobal);
  });

  onBeforeUnmount(() => {
    activePaneResetters.delete(forceResetFromGlobal);
    activeCleanup?.();
    document.body?.classList.remove(GLOBAL_RESIZING_BODY_CLASS);
  });

  return {
    hostRef,
    width,
    hasStoredWidth,
    isResizing,
    applyInitialStyle,
    onResizeStart,
    stepWidth,
    resetWidth
  };
}
