/**
 * 桌面端轻量级浅/深主题状态仓库：
 * - 首帧对齐主进程持久化会话态（`uiSessionState.theme`）与 `localStorage`，消除启动白屏闪烁
 * - 通过 `storage` 事件与 `document.documentElement.dataset.theme` 让主窗、随手记小窗与托盘小窗同步变色
 */
import { readonly, ref } from "vue";
import type { DesktopThemeMode } from "../../../shared/uiSessionState.js";
import { getUiSessionState, patchUiSessionState } from "./uiSessionStore.js";

const THEME_STORAGE_KEY = "myvibe:theme:v1";
const themeRef = ref<DesktopThemeMode>("light");
let initialized = false;

function normalizeTheme(raw: unknown): DesktopThemeMode | null {
  return raw === "dark" ? "dark" : raw === "light" ? "light" : null;
}

function applyDomTheme(mode: DesktopThemeMode): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;
}

function readStoredThemeFallback(): DesktopThemeMode | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredTheme(mode: DesktopThemeMode): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // 忽略受限存储异常
  }
}

/** 在根组件挂载前初始化主题并绑定跨窗口 `storage` 实时同步 */
export function initDesktopTheme(): DesktopThemeMode {
  const fromSession = normalizeTheme(getUiSessionState().theme);
  const initial = fromSession ?? readStoredThemeFallback() ?? "light";
  themeRef.value = initial;
  applyDomTheme(initial);
  writeStoredTheme(initial);

  if (!initialized && typeof window !== "undefined") {
    initialized = true;
    window.addEventListener("storage", (e) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const synced = normalizeTheme(e.newValue);
      if (!synced || synced === themeRef.value) return;
      themeRef.value = synced;
      applyDomTheme(synced);
    });
  }
  return initial;
}

/** 切换并持久化当前主题（浅色 `light` / 深色 `dark`） */
export function setDesktopTheme(mode: DesktopThemeMode): void {
  themeRef.value = mode;
  applyDomTheme(mode);
  writeStoredTheme(mode);
  patchUiSessionState({ theme: mode }, { immediate: true });
}

/** 一键黑白主题反转 */
export function toggleDesktopTheme(): void {
  setDesktopTheme(themeRef.value === "dark" ? "light" : "dark");
}

/** 供 Vue 组件只读订阅当前主题并一键切换 */
export function useTheme() {
  return {
    theme: readonly(themeRef),
    setTheme: setDesktopTheme,
    toggleTheme: toggleDesktopTheme
  };
}
