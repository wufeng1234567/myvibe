/**
 * 拾叶 · MyVibe Electron 主进程入口：
 * 负责解析数据仓路径、注册只读流协议 `myvibe-asset://`（承载内嵌 PDF/SVG/图片流式渲染）、
 * 启动期对账 SQLite、配置中文原生菜单以及强类型混合全文/子串检索 IPC 通道。
 */
import fs from "node:fs";
import os from "node:os";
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
  screen,
  shell
} from "electron";
import {
  CORE_VERSION,
  analyzeVaultFileWithMultimodal,
  applyBrickToDirectory,
  assertAllowedVaultDirectory,
  checkOutboundRedLight,
  clearDefaultOpenerForExt,
  clearGatewayCatalogCache,
  clearPersonaInbox,
  closeAllDatabases,
  compilePersonaPrompt,
  copyBuffersToVaultFolder,
  copyPathsToVaultFolder,
  copyVaultFileToFolder,
  createVaultCustomFolder,
  createVaultTextFile,
  deleteBrick,
  deleteNote,
  deletePersonaCandidate,
  deletePersonaInboxItem,
  deletePersonaProfileRule,
  deletePendingDialogueTurn,
  deleteVaultCustomFolder,
  deleteVaultFile,
  discoverLocalGitRepos,
  distillVaultFileToNoteWithAi,
  ensureNotesInitialized,
  ensurePersonaInitialized,
  ensureRepoInitialized,
  expandVaultInputPaths,
  exportMyVibeBundle,
  fetchGatewayModels,
  getAiGatewayConfig,
  getBrick,
  getBrickOriginStatus,
  getCompanionNote,
  getDataRepoGitStatus,
  getNote,
  getNotesStats,
  getPersonaOverview,
  getPreferredOpenerForExt,
  getStatus,
  getVaultAssetPath,
  getVaultFileDetail,
  getVaultRelativeImageAsset,
  importMyVibeBundle,
  ingestVaultBuffers,
  ingestVaultDirectory,
  ingestVaultFile,
  ingestVaultMixedPaths,
  invokeGatewayChat,
  listAgentGlobalRuleFiles,
  listBricks,
  listCustomOpeners,
  listAllDiscoveredProjectRuleFiles,
  listNotes,
  listProjectAgentRuleFiles,
  listRepoSourceFiles,
  listRuleFileBackups,
  listVaultCustomFolders,
  listVaultFiles,
  listWatchedFolders,
  logPersonaEditDiff,
  moveVaultFileToFolder,
  promoteCandidateToProfile,
  publishBrick,
  previewPersonaSyncForRule,
  pullBrickUpdateFromOrigin,
  readAgentGlobalRuleFile,
  readFileChunk,
  readProjectAgentRuleFile,
  readRuleFileBackup,
  readRepoSourceFiles,
  reconcileDiskAssetsToDb,
  refreshVaultHealth,
  registerAllowedLocalProjectDir,
  relocateVaultFile,
  relocateVaultFileSmart,
  removeWatchedFolder,
  resolveAgentRuleEntry,
  resolvePersonaAttachmentFile,
  restoreRuleFileBackup,
  runPersonaReflection,
  saveAgentGlobalRuleFile,
  saveAiGatewayConfig,
  saveCompanionNote,
  saveCustomOpener,
  saveLightTextContent,
  saveNote,
  savePersonaConfig,
  savePersonaMarkdown,
  saveProjectAgentRuleFile,
  scanGitRepoHabits,
  searchDialogues,
  searchVault,
  startVaultFolderWatcher,
  summarizeVaultFileWithAi,
  syncDataRepoGit,
  syncLocalAgentSessions,
  syncPersonaToRuleFiles,
  toggleAgentRuleSync,
  togglePersonaRulePin,
  toggleProjectRuleSync,
  toggleVaultFilePin,
  upsertPersonaProfileRule,
  type VaultAsset,
  type VaultFolderWatcherHandle
} from "@myvibe/core";
import {
  type AppMenuKey,
  IPC_CHANNELS,
  type IpcChannel,
  type IpcContract,
  type OpenerOption,
  type OpenWithResolveResult,
  type QuickDefaultOpener,
  type CachedOpenWithResult,
  PERSONA_REFLECT_PROGRESS_EVENT,
  PERSONA_UPDATED_EVENT,
  UI_STATE_GET_SYNC_EVENT,
  UI_STATE_SAVE_SYNC_EVENT,
  VAULT_AUTO_SYNCED_EVENT,
  WINDOW_RESET_LAYOUT_EVENT
} from "../shared/ipcContract.js";
import {
  clampWindowBoundsToWorkAreas,
  mergeUiSessionState,
  readDesktopUiStateFromDisk,
  writeDesktopUiStateToDisk,
  type DesktopUiSessionPatch,
  type DesktopUiSessionState
} from "../shared/uiSessionState.js";
import {
  launchFileWithApplication,
  launchSystemOpenWithDialog,
  readSystemClipboardPaths,
  writeSystemClipboardPaths
} from "../shared/osActions.js";
import {
  RESOLVED_OPENWITH_TTL_MS,
  assertAllowedOpenerApp,
  enumerateWindowsOpeners,
  extractExeIcons,
  getCuratedOpeners,
  getFileIconDataUrl,
  loadResolvedCache,
  saveResolvedCache
} from "./openersWin32.js";
import {
  enrichAgentDetailWithIcon,
  enrichAgentEntriesWithIcons
} from "../shared/agentIcons.js";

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
let cachedUiState: DesktopUiSessionState = readDesktopUiStateFromDisk(MYVIBE_HOME);
let vaultWatcher: VaultFolderWatcherHandle | null = null;
let personaWatchers: fs.FSWatcher[] = [];
let personaNotifyTimer: NodeJS.Timeout | undefined;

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

process.on("uncaughtException", (err) => {
  appendMainCrashLog("uncaughtException", err);
});
process.on("unhandledRejection", (reason) => {
  appendMainCrashLog("unhandledRejection", reason);
});

const IS_SMOKE_MODE = process.env.MYVIBE_SMOKE_TEST === "1";
const HAS_SINGLE_INSTANCE_LOCK = IS_SMOKE_MODE ? true : app.requestSingleInstanceLock();
if (!HAS_SINGLE_INSTANCE_LOCK) {
  app.quit();
} else if (!IS_SMOKE_MODE) {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

function applyAndPersistUiState(patch: DesktopUiSessionPatch): DesktopUiSessionState {
  cachedUiState = mergeUiSessionState(cachedUiState, patch);
  writeDesktopUiStateToDisk(MYVIBE_HOME, cachedUiState);
  return cachedUiState;
}

const ROOT_PERSONA_WATCH_FILES = new Set([
  "persona-config.json",
  "persona-inbox.jsonl",
  "persona-runtime.json",
  "persona-last-trace.json"
]);

function startPersonaWatchers(): void {
  try {
    ensurePersonaInitialized(MYVIBE_HOME);
  } catch {
    return;
  }

  let pendingRuleSync = false;

  const notifyRenderer = (shouldSyncRules: boolean) => {
    if (shouldSyncRules) pendingRuleSync = true;
    if (personaNotifyTimer) clearTimeout(personaNotifyTimer);
    personaNotifyTimer = setTimeout(() => {
      const runSync = pendingRuleSync;
      pendingRuleSync = false;
      if (runSync) {
        syncPersonaToRuleFiles(MYVIBE_HOME);
      }
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(PERSONA_UPDATED_EVENT);
        }
      }
    }, 250);
  };

  // 严格白名单过滤：Windows 父目录 watch 会收到子目录名（如 persona-streams），且图标缓存文件不得触发画像热重载闭环
  const targets: Array<{
    dir: string;
    filter: (name: string) => boolean;
    shouldSyncRules: (name: string) => boolean;
  }> = [
    {
      dir: MYVIBE_HOME,
      filter: (name) => ROOT_PERSONA_WATCH_FILES.has(name.toLowerCase()),
      shouldSyncRules: (name) => name.toLowerCase() === "persona-config.json"
    },
    {
      dir: path.join(MYVIBE_HOME, "persona"),
      filter: (name) => Boolean(name) && !name.toLowerCase().includes(".tmp"),
      shouldSyncRules: () => true
    },
    {
      dir: path.join(MYVIBE_HOME, "persona-streams"),
      filter: (name) => {
        const lower = name.toLowerCase();
        return lower.endsWith(".json") && lower !== "agent-icons-cache.json" && !lower.includes(".tmp");
      },
      shouldSyncRules: () => false
    }
  ];

  for (const t of targets) {
    if (!fs.existsSync(t.dir)) continue;
    try {
      const watcher = fs.watch(t.dir, (_evt, filename) => {
        const name = filename ? path.basename(String(filename)) : "";
        if (!name || !t.filter(name)) return;
        notifyRenderer(t.shouldSyncRules(name));
      });
      personaWatchers.push(watcher);
    } catch {
      // 忽略极端平台不支持监听单个目录的情况
    }
  }
}

function stopPersonaWatchers(): void {
  if (personaNotifyTimer) {
    clearTimeout(personaNotifyTimer);
    personaNotifyTimer = undefined;
  }
  for (const w of personaWatchers) {
    try {
      w.close();
    } catch {
      // 忽略关闭异常
    }
  }
  personaWatchers = [];
}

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
      {
        label: "恢复默认比例",
        accelerator: "CmdOrCtrl+Shift+0",
        click: () => {
          const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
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

  const isSmokeMode = process.env.MYVIBE_SMOKE_TEST === "1";
  const restoredBounds = isSmokeMode
    ? { width: 1280, height: 760 }
    : clampWindowBoundsToWorkAreas(
        cachedUiState.window,
        screen.getAllDisplays().map((d) => d.workArea),
        { width: 1280, height: 760, minWidth: 960, minHeight: 620 }
      );

  const win = new BrowserWindow({
    width: restoredBounds.width,
    height: restoredBounds.height,
    ...(typeof restoredBounds.x === "number" ? { x: restoredBounds.x } : {}),
    ...(typeof restoredBounds.y === "number" ? { y: restoredBounds.y } : {}),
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

  if (!isSmokeMode) {
    if (restoredBounds.maximized) {
      win.maximize();
    } else if (!win.isVisible()) {
      win.show();
    }
    let boundsSaveTimer: NodeJS.Timeout | undefined;
    const captureAndSaveBounds = () => {
      if (win.isDestroyed()) return;
      const maximized = win.isMaximized();
      const rect = maximized ? win.getNormalBounds() : win.getBounds();
      applyAndPersistUiState({
        window: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          maximized
        }
      });
    };
    const scheduleBoundsSave = () => {
      if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
      boundsSaveTimer = setTimeout(captureAndSaveBounds, 250);
    };
    win.on("resize", scheduleBoundsSave);
    win.on("move", scheduleBoundsSave);
    win.on("maximize", captureAndSaveBounds);
    win.on("unmaximize", captureAndSaveBounds);
    win.on("close", () => {
      if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
      captureAndSaveBounds();
    });
  }

  if (isSmokeMode) {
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

function buildControlledAssetResponse(
  resolvedPath: string,
  mimeType: string,
  ext: string,
  cacheControl?: string
): Response {
  const stat = fs.statSync(resolvedPath);
  const webStream = Readable.toWeb(fs.createReadStream(resolvedPath)) as ReadableStream;
  const headers: Record<string, string> = {
    "Content-Type": mimeType,
    "Content-Length": String(stat.size),
    "X-Content-Type-Options": "nosniff"
  };
  if (cacheControl) headers["Cache-Control"] = cacheControl;
  if (ext === ".svg") {
    headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'";
  }
  return new Response(webStream, { status: 200, headers });
}

function registerAssetProtocol(): void {
  // 仅允许通过已入库 assetId 或受控画像附件文件名反查真实原件流，并显式写入准确 MIME
  protocol.handle("myvibe-asset", (request) => {
    try {
      const parsed = new URL(request.url);
      if (parsed.hostname === "persona-attachment") {
        const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        const att = resolvePersonaAttachmentFile(MYVIBE_HOME, name);
        if (!att.exists) {
          return new Response("Persona attachment missing", { status: 404 });
        }
        return buildControlledAssetResponse(
          att.resolvedPath,
          att.mimeType,
          path.extname(att.resolvedPath).toLowerCase(),
          "private, max-age=86400"
        );
      }

      if (parsed.hostname === "vault-rel") {
        const assetId = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        const rel = parsed.searchParams.get("rel") || "";
        if (!assetId || !rel) return new Response("Missing relative asset params", { status: 400 });
        const relInfo = getVaultRelativeImageAsset(MYVIBE_HOME, assetId, rel);
        if (!relInfo.exists) {
          return new Response("Relative image asset missing", { status: 404 });
        }
        return buildControlledAssetResponse(relInfo.resolvedPath, relInfo.mimeType, relInfo.ext);
      }

      const id = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      if (!id) return new Response("Missing asset ID", { status: 400 });
      const info = getVaultAssetPath(MYVIBE_HOME, id);
      if (!info.exists) {
        return new Response("Asset file missing", { status: 404 });
      }
      return buildControlledAssetResponse(info.resolvedPath, info.mimeType, info.ext);
    } catch {
      return new Response("Asset lookup failed", { status: 404 });
    }
  });
}

function registerIpcHandlers(): void {
  ensureRepoInitialized(MYVIBE_HOME);
  ensureNotesInitialized(MYVIBE_HOME);
  reconcileDiskAssetsToDb(MYVIBE_HOME);  handleIpc(IPC_CHANNELS.STATUS_GET, () => {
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
  handleIpc(IPC_CHANNELS.DIALOGUES_SEARCH, (opts) => searchDialogues(MYVIBE_HOME, opts));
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
  handleIpc(IPC_CHANNELS.VAULT_INGEST_MIXED, async (payload) => {
    const res = await ingestVaultMixedPaths(MYVIBE_HOME, payload);
    vaultWatcher?.refreshWatchers();
    return res;
  });
  handleIpc(IPC_CHANNELS.VAULT_INGEST_BUFFERS, (payload) => ingestVaultBuffers(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_INGEST_DIR, async (payload) => {
    const res = await ingestVaultDirectory(MYVIBE_HOME, payload);
    vaultWatcher?.refreshWatchers();
    return res;
  });
  handleIpc(IPC_CHANNELS.VAULT_REFRESH_HEALTH, () => refreshVaultHealth(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.VAULT_SAVE_INLINE, (id, content) => saveLightTextContent(MYVIBE_HOME, id, content));
  handleIpc(IPC_CHANNELS.VAULT_GET_COMPANION, (id) => getCompanionNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.VAULT_SAVE_COMPANION, (id, markdown, tags) =>
    saveCompanionNote(MYVIBE_HOME, id, markdown, tags)
  );
  handleIpc(IPC_CHANNELS.VAULT_RELOCATE, (id, newPath) => relocateVaultFile(MYVIBE_HOME, id, newPath));
  handleIpc(IPC_CHANNELS.VAULT_RELOCATE_SMART, (id, newPath) => relocateVaultFileSmart(MYVIBE_HOME, id, newPath));
  handleIpc(IPC_CHANNELS.VAULT_DELETE, (id) => deleteVaultFile(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.VAULT_CREATE_TEXT, (payload) => createVaultTextFile(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_TOGGLE_PIN, (id, pinned) => toggleVaultFilePin(MYVIBE_HOME, id, pinned));
  handleIpc(IPC_CHANNELS.VAULT_COPY_FILE, (payload) => copyVaultFileToFolder(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_MOVE_FILE, (payload) => moveVaultFileToFolder(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER, async (payload) => {
    const res = await copyPathsToVaultFolder(MYVIBE_HOME, payload);
    vaultWatcher?.refreshWatchers();
    return res;
  });
  handleIpc(IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER, (payload) =>
    copyBuffersToVaultFolder(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.FOLDERS_LIST, () => listVaultCustomFolders(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.FOLDERS_CREATE, (payload) => createVaultCustomFolder(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.FOLDERS_DELETE, (key) => deleteVaultCustomFolder(MYVIBE_HOME, key));
  handleIpc(IPC_CHANNELS.WATCHED_FOLDERS_LIST, () => listWatchedFolders(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.WATCHED_FOLDERS_REMOVE, (dirPath) => {
    const res = removeWatchedFolder(MYVIBE_HOME, dirPath);
    vaultWatcher?.refreshWatchers();
    return res;
  });

  // --- 统一多模态大模型网关（Magpie / OpenAI Compatible） ---
  handleIpc(IPC_CHANNELS.AI_GET_CONFIG, () => getAiGatewayConfig(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.AI_SAVE_CONFIG, (patch) => {
    clearGatewayCatalogCache();
    return saveAiGatewayConfig(MYVIBE_HOME, patch);
  });
  handleIpc(IPC_CHANNELS.AI_LIST_MODELS, (opts) => fetchGatewayModels(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.AI_CHAT, (req) => invokeGatewayChat(MYVIBE_HOME, req));
  handleIpc(IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL, (payload) =>
    analyzeVaultFileWithMultimodal(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.VAULT_AI_SUMMARIZE, (payload) =>
    summarizeVaultFileWithAi(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.VAULT_AI_DISTILL_NOTE, (payload) =>
    distillVaultFileToNoteWithAi(MYVIBE_HOME, payload)
  );

  // --- 双核白盒开发者画像 ---
  handleIpc(IPC_CHANNELS.PERSONA_GET_OVERVIEW, () => getPersonaOverview(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.PERSONA_SAVE_CONFIG, (patch) => {
    savePersonaConfig(MYVIBE_HOME, patch);
    return getPersonaOverview(MYVIBE_HOME);
  });
  handleIpc(IPC_CHANNELS.PERSONA_SAVE_MARKDOWN, (target, markdown) =>
    savePersonaMarkdown(MYVIBE_HOME, target, markdown)
  );
  handleIpc(IPC_CHANNELS.PERSONA_REFLECT_NOW, (opts) =>
    runPersonaReflection(MYVIBE_HOME, {
      ...(opts || { force: true }),
      onProgress: (trace) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send(PERSONA_REFLECT_PROGRESS_EVENT, trace);
          }
        }
      }
    })
  );
  handleIpc(IPC_CHANNELS.PERSONA_PROMOTE_CANDIDATE, (id) =>
    promoteCandidateToProfile(MYVIBE_HOME, id)
  );
  handleIpc(IPC_CHANNELS.PERSONA_DELETE_CANDIDATE, (id) =>
    deletePersonaCandidate(MYVIBE_HOME, id)
  );
  handleIpc(IPC_CHANNELS.PERSONA_DELETE_INBOX_ITEM, (itemId) => {
    deletePersonaInboxItem(MYVIBE_HOME, itemId);
    return getPersonaOverview(MYVIBE_HOME);
  });
  handleIpc(IPC_CHANNELS.PERSONA_DELETE_TURN, (turnId) => {
    deletePendingDialogueTurn(MYVIBE_HOME, turnId);
    return getPersonaOverview(MYVIBE_HOME);
  });
  handleIpc(IPC_CHANNELS.PERSONA_CLEAR_INBOX, () => {
    clearPersonaInbox(MYVIBE_HOME);
    return getPersonaOverview(MYVIBE_HOME);
  });
  handleIpc(IPC_CHANNELS.PERSONA_LOG_EDIT_DIFF, (payload) => {
    const r = logPersonaEditDiff(MYVIBE_HOME, payload);
    return { recorded: r.recorded, pendingCount: r.pendingCount };
  });
  handleIpc(IPC_CHANNELS.PERSONA_SCAN_GIT_REPO, (repoDir) =>
    scanGitRepoHabits(MYVIBE_HOME, repoDir)
  );
  handleIpc(IPC_CHANNELS.PERSONA_LIST_GIT_REPOS, () =>
    discoverLocalGitRepos(MYVIBE_HOME)
  );
  handleIpc(IPC_CHANNELS.PERSONA_TOGGLE_PIN, (itemId) =>
    togglePersonaRulePin(MYVIBE_HOME, itemId)
  );
  handleIpc(IPC_CHANNELS.PERSONA_DELETE_RULE, (itemId) =>
    deletePersonaProfileRule(MYVIBE_HOME, itemId)
  );
  handleIpc(IPC_CHANNELS.PERSONA_COMPILE_PREVIEW, (opts) =>
    compilePersonaPrompt(MYVIBE_HOME, opts || {})
  );
  const getNativeAgentExeIcon = async (exePath: string): Promise<string | undefined> => {
    try {
      const img = await app.getFileIcon(exePath, { size: "large" });
      return img && !img.isEmpty() ? img.toDataURL() : undefined;
    } catch {
      return undefined;
    }
  };
  handleIpc(IPC_CHANNELS.PERSONA_LIST_AGENT_RULES, async (opts) =>
    enrichAgentEntriesWithIcons(MYVIBE_HOME, listAgentGlobalRuleFiles(MYVIBE_HOME), {
      forceRefresh: opts?.forceRefresh,
      getNativeExeIcon: getNativeAgentExeIcon
    })
  );
  handleIpc(IPC_CHANNELS.PERSONA_READ_AGENT_RULE, async (agentId) =>
    enrichAgentDetailWithIcon(MYVIBE_HOME, readAgentGlobalRuleFile(MYVIBE_HOME, agentId), {
      getNativeExeIcon: getNativeAgentExeIcon
    })
  );
  handleIpc(IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE, async (payload) =>
    enrichAgentDetailWithIcon(
      MYVIBE_HOME,
      saveAgentGlobalRuleFile(MYVIBE_HOME, payload.agentId, payload.content),
      { getNativeExeIcon: getNativeAgentExeIcon }
    )
  );
  handleIpc(IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC, async (payload) => {
    const res = toggleAgentRuleSync(MYVIBE_HOME, payload.agentId, payload.enabled);
    const [entries, detail] = await Promise.all([
      enrichAgentEntriesWithIcons(MYVIBE_HOME, res.entries, {
        getNativeExeIcon: getNativeAgentExeIcon
      }),
      enrichAgentDetailWithIcon(MYVIBE_HOME, res.detail, {
        getNativeExeIcon: getNativeAgentExeIcon
      })
    ]);
    return { ...res, entries, detail };
  });
  handleIpc(IPC_CHANNELS.PERSONA_REVEAL_AGENT_RULE, async (agentId) => {
    const entry = resolveAgentRuleEntry(MYVIBE_HOME, agentId);
    if (fs.existsSync(entry.filePath)) {
      shell.showItemInFolder(entry.filePath);
      return true;
    }
    const candidates = [path.dirname(entry.filePath), entry.clientDir, os.homedir()];
    const existingDir = candidates.find((d) => fs.existsSync(d)) || os.homedir();
    const err = await shell.openPath(existingDir);
    if (err) {
      throw new Error(`无法打开规则目录：${err}`);
    }
    return true;
  });
  handleIpc(IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS, (opts) =>
    syncLocalAgentSessions(MYVIBE_HOME, opts || {})
  );
  handleIpc(IPC_CHANNELS.PERSONA_UPSERT_RULE, (payload) =>
    upsertPersonaProfileRule(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS, (target) =>
    listRuleFileBackups(MYVIBE_HOME, target)
  );
  handleIpc(IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP, (payload) =>
    restoreRuleFileBackup(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.PERSONA_READ_RULE_BACKUP, (payload) =>
    readRuleFileBackup(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.PERSONA_PREVIEW_RULE_SYNC, (payload) =>
    previewPersonaSyncForRule(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.PERSONA_LIST_ALL_PROJECT_RULES, () =>
    listAllDiscoveredProjectRuleFiles(MYVIBE_HOME)
  );
  handleIpc(IPC_CHANNELS.PERSONA_LIST_PROJECT_RULES, (repoPath) =>
    listProjectAgentRuleFiles(MYVIBE_HOME, repoPath)
  );
  handleIpc(IPC_CHANNELS.PERSONA_READ_PROJECT_RULE, (repoPath, fileKey) =>
    readProjectAgentRuleFile(MYVIBE_HOME, repoPath, fileKey)
  );
  handleIpc(IPC_CHANNELS.PERSONA_SAVE_PROJECT_RULE, (payload) =>
    saveProjectAgentRuleFile(MYVIBE_HOME, payload.repoPath, payload.fileKey, payload.content)
  );
  handleIpc(IPC_CHANNELS.PERSONA_TOGGLE_PROJECT_SYNC, (payload) =>
    toggleProjectRuleSync(MYVIBE_HOME, payload.repoPath, payload.fileKey, payload.enabled)
  );
  handleIpc(IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE, async (repoPath, fileKey) => {
    const detail = readProjectAgentRuleFile(MYVIBE_HOME, repoPath, fileKey);
    if (fs.existsSync(detail.entry.filePath)) {
      shell.showItemInFolder(detail.entry.filePath);
      return true;
    }
    const err = await shell.openPath(detail.entry.repoPath);
    if (err) {
      throw new Error(`无法打开项目目录：${err}`);
    }
    return true;
  });

  // --- 剪贴板与自定义打开程序 ---
  handleIpc(IPC_CHANNELS.CLIPBOARD_READ_PATHS, () => readSystemClipboardPaths());
  handleIpc(IPC_CHANNELS.CLIPBOARD_WRITE_PATHS, async (paths) => ({
    ok: await writeSystemClipboardPaths(paths)
  }));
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
  handleIpc(IPC_CHANNELS.OPENERS_SET_DEFAULT, async (appPath, ext) => {
    if (!appPath) {
      return clearDefaultOpenerForExt(MYVIBE_HOME, ext);
    }
    const allowedApp = await assertAllowedOpenerApp(MYVIBE_HOME, ext, appPath);
    return saveCustomOpener(MYVIBE_HOME, { appPath: allowedApp, setDefaultForExt: ext });
  });
  // 解析某文件的「打开方式」：Windows 注册表枚举的真实应用 + 用户登记程序，默认项排第一并附带图标
  handleIpc(IPC_CHANNELS.OPENERS_RESOLVE, async (assetId): Promise<OpenWithResolveResult> => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    const ext = (info.ext || "").toLowerCase();
    const preferred = getPreferredOpenerForExt(MYVIBE_HOME, ext);
    const custom = listCustomOpeners(MYVIBE_HOME);
    const systemApps = await enumerateWindowsOpeners(MYVIBE_HOME, ext);
    const curated = getCuratedOpeners(ext);
    // 用户登记程序 + 常见补充项的图标：一次性在子进程批量提取（全部离主线程，避免阻塞）
    const customIcons = await extractExeIcons([
      ...custom.map((c) => c.appPath),
      ...curated.map((c) => c.exePath)
    ]);

    const seen = new Set<string>();
    const options: OpenerOption[] = [];
    const preferredKey = preferred ? preferred.appPath.toLowerCase() : "";

    const pushOption = (
      exePath: string,
      appName: string,
      iconDataUrl: string | undefined,
      opts: { forceSystem?: boolean; isDefault?: boolean }
    ): void => {
      const key = exePath.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const kind: OpenerOption["kind"] = opts.forceSystem ? "system" : "custom";
      options.push({
        key: kind === "system" ? "system" : `app:${key}`,
        kind,
        appPath: kind === "custom" ? exePath : undefined,
        appName: appName || path.basename(exePath),
        iconDataUrl,
        isDefault: Boolean(opts.isDefault)
      });
    };

    // 1) 系统注册表中关联该后缀的真实应用；当前默认应用用 kind=system 表示「系统默认打开」
    for (const app of systemApps) {
      const isPreferredDefault = preferredKey === app.exePath.toLowerCase();
      const isSystemDefault = app.isDefault && !preferred;
      pushOption(app.exePath, app.appName, app.iconDataUrl, {
        forceSystem: isSystemDefault,
        isDefault: isSystemDefault || isPreferredDefault
      });
    }
    // 2) 用户已登记的本地程序（按 exe 去重）
    for (const app of custom) {
      const isPreferredDefault = preferredKey === app.appPath.toLowerCase();
      pushOption(app.appPath, app.appName, customIcons.get(app.appPath.toLowerCase()), {
        isDefault: isPreferredDefault
      });
    }
    // 2.5) 常见补充项（如记事本）；若系统默认应用无法解析且有补充项，则把首个补充项当作默认
    const needCuratedDefault = !preferred && !systemApps.some((a) => a.isDefault);
    curated.forEach((item, idx) => {
      pushOption(item.exePath, item.appName, customIcons.get(item.exePath.toLowerCase()), {
        isDefault: needCuratedDefault && idx === 0
      });
    });
    // 3) 兜底：没有任何默认项且未枚举到系统应用（或非 Windows）时，保留通用「系统默认关联」
    if (!options.some((opt) => opt.isDefault)) {
      // 默认项优先使用「文件自身关联图标」（UWP 默认程序如记事本/照片也能显示真实图标），避免误用其他应用图标
      let systemIcon: string | undefined;
      if (info.exists) {
        const fileIcons = await extractExeIcons([info.resolvedPath]);
        systemIcon = fileIcons.get(info.resolvedPath.toLowerCase());
      }
      if (!systemIcon) systemIcon = systemApps.find((a) => a.iconDataUrl)?.iconDataUrl;
      options.unshift({
        key: "system",
        kind: "system",
        appName: "系统默认关联",
        iconDataUrl: systemIcon,
        isDefault: true
      });
    }
    options.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    const defaultOption = options.find((opt) => opt.isDefault) || options[0];
    // 持久化解析结果（含图标），供下次进入同后缀文件瞬时回显
    try {
      const cacheKey = (info.ext || ext || "").toLowerCase();
      if (cacheKey) {
        const rc = loadResolvedCache(MYVIBE_HOME);
        rc[cacheKey] = { ts: Date.now(), default: defaultOption, options };
        saveResolvedCache(MYVIBE_HOME, rc);
      }
    } catch {
      // 忽略
    }
    return { ext: info.ext, default: defaultOption, options };
  });
  // 读已解析缓存（瞬时，无枚举/无子进程），用于进入页面先显示真实图标
  handleIpc(IPC_CHANNELS.OPENERS_CACHED, (ext): CachedOpenWithResult | null => {
    const key = (ext || "").toLowerCase();
    if (!key) return null;
    const entry = loadResolvedCache(MYVIBE_HOME)[key];
    if (!entry) return null;
    return {
      ext: key,
      default: entry.default,
      options: entry.options,
      stale: Date.now() - entry.ts > RESOLVED_OPENWITH_TTL_MS
    };
  });
  // 轻量默认打开方式：只用「用户首选程序」或「文件关联图标」，不触发注册表枚举与 PowerShell，避免选中文件即卡顿
  handleIpc(IPC_CHANNELS.OPENERS_QUICK_DEFAULT, async (assetId): Promise<QuickDefaultOpener> => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    const ext = (info.ext || "").toLowerCase();
    const preferred = getPreferredOpenerForExt(MYVIBE_HOME, ext);
    if (preferred) {
      return {
        ext: info.ext,
        appName: preferred.appName,
        iconDataUrl: await getFileIconDataUrl(preferred.appPath),
        isCustom: true
      };
    }
    const icon = info.exists ? await getFileIconDataUrl(info.resolvedPath) : undefined;
    return { ext: info.ext, appName: "系统默认打开", iconDataUrl: icon, isCustom: false };
  });

  // --- 模块一：代码轮子与四层笔记 ---
  handleIpc(IPC_CHANNELS.BRICKS_LIST, (opts) => listBricks(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.BRICKS_GET, (id, includeFiles = true) => getBrick(MYVIBE_HOME, id, { includeFiles }));
  handleIpc(IPC_CHANNELS.BRICKS_PUBLISH, (payload) => publishBrick(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.BRICKS_ORIGIN_STATUS, (brickId) =>
    getBrickOriginStatus(MYVIBE_HOME, brickId)
  );
  handleIpc(IPC_CHANNELS.BRICKS_PULL_FROM_ORIGIN, (payload) =>
    pullBrickUpdateFromOrigin(MYVIBE_HOME, payload)
  );
  handleIpc(IPC_CHANNELS.BRICKS_DELETE, (id) => deleteBrick(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.BRICKS_APPLY_TO_DIR, (payload) => applyBrickToDirectory(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.BRICKS_LIST_REPO_FILES, (payload) =>
    listRepoSourceFiles(MYVIBE_HOME, payload.repoPath, payload.query)
  );
  handleIpc(IPC_CHANNELS.BRICKS_READ_REPO_FILES, (payload) =>
    readRepoSourceFiles(MYVIBE_HOME, payload.repoPath, payload.relPaths)
  );

  handleIpc(IPC_CHANNELS.NOTES_LIST, (opts) => listNotes(MYVIBE_HOME, opts || {}));
  handleIpc(IPC_CHANNELS.NOTES_GET, (id) => getNote(MYVIBE_HOME, id));
  handleIpc(IPC_CHANNELS.NOTES_SAVE, (payload) => saveNote(MYVIBE_HOME, payload));
  handleIpc(IPC_CHANNELS.NOTES_DELETE, (id) => deleteNote(MYVIBE_HOME, id));

  // --- 备份分享包与原生安全 Shell ---
  handleIpc(IPC_CHANNELS.BUNDLE_EXPORT, (opts) => exportMyVibeBundle(MYVIBE_HOME, opts));
  handleIpc(IPC_CHANNELS.BUNDLE_IMPORT, (srcDir) => importMyVibeBundle(MYVIBE_HOME, srcDir));
  handleIpc(IPC_CHANNELS.DATA_REPO_GIT_STATUS, () => getDataRepoGitStatus(MYVIBE_HOME));
  handleIpc(IPC_CHANNELS.DATA_REPO_GIT_SYNC, (opts) => syncDataRepoGit(MYVIBE_HOME, opts || {}));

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

  handleIpc(IPC_CHANNELS.SHELL_OPEN_WITH_APP, async (assetId, appPath) => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    const allowedApp = await assertAllowedOpenerApp(MYVIBE_HOME, info.ext, appPath);
    saveCustomOpener(MYVIBE_HOME, { appPath: allowedApp });
    launchFileWithApplication(info.resolvedPath, allowedApp);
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

  handleIpc(IPC_CHANNELS.SHELL_OPEN_DIR, async (dirPath) => {
    const abs = assertAllowedVaultDirectory(MYVIBE_HOME, dirPath);
    const err = await shell.openPath(abs);
    if (err) {
      throw new Error(`无法打开文件夹：${err}`);
    }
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
    if (res.canceled || !res.filePaths[0]) return null;
    registerAllowedLocalProjectDir(res.filePaths[0]);
    return res.filePaths[0];
  });

  handleIpc(IPC_CHANNELS.UI_STATE_GET, () => cachedUiState);
  handleIpc(IPC_CHANNELS.UI_STATE_SAVE, (patch) => applyAndPersistUiState(patch || {}));
  ipcMain.on(UI_STATE_GET_SYNC_EVENT, (event) => {
    event.returnValue = cachedUiState;
  });
  ipcMain.on(UI_STATE_SAVE_SYNC_EVENT, (event, patch) => {
    try {
      applyAndPersistUiState((patch || {}) as DesktopUiSessionPatch);
      event.returnValue = true;
    } catch {
      event.returnValue = false;
    }
  });
}

if (HAS_SINGLE_INSTANCE_LOCK) {
  void app.whenReady().then(() => {
    try {
      if (process.platform === "win32") {
        app.setAppUserModelId("com.myvibe.desktop");
      }
      registerAssetProtocol();
      installChineseApplicationMenu();
      registerIpcHandlers();
      vaultWatcher = startVaultFolderWatcher(MYVIBE_HOME, (report) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send(VAULT_AUTO_SYNCED_EVENT, report);
          }
        }
      });
      syncPersonaToRuleFiles(MYVIBE_HOME);
      startPersonaWatchers();
      const warmupTimer = setTimeout(() => {
        try {
          syncLocalAgentSessions(MYVIBE_HOME);
        } catch {
          // 忽略后台多端会话预热异常
        }
      }, 1800);
      if (typeof warmupTimer.unref === "function") warmupTimer.unref();
      createWindow();

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    } catch (err) {
      appendMainCrashLog("whenReady", err);
      throw err;
    }
  });
}

app.on("before-quit", () => {
  vaultWatcher?.stop();
  vaultWatcher = null;
  stopPersonaWatchers();
  closeAllDatabases();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
