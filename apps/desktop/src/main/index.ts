/**
 * 拾叶 · MyVibe Electron 主进程入口：
 * 负责解析数据仓路径、启动期对账 SQLite、注册强类型 IPC 通道及托管安全原件 Shell 打开/定位。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import {
  CORE_VERSION,
  checkOutboundRedLight,
  closeAllDatabases,
  deleteBrick,
  deleteNote,
  deleteVaultFile,
  ensureNotesInitialized,
  ensureRepoInitialized,
  exportMyVibeBundle,
  getBrick,
  getCompanionNote,
  getNote,
  getNotesStats,
  getStatus,
  getVaultAssetPath,
  getVaultFileDetail,
  importMyVibeBundle,
  ingestVaultDirectory,
  ingestVaultFile,
  listBricks,
  listNotes,
  listVaultFiles,
  publishBrick,
  readFileChunk,
  reconcileDiskAssetsToDb,
  refreshVaultHealth,
  relocateVaultFile,
  saveCompanionNote,
  saveLightTextContent,
  saveNote,
  searchVault
} from "@myvibe/core";
import { IPC_CHANNELS, type IpcChannel, type IpcContract } from "../shared/ipcContract.js";

// 命名避开 electron-vite 打包注入的 ESM shim 常量 __dirname，防止重复声明语法错误
const MAIN_DIR = path.dirname(fileURLToPath(import.meta.url));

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

function handleIpc<K extends IpcChannel>(
  channel: K,
  handler: (...args: IpcContract[K]["args"]) => IpcContract[K]["result"] | Promise<IpcContract[K]["result"]>
): void {
  ipcMain.handle(channel, (_event, ...args) => handler(...(args as IpcContract[K]["args"])));
}

function createWindow(): void {
  // electron-vite 在 ESM 包下输出为 preload/index.mjs，优先匹配 .mjs 并兼容 .js 回退
  const preloadMjs = path.join(MAIN_DIR, "../preload/index.mjs");
  const preloadJs = path.join(MAIN_DIR, "../preload/index.js");
  const preloadPath = fs.existsSync(preloadMjs) ? preloadMjs : preloadJs;

  const leafIcoPath = path.resolve(MAIN_DIR, "../../resources/myvibe-leaf.ico");
  const icoPath = path.resolve(MAIN_DIR, "../../resources/myvibe.ico");
  const pngPath = path.resolve(MAIN_DIR, "../../resources/myvibe.png");
  const iconPath = fs.existsSync(leafIcoPath)
    ? leafIcoPath
    : fs.existsSync(icoPath)
      ? icoPath
      : fs.existsSync(pngPath)
        ? pngPath
        : undefined;

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    title: "拾叶 · MyVibe",
    backgroundColor: "#f7f8fa",
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      sandbox: false,
      contextIsolation: true
    }
  });

  // 仅限内部自动化冒烟验收使用：验证预加载桥与 SQLite 读取正常后自动退出进程
  if (process.env.MYVIBE_SMOKE_TEST === "1") {
    let settled = false;
    const smokeTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      console.error("SMOKE_TIMEOUT");
      app.exit(1);
    }, 10_000);

    win.webContents.on("did-fail-load", (_event, code, desc) => {
      if (settled) return;
      settled = true;
      clearTimeout(smokeTimer);
      console.error("SMOKE_LOAD_FAIL", code, desc);
      app.exit(1);
    });

    win.webContents.on("console-message", (details) => {
      if (details.level === "error" || details.level === "warning") {
        console.error("RENDERER_CONSOLE:", details.message);
      }
    });

    win.webContents.once("did-finish-load", async () => {
      try {
        const status = await win.webContents.executeJavaScript("window.myvibe.getStatus()");
        console.log(`SMOKE_OK:${JSON.stringify(status)}`);
        if (!settled) {
          settled = true;
          clearTimeout(smokeTimer);
          app.quit();
        }
      } catch (err) {
        console.error("SMOKE_ERR:", err);
        if (!settled) {
          settled = true;
          clearTimeout(smokeTimer);
          app.exit(1);
        }
      }
    });
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(MAIN_DIR, "../renderer/index.html"));
  }
}

function registerIpcHandlers(): void {
  ensureRepoInitialized(MYVIBE_HOME);
  ensureNotesInitialized(MYVIBE_HOME);
  reconcileDiskAssetsToDb(MYVIBE_HOME);

  handleIpc(IPC_CHANNELS.STATUS_GET, () => {
    const brickStatus = getStatus(MYVIBE_HOME);
    const noteStatus = getNotesStats(MYVIBE_HOME);
    const vaultStatus = listVaultFiles(MYVIBE_HOME);
    return {
      ...brickStatus,
      ...noteStatus,
      totalVaultFiles: vaultStatus.allTotal,
      version: CORE_VERSION
    };
  });

  handleIpc(IPC_CHANNELS.SECURITY_CHECK_OUTBOUND, (includeVaultCompanionNotes = true) =>
    checkOutboundRedLight(MYVIBE_HOME, { includeVaultCompanionNotes: Boolean(includeVaultCompanionNotes) })
  );

  // --- Module 2: Vault ---
  handleIpc(IPC_CHANNELS.VAULT_LIST, (filters) => listVaultFiles(MYVIBE_HOME, filters || {}));
  handleIpc(IPC_CHANNELS.VAULT_SEARCH, (opts) => searchVault(MYVIBE_HOME, opts));
  handleIpc(IPC_CHANNELS.VAULT_DETAIL, (id) => getVaultFileDetail(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.VAULT_READ_CHUNK, (id, chunkIndex) => readFileChunk(MYVIBE_HOME, id, chunkIndex));
  handleIpc(IPC_CHANNELS.VAULT_INGEST_FILES, async (payload) => {
    const results = [];
    for (const filePath of payload.paths) {
      results.push(
        await ingestVaultFile(MYVIBE_HOME, {
          sourcePath: filePath,
          sourceMode: payload.sourceMode,
          tags: payload.tags
        })
      );
    }
    return results;
  });
  handleIpc(IPC_CHANNELS.VAULT_INGEST_DIR, (payload) => ingestVaultDirectory(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_REFRESH_HEALTH, () => refreshVaultHealth(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.VAULT_SAVE_INLINE, (id, content) => saveLightTextContent(MYVIBE_HOME, id, content));
  handleIpc(IPC_CHANNELS.VAULT_GET_COMPANION, (id) => getCompanionNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.VAULT_SAVE_COMPANION, (id, markdown, tags) =>
    saveCompanionNote(MYVIBE_HOME, id, markdown, tags)
  );
  handleIpc(IPC_CHANNELS.VAULT_RELOCATE, (id, newPath) => relocateVaultFile(MYVIBE_HOME, id, newPath));
  handleIpc(IPC_CHANNELS.VAULT_DELETE, (id) => deleteVaultFile(MYVIBE_HOME, id));

  // --- Module 1: Bricks & Notes ---
  handleIpc(IPC_CHANNELS.BRICKS_LIST, (opts) => listBricks(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.BRICKS_GET, (id, includeFiles = true) => getBrick(MYVIBE_HOME, id, { includeFiles }));
  handleIpc(IPC_CHANNELS.BRICKS_PUBLISH, (payload) => publishBrick(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.BRICKS_DELETE, (id) => deleteBrick(MYVIBE_HOME, id));

  handleIpc(IPC_CHANNELS.NOTES_LIST, (opts) => listNotes(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.NOTES_GET, (id) => getNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.NOTES_SAVE, (payload) => saveNote(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.NOTES_DELETE, (id) => deleteNote(MYVIBE_HOME, id));

  // --- Bundle Export / Import & Validated Native Shell ---
  handleIpc(IPC_CHANNELS.BUNDLE_EXPORT, (opts) => exportMyVibeBundle(MYVIBE_HOME, opts));
  handleIpc(IPC_CHANNELS.BUNDLE_IMPORT, (srcDir) => importMyVibeBundle(MYVIBE_HOME, srcDir));

  // 原生打开与文件夹定位仅接收 assetId，由主进程查库反解真实路径，禁止渲染层直传任意系统路径
  handleIpc(IPC_CHANNELS.SHELL_OPEN_ASSET, async (assetId) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动，无法打开：${info.resolvedPath}`);
    }
    const openErr = await shell.openPath(info.resolvedPath);
    if (openErr) {
      throw new Error(`无法调用系统默认程序打开原件：${openErr}`);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_REVEAL_ASSET, (assetId) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动，无法定位：${info.resolvedPath}`);
    }
    shell.showItemInFolder(info.resolvedPath);
    return true;
  });

  handleIpc(IPC_CHANNELS.DIALOG_PICK_FILES, async () => {
    const res = await dialog.showOpenDialog({
      title: "选择要纳管或链接的文件",
      properties: ["openFile", "multiSelections"]
    });
    return res.canceled ? [] : res.filePaths;
  });

  handleIpc(IPC_CHANNELS.DIALOG_PICK_DIRECTORY, async (title) => {
    const res = await dialog.showOpenDialog({
      title: title || "选择文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });
}

void app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId("com.myvibe.desktop");
  }
  registerIpcHandlers();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  closeAllDatabases();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
