/**
 * 拾叶 · 随手记独立置顶小窗控制器：
 * - 无边框、可拖拽/调尺寸、默认始终置顶（`alwaysOnTop` 可在窗内随时切换），切换外部浏览器或 IDE 绝不自动隐藏
 * - 关闭按钮与 Alt+F4 仅隐藏窗口以保秒级重开；仅当主进程真正退出时销毁实例
 */
import { app, BrowserWindow, screen } from "electron";
import path from "node:path";
import type { QuickNoteWindowState } from "../shared/ipcContract.js";

const QUICK_NOTE_DEFAULT_SIZE = { width: 440, height: 480 };
const QUICK_NOTE_MIN_SIZE = { width: 360, height: 340 };

export interface QuickNoteWindowManagerOptions {
  mainDir: string;
  preloadPath: string;
  iconPath?: string;
  attachContextMenu?: (win: BrowserWindow) => void;
}

export interface QuickNoteWindowManager {
  open(): void;
  toggle(): void;
  hide(): void;
  setAlwaysOnTop(flag: boolean): QuickNoteWindowState;
  getState(): QuickNoteWindowState;
  isVisible(): boolean;
  destroy(): void;
}

function clampCenteredBounds(cursorPoint: Electron.Point, workArea: Electron.Rectangle): Electron.Rectangle {
  const width = Math.min(QUICK_NOTE_DEFAULT_SIZE.width, Math.max(QUICK_NOTE_MIN_SIZE.width, workArea.width - 24));
  const height = Math.min(QUICK_NOTE_DEFAULT_SIZE.height, Math.max(QUICK_NOTE_MIN_SIZE.height, workArea.height - 24));
  const x = Math.max(workArea.x + 8, Math.min(Math.round(workArea.x + (workArea.width - width) / 2), workArea.x + workArea.width - width - 8));
  const y = Math.max(workArea.y + 8, Math.min(Math.round(workArea.y + (workArea.height - height) / 2), workArea.y + workArea.height - height - 8));
  void cursorPoint;
  return { x, y, width, height };
}

export function createQuickNoteWindowManager(opts: QuickNoteWindowManagerOptions): QuickNoteWindowManager {
  let win: BrowserWindow | null = null;
  let alwaysOnTop = true;
  let positionedOnce = false;
  let firstPaintReady = false;
  let quitting = false;

  const onBeforeQuit = () => {
    quitting = true;
  };
  app.on("before-quit", onBeforeQuit);

  const alive = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);

  const ensureWindow = (): BrowserWindow => {
    const existing = alive();
    if (existing) return existing;

    const created = new BrowserWindow({
      width: QUICK_NOTE_DEFAULT_SIZE.width,
      height: QUICK_NOTE_DEFAULT_SIZE.height,
      minWidth: QUICK_NOTE_MIN_SIZE.width,
      minHeight: QUICK_NOTE_MIN_SIZE.height,
      frame: false,
      resizable: true,
      alwaysOnTop,
      skipTaskbar: false,
      fullscreenable: false,
      maximizable: false,
      show: false,
      backgroundColor: "#ffffff",
      title: "拾叶 · 随手记",
      ...(opts.iconPath ? { icon: opts.iconPath } : {}),
      webPreferences: {
        preload: opts.preloadPath,
        sandbox: false,
        contextIsolation: true
      }
    });

    created.setMenu(null);
    opts.attachContextMenu?.(created);

    created.once("ready-to-show", () => {
      firstPaintReady = true;
    });

    created.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      created.hide();
    });

    created.on("closed", () => {
      if (win === created) {
        win = null;
        firstPaintReady = false;
      }
    });

    const rendererUrl = process.env.ELECTRON_RENDERER_URL;
    if (rendererUrl) {
      const sep = rendererUrl.includes("?") ? "&" : "?";
      void created.loadURL(`${rendererUrl}${sep}window=quick-note`);
    } else {
      void created.loadFile(path.join(opts.mainDir, "../renderer/index.html"), {
        query: { window: "quick-note" }
      });
    }

    win = created;
    positionedOnce = false;
    return created;
  };

  const reveal = (target: BrowserWindow) => {
    if (!positionedOnce) {
      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      target.setBounds(clampCenteredBounds(cursor, display.workArea), false);
      positionedOnce = true;
    }
    if (target.isMinimized()) target.restore();
    target.setAlwaysOnTop(alwaysOnTop);
    target.show();
    target.focus();
    target.webContents.focus();
  };

  const open = () => {
    const target = ensureWindow();
    if (!firstPaintReady && target.webContents.isLoadingMainFrame()) {
      target.once("ready-to-show", () => {
        if (!target.isDestroyed()) reveal(target);
      });
      return;
    }
    reveal(target);
  };

  const hide = () => {
    const target = alive();
    if (target && target.isVisible()) target.hide();
  };

  const toggle = () => {
    const target = alive();
    if (target && target.isVisible() && target.isFocused()) {
      hide();
      return;
    }
    open();
  };

  const setAlwaysOnTop = (flag: boolean): QuickNoteWindowState => {
    alwaysOnTop = Boolean(flag);
    const target = alive();
    if (target) target.setAlwaysOnTop(alwaysOnTop);
    return getState();
  };

  const getState = (): QuickNoteWindowState => ({
    visible: Boolean(alive()?.isVisible()),
    alwaysOnTop
  });

  const destroy = () => {
    quitting = true;
    app.removeListener("before-quit", onBeforeQuit);
    const target = alive();
    if (target) target.destroy();
    win = null;
  };

  return {
    open,
    toggle,
    hide,
    setAlwaysOnTop,
    getState,
    isVisible: () => Boolean(alive()?.isVisible()),
    destroy
  };
}
