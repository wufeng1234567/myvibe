/**
 * 拾叶 · MyVibe 全中文本地化应用菜单构造器：
 * - 供系统快捷键与自定义顶栏「应用 / 编辑 / 视图」按钮弹出菜单复用
 * - 布局重置事件严格定向至主窗口 `mainWindow`，绝不误投递至托盘快捷小窗
 */
import { Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { WINDOW_RESET_LAYOUT_EVENT, type AppMenuKey } from "../shared/ipcContract.js";

export interface AppMenuDeps {
  root: string;
  getMainWindow: () => BrowserWindow | null;
  hideMainWindow: () => void;
  quitApplication: () => void;
}

/** 构造全中文本地化菜单模板（应用 / 编辑 / 视图） */
export function buildChineseMenuSubmenus(
  deps: AppMenuDeps
): Record<AppMenuKey, MenuItemConstructorOptions[]> {
  return {
    app: [
      {
        label: "打开本地数据目录",
        click: () => {
          void shell.openPath(deps.root);
        }
      },
      { type: "separator" },
      { label: "重新加载界面", role: "reload", accelerator: "CmdOrCtrl+R" },
      { label: "强制重新加载", role: "forceReload", accelerator: "CmdOrCtrl+Shift+R" },
      { type: "separator" },
      {
        label: "隐藏到托盘",
        click: () => {
          deps.hideMainWindow();
        }
      },
      {
        label: "退出拾叶",
        accelerator: "Alt+F4",
        click: () => {
          deps.quitApplication();
        }
      }
    ],
    edit: [
      { label: "撤销", role: "undo" },
      { label: "重做", role: "redo" },
      { type: "separator" },
      { label: "剪切", role: "cut" },
      { label: "复制", role: "copy" },
      { label: "粘贴", role: "paste" },
      { label: "全选", role: "selectAll" }
    ],
    view: [
      {
        label: "恢复默认比例",
        accelerator: "CmdOrCtrl+Shift+0",
        click: () => {
          const win = deps.getMainWindow();
          if (win && !win.isDestroyed()) {
            win.webContents.send(WINDOW_RESET_LAYOUT_EVENT);
          }
        }
      },
      { type: "separator" },
      { label: "实际大小", role: "resetZoom" },
      { label: "放大", role: "zoomIn" },
      { label: "缩小", role: "zoomOut" },
      { type: "separator" },
      { label: "切换开发者工具", role: "toggleDevTools", accelerator: "F12" }
    ]
  };
}

/** 安装 Electron 原生中文应用菜单 */
export function installChineseApplicationMenu(deps: AppMenuDeps): void {
  const subs = buildChineseMenuSubmenus(deps);
  const appMenu = Menu.buildFromTemplate([
    { label: "应用", submenu: subs.app },
    { label: "编辑", submenu: subs.edit },
    { label: "视图", submenu: subs.view }
  ]);
  Menu.setApplicationMenu(appMenu);
}
