/**
 * 拾叶 · MyVibe 托盘快捷小窗控制器：
 * - 无边框、置顶、不进任务栏的 372×500 快捷面板，贴靠任务栏托盘图标弹出
 * - `computeTrayPopoverBounds` 为纯函数（零 Electron 运行时依赖），可单测上/下/左/右四向任务栏定位
 * - 失焦自动隐藏，并以 `lastShownAt` / `lastBlurHiddenAt` 时间戳防止「点托盘图标 → blur 隐藏 → click 又弹出」的闪烁竞态
 */
import { app, BrowserWindow, screen } from "electron";
import path from "node:path";
import {
  computeTrayPopoverBounds,
  detectTaskbarEdge,
  TRAY_POPOVER_GAP,
  TRAY_POPOVER_SIZE,
  type TrayPoint,
  type TrayRect,
  type TraySize,
  type TrayTaskbarEdge
} from "../shared/trayBounds.js";

export {
  computeTrayPopoverBounds,
  detectTaskbarEdge,
  TRAY_POPOVER_GAP,
  TRAY_POPOVER_SIZE,
  type TrayPoint,
  type TrayRect,
  type TraySize,
  type TrayTaskbarEdge
};

/** 显示后该时长内的 blur 视为点击托盘图标引发的抖动，不自动隐藏 */
export const TRAY_BLUR_GUARD_MS = 140;
/** 失焦隐藏后该时长内的再次 toggle 视为「点托盘图标关闭」，不再重新弹出 */
const TRAY_REOPEN_GUARD_MS = 220;

export interface TrayWindowManagerOptions {
  mainDir: string;
  preloadPath: string;
  iconPath?: string;
}

export interface TrayWindowManager {
  toggle(trayBounds?: Electron.Rectangle): void;
  show(trayBounds?: Electron.Rectangle): void;
  hide(): void;
  isVisible(): boolean;
  getWindow(): BrowserWindow | null;
  destroy(): void;
}

export function createTrayWindowManager(opts: TrayWindowManagerOptions): TrayWindowManager {
  let win: BrowserWindow | null = null;
  let lastShownAt = 0;
  let lastBlurHiddenAt = 0;
  let lastTrayBounds: Electron.Rectangle | undefined;
  let quitting = false;
  let firstPaintReady = false;

  const onBeforeQuit = () => {
    quitting = true;
  };
  app.on("before-quit", onBeforeQuit);

  const alive = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);

  const ensureWindow = (): BrowserWindow => {
    const existing = alive();
    if (existing) return existing;

    const created = new BrowserWindow({
      width: TRAY_POPOVER_SIZE.width,
      height: TRAY_POPOVER_SIZE.height,
      frame: false,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      maximizable: false,
      minimizable: false,
      show: false,
      backgroundColor: "#ffffff",
      title: "拾叶 · MyVibe",
      ...(opts.iconPath ? { icon: opts.iconPath } : {}),
      webPreferences: {
        preload: opts.preloadPath,
        sandbox: false,
        contextIsolation: true
      }
    });

    created.setMenu(null);
    created.once("ready-to-show", () => {
      firstPaintReady = true;
    });

    created.on("blur", () => {
      if (!created.isVisible()) return;
      if (Date.now() - lastShownAt < TRAY_BLUR_GUARD_MS) return;
      lastBlurHiddenAt = Date.now();
      created.hide();
    });

    // 小窗只隐藏不销毁（Alt+F4 等）；应用退出时放行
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
      void created.loadURL(`${rendererUrl}${sep}window=tray`);
    } else {
      void created.loadFile(path.join(opts.mainDir, "../renderer/index.html"), {
        query: { window: "tray" }
      });
    }

    win = created;
    return created;
  };

  const position = (target: BrowserWindow, trayBounds?: Electron.Rectangle) => {
    const cursor = screen.getCursorScreenPoint();
    const anchorRect = trayBounds && trayBounds.width > 0 && trayBounds.height > 0 ? trayBounds : undefined;
    const anchorPoint = anchorRect
      ? { x: Math.round(anchorRect.x + anchorRect.width / 2), y: Math.round(anchorRect.y + anchorRect.height / 2) }
      : cursor;
    const display = screen.getDisplayNearestPoint(anchorPoint);
    const bounds = computeTrayPopoverBounds(anchorRect, cursor, display.workArea, TRAY_POPOVER_SIZE);
    target.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, false);
  };

  const reveal = (target: BrowserWindow) => {
    lastShownAt = Date.now();
    target.show();
    target.focus();
    target.webContents.focus();
  };

  const show = (trayBounds?: Electron.Rectangle) => {
    if (trayBounds) lastTrayBounds = trayBounds;
    const target = ensureWindow();
    position(target, trayBounds ?? lastTrayBounds);

    if (!firstPaintReady && target.webContents.isLoading()) {
      target.once("ready-to-show", () => {
        if (target.isDestroyed()) return;
        position(target, trayBounds ?? lastTrayBounds);
        reveal(target);
      });
      return;
    }
    reveal(target);
  };

  const hide = () => {
    const target = alive();
    if (target && target.isVisible()) target.hide();
  };

  const isVisible = () => Boolean(alive()?.isVisible());

  const toggle = (trayBounds?: Electron.Rectangle) => {
    if (isVisible()) {
      hide();
      return;
    }
    // 点击托盘图标会先触发小窗 blur 隐藏，紧随其后的 click 不应再次弹出
    if (Date.now() - lastBlurHiddenAt < TRAY_REOPEN_GUARD_MS) return;
    show(trayBounds);
  };

  const destroy = () => {
    quitting = true;
    app.removeListener("before-quit", onBeforeQuit);
    const target = alive();
    if (target) target.destroy();
    win = null;
  };

  return {
    toggle,
    show,
    hide,
    isVisible,
    getWindow: () => alive(),
    destroy
  };
}
