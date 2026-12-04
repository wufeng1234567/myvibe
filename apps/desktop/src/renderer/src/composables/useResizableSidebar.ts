/**
 * 高性能可拖拽外层侧边栏组合式逻辑（复用公共 `useResizablePane` 内核）：
 * - 仅在展开态下允许手动拖拽拉伸；收起态严格锁定窄图标栏并禁用拖拽，折叠/展开仅由顶部 Logo 触发
 * - 保持与 App.vue 原有调用契约完全一致
 */
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  LAYOUT_RESET_DOM_EVENT,
  useResizablePane
} from "../components/common/useResizablePane.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";

const DEFAULT_WIDTH = 214;
const MIN_WIDTH = 168;
const MAX_WIDTH = 340;

const STORAGE_WIDTH_KEY = "myvibe:sidebar-width";
const STORAGE_COLLAPSED_KEY = "myvibe:sidebar-collapsed";

function readInitialSidebarCollapsed(): boolean {
  const fromStore = getUiSessionState().sidebarCollapsed;
  if (typeof fromStore === "boolean") return fromStore;
  try {
    return localStorage.getItem(STORAGE_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function useResizableSidebar() {
  const collapsed = ref<boolean>(readInitialSidebarCollapsed());

  const {
    hostRef: shellRef,
    width: sidebarWidth,
    isResizing,
    onResizeStart,
    resetWidth
  } = useResizablePane({
    storageKey: STORAGE_WIDTH_KEY,
    cssVar: "--sidebar-width",
    defaultWidth: DEFAULT_WIDTH,
    minWidth: MIN_WIDTH,
    maxWidth: MAX_WIDTH,
    minOppositeWidth: 420,
    disabled: collapsed,
    targetSelector: ".sidebar"
  });

  function toggleCollapse() {
    collapsed.value = !collapsed.value;
    try {
      localStorage.setItem(STORAGE_COLLAPSED_KEY, collapsed.value ? "1" : "0");
    } catch {
      // 忽略本地存储写入异常
    }
    patchUiSessionState({ sidebarCollapsed: collapsed.value }, { immediate: true });
  }

  function resetSidebarWidth() {
    resetWidth(undefined, true);
  }

  const handleGlobalReset = () => {
    collapsed.value = false;
    try {
      localStorage.setItem(STORAGE_COLLAPSED_KEY, "0");
    } catch {
      // 忽略本地存储写入异常
    }
    patchUiSessionState({ sidebarCollapsed: false }, { immediate: true });
    resetWidth(undefined, true);
  };

  onMounted(() => {
    window.addEventListener(LAYOUT_RESET_DOM_EVENT, handleGlobalReset);
  });

  onBeforeUnmount(() => {
    window.removeEventListener(LAYOUT_RESET_DOM_EVENT, handleGlobalReset);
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
