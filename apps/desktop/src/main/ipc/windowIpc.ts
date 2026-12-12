/**
 * 主窗口菜单弹出、托盘小窗跳转、原生文件对话框与 UI 会话状态持久化 IPC 注册模块：
 * - `WINDOW_POPUP_MENU` 严格绑定至主窗口 `mainWindow`，杜绝多窗口下误弹至托盘快捷小窗
 * - `TRAY_OPEN_MAIN` 负责隐藏托盘小窗、唤醒主窗口并在主窗口加载完成后精准投递 `WINDOW_TRAY_JUMP_EVENT`
 */
import { dialog, ipcMain, Menu, type BrowserWindow } from "electron";
import { registerAllowedLocalProjectDir } from "@myvibe/core";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import {
  IPC_CHANNELS,
  UI_STATE_GET_SYNC_EVENT,
  UI_STATE_SAVE_SYNC_EVENT,
  type TrayOpenMainPayload
} from "../../shared/ipcContract.js";
import type {
  DesktopTabId,
  DesktopUiSessionPatch,
  DesktopUiSessionState
} from "../../shared/uiSessionState.js";
import { buildChineseMenuSubmenus, type AppMenuDeps } from "../appMenu.js";

export interface WindowIpcDeps {
  menuDeps: AppMenuDeps;
  getMainWindow: () => BrowserWindow | null;
  showMainWindow: (tab?: DesktopTabId) => void;
  sendTrayJumpToMain: (payload: TrayOpenMainPayload) => void;
  hideTrayPopover: () => void;
  getUiState: () => DesktopUiSessionState;
  applyAndPersistUiState: (patch: DesktopUiSessionPatch) => DesktopUiSessionState;
}

/** 注册窗口菜单、托盘跳转/隐藏、文件与目录选择器及同步/异步 UI 会话状态通道 */
export function registerWindowIpc(handleIpc: HandleIpcFn, deps: WindowIpcDeps): void {
  handleIpc(IPC_CHANNELS.WINDOW_POPUP_MENU, (menuKey, x, y) => {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed()) return false;
    const subs = buildChineseMenuSubmenus(deps.menuDeps);
    const menu = Menu.buildFromTemplate(subs[menuKey]);
    menu.popup({
      window: win,
      ...(typeof x === "number" && typeof y === "number"
        ? { x: Math.round(x), y: Math.round(y) }
        : {})
    });
    return true;
  });

  handleIpc(IPC_CHANNELS.WINDOW_ACTION, (action) => {
    const win = deps.getMainWindow();
    const alive = Boolean(win && !win.isDestroyed());
    const clampZoom = (raw: number): number => Math.max(0.5, Math.min(2.0, Math.round(raw * 10) / 10));
    const readZoom = (): number => Math.round((win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1) * 100);
    if (!alive || !win) {
      if (action === "hideToTray") {
        deps.menuDeps.hideMainWindow();
        return { ok: true, zoomPercent: 100 };
      }
      if (action === "quit") {
        deps.menuDeps.quitApplication();
        return { ok: true, zoomPercent: 100 };
      }
      return { ok: false, zoomPercent: 100 };
    }
    if (action === "getZoom") return { ok: true, zoomPercent: readZoom() };
    if (action === "zoomIn") {
      win.webContents.setZoomFactor(clampZoom(win.webContents.getZoomFactor() + 0.1));
      return { ok: true, zoomPercent: readZoom() };
    }
    if (action === "zoomOut") {
      win.webContents.setZoomFactor(clampZoom(win.webContents.getZoomFactor() - 0.1));
      return { ok: true, zoomPercent: readZoom() };
    }
    if (action === "resetZoom") {
      win.webContents.setZoomFactor(1.0);
      return { ok: true, zoomPercent: readZoom() };
    }
    if (action === "reload") {
      win.webContents.reload();
      return { ok: true, zoomPercent: readZoom() };
    }
    if (action === "toggleDevTools") {
      win.webContents.toggleDevTools();
      return { ok: true, zoomPercent: readZoom() };
    }
    if (action === "hideToTray") {
      deps.menuDeps.hideMainWindow();
      return { ok: true, zoomPercent: readZoom() };
    }
    if (action === "quit") {
      deps.menuDeps.quitApplication();
      return { ok: true, zoomPercent: readZoom() };
    }
    return { ok: false, zoomPercent: readZoom() };
  });

  handleIpc(IPC_CHANNELS.TRAY_OPEN_MAIN, (payload) => {
    deps.hideTrayPopover();
    deps.showMainWindow(payload?.tab);
    if (payload) {
      deps.sendTrayJumpToMain(payload);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.TRAY_HIDE, () => {
    deps.hideTrayPopover();
    return true;
  });

  handleIpc(IPC_CHANNELS.DIALOG_PICK_FILES, async () => {
    const res = await dialog.showOpenDialog({
      title: "选择文件",
      properties: ["openFile", "multiSelections"]
    });
    return res.canceled ? [] : res.filePaths;
  });

  handleIpc(IPC_CHANNELS.DIALOG_PICK_DIRECTORY, async (title) => {
    const res = await dialog.showOpenDialog({
      title: title || "选择文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    if (res.canceled || !res.filePaths[0]) return null;
    registerAllowedLocalProjectDir(res.filePaths[0]);
    return res.filePaths[0];
  });

  handleIpc(IPC_CHANNELS.UI_STATE_GET, () => deps.getUiState());
  handleIpc(IPC_CHANNELS.UI_STATE_SAVE, (patch) => deps.applyAndPersistUiState(patch || {}));

  ipcMain.on(UI_STATE_GET_SYNC_EVENT, (event) => {
    event.returnValue = deps.getUiState();
  });
  ipcMain.on(UI_STATE_SAVE_SYNC_EVENT, (event, patch) => {
    try {
      deps.applyAndPersistUiState((patch || {}) as DesktopUiSessionPatch);
      event.returnValue = true;
    } catch {
      event.returnValue = false;
    }
  });
}
