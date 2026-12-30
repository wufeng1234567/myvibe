/**
 * 拾叶 · MyVibe Electron 主进程生命周期入口：
 * - 单实例锁、数据仓路径解析、主窗口与托盘快捷小窗协调及后台监听器启停
 * - 所有核心 IPC、自定义协议、中文菜单与冒烟截图均已拆分至独立子模块
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, globalShortcut, ipcMain, shell } from "electron";
import * as core from "@myvibe/core";
import type { PersonaReflectionTrace, VaultFolderWatcherHandle } from "@myvibe/core";
import { createCoreIpcHandlers, type HandleIpcFn } from "../shared/coreIpcHandlers.js";
import {
  INTERVIEW_STREAM_PROGRESS_EVENT,
  PERSONA_REFLECT_PROGRESS_EVENT,
  PERSONA_UPDATED_EVENT,
  PRACTICE_GEN_PROGRESS_EVENT,
  QUICK_NOTE_ORGANIZE_PROGRESS_EVENT,
  QUICK_NOTE_SAVED_EVENT,
  VAULT_AUTO_SYNCED_EVENT
} from "../shared/ipcContract.js";
import { hasQuickNoteArg } from "../shared/quickNoteIpcContract.js";
import {
  mergeUiSessionState,
  readDesktopUiStateFromDisk,
  writeDesktopUiStateToDisk,
  type DesktopThemeMode,
  type DesktopUiSessionPatch,
  type DesktopUiSessionState
} from "../shared/uiSessionState.js";
import { installChineseApplicationMenu, type AppMenuDeps } from "./appMenu.js";
import { registerAssetProtocol, registerAssetSchemePrivileges } from "./assetProtocol.js";
import { registerInterviewIpc } from "./ipc/interviewIpc.js";
import { registerOpenersIpc } from "./ipc/openersIpc.js";
import { registerPersonaIpc } from "./ipc/personaIpc.js";
import { registerPracticeIpc } from "./ipc/practiceIpc.js";
import { registerMcpHelperIpc } from "./ipc/mcpHelperIpc.js";
import { registerQuizExportIpc } from "./ipc/quizExportIpc.js";
import { registerQuickNoteIpc, attachChineseContextMenu } from "./ipc/quickNoteIpc.js";
import { registerUpdaterIpc, type UpdaterControllerHandle } from "./ipc/updaterIpc.js";
import { registerWindowIpc } from "./ipc/windowIpc.js";
import {
  createMainWindowController,
  resolveAppIconPath,
  resolvePreloadPath
} from "./mainWindow.js";
import { startPersonaRecoveryMonitor, type PersonaRecoveryMonitorHandle } from "./personaRecovery.js";
import { startPersonaWatchers, type PersonaWatchersHandle } from "./personaWatchers.js";
import { createQuickNoteWindowManager, type QuickNoteWindowManager } from "./quickNoteWindow.js";
import { createDesktopTray, type DesktopTrayHandle } from "./trayManager.js";
import { createTrayWindowManager, type TrayWindowManager } from "./trayWindow.js";

// 必须在 app ready 前声明自定义协议权限
registerAssetSchemePrivileges();
// setName 会切换默认 userData 目录，先保留旧路径再回写，避免丢失已有本地存储与单实例锁目录
const preservedUserData = app.getPath("userData");
// 提前固定应用标识，防止 Windows/macOS 窗口标题或系统菜单回退为 "Electron"
app.setName("拾叶 · MyVibe");
app.setPath("userData", preservedUserData);

// 命名避开 electron-vite 打包注入的 ESM shim 常量 __dirname，防止重复声明语法错误；若落入 chunks 子目录则回退到 out/main
const RAW_MAIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const MAIN_DIR = path.basename(RAW_MAIN_DIR) === "chunks" ? path.dirname(RAW_MAIN_DIR) : RAW_MAIN_DIR;
const IS_SMOKE_MODE = process.env.MYVIBE_SMOKE_TEST === "1";
const IS_QUICK_NOTE_LAUNCH = hasQuickNoteArg(process.argv);

function findMyVibeRepoRoot(startDir: string): string | null {
  let cursor = startDir;
  // 向上最多 10 层：同时兼容开发态（out/main，4 层）与本地免安装打包态（release/win-unpacked/resources/app.asar/out/main，8 层）
  for (let i = 0; i < 10; i += 1) {
    if (
      fs.existsSync(path.join(cursor, "pnpm-workspace.yaml")) &&
      fs.existsSync(path.join(cursor, "apps", "desktop", "package.json"))
    ) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return null;
}

function resolveRepoRoot(): string {
  return findMyVibeRepoRoot(MAIN_DIR) ?? path.resolve(MAIN_DIR, "../../..");
}

function resolveDataRoot(): string {
  if (process.env.MYVIBE_HOME) return path.resolve(process.env.MYVIBE_HOME);
  if (process.env.BRICKS_ROOT) return path.resolve(process.env.BRICKS_ROOT);

  const repoRoot = findMyVibeRepoRoot(MAIN_DIR);
  if (repoRoot) return path.resolve(repoRoot, "..", "myvibe-data");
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
let themeOverlaySync: ((theme: DesktopThemeMode) => void) | null = null;
let trayManager: DesktopTrayHandle | null = null;
let trayWindowManager: TrayWindowManager | null = null;
let quickNoteWindowManager: QuickNoteWindowManager | null = null;
let vaultWatcher: VaultFolderWatcherHandle | null = null;
let personaWatchers: PersonaWatchersHandle | null = null;
let personaRecovery: PersonaRecoveryMonitorHandle | null = null;
let updaterController: UpdaterControllerHandle | null = null;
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
  if (patch.theme !== undefined) {
    themeOverlaySync?.(next.theme ?? "light");
  }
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

function broadcastInterviewProgress(progress: core.InterviewStreamProgress): void {
  broadcastToAllWindows(INTERVIEW_STREAM_PROGRESS_EVENT, progress);
}

function broadcastQuickNoteOrganizeProgress(progress: core.QuickNoteOrganizeProgress): void {
  broadcastToAllWindows(QUICK_NOTE_ORGANIZE_PROGRESS_EVENT, progress);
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
  onOpenQuickNote: () => quickNoteWindowManager?.open(),
  getUiState,
  applyAndPersistUiState
});
themeOverlaySync = mainWinCtrl.applyThemeOverlay;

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
  core.ensureInterviewInitialized(MYVIBE_HOME);
  core.ensureQuizInitialized(MYVIBE_HOME);

  const coreHandlers = createCoreIpcHandlers(MYVIBE_HOME, core, {
    onWatchedFoldersChanged: () => vaultWatcher?.refreshWatchers(),
    onAiConfigSaved: () => personaRecovery?.triggerSoon(300),
    onAiModelsListed: (ok) => {
      if (ok && core.isGatewayRecoverablePersonaError(core.getPersonaRuntimeState(MYVIBE_HOME).lastErrorCode)) {
        personaRecovery?.triggerSoon(200);
      }
    },
    onQuickNoteMutated: () => {
      broadcastToAllWindows(QUICK_NOTE_SAVED_EVENT);
      trayManager?.refresh();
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
  registerInterviewIpc(handleIpc, {
    root: MYVIBE_HOME,
    broadcastInterviewProgress
  });
  registerQuizExportIpc(handleIpc, {
    root: MYVIBE_HOME,
    getMainWindow: mainWinCtrl.getMainWindow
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

  registerQuickNoteIpc(handleIpc, {
    root: MYVIBE_HOME,
    getMainWindow: mainWinCtrl.getMainWindow,
    getQuickNoteWindowManager: () => quickNoteWindowManager,
    winMenuOpts: {
      isPackaged: app.isPackaged,
      execPath: process.execPath,
      repoRoot: resolveRepoRoot(),
      iconPath: resolveAppIconPath(MAIN_DIR)
    },
    broadcastOrganizeProgress: broadcastQuickNoteOrganizeProgress,
    onQuickNoteMutated: () => {
      broadcastToAllWindows(QUICK_NOTE_SAVED_EVENT);
      trayManager?.refresh();
    }
  });
}

// 先抢占单实例锁，避免次实例浪费磁盘读取 UI 状态或干扰主实例
const HAS_SINGLE_INSTANCE_LOCK = IS_SMOKE_MODE ? true : app.requestSingleInstanceLock();
if (!HAS_SINGLE_INSTANCE_LOCK) {
  app.quit();
} else {
  if (!IS_SMOKE_MODE) {
    app.on("second-instance", (_event, argv) => {
      if (hasQuickNoteArg(argv)) {
        quickNoteWindowManager?.open();
        return;
      }
      // 主窗口尚未就绪或应用未完成 ready 时延后到 ready 再拉起，避免过早 show 造成空引用
      if (app.isReady() && mainWinCtrl.getMainWindow()) {
        mainWinCtrl.showMainWindow();
        return;
      }
      void app.whenReady().then(() => mainWinCtrl.showMainWindow());
    });
  }

  void app.whenReady().then(() => {
    try {
      if (process.platform === "win32") app.setAppUserModelId("com.myvibe.desktop");
      cachedUiState = readDesktopUiStateFromDisk(MYVIBE_HOME);
      registerAssetProtocol(MYVIBE_HOME);
      installChineseApplicationMenu(menuDeps);
      registerAllIpcHandlers();
      registerMcpHelperIpc({ dataDir: MYVIBE_HOME, repoRoot: resolveRepoRoot() });
      if (!IS_SMOKE_MODE) {
        updaterController = registerUpdaterIpc({
          broadcast: broadcastToAllWindows,
          log: appendMainCrashLog
        });
      }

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
        const preloadPath = resolvePreloadPath(MAIN_DIR);
        const iconPath = resolveAppIconPath(MAIN_DIR);
        trayWindowManager = createTrayWindowManager({
          mainDir: MAIN_DIR,
          preloadPath,
          iconPath
        });
        quickNoteWindowManager = createQuickNoteWindowManager({
          mainDir: MAIN_DIR,
          preloadPath,
          iconPath,
          attachContextMenu: (w) => attachChineseContextMenu(w)
        });
        try {
          globalShortcut.register("Alt+Shift+N", () => quickNoteWindowManager?.toggle());
        } catch (err) {
          appendMainCrashLog("globalShortcut", err);
        }
        trayManager = createDesktopTray({
          root: MYVIBE_HOME,
          mainDir: MAIN_DIR,
          isWindowVisible: mainWinCtrl.isVisible,
          isReflecting: () => isPersonaReflectingMain || core.isPersonaReflecting(MYVIBE_HOME),
          showMainWindow: mainWinCtrl.showMainWindow,
          hideMainWindow: mainWinCtrl.hideMainWindow,
          onOpenQuickNote: () => quickNoteWindowManager?.open(),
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
      }

      mainWinCtrl.createWindow(undefined, {
        startHidden: IS_QUICK_NOTE_LAUNCH && Boolean(trayManager?.isActive())
      });
      if (IS_QUICK_NOTE_LAUNCH) {
        quickNoteWindowManager?.open();
      }
      // 文件夹监听、人设监听与恢复监控均非首屏必需：延后到主窗口创建后启动，避免抢占冷启动磁盘与事件循环
      const backgroundWatchersTimer = setTimeout(() => {
        if (isQuitting) return;
        vaultWatcher = core.startVaultFolderWatcher(MYVIBE_HOME, (report) => {
          broadcastToAllWindows(VAULT_AUTO_SYNCED_EVENT, report);
        });
        personaWatchers = startPersonaWatchers(MYVIBE_HOME, broadcastPersonaUpdated);
        if (!IS_SMOKE_MODE) {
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
      }, 150);
      if (typeof backgroundWatchersTimer.unref === "function") backgroundWatchersTimer.unref();
      // 非首帧必需的磁盘对账与人设规则同步延后至主窗口展示后执行，避免阻塞冷启动首屏
      const startupMaintenanceTimer = setTimeout(() => {
        if (isQuitting) return;
        try {
          core.reconcileDiskAssetsToDb(MYVIBE_HOME);
        } catch (err) {
          appendMainCrashLog("reconcileDiskAssetsToDb", err);
        }
        if (isQuitting) return;
        try {
          core.syncPersonaToRuleFiles(MYVIBE_HOME);
        } catch (err) {
          appendMainCrashLog("syncPersonaToRuleFiles", err);
        }
      }, 200);
      if (typeof startupMaintenanceTimer.unref === "function") startupMaintenanceTimer.unref();
      app.on("activate", () => mainWinCtrl.showMainWindow());
    } catch (err) {
      appendMainCrashLog("whenReady", err);
      throw err;
    }
  });
}

app.on("will-quit", () => {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // 忽略退出期快捷键注销异常
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  personaRecovery?.stop();
  personaRecovery = null;
  updaterController?.stop();
  updaterController = null;
  quickNoteWindowManager?.destroy();
  quickNoteWindowManager = null;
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
