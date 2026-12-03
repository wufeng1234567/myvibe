/**
 * 拾叶 · MyVibe Electron 主进程入口：
 * 负责解析数据仓路径、注册只读流协议 `myvibe-asset://`（承载内嵌 PDF/SVG/图片流式渲染）、
 * 启动期对账 SQLite、配置中文原生菜单以及强类型混合全文/子串检索 IPC 通道。
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  protocol,
  shell
} from "electron";
import {
  CORE_VERSION,
  checkOutboundRedLight,
  clearDefaultOpenerForExt,
  closeAllDatabases,
  deleteBrick,
  deleteNote,
  deleteVaultFile,
  ensureNotesInitialized,
  ensureRepoInitialized,
  expandVaultInputPaths,
  exportMyVibeBundle,
  getBrick,
  getCompanionNote,
  getNote,
  getNotesStats,
  getPreferredOpenerForExt,
  getStatus,
  getVaultAssetPath,
  getVaultFileDetail,
  importMyVibeBundle,
  ingestVaultBuffers,
  ingestVaultDirectory,
  ingestVaultFile,
  ingestVaultMixedPaths,
  listBricks,
  listCustomOpeners,
  listNotes,
  listVaultFiles,
  publishBrick,
  readFileChunk,
  reconcileDiskAssetsToDb,
  refreshVaultHealth,
  relocateVaultFile,
  saveCompanionNote,
  saveCustomOpener,
  saveLightTextContent,
  saveNote,
  searchVault
} from "@myvibe/core";
import {
  type AppMenuKey,
  IPC_CHANNELS,
  type IpcChannel,
  type IpcContract,
  type OpenerOption,
  type OpenWithResolveResult
} from "../shared/ipcContract.js";
import {
  launchFileWithApplication,
  launchSystemOpenWithDialog,
  readSystemClipboardPaths
} from "../shared/osActions.js";

// 必须在 app ready 前声明自定义协议权限，使内嵌 PDF 阅读器与图片流式加载正常工作
protocol.registerSchemesAsPrivileged([
  {
    scheme: "myvibe-asset",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);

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

/** 自动化冒烟与可选多视图视觉截图验收（仅当 MYVIBE_SMOKE_TEST=1 时激活） */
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

    await win.webContents.executeJavaScript(`
      if (document.querySelector('.app-shell')?.classList.contains('is-collapsed')) {
        document.querySelector('.sidebar-brand')?.click();
      }
    `);
    await saveShot("vault-expanded.png");

    await win.webContents.executeJavaScript(`document.querySelector('.sidebar-brand')?.click();`);
    await delay(240);
    await saveShot("vault-collapsed.png");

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
      contextIsolation: true,
      plugins: true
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

function registerAssetProtocol(): void {
  // 仅允许通过已入库 assetId 反查真实原件流，并显式写入准确 MIME（确保 .svg 在 <img> 中获得 image/svg+xml）
  protocol.handle("myvibe-asset", (request) => {
    try {
      const parsed = new URL(request.url);
      const id = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      if (!id) return new Response("Missing asset ID", { status: 400 });
      const info = getVaultAssetPath(MYVIBE_HOME, id);
      if (!info.exists) {
        return new Response("Asset file missing", { status: 404 });
      }
      const stat = fs.statSync(info.resolvedPath);
      const webStream = Readable.toWeb(fs.createReadStream(info.resolvedPath)) as ReadableStream;
      const headers: Record<string, string> = {
        "Content-Type": info.mimeType,
        "Content-Length": String(stat.size),
        "X-Content-Type-Options": "nosniff"
      };
      if (info.ext === ".svg") {
        headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'";
      }
      return new Response(webStream, { status: 200, headers });
    } catch {
      return new Response("Asset lookup failed", { status: 404 });
    }
  });
}

/** 打开方式候选的应用图标缓存（按可执行文件/原件路径），避免重复调用 app.getFileIcon */
const openerIconCache = new Map<string, string | undefined>();

/** 读取文件或可执行程序的原生图标并转为 PNG dataURL（失败返回 undefined，由前端回退通用图标） */
async function getFileIconDataUrl(targetPath: string): Promise<string | undefined> {
  if (openerIconCache.has(targetPath)) return openerIconCache.get(targetPath);
  let url: string | undefined;
  try {
    const image = await app.getFileIcon(targetPath, { size: "normal" });
    url = image && !image.isEmpty() ? image.toDataURL() : undefined;
  } catch {
    url = undefined;
  }
  openerIconCache.set(targetPath, url);
  return url;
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
  handleIpc(IPC_CHANNELS.VAULT_INSPECT_PATHS, (rawPaths) => {
    const expanded = expandVaultInputPaths(rawPaths, { recursive: true });
    return {
      fileCount: expanded.files.length,
      folderCount: expanded.folderCount,
      validPaths: rawPaths.filter((p) => !expanded.invalidPaths.includes(p.trim())),
      invalidPaths: expanded.invalidPaths
    };
  });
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
  handleIpc(IPC_CHANNELS.VAULT_INGEST_MIXED, (payload) => ingestVaultMixedPaths(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_INGEST_BUFFERS, (payload) => ingestVaultBuffers(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_INGEST_DIR, (payload) => ingestVaultDirectory(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_REFRESH_HEALTH, () => refreshVaultHealth(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.VAULT_SAVE_INLINE, (id, content) => saveLightTextContent(MYVIBE_HOME, id, content));
  handleIpc(IPC_CHANNELS.VAULT_GET_COMPANION, (id) => getCompanionNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.VAULT_SAVE_COMPANION, (id, markdown, tags) =>
    saveCompanionNote(MYVIBE_HOME, id, markdown, tags)
  );
  handleIpc(IPC_CHANNELS.VAULT_RELOCATE, (id, newPath) => relocateVaultFile(MYVIBE_HOME, id, newPath));
  handleIpc(IPC_CHANNELS.VAULT_DELETE, (id) => deleteVaultFile(MYVIBE_HOME, id));

  // --- 剪贴板与自定义打开程序 ---
  handleIpc(IPC_CHANNELS.CLIPBOARD_READ_PATHS, () => readSystemClipboardPaths());
  handleIpc(IPC_CHANNELS.OPENERS_LIST, () => listCustomOpeners(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.OPENERS_PICK_APP, async (ext, setDefault = false) => {
    const filters =
      process.platform === "win32"
        ? [
            { name: "应用程序", extensions: ["exe", "bat", "cmd"] },
            { name: "所有文件", extensions: ["*"] }
          ]
        : undefined;
    const res = await dialog.showOpenDialog({
      title: "选择用于打开文件的程序",
      properties: ["openFile"],
      filters
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { picked: null, openers: listCustomOpeners(MYVIBE_HOME) };
    }
    const chosenPath = res.filePaths[0];
    const openers = saveCustomOpener(MYVIBE_HOME, {
      appPath: chosenPath,
      setDefaultForExt: setDefault && ext ? ext : undefined
    });
    const picked = openers.find((o) => o.appPath.toLowerCase() === path.resolve(chosenPath).toLowerCase()) || null;
    return { picked, openers };
  });
  handleIpc(IPC_CHANNELS.OPENERS_SET_DEFAULT, (appPath, ext) => {
    if (!appPath) {
      return clearDefaultOpenerForExt(MYVIBE_HOME, ext);
    }
    return saveCustomOpener(MYVIBE_HOME, { appPath, setDefaultForExt: ext });
  });
  // 解析某文件的「打开方式」候选：系统默认关联 + 已登记本地程序，并附带各应用图标
  handleIpc(IPC_CHANNELS.OPENERS_RESOLVE, async (assetId): Promise<OpenWithResolveResult> => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    const ext = (info.ext || "").toLowerCase();
    const preferred = getPreferredOpenerForExt(MYVIBE_HOME, ext);
    const custom = listCustomOpeners(MYVIBE_HOME);
    // 系统默认关联的图标取该文件在资源管理器中的关联图标（通常即默认应用图标）
    const systemIcon = info.exists ? await getFileIconDataUrl(info.resolvedPath) : undefined;
    const options: OpenerOption[] = [];
    for (const app of custom) {
      const isDefault = Boolean(
        preferred && preferred.appPath.toLowerCase() === app.appPath.toLowerCase()
      );
      options.push({
        key: `app:${app.appPath.toLowerCase()}`,
        kind: "custom",
        appPath: app.appPath,
        appName: app.appName,
        iconDataUrl: await getFileIconDataUrl(app.appPath),
        isDefault
      });
    }
    const systemOption: OpenerOption = {
      key: "system",
      kind: "system",
      appName: "系统默认关联",
      iconDataUrl: systemIcon,
      isDefault: !preferred
    };
    const allOptions = [systemOption, ...options];
    const defaultOption = preferred
      ? options.find((opt) => opt.isDefault) || systemOption
      : systemOption;
    return { ext: info.ext, default: defaultOption, options: allOptions };
  });

  // --- 模块一：代码轮子与四层笔记 ---
  handleIpc(IPC_CHANNELS.BRICKS_LIST, (opts) => listBricks(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.BRICKS_GET, (id, includeFiles = true) => getBrick(MYVIBE_HOME, id, { includeFiles }));
  handleIpc(IPC_CHANNELS.BRICKS_PUBLISH, (payload) => publishBrick(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.BRICKS_DELETE, (id) => deleteBrick(MYVIBE_HOME, id));

  handleIpc(IPC_CHANNELS.NOTES_LIST, (opts) => listNotes(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.NOTES_GET, (id) => getNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.NOTES_SAVE, (payload) => saveNote(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.NOTES_DELETE, (id) => deleteNote(MYVIBE_HOME, id));

  // --- 备份分享包与原生安全 Shell ---
  handleIpc(IPC_CHANNELS.BUNDLE_EXPORT, (opts) => exportMyVibeBundle(MYVIBE_HOME, opts));
  handleIpc(IPC_CHANNELS.BUNDLE_IMPORT, (srcDir) => importMyVibeBundle(MYVIBE_HOME, srcDir));

  handleIpc(IPC_CHANNELS.SHELL_OPEN_ASSET, async (assetId) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    // 若用户已为该后缀绑定了自选首选软件，优先以自选软件启动
    const preferred = getPreferredOpenerForExt(MYVIBE_HOME, info.ext);
    if (preferred) {
      launchFileWithApplication(info.resolvedPath, preferred.appPath);
      return true;
    }
    const openErr = await shell.openPath(info.resolvedPath);
    if (openErr) {
      throw new Error(`无法调用系统默认程序打开原件：${openErr}`);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_WITH_APP, (assetId, appPath) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    saveCustomOpener(MYVIBE_HOME, { appPath });
    launchFileWithApplication(info.resolvedPath, appPath);
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_WITH_DIALOG, (assetId) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    launchSystemOpenWithDialog(info.resolvedPath);
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_REVEAL_ASSET, (assetId) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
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
    return res.canceled ? null : res.filePaths[0] || null;
  });
}

void app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId("com.myvibe.desktop");
  }
  registerAssetProtocol();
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
