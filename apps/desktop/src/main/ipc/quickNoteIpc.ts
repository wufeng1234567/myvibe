/**
 * 随手记独立小窗控制、全局中文右键菜单、保存文件对话框与 Windows 桌面右键开关 IPC 注册模块。
 */
import {
  applyQuickNoteOrganizePlan,
  organizeQuickNotesPreview,
  type QuickNoteOrganizeProgress
} from "@myvibe/core";
import { BrowserWindow, dialog, Menu, type MenuItemConstructorOptions } from "electron";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import { IPC_CHANNELS } from "../../shared/ipcContract.js";
import type { QuickNoteWindowManager } from "../quickNoteWindow.js";
import {
  getWinContextMenuStatus,
  setWinContextMenuEnabled,
  type WinContextMenuCommandOptions
} from "../winContextMenu.js";

export interface QuickNoteIpcDeps {
  root: string;
  getMainWindow: () => BrowserWindow | null;
  getQuickNoteWindowManager: () => QuickNoteWindowManager | null;
  winMenuOpts: WinContextMenuCommandOptions;
  broadcastOrganizeProgress: (progress: QuickNoteOrganizeProgress) => void;
  onQuickNoteMutated: () => void;
}

/** 为主窗口与独立小窗挂载统一中文原生右键菜单（Vault 树节点由自绘菜单 `@contextmenu.prevent` 接管，不冲突） */
export function attachChineseContextMenu(
  win: BrowserWindow,
  opts: { onOpenQuickNote?: () => void } = {}
): void {
  win.webContents.on("context-menu", (_event, params) => {
    if (win.isDestroyed()) return;
    const template: MenuItemConstructorOptions[] = [];

    if (opts.onOpenQuickNote) {
      template.push({
        label: "记一条随手记",
        click: () => opts.onOpenQuickNote?.()
      });
    }

    const editItems: MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      editItems.push(
        { label: "剪切", role: "cut", enabled: params.editFlags.canCut },
        { label: "复制", role: "copy", enabled: params.editFlags.canCopy },
        { label: "粘贴", role: "paste", enabled: params.editFlags.canPaste },
        { label: "全选", role: "selectAll", enabled: params.editFlags.canSelectAll }
      );
    } else if (params.selectionText && params.selectionText.trim().length > 0) {
      editItems.push({ label: "复制", role: "copy", enabled: params.editFlags.canCopy });
    }

    if (editItems.length > 0) {
      if (template.length > 0) template.push({ type: "separator" });
      template.push(...editItems);
    }

    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}

/** 注册独立随手记小窗显隐/置顶、导出保存对话框及桌面右键扩展开关通道 */
export function registerQuickNoteIpc(handleIpc: HandleIpcFn, deps: QuickNoteIpcDeps): void {
  handleIpc(IPC_CHANNELS.QUICK_NOTE_OPEN_WINDOW, () => {
    const mgr = deps.getQuickNoteWindowManager();
    if (!mgr) return { visible: false, alwaysOnTop: true };
    mgr.open();
    return mgr.getState();
  });

  handleIpc(IPC_CHANNELS.QUICK_NOTE_CLOSE_WINDOW, () => {
    deps.getQuickNoteWindowManager()?.hide();
    return true;
  });

  handleIpc(IPC_CHANNELS.QUICK_NOTE_SET_ALWAYS_ON_TOP, (alwaysOnTop) => {
    const mgr = deps.getQuickNoteWindowManager();
    if (!mgr) return { visible: false, alwaysOnTop: Boolean(alwaysOnTop) };
    return mgr.setAlwaysOnTop(alwaysOnTop);
  });

  handleIpc(IPC_CHANNELS.QUICK_NOTE_GET_WINDOW_STATE, () => {
    const mgr = deps.getQuickNoteWindowManager();
    return mgr ? mgr.getState() : { visible: false, alwaysOnTop: true };
  });

  handleIpc(IPC_CHANNELS.DIALOG_PICK_SAVE_FILE, async (opts) => {
    const parent = BrowserWindow.getFocusedWindow() ?? deps.getMainWindow() ?? undefined;
    const dialogOpts: Electron.SaveDialogOptions = {
      title: opts?.title || "导出文件",
      ...(opts?.defaultPath ? { defaultPath: opts.defaultPath } : {})
    };
    const res = parent
      ? await dialog.showSaveDialog(parent, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    return res.canceled || !res.filePath ? null : res.filePath;
  });

  handleIpc(IPC_CHANNELS.WIN_CONTEXT_MENU_STATUS, () => getWinContextMenuStatus(deps.winMenuOpts));
  handleIpc(IPC_CHANNELS.WIN_CONTEXT_MENU_TOGGLE, (enabled) =>
    setWinContextMenuEnabled(deps.winMenuOpts, Boolean(enabled))
  );

  handleIpc(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW, (payload) =>
    organizeQuickNotesPreview(deps.root, payload || {}, (progress) =>
      deps.broadcastOrganizeProgress(progress)
    )
  );

  handleIpc(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY, async (payload) => {
    const res = await applyQuickNoteOrganizePlan(deps.root, payload);
    deps.onQuickNoteMutated();
    return res;
  });
}
