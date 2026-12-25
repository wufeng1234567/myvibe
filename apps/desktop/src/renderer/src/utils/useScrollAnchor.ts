/**
 * 通用容器滚动条位置记忆（原子停留点）：
 * - 按语义化 key（如 `notes:detail:<id>`、`quiz:main:<bankId>`）保存至 `desktop-ui-state.json`
 * - 滚动防抖 180ms 写入；切页、卸载与 beforeunload 时立即冲刷；异步内容渲染后双帧恢复
 */
import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, watch, type Ref } from "vue";
import { getUiSessionState, patchUiSessionState } from "./uiSessionStore.js";

export function readScrollAnchor(key: string): number {
  if (!key) return 0;
  const val = getUiSessionState().scrollPositions?.[key];
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
}

export function writeScrollAnchor(key: string, top: number, immediate = false): void {
  if (!key) return;
  const clean = Number.isFinite(top) && top > 0 ? Math.round(top) : 0;
  patchUiSessionState({ scrollPositions: { [key]: clean === 0 ? null : clean } }, { immediate });
}

export interface UseScrollAnchorOptions {
  /** 可选：返回 true 时跳过本次恢复（如聊天流正在主动贴底） */
  skipRestore?: () => boolean;
  /** 可选：自定义防抖毫秒数，默认 180ms */
  debounceMs?: number;
}

export function useScrollAnchor(
  keySource: string | (() => string),
  elRef: Ref<HTMLElement | null>,
  opts: UseScrollAnchorOptions = {}
): { restoreNow: () => void; saveNow: (immediate?: boolean) => void } {
  const debounceMs = opts.debounceMs ?? 180;
  const getKey = () => (typeof keySource === "function" ? keySource() : keySource);
  let activeKey = "";
  let timer: number | undefined;
  let boundEl: HTMLElement | null = null;
  let restoring = false;

  const saveNow = (immediate = false) => {
    if (timer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(timer);
      timer = undefined;
    }
    if (!boundEl || !activeKey || restoring) return;
    writeScrollAnchor(activeKey, boundEl.scrollTop, immediate);
  };

  const onScroll = () => {
    if (!boundEl || !activeKey || restoring) return;
    if (typeof window === "undefined") return;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      if (boundEl && activeKey && !restoring) {
        writeScrollAnchor(activeKey, boundEl.scrollTop, false);
      }
    }, debounceMs);
  };

  const restoreNow = () => {
    const key = getKey();
    activeKey = key;
    if (!key || opts.skipRestore?.()) return;
    const targetTop = readScrollAnchor(key);
    restoring = true;
    void nextTick(() => {
      const apply = () => {
        if (boundEl && getKey() === key && !opts.skipRestore?.()) {
          boundEl.scrollTop = targetTop;
        }
      };
      apply();
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => {
          apply();
          window.requestAnimationFrame(() => {
            restoring = false;
          });
        });
      } else {
        restoring = false;
      }
    });
  };

  const bindEl = (el: HTMLElement | null) => {
    if (boundEl === el) return;
    if (boundEl) boundEl.removeEventListener("scroll", onScroll);
    boundEl = el;
    if (boundEl) boundEl.addEventListener("scroll", onScroll, { passive: true });
  };

  const onBeforeUnload = () => saveNow(true);

  watch(elRef, (el) => {
    bindEl(el);
    if (el) restoreNow();
  });

  watch(getKey, (nextKey, prevKey) => {
    if (prevKey && prevKey !== nextKey && boundEl && !restoring) {
      if (timer !== undefined && typeof window !== "undefined") {
        window.clearTimeout(timer);
        timer = undefined;
      }
      writeScrollAnchor(prevKey, boundEl.scrollTop, false);
    }
    activeKey = nextKey;
    restoreNow();
  });

  onMounted(() => {
    bindEl(elRef.value);
    activeKey = getKey();
    restoreNow();
    if (typeof window !== "undefined") window.addEventListener("beforeunload", onBeforeUnload);
  });

  onActivated(() => {
    bindEl(elRef.value);
    restoreNow();
  });

  onDeactivated(() => saveNow(true));

  onBeforeUnmount(() => {
    saveNow(true);
    bindEl(null);
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", onBeforeUnload);
  });

  return { restoreNow, saveNow };
}
