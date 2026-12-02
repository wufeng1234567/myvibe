/**
 * 高性能可拖拽侧边栏组合式逻辑（rAF 合并合帧 + PointerCapture + 直接写 CSS 变量）：
 * - 拖拽期间不触发 Vue 响应式重渲染、不写 localStorage，并临时关闭 CSS transition 消除滞后回弹感
 * - 收起态向右拖拽跨过阈值自动无缝展开，松手后仅持久化并派发一次 window resize 事件
 */
import { onBeforeUnmount, ref } from "vue";

const DEFAULT_WIDTH = 214;
const MIN_WIDTH = 168;
const MAX_WIDTH = 340;
const COLLAPSED_WIDTH = 68;
const EXPAND_DRAG_THRESHOLD = 124;

const STORAGE_WIDTH_KEY = "myvibe:sidebar-width";
const STORAGE_COLLAPSED_KEY = "myvibe:sidebar-collapsed";

function clampWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_WIDTH;
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));
}

function readInitialWidth(): number {
  const raw = Number(localStorage.getItem(STORAGE_WIDTH_KEY));
  return raw > 0 ? clampWidth(raw) : DEFAULT_WIDTH;
}

export function useResizableSidebar() {
  const shellRef = ref<HTMLElement | null>(null);
  const collapsed = ref<boolean>(localStorage.getItem(STORAGE_COLLAPSED_KEY) === "1");
  const isResizing = ref<boolean>(false);
  const sidebarWidth = ref<number>(readInitialWidth());

  let activeCleanup: (() => void) | null = null;

  function toggleCollapse() {
    collapsed.value = !collapsed.value;
    localStorage.setItem(STORAGE_COLLAPSED_KEY, collapsed.value ? "1" : "0");
  }

  function resetSidebarWidth() {
    sidebarWidth.value = DEFAULT_WIDTH;
    localStorage.setItem(STORAGE_WIDTH_KEY, String(DEFAULT_WIDTH));
    shellRef.value?.style.setProperty("--sidebar-width", `${DEFAULT_WIDTH}px`);
    window.dispatchEvent(new Event("resize"));
  }

  function onResizeStart(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();

    activeCleanup?.();

    const handle = e.currentTarget as HTMLElement | null;
    const pointerId = e.pointerId;
    if (handle?.setPointerCapture) {
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // 忽略合成事件或已失焦场景下的指针捕获异常
      }
    }

    const startX = e.clientX;
    const startWidth = collapsed.value ? COLLAPSED_WIDTH : sidebarWidth.value;
    const wasCollapsed = collapsed.value;

    let rafId = 0;
    let latestWidth = sidebarWidth.value;
    let hasMoved = false;

    isResizing.value = true;

    const flushCssWidth = (w: number) => {
      shellRef.value?.style.setProperty("--sidebar-width", `${w}px`);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      const rawWidth = startWidth + (moveEvent.clientX - startX);
      if (wasCollapsed && collapsed.value && rawWidth >= EXPAND_DRAG_THRESHOLD) {
        collapsed.value = false;
        localStorage.setItem(STORAGE_COLLAPSED_KEY, "0");
      }

      if (collapsed.value) return;

      hasMoved = true;
      latestWidth = clampWidth(rawWidth);

      // 每帧最多调度 1 次 CSS 自定义属性写入，避免高频 pointermove 引起连续重排掉帧
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          flushCssWidth(latestWidth);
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

      if (!collapsed.value && hasMoved) {
        flushCssWidth(latestWidth);
        sidebarWidth.value = latestWidth;
        localStorage.setItem(STORAGE_WIDTH_KEY, String(latestWidth));
        window.dispatchEvent(new Event("resize"));
      }
    };

    activeCleanup = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
  }

  onBeforeUnmount(() => {
    activeCleanup?.();
  });

  return {
    shellRef,
    collapsed,
    isResizing,
    sidebarWidth,
    toggleCollapse,
    onResizeStart,
    resetSidebarWidth
  };
}
