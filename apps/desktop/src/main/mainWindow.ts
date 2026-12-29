/**
 * 拾叶 · MyVibe 主窗口控制器：
 * - 负责主窗口创建、多屏边界恢复与防抖持久化、关闭缩入托盘、以及就绪态事件精准投递
 * - 与 `trayWindow.ts` 解耦，确保主窗口事件与托盘小窗互不串扰
 */
import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, screen } from "electron";
import {
  WINDOW_NAVIGATE_TAB_EVENT,
  WINDOW_TRAY_JUMP_EVENT,
  type TrayOpenMainPayload
} from "../shared/ipcContract.js";
import {
  clampWindowBoundsToWorkAreas,
  type DesktopTabId,
  type DesktopThemeMode,
  type DesktopUiSessionPatch,
  type DesktopUiSessionState
} from "../shared/uiSessionState.js";
import { attachChineseContextMenu } from "./ipc/quickNoteIpc.js";
import { attachSmokeHandlers } from "./smokeCapture.js";

export interface MainWindowControllerOptions {
  mainDir: string;
  isSmokeMode: boolean;
  isQuitting: () => boolean;
  isTrayActive: () => boolean;
  onHideTrayPopover: () => void;
  onRefreshTray: () => void;
  onOpenQuickNote?: () => void;
  getUiState: () => DesktopUiSessionState;
  applyAndPersistUiState: (patch: DesktopUiSessionPatch) => DesktopUiSessionState;
}

export interface MainWindowController {
  createWindow: (initialTab?: DesktopTabId, options?: { startHidden?: boolean }) => void;
  showMainWindow: (tab?: DesktopTabId) => void;
  hideMainWindow: () => void;
  sendTrayJump: (payload: TrayOpenMainPayload) => void;
  applyThemeOverlay: (theme: DesktopThemeMode) => void;
  getMainWindow: () => BrowserWindow | null;
  isVisible: () => boolean;
}

function resolveThemeOverlayColors(theme?: DesktopThemeMode): { bg: string; symbol: string } {
  return theme === "dark" ? { bg: "#0f131a", symbol: "#e6ecf5" } : { bg: "#ffffff", symbol: "#141518" };
}

/** 解析桌面端 preload 脚本路径（兼容 `.mjs` 与 `.js` 打包产物） */
export function resolvePreloadPath(mainDir: string): string {
  const preloadMjs = path.join(mainDir, "../preload/index.mjs");
  const preloadJs = path.join(mainDir, "../preload/index.js");
  return fs.existsSync(preloadMjs) ? preloadMjs : preloadJs;
}

/** 解析应用图标路径（优先 Folio 风格图标） */
export function resolveAppIconPath(mainDir: string): string | undefined {
  const candidates = [
    path.resolve(mainDir, "../../resources/myvibe-folio.ico"),
    path.resolve(mainDir, "../../resources/myvibe.ico"),
    path.resolve(mainDir, "../../resources/myvibe.png")
  ];
  return candidates.find((fp) => fs.existsSync(fp));
}

/** 创建主窗口生命周期管理器 */
export function createMainWindowController(opts: MainWindowControllerOptions): MainWindowController {
  let mainWindow: BrowserWindow | null = null;
  let mainWindowReady = false;

  const sendWhenReady = (channel: string, payload: unknown): void => {
    const targetWin = mainWindow;
    if (!targetWin || targetWin.isDestroyed()) return;
    if (!mainWindowReady || targetWin.webContents.isLoadingMainFrame()) {
      targetWin.webContents.once("did-finish-load", () => {
        if (!targetWin.isDestroyed()) targetWin.webContents.send(channel, payload);
      });
    } else {
      targetWin.webContents.send(channel, payload);
    }
  };

  const createWindow = (initialTab?: DesktopTabId, options?: { startHidden?: boolean }): void => {
    const preloadPath = resolvePreloadPath(opts.mainDir);
    const iconPath = resolveAppIconPath(opts.mainDir);
    const restoredBounds = opts.isSmokeMode
      ? { width: 1280, height: 760 }
      : clampWindowBoundsToWorkAreas(
          opts.getUiState().window,
          screen.getAllDisplays().map((d) => d.workArea),
          { width: 1280, height: 760, minWidth: 960, minHeight: 620 }
        );

    const initialThemeColors = resolveThemeOverlayColors(opts.getUiState().theme);
    const win = new BrowserWindow({
      width: restoredBounds.width,
      height: restoredBounds.height,
      ...(typeof restoredBounds.x === "number" ? { x: restoredBounds.x } : {}),
      ...(typeof restoredBounds.y === "number" ? { y: restoredBounds.y } : {}),
      minWidth: 960,
      minHeight: 620,
      show: !options?.startHidden,
      title: "拾叶 · MyVibe",
      backgroundColor: initialThemeColors.bg,
      ...(process.platform === "win32"
        ? {
            titleBarStyle: "hidden" as const,
            titleBarOverlay: { color: initialThemeColors.bg, symbolColor: initialThemeColors.symbol, height: 42 }
          }
        : {}),
      ...(iconPath ? { icon: iconPath } : {}),
      webPreferences: {
        preload: preloadPath,
        sandbox: false,
        contextIsolation: true,
        plugins: true
      }
    });
    mainWindow = win;
    mainWindowReady = false;

    win.on("page-title-updated", (e, title) => {
      if (/electron/i.test(title)) {
        e.preventDefault();
        win.setTitle("拾叶 · MyVibe");
      }
    });

    win.webContents.on("did-start-loading", () => {
      if (mainWindow === win) mainWindowReady = false;
    });
    win.webContents.on("did-finish-load", () => {
      if (mainWindow === win) mainWindowReady = true;
    });

    if (!opts.isSmokeMode) {
      attachChineseContextMenu(win, { onOpenQuickNote: opts.onOpenQuickNote });
      if (!options?.startHidden) {
        if (restoredBounds.maximized) win.maximize();
        else if (!win.isVisible()) win.show();
      }

      let boundsSaveTimer: NodeJS.Timeout | undefined;
      const captureAndSaveBounds = () => {
        if (win.isDestroyed()) return;
        const maximized = win.isMaximized();
        const rect = maximized ? win.getNormalBounds() : win.getBounds();
        opts.applyAndPersistUiState({
          window: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, maximized }
        });
      };
      const scheduleBoundsSave = () => {
        if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
        boundsSaveTimer = setTimeout(captureAndSaveBounds, 250);
      };
      win.on("resize", scheduleBoundsSave);
      win.on("move", scheduleBoundsSave);
      win.on("maximize", captureAndSaveBounds);
      win.on("unmaximize", captureAndSaveBounds);
      win.on("show", () => opts.onRefreshTray());
      win.on("hide", () => opts.onRefreshTray());
      win.on("closed", () => {
        if (mainWindow === win) {
          mainWindow = null;
          mainWindowReady = false;
        }
        opts.onRefreshTray();
      });
      win.on("close", (event) => {
        if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
        captureAndSaveBounds();
        // 点击右上角关闭时缩入系统托盘保持后台服务常驻，仅真正退出时放行销毁
        if (!opts.isQuitting() && opts.isTrayActive()) {
          event.preventDefault();
          win.hide();
          opts.onRefreshTray();
        }
      });
      if (initialTab) {
        sendWhenReady(WINDOW_NAVIGATE_TAB_EVENT, initialTab);
      }
    } else {
      attachSmokeHandlers(win);
    }

    if (process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(process.env.ELECTRON_RENDERER_URL);
    } else {
      void win.loadFile(path.join(opts.mainDir, "../renderer/index.html"));
    }
  };

  const showMainWindow = (tab?: DesktopTabId): void => {
    opts.onHideTrayPopover();
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow(tab);
      opts.onRefreshTray();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) {
      if (opts.getUiState().window?.maximized) mainWindow.maximize();
      else mainWindow.show();
    }
    mainWindow.focus();
    if (tab) {
      sendWhenReady(WINDOW_NAVIGATE_TAB_EVENT, tab);
    }
    opts.onRefreshTray();
  };

  const hideMainWindow = (): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
      opts.onRefreshTray();
    }
  };

  const applyThemeOverlay = (theme: DesktopThemeMode): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const colors = resolveThemeOverlayColors(theme);
    try {
      mainWindow.setBackgroundColor(colors.bg);
      if (process.platform === "win32" && typeof mainWindow.setTitleBarOverlay === "function") {
        mainWindow.setTitleBarOverlay({ color: colors.bg, symbolColor: colors.symbol, height: 42 });
      }
    } catch {
      // 忽略窗口销毁或平台标题栏不支持时的瞬态异常
    }
  };

  return {
    createWindow,
    showMainWindow,
    hideMainWindow,
    sendTrayJump: (payload) => sendWhenReady(WINDOW_TRAY_JUMP_EVENT, payload),
    applyThemeOverlay,
    getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    isVisible: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())
  };
}
