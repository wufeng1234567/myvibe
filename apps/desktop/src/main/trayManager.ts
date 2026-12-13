/**
 * 拾叶 · MyVibe 系统托盘管理器：
 * - 提供后台常驻托盘图标、左键切换托盘快捷小窗、双击秒唤醒主窗口、动态画像健康提示与快捷操作菜单
 * - 右键菜单文案遵循极简中文原则，顶部直达「打开快捷小窗」，实时反映窗口显隐及待提炼/熔断状态
 */
import {
  countAllPendingDialogueTurns,
  getPersonaRuntimeState,
  readPersonaInbox
} from "@myvibe/core";
import { Menu, nativeImage, Tray, type MenuItemConstructorOptions, type NativeImage } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { DesktopTabId } from "../shared/uiSessionState.js";

export interface DesktopTrayOptions {
  root: string;
  mainDir: string;
  isWindowVisible: () => boolean;
  isReflecting: () => boolean;
  showMainWindow: (tab?: DesktopTabId) => void;
  hideMainWindow: () => void;
  onOpenQuickNote?: () => void;
  onToggleTrayPopover: (trayBounds?: Electron.Rectangle) => void;
  onSyncSessions: () => void;
  onTriggerReflect: (forceProbe?: boolean) => void;
  onOpenDataDir: () => void;
  onQuit: () => void;
}

export interface DesktopTrayHandle {
  isActive: () => boolean;
  refresh: () => void;
  destroy: () => void;
}

function loadTrayIcon(mainDir: string): NativeImage {
  const candidates = [
    path.resolve(mainDir, "../../resources/myvibe-folio.ico"),
    path.resolve(mainDir, "../../resources/myvibe.ico"),
    path.resolve(mainDir, "../../resources/myvibe.png")
  ];

  for (const fp of candidates) {
    if (!fs.existsSync(fp)) continue;
    try {
      const img = nativeImage.createFromPath(fp);
      if (!img.isEmpty()) {
        if (fp.endsWith(".png")) {
          const resized = img.resize({ width: 16, height: 16 });
          return resized.isEmpty() ? img : resized;
        }
        return img;
      }
    } catch {
      // 回退下一个图标候选
    }
  }
  return nativeImage.createEmpty();
}

function readTrayPersonaStatus(root: string): {
  pendingCount: number;
  hasError: boolean;
} {
  try {
    const runtime = getPersonaRuntimeState(root);
    const pendingCount = readPersonaInbox(root).length + countAllPendingDialogueTurns(root);
    const hasError = Boolean(runtime.lastErrorCode && runtime.lastErrorCode !== "NONE");
    return { pendingCount, hasError };
  } catch {
    return { pendingCount: 0, hasError: false };
  }
}

export function createDesktopTray(opts: DesktopTrayOptions): DesktopTrayHandle {
  let tray: Tray | null = null;
  try {
    tray = new Tray(loadTrayIcon(opts.mainDir));
  } catch {
    return {
      isActive: () => false,
      refresh: () => {},
      destroy: () => {}
    };
  }

  const refresh = () => {
    if (!tray || tray.isDestroyed()) return;
    const { pendingCount, hasError } = readTrayPersonaStatus(opts.root);
    const reflecting = opts.isReflecting();
    const visible = opts.isWindowVisible();

    const tooltip = reflecting
      ? "拾叶 · MyVibe · 画像提炼中…"
      : hasError
        ? "拾叶 · MyVibe · 画像提炼异常"
        : pendingCount > 0
          ? `拾叶 · MyVibe · 待提炼 ${pendingCount} 条`
          : "拾叶 · MyVibe";

    const personaLabel = hasError
      ? "开发画像 · 异常"
      : pendingCount > 0
        ? `开发画像 (${pendingCount})`
        : "开发画像";

    const actionItem: MenuItemConstructorOptions = reflecting
      ? { label: "画像提炼中…", enabled: false }
      : hasError
        ? {
            label: "重连网关并恢复提炼",
            click: () => opts.onTriggerReflect(true)
          }
        : pendingCount > 0
          ? {
              label: `立即提炼画像 (${pendingCount})`,
              click: () => opts.onTriggerReflect(true)
            }
          : {
              label: "同步多端会话",
              click: () => opts.onSyncSessions()
            };

    const menu = Menu.buildFromTemplate([
      { label: "随手记 (Alt+Shift+N)", click: () => opts.onOpenQuickNote?.() },
      { label: "打开快捷小窗", click: () => opts.onToggleTrayPopover() },
      visible
        ? { label: "隐藏到托盘", click: () => opts.hideMainWindow() }
        : { label: "显示主窗口", click: () => opts.showMainWindow() },
      { type: "separator" },
      { label: "文件台", click: () => opts.showMainWindow("vault") },
      { label: personaLabel, click: () => opts.showMainWindow("persona") },
      { label: "模型网关", click: () => opts.showMainWindow("ai") },
      { type: "separator" },
      actionItem,
      { label: "打开数据目录", click: () => opts.onOpenDataDir() },
      { type: "separator" },
      { label: "退出拾叶", click: () => opts.onQuit() }
    ]);

    tray.setToolTip(tooltip);
    tray.setContextMenu(menu);
  };

  tray.on("click", (_event, bounds) => {
    opts.onToggleTrayPopover(bounds);
  });
  tray.on("double-click", () => {
    opts.showMainWindow();
  });

  refresh();

  return {
    isActive: () => Boolean(tray && !tray.isDestroyed()),
    refresh,
    destroy: () => {
      if (tray && !tray.isDestroyed()) {
        tray.destroy();
      }
      tray = null;
    }
  };
}
