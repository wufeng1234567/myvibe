/**
 * 主进程自动更新控制器（electron-updater + GitHub Releases）：
 * - 开发态（!app.isPackaged）仅返回 friendly dev 状态，不发起更新请求
 * - 生产态启动 4 秒后静默检测一次，每 6 小时定期检测；默认 autoDownload=false，由用户确认后再下载
 * - 跳过版本持久化到 <userData>/updater-state.json（静默检测不弹，手动检查仍弹出）
 * - 并发 Promise 锁防重复检测/下载；静默失败不覆盖已有可用/已下载状态、不污染手动 toast
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app, ipcMain, shell } from "electron";
import {
  MYVIBE_RELEASES_URL,
  UPDATER_IPC_CHANNELS,
  UPDATER_STATUS_EVENT,
  type AppUpdateState
} from "../../shared/updaterIpcContract.js";
import {
  friendlyUpdateError,
  normalizeReleaseNoteLines
} from "./updaterNotesHelper.js";

const INITIAL_CHECK_DELAY_MS = 4000;
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface UpdaterControllerHandle {
  stop: () => void;
  getState: () => AppUpdateState;
  checkNow: (manual?: boolean) => Promise<AppUpdateState>;
  skipVersion: (version: string) => AppUpdateState;
  clearSkippedVersion: () => AppUpdateState;
}

function extractFileSize(info: { files?: unknown }): number | undefined {
  const first = Array.isArray(info.files) ? info.files[0] : undefined;
  if (first && typeof first === "object" && "size" in first) {
    const size = (first as { size?: unknown }).size;
    if (typeof size === "number" && Number.isFinite(size) && size > 0) return size;
  }
  return undefined;
}

export function registerUpdaterIpc(opts: {
  broadcast: (channel: string, payload: unknown) => void;
  log?: (label: string, err: unknown) => void;
  dataDir?: string;
}): UpdaterControllerHandle {
  const stateFilePath = join(opts.dataDir || app.getPath("userData"), "updater-state.json");
  const readSkippedVersion = (): string | undefined => {
    try {
      if (!existsSync(stateFilePath)) return undefined;
      const parsed = JSON.parse(readFileSync(stateFilePath, "utf8")) as { skippedVersion?: unknown };
      return typeof parsed.skippedVersion === "string" && parsed.skippedVersion.trim()
        ? parsed.skippedVersion.trim()
        : undefined;
    } catch {
      return undefined;
    }
  };
  const persistSkippedVersion = (version?: string): void => {
    try {
      mkdirSync(dirname(stateFilePath), { recursive: true });
      writeFileSync(
        stateFilePath,
        `${JSON.stringify(version ? { skippedVersion: version } : {}, null, 2)}\n`,
        "utf8"
      );
    } catch (err) {
      opts.log?.("updater:persistState", err);
    }
  };

  let state: AppUpdateState = {
    phase: app.isPackaged ? "idle" : "dev",
    currentVersion: app.getVersion(),
    releaseUrl: MYVIBE_RELEASES_URL,
    skippedVersion: readSkippedVersion()
  };
  let currentCheckManual = false;
  let activeOperation: "check" | "download" | null = null;
  let checkPromise: Promise<AppUpdateState> | null = null;
  let downloadPromise: Promise<AppUpdateState> | null = null;
  let autoUpdaterRef: typeof import("electron-updater").autoUpdater | null = null;
  let wired = false;
  let initTimer: NodeJS.Timeout | undefined;
  let periodicTimer: NodeJS.Timeout | undefined;

  const setState = (patch: Partial<AppUpdateState>): AppUpdateState => {
    state = {
      ...state,
      ...patch,
      currentVersion: app.getVersion(),
      releaseUrl: MYVIBE_RELEASES_URL
    };
    opts.broadcast(UPDATER_STATUS_EVENT, state);
    return state;
  };

  const handleCheckFailure = (err: unknown, manual: boolean): AppUpdateState => {
    opts.log?.("updater:check", err);
    if (!manual) {
      if (state.phase === "available" || state.phase === "downloaded" || state.phase === "downloading") {
        return state;
      }
      return setState({ phase: "idle", error: undefined, manual: false });
    }
    if (state.phase === "downloaded") return state;
    return setState({ phase: "error", error: friendlyUpdateError(err), manual: true });
  };

  const ensureAutoUpdater = async () => {
    if (!app.isPackaged) return null;
    if (autoUpdaterRef) return autoUpdaterRef;
    const mod = await import("electron-updater");
    const rawMod = mod as unknown as {
      autoUpdater?: typeof mod.autoUpdater;
      default?: { autoUpdater?: typeof mod.autoUpdater };
    };
    const updater = rawMod.autoUpdater ?? rawMod.default?.autoUpdater;
    if (!updater) throw new Error("electron-updater 加载失败");
    autoUpdaterRef = updater;

    if (!wired) {
      wired = true;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = true;
      updater.allowPrerelease = false;

      updater.on("checking-for-update", () => {
        setState({ phase: "checking", error: undefined, manual: currentCheckManual });
      });
      updater.on("update-available", (info) => {
        if (currentCheckManual && state.skippedVersion) {
          persistSkippedVersion(undefined);
        }
        const noteLines = normalizeReleaseNoteLines(info.releaseNotes);
        setState({
          phase: "available",
          latestVersion: info.version,
          releaseNotes:
            typeof info.releaseNotes === "string"
              ? info.releaseNotes
              : noteLines.join("\n") || state.releaseNotes,
          releaseNoteLines: noteLines.length ? noteLines : state.releaseNoteLines,
          releaseDate: info.releaseDate || undefined,
          fileSizeBytes: extractFileSize(info) ?? state.fileSizeBytes,
          skippedVersion: currentCheckManual ? undefined : state.skippedVersion,
          progressPercent: 0,
          error: undefined,
          manual: currentCheckManual
        });
      });
      updater.on("update-not-available", (info) => {
        if (state.phase === "downloaded") return;
        setState({
          phase: "not-available",
          latestVersion: info?.version || app.getVersion(),
          error: undefined,
          manual: currentCheckManual
        });
      });
      updater.on("download-progress", (prog) => {
        setState({
          phase: "downloading",
          progressPercent: Math.max(0, Math.min(100, Math.round(prog.percent || 0))),
          bytesPerSecond: Math.round(prog.bytesPerSecond || 0),
          transferred: prog.transferred,
          total: prog.total || state.fileSizeBytes,
          error: undefined
        });
      });
      updater.on("update-downloaded", (info) => {
        const noteLines = normalizeReleaseNoteLines(info.releaseNotes);
        setState({
          phase: "downloaded",
          latestVersion: info.version,
          releaseNotes:
            typeof info.releaseNotes === "string"
              ? info.releaseNotes
              : noteLines.join("\n") || state.releaseNotes,
          releaseNoteLines: noteLines.length ? noteLines : state.releaseNoteLines,
          releaseDate: info.releaseDate || state.releaseDate,
          fileSizeBytes: extractFileSize(info) ?? state.fileSizeBytes,
          skippedVersion: undefined,
          progressPercent: 100,
          error: undefined,
          manual: true
        });
      });
      updater.on("error", (err) => {
        if (activeOperation === "download" || state.phase === "downloading") {
          opts.log?.("updater:download", err);
          setState({ phase: "error", error: friendlyUpdateError(err), manual: true });
        } else {
          handleCheckFailure(err, currentCheckManual);
        }
      });
    }
    return updater;
  };

  const checkNow = (manual = false): Promise<AppUpdateState> => {
    if (!app.isPackaged) {
      return Promise.resolve(setState({ phase: "dev", error: undefined, manual }));
    }
    if (downloadPromise || state.phase === "downloading") return Promise.resolve(state);
    if (checkPromise) {
      if (!manual || currentCheckManual) return checkPromise;
      return checkPromise.then(() => checkNow(true));
    }
    currentCheckManual = manual;
    activeOperation = "check";
    const task = (async (): Promise<AppUpdateState> => {
      try {
        const updater = await ensureAutoUpdater();
        if (!updater) return setState({ phase: "dev", manual });
        setState({ phase: "checking", error: undefined, manual });
        await updater.checkForUpdates();
        return state;
      } catch (err) {
        return handleCheckFailure(err, manual);
      } finally {
        activeOperation = null;
      }
    })();
    checkPromise = task;
    void task.then(
      () => {
        if (checkPromise === task) checkPromise = null;
      },
      () => {
        if (checkPromise === task) checkPromise = null;
      }
    );
    return task;
  };

  const downloadUpdate = (): Promise<AppUpdateState> => {
    if (!app.isPackaged) return Promise.resolve(state);
    if (downloadPromise) return downloadPromise;
    if (state.phase === "downloaded") return Promise.resolve(state);
    activeOperation = "download";
    const task = (async (): Promise<AppUpdateState> => {
      try {
        const updater = await ensureAutoUpdater();
        if (!updater) return state;
        setState({ phase: "downloading", progressPercent: 0, error: undefined, manual: true });
        await updater.downloadUpdate();
        return state;
      } catch (err) {
        opts.log?.("updater:download", err);
        return setState({ phase: "error", error: friendlyUpdateError(err), manual: true });
      } finally {
        if (activeOperation === "download") activeOperation = null;
      }
    })();
    downloadPromise = task;
    void task.then(
      () => {
        if (downloadPromise === task) downloadPromise = null;
      },
      () => {
        if (downloadPromise === task) downloadPromise = null;
      }
    );
    return task;
  };

  const skipVersion = (version: string): AppUpdateState => {
    const v = String(version || "").trim();
    if (!v) return clearSkippedVersion();
    persistSkippedVersion(v);
    return setState({ skippedVersion: v, manual: false });
  };
  const clearSkippedVersion = (): AppUpdateState => {
    persistSkippedVersion(undefined);
    return setState({ skippedVersion: undefined });
  };

  ipcMain.handle(UPDATER_IPC_CHANNELS.GET_STATE, () => state);
  ipcMain.handle(UPDATER_IPC_CHANNELS.CHECK, () => checkNow(true));
  ipcMain.handle(UPDATER_IPC_CHANNELS.DOWNLOAD, () => downloadUpdate());
  ipcMain.handle(UPDATER_IPC_CHANNELS.SKIP_VERSION, (_evt, payload?: unknown) => {
    const version =
      typeof payload === "string"
        ? payload
        : payload && typeof payload === "object" && "version" in payload
          ? String((payload as { version?: unknown }).version ?? "")
          : "";
    return version.trim() ? skipVersion(version) : clearSkippedVersion();
  });
  ipcMain.handle(UPDATER_IPC_CHANNELS.INSTALL, async () => {
    if (!app.isPackaged || state.phase !== "downloaded") return false;
    const updater = await ensureAutoUpdater();
    if (!updater) return false;
    setImmediate(() => {
      updater.quitAndInstall(false, true);
    });
    return true;
  });
  ipcMain.handle(UPDATER_IPC_CHANNELS.OPEN_RELEASES, async () => {
    await shell.openExternal(MYVIBE_RELEASES_URL);
    return true;
  });

  if (app.isPackaged) {
    initTimer = setTimeout(() => {
      void checkNow(false);
    }, INITIAL_CHECK_DELAY_MS);
    if (typeof initTimer.unref === "function") initTimer.unref();

    periodicTimer = setInterval(() => {
      void checkNow(false);
    }, PERIODIC_CHECK_INTERVAL_MS);
    if (typeof periodicTimer.unref === "function") periodicTimer.unref();
  }

  return {
    stop: () => {
      if (initTimer) clearTimeout(initTimer);
      if (periodicTimer) clearInterval(periodicTimer);
    },
    getState: () => state,
    checkNow,
    skipVersion,
    clearSkippedVersion
  };
}
