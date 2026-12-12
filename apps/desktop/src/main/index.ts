/**
 * 拾叶 · MyVibe Electron 主进程生命周期入口：
 * - 单实例锁、数据仓路径解析、主窗口与托盘快捷小窗协调及后台监听器启停
 * - 所有核心 IPC、自定义协议、中文菜单与冒烟截图均已拆分至独立子模块
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, shell } from "electron";
import * as core from "@myvibe/core";
import type { PersonaReflectionTrace, VaultFolderWatcherHandle } from "@myvibe/core";
import { createCoreIpcHandlers, type HandleIpcFn } from "../shared/coreIpcHandlers.js";
import {
  PERSONA_REFLECT_PROGRESS_EVENT,
  PERSONA_UPDATED_EVENT,
  PRACTICE_GEN_PROGRESS_EVENT,
  VAULT_AUTO_SYNCED_EVENT
} from "../shared/ipcContract.js";
import {
  mergeUiSessionState,
  readDesktopUiStateFromDisk,
  writeDesktopUiStateToDisk,
  type DesktopUiSessionPatch,
  type DesktopUiSessionState
} from "../shared/uiSessionState.js";
import { installChineseApplicationMenu, type AppMenuDeps } from "./appMenu.js";
import { registerAssetProtocol, registerAssetSchemePrivileges } from "./assetProtocol.js";
import { registerOpenersIpc } from "./ipc/openersIpc.js";
import { registerPersonaIpc } from "./ipc/personaIpc.js";
import { registerPracticeIpc } from "./ipc/practiceIpc.js";
import { registerWindowIpc } from "./ipc/windowIpc.js";
import {
  createMainWindowController,
  resolveAppIconPath,
  resolvePreloadPath
} from "./mainWindow.js";
import { startPersonaRecoveryMonitor, type PersonaRecoveryMonitorHandle } from "./personaRecovery.js";
import { startPersonaWatchers, type PersonaWatchersHandle } from "./personaWatchers.js";
import { createDesktopTray, type DesktopTrayHandle } from "./trayManager.js";
import { createTrayWindowManager, type TrayWindowManager } from "./trayWindow.js";

// 必须在 app ready 前声明自定义协议权限
registerAssetSchemePrivileges();

// 命名避开 electron-vite 打包注入的 ESM shim 常量 __dirname，防止重复声明语法错误
const MAIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const IS_SMOKE_MODE = process.env.MYVIBE_SMOKE_TEST === "1";

function resolveDataRoot(): string {
  if (process.env.MYVIBE_HOME) return path.resolve(process.env.MYVIBE_HOME);
  if (process.env.BRICKS_ROOT) return path.resolve(process.env.BRICKS_ROOT);

  let cursor = MAIN_DIR;
  for (let i = 0; i < 6; i += 1) {
    if (fs.existsSync(path.join(cursor, "pnpm-workspace.yaml"))) {
      return path.resolve(cursor, "..", "myvibe-data");
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.join(app.getPath("userData"), "myvibe-data");
}

const MYVIBE_HOME = resolveDataRoot();

function appendMainCrashLog(label: string, err: unknown): void {
  try {
    fs.mkdirSync(MYVIBE_HOME, { recursive: true });
    const detail = err instanceof Error ? err.stack || err.message : String(err);
    fs.appendFileSync(
      path.join(MYVIBE_HOME, "desktop-launcher.log"),
      `\n[${new Date().toISOString()}] [main:${label}] ${detail}\n`,
      "utf8"
    );
  } catch {
    // 日志写入异常绝不反向阻断主进程流程
  }
}

process.on("uncaughtException", (err) => appendMainCrashLog("uncaughtException", err));
process.on("unhandledRejection", (reason) => appendMainCrashLog("unhandledRejection", reason));

let cachedUiState: DesktopUiSessionState | null = null;
let trayManager: DesktopTrayHandle | null = null;
let trayWindowManager: TrayWindowManager | null = null;
let vaultWatcher: VaultFolderWatcherHandle | null = null;
let personaWatchers: PersonaWatchersHandle | null = null;
let personaRecovery: PersonaRecoveryMonitorHandle | null = null;
let isQuitting = false;
let isPersonaReflectingMain = false;

function getUiState(): DesktopUiSessionState {
  if (!cachedUiState) cachedUiState = readDesktopUiStateFromDisk(MYVIBE_HOME);
  return cachedUiState;
}

function applyAndPersistUiState(patch: DesktopUiSessionPatch): DesktopUiSessionState {
  const next = mergeUiSessionState(getUiState(), patch);
  cachedUiState = next;
  writeDesktopUiStateToDisk(MYVIBE_HOME, next);
  return next;
}

function broadcastToAllWindows(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, ...args);
  }
}

function broadcastPersonaUpdated(): void {
  broadcastToAllWindows(PERSONA_UPDATED_EVENT);
  trayManager?.refresh();
}

function broadcastPersonaProgress(trace: PersonaReflectionTrace): void {
  broadcastToAllWindows(PERSONA_REFLECT_PROGRESS_EVENT, trace);
}

function broadcastPracticeGenProgress(progress: core.GeneratePracticeProgress): void {
  broadcastToAllWindows(PRACTICE_GEN_PROGRESS_EVENT, progress);
}

function quitApplication(): void {
  isQuitting = true;
  app.quit();
}

const mainWinCtrl = createMainWindowController({
  mainDir: MAIN_DIR,
  isSmokeMode: IS_SMOKE_MODE,
  isQuitting: () => isQuitting,
  isTrayActive: () => Boolean(trayManager?.isActive()),
  onHideTrayPopover: () => trayWindowManager?.hide(),
  onRefreshTray: () => trayManager?.refresh(),
  getUiState,
  applyAndPersistUiState
});

const menuDeps: AppMenuDeps = {
  root: MYVIBE_HOME,
  getMainWindow: mainWinCtrl.getMainWindow,
  hideMainWindow: mainWinCtrl.hideMainWindow,
  quitApplication
};

const handleIpc: HandleIpcFn = (channel, handler) => {
  ipcMain.handle(channel, (_event, ...args) =>
    (handler as (...params: unknown[]) => unknown)(...args)
  );
};

function registerAllIpcHandlers(): void {
  core.ensureRepoInitialized(MYVIBE_HOME);
  core.ensureNotesInitialized(MYVIBE_HOME);
  core.ensurePracticeInitialized(MYVIBE_HOME);
  core.reconcileDiskAssetsToDb(MYVIBE_HOME);

  const coreHandlers = createCoreIpcHandlers(MYVIBE_HOME, core, {
    onWatchedFoldersChanged: () => vaultWatcher?.refreshWatchers(),
    onAiConfigSaved: () => personaRecovery?.triggerSoon(300),
    onAiModelsListed: (ok) => {
      if (ok && core.isGatewayRecoverablePersonaError(core.getPersonaRuntimeState(MYVIBE_HOME).lastErrorCode)) {
        personaRecovery?.triggerSoon(200);
      }
    }
  });
  for (const [channel, fn] of Object.entries(coreHandlers)) {
    if (fn) {
      ipcMain.handle(channel, (_event, ...args) =>
        (fn as (...params: unknown[]) => unknown)(...args)
      );
    }
  }

  registerPersonaIpc(handleIpc, {
    root: MYVIBE_HOME,
    getPersonaRecovery: () => personaRecovery,
    refreshTray: () => trayManager?.refresh(),
    setReflecting: (reflecting) => {
      isPersonaReflectingMain = reflecting;
    },
    broadcastPersonaProgress
  });

  registerOpenersIpc(handleIpc, MYVIBE_HOME);
  registerPracticeIpc(handleIpc, {
    root: MYVIBE_HOME,
    broadcastPracticeGenProgress
  });

  registerWindowIpc(handleIpc, {
    menuDeps,
    getMainWindow: mainWinCtrl.getMainWindow,
    showMainWindow: mainWinCtrl.showMainWindow,
    sendTrayJumpToMain: mainWinCtrl.sendTrayJump,
    hideTrayPopover: () => trayWindowManager?.hide(),
    getUiState,
    applyAndPersistUiState
  });
}

// 先抢占单实例锁，避免次实例浪费磁盘读取 UI 状态或干扰主实例
const HAS_SINGLE_INSTANCE_LOCK = IS_SMOKE_MODE ? true : app.requestSingleInstanceLock();
if (!HAS_SINGLE_INSTANCE_LOCK) {
  app.quit();
} else {
  if (!IS_SMOKE_MODE) {
    app.on("second-instance", () => mainWinCtrl.showMainWindow());
  }

  void app.whenReady().then(() => {
    try {
      if (process.platform === "win32") app.setAppUserModelId("com.myvibe.desktop");
      cachedUiState = readDesktopUiStateFromDisk(MYVIBE_HOME);
      registerAssetProtocol(MYVIBE_HOME);
      installChineseApplicationMenu(menuDeps);
      registerAllIpcHandlers();

      vaultWatcher = core.startVaultFolderWatcher(MYVIBE_HOME, (report) => {
        broadcastToAllWindows(VAULT_AUTO_SYNCED_EVENT, report);
      });
      core.syncPersonaToRuleFiles(MYVIBE_HOME);
      personaWatchers = startPersonaWatchers(MYVIBE_HOME, broadcastPersonaUpdated);

      const warmupTimer = setTimeout(() => {
        try {
          core.syncLocalAgentSessions(MYVIBE_HOME);
          trayManager?.refresh();
          personaRecovery?.triggerSoon(600);
        } catch {
          // 忽略后台多端会话预热异常
        }
      }, 1800);
      if (typeof warmupTimer.unref === "function") warmupTimer.unref();

      if (!IS_SMOKE_MODE) {
        trayWindowManager = createTrayWindowManager({
          mainDir: MAIN_DIR,
          preloadPath: resolvePreloadPath(MAIN_DIR),
          iconPath: resolveAppIconPath(MAIN_DIR)
        });
        trayManager = createDesktopTray({
          root: MYVIBE_HOME,
          mainDir: MAIN_DIR,
          isWindowVisible: mainWinCtrl.isVisible,
          isReflecting: () => isPersonaReflectingMain || core.isPersonaReflecting(MYVIBE_HOME),
          showMainWindow: mainWinCtrl.showMainWindow,
          hideMainWindow: mainWinCtrl.hideMainWindow,
          onToggleTrayPopover: (bounds) => trayWindowManager?.toggle(bounds),
          onSyncSessions: () => {
            try {
              const report = core.syncLocalAgentSessions(MYVIBE_HOME);
              broadcastPersonaUpdated();
              if (report.importedTurns > 0) personaRecovery?.triggerSoon(400);
            } catch {
              // 忽略托盘手动同步异常
            }
          },
          onTriggerReflect: (forceProbe = true) => personaRecovery?.triggerSoon(0, { forceProbe }),
          onOpenDataDir: () => void shell.openPath(MYVIBE_HOME),
          onQuit: quitApplication
        });
        personaRecovery = startPersonaRecoveryMonitor({
          root: MYVIBE_HOME,
          onProgress: broadcastPersonaProgress,
          onStateChanged: broadcastPersonaUpdated,
          onReflectingChange: (reflecting) => {
            isPersonaReflectingMain = reflecting;
            trayManager?.refresh();
          }
        });
      }

      mainWinCtrl.createWindow();
      app.on("activate", () => mainWinCtrl.showMainWindow());
    } catch (err) {
      appendMainCrashLog("whenReady", err);
      throw err;
    }
  });
}

app.on("before-quit", () => {
  isQuitting = true;
  personaRecovery?.stop();
  personaRecovery = null;
  trayWindowManager?.destroy();
  trayWindowManager = null;
  trayManager?.destroy();
  trayManager = null;
  vaultWatcher?.stop();
  vaultWatcher = null;
  personaWatchers?.stop();
  personaWatchers = null;
  core.shutdownPracticeJudgeJobs();
  core.closeAllDatabases();
});

app.on("window-all-closed", () => {
  if (isQuitting || IS_SMOKE_MODE || !trayManager?.isActive()) {
    if (process.platform !== "darwin") app.quit();
  }
});
