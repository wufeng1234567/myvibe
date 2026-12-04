import { onActivated, onBeforeUnmount, onDeactivated, onMounted } from "vue";

/**
 * 仅在页面“活跃”期间绑定全局 DOM 监听（window/document 事件、ResizeObserver 等）：
 * - KeepAlive 缓存页被切走时（onDeactivated）立即解绑，避免后台页面继续响应键盘/滚动/粘贴
 * - 首次挂载会同时触发 onMounted 与 onActivated，用 cleanup 句柄保证不会重复绑定
 * `register` 返回的函数即解绑逻辑；返回 void 也视为已绑定（无需解绑）。
 */
export function useActiveDomListeners(register: () => (() => void) | void): void {
  let cleanup: (() => void) | null = null;

  const bind = (): void => {
    if (cleanup) return;
    const teardown = register();
    cleanup = typeof teardown === "function" ? teardown : () => {};
  };

  const unbind = (): void => {
    const fn = cleanup;
    cleanup = null;
    fn?.();
  };

  onMounted(bind);
  onActivated(bind);
  onDeactivated(unbind);
  onBeforeUnmount(unbind);
}
