/**
 * 拾叶 · MyVibe Electron 主进程入口：
 * 负责解析数据仓路径、启动期对账 SQLite、配置中文原生菜单与现代无边框标题栏、注册强类型 IPC 通道。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions, shell } from "electron";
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
import { type AppMenuKey, IPC_CHANNELS, type IpcChannel, type IpcContract } from "../shared/ipcContract.js";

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

/** 构造全中文本地化菜单模板，供原生快捷键与自定义顶栏按钮弹出复用 */
function buildChineseMenuSubmenus(): Record<AppMenuKey, MenuItemConstructorOptions[]> {
  return {
    app: [
      {
        label: "打开本地数据目录",
        click: () => {
          void shell.openPath(MYVIBE_HOME);
        }
      },
      { type: "separator" },
      { label: "重新加载界面", role: "reload", accelerator: "CmdOrCtrl+R" },
      { label: "强制重新加载", role: "forceReload", accelerator: "CmdOrCtrl+Shift+R" },
      { type: "separator" },
      { label: "退出拾叶", role: "quit", accelerator: "Alt+F4" }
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
      { label: "实际大小", role: "resetZoom" },
      { label: "放大", role: "zoomIn" },
      { label: "缩小", role: "zoomOut" },
      { type: "separator" },
      { label: "切换开发者工具", role: "toggleDevTools", accelerator: "F12" }
    ]
  };
}

function installChineseApplicationMenu(): void {
  const subs = buildChineseMenuSubmenus();
  const appMenu = Menu.buildFromTemplate([
    { label: "应用", submenu: subs.app },
    { label: "编辑", submenu: subs.edit },
    { label: "视图", submenu: subs.view }
  ]);
  Menu.setApplicationMenu(appMenu);
}

/**
 * 自动化冒烟与可选多视图视觉截图验收（仅当 MYVIBE_SMOKE_TEST=1 时激活）。
 * 确保 1280×720 视口下的标题栏、侧边栏折叠、中文文案与布局无截断回归。
 */
async function runSmokeAndOptionalCapture(win: BrowserWindow): Promise<void> {
  const captureDir = process.env.MYVIBE_CAPTURE_DIR;
  if (captureDir) {
    fs.mkdirSync(captureDir, { recursive: true });
    win.setContentSize(1280, 720);
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const saveShot = async (filename: string) => {
      await delay(280);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(captureDir, filename), img.toPNG());
    };

    // 1. 确保初始处于展开态并截取文件台
    await win.webContents.executeJavaScript(`
      if (document.querySelector('.app-shell')?.classList.contains('is-collapsed')) {
        document.querySelector('.sidebar-brand')?.click();
      }
    `);
    await saveShot("vault-expanded.png");

    // 2. 点击顶部品牌区切换折叠态截图（验证 prefs/admin-sidebar 无角标穿透）
    await win.webContents.executeJavaScript(`document.querySelector('.sidebar-brand')?.click();`);
    await delay(240);
    await saveShot("vault-collapsed.png");

    // 3. 恢复展开态后依次切换「代码轮子」「经验笔记」「导入导出与红灯自检」
    await win.webContents.executeJavaScript(`document.querySelector('.sidebar-brand')?.click();`);
    await delay(240);

    await win.webContents.executeJavaScript(`document.querySelectorAll('.nav-item')[1]?.click();`);
    await delay(220);
    await win.webContents.executeJavaScript(`document.querySelector('.panel .item-card')?.click();`);
    await saveShot("bricks.png");

    await win.webContents.executeJavaScript(`document.querySelectorAll('.nav-item')[2]?.click();`);
    await delay(220);
    await win.webContents.executeJavaScript(`document.querySelector('.panel .item-card')?.click();`);
    await saveShot("notes.png");

    await win.webContents.executeJavaScript(`document.querySelectorAll('.nav-item')[3]?.click();`);
    await saveShot("export.png");
  }
}

function createWindow(): void {
  // electron-vite 在 ESM 包下输出为 preload/index.mjs，优先匹配 .mjs 并兼容 .js 回退
  const preloadMjs = path.join(MAIN_DIR, "../preload/index.mjs");
  const preloadJs = path.join(MAIN_DIR, "../preload/index.js");
  const preloadPath = fs.existsSync(preloadMjs) ? preloadMjs : preloadJs;

  const folioIcoPath = path.resolve(MAIN_DIR, "../../resources/myvibe-folio.ico");
  const icoPath = path.resolve(MAIN_DIR, "../../resources/myvibe.ico");
  const pngPath = path.resolve(MAIN_DIR, "../../resources/myvibe.png");
  const iconPath = fs.existsSync(folioIcoPath)
    ? folioIcoPath
    : fs.existsSync(icoPath)
      ? icoPath
      : fs.existsSync(pngPath)
        ? pngPath
        : undefined;

  const win = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 960,
    minHeight: 620,
    title: "拾叶 · MyVibe",
    backgroundColor: "#ffffff",
    ...(process.platform === "win32"
      ? {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: {
            color: "#ffffff",
            symbolColor: "#141518",
            height: 38
          }
        }
      : {}),
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      sandbox: false,
      contextIsolation: true
    }
  });

  if (process.env.MYVIBE_SMOKE_TEST === "1") {
    let settled = false;
    const smokeTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      console.error("SMOKE_TIMEOUT");
      app.exit(1);
    }, 15_000);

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
        await runSmokeAndOptionalCapture(win);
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

  // --- 模块二：文件台 ---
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

  // --- 模块一：代码轮子与四层笔记 ---
  handleIpc(IPC_CHANNELS.BRICKS_LIST, (opts) => listBricks(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.BRICKS_GET, (id, includeFiles = true) => getBrick(MYVIBE_HOME, id, { includeFiles }));
  handleIpc(IPC_CHANNELS.BRICKS_PUBLISH, (payload) => publishBrick(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.BRICKS_DELETE, (id) => deleteBrick(MYVIBE_HOME, id));

  handleIpc(IPC_CHANNELS.NOTES_LIST, (opts) => listNotes(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.NOTES_GET, (id) => getNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.NOTES_SAVE, (payload) => saveNote(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.NOTES_DELETE, (id) => deleteNote(MYVIBE_HOME, id));

  // --- 备份分享包与原生安全 Shell / 窗口菜单 ---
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

  handleIpc(IPC_CHANNELS.SHELL_OPEN_DATA_DIR, async () => {
    const err = await shell.openPath(MYVIBE_HOME);
    if (err) {
      throw new Error(`无法打开本地数据目录：${err}`);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.WINDOW_POPUP_MENU, (menuKey, x, y) => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    if (!win) return false;
    const subs = buildChineseMenuSubmenus();
    const menu = Menu.buildFromTemplate(subs[menuKey]);
    menu.popup({
      window: win,
      ...(typeof x === "number" && typeof y === "number" ? { x: Math.round(x), y: Math.round(y) } : {})
    });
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
  installChineseApplicationMenu();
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
