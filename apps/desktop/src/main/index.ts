/**
 * 拾叶 · MyVibe Electron 主进程入口：
 * 负责解析数据仓路径、注册只读流协议 `myvibe-asset://`（承载内嵌 PDF/SVG/图片流式渲染）、
 * 启动期对账 SQLite、配置中文原生菜单以及强类型混合全文/子串检索 IPC 通道。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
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
  searchVault,
  type VaultAsset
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
  type CreatedFolder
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
const execFileAsync = promisify(execFile);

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

/** 系统枚举出的可打开某后缀的应用（Windows 注册表解析结果，含 PNG 图标 dataURL） */
interface SystemOpenerApp {
  exePath: string;
  appName: string;
  isDefault: boolean;
  iconDataUrl?: string;
}

const systemOpenersCache = new Map<string, { ts: number; list: SystemOpenerApp[] }>();
const SYSTEM_OPENERS_TTL_MS = 300_000;
const SYSTEM_OPENERS_DISK_TTL_MS = 24 * 60 * 60 * 1000;

type OpenWithDiskCache = Record<string, { ts: number; list: SystemOpenerApp[] }>;

/** 部分默认程序是 UWP（注册表无 exe）时的常见补充项（如 Win11 记事本），按后缀补一个可执行入口 */
function getCuratedOpeners(ext: string): Array<{ exePath: string; appName: string }> {
  const list: Array<{ exePath: string; appName: string }> = [];
  const winDir = process.env.SystemRoot || "C:\\Windows";
  if ([".txt", ".log", ".ini", ".conf", ".properties"].includes(ext)) {
    const notepad = path.join(winDir, "System32", "notepad.exe");
    if (fs.existsSync(notepad)) list.push({ exePath: notepad, appName: "记事本" });
  }
  return list;
}

function getOpenWithCacheFile(): string {
  return path.join(MYVIBE_HOME, "openwith-cache.json");
}

function loadOpenWithDiskCache(): OpenWithDiskCache {
  try {
    const parsed = JSON.parse(fs.readFileSync(getOpenWithCacheFile(), "utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as OpenWithDiskCache;
  } catch {
    // 缓存缺失/损坏时回退为空
  }
  return {};
}

function saveOpenWithDiskCache(cache: OpenWithDiskCache): void {
  try {
    fs.mkdirSync(path.dirname(getOpenWithCacheFile()), { recursive: true });
    fs.writeFileSync(getOpenWithCacheFile(), JSON.stringify(cache), "utf8");
  } catch {
    // 写缓存失败不影响主流程
  }
}

/** 已解析的「打开方式 + 图标」结果缓存（按后缀，供进入页面瞬时回显，避免闪一下兜底图标） */
type ResolvedOpenWithEntry = { ts: number; default: OpenerOption; options: OpenerOption[] };
const RESOLVED_OPENWITH_TTL_MS = 10 * 60 * 1000;

function getResolvedCacheFile(): string {
  return path.join(MYVIBE_HOME, "openwith-resolved-cache.json");
}

function loadResolvedCache(): Record<string, ResolvedOpenWithEntry> {
  try {
    const parsed = JSON.parse(fs.readFileSync(getResolvedCacheFile(), "utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as Record<string, ResolvedOpenWithEntry>;
  } catch {
    // 忽略
  }
  return {};
}

function saveResolvedCache(cache: Record<string, ResolvedOpenWithEntry>): void {
  try {
    fs.mkdirSync(path.dirname(getResolvedCacheFile()), { recursive: true });
    fs.writeFileSync(getResolvedCacheFile(), JSON.stringify(cache), "utf8");
  } catch {
    // 忽略
  }
}

/**
 * 枚举 Windows 上「能打开某后缀」的应用（等价于资源管理器「打开方式」列表）：
 * 汇总 UserChoice 默认程序 + HKCR 默认 ProgID + OpenWithProgids + OpenWithList，
 * 解析各自 shell/open/command 的 exe，并附带 FileDescription 名称与是否默认。
 */
async function enumerateWindowsOpeners(ext: string): Promise<SystemOpenerApp[]> {
  if (process.platform !== "win32") return [];
  const cleanExt = String(ext || "").trim().toLowerCase();
  if (!/^\.[a-z0-9]+$/.test(cleanExt)) return [];
  const cached = systemOpenersCache.get(cleanExt);
  if (cached && Date.now() - cached.ts < SYSTEM_OPENERS_TTL_MS) return cached.list;
  // 磁盘缓存（跨会话，24h 内直接复用，避免重复枚举与取图标）
  const diskEntry = loadOpenWithDiskCache()[cleanExt];
  if (diskEntry && Date.now() - diskEntry.ts < SYSTEM_OPENERS_DISK_TTL_MS) {
    systemOpenersCache.set(cleanExt, diskEntry);
    return diskEntry.list;
  }

  const ps = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$ext = '${cleanExt}'
$items = New-Object System.Collections.Generic.List[object]
$seen = @{}
function NormExe($cmd){
  if(-not $cmd){ return $null }
  $cmd = [Environment]::ExpandEnvironmentVariables([string]$cmd)
  if($cmd -match '^\s*"([^"]+\.exe)"'){ return $matches[1] }
  if($cmd -match '^\s*([^\s]+\.exe)'){ return $matches[1] }
  if($cmd -match '"([^"]+\.exe)"'){ return $matches[1] }
  return $null
}
function CmdOf($progid){
  $k = Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\' + $progid + '\shell\open\command') -ErrorAction SilentlyContinue
  if($k){ return $k.GetValue('') }
  return $null
}
function ExeByName($name){
  if(-not $name){ return $null }
  if($name -match '!'){ return $null }
  $e = NormExe (CmdOf ('Applications\' + $name))
  if($e){ return $e }
  foreach($root in @('HKEY_LOCAL_MACHINE','HKEY_CURRENT_USER')){
    $ap = Get-Item -LiteralPath ('Registry::' + $root + '\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + $name) -ErrorAction SilentlyContinue
    if($ap){ $v = $ap.GetValue(''); if($v){ $p = ([Environment]::ExpandEnvironmentVariables([string]$v)).Trim('"'); if(Test-Path -LiteralPath $p){ return $p } } }
  }
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)){ return $cmd.Source }
  foreach($d in @(($env:SystemRoot + '\System32'), ($env:SystemRoot + '\SysWOW64'), ($env:LOCALAPPDATA + '\Microsoft\WindowsApps'))){
    $p = Join-Path $d $name
    if(Test-Path -LiteralPath $p){ return $p }
  }
  return $null
}
function AddExe($exe, $isDefault){
  if(-not $exe){ return }
  $exe = [Environment]::ExpandEnvironmentVariables([string]$exe)
  if(-not (Test-Path -LiteralPath $exe)){ return }
  $key = $exe.ToLower()
  if($seen.ContainsKey($key)){ if($isDefault){ $seen[$key].isDefault = $true }; return }
  $desc = $null
  try {
    $vi = (Get-Item -LiteralPath $exe).VersionInfo
    if($vi){ if($vi.FileDescription){ $desc = $vi.FileDescription } elseif($vi.ProductName){ $desc = $vi.ProductName } }
  } catch {}
  if(-not $desc){ $desc = [System.IO.Path]::GetFileNameWithoutExtension($exe) }
  $b64 = $null
  try {
    $ic = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
    if($ic){
      $bmp = $ic.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $b64 = [Convert]::ToBase64String($ms.ToArray())
      $ms.Dispose()
      $bmp.Dispose()
    }
  } catch {}
  $obj = [pscustomobject]@{ exePath = $exe; appName = $desc; isDefault = [bool]$isDefault; iconBase64 = $b64 }
  $seen[$key] = $obj
  $items.Add($obj)
}
$defaultProgId = $null
$uc = Get-Item -LiteralPath ('Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\' + $ext + '\UserChoice') -ErrorAction SilentlyContinue
if($uc){ $defaultProgId = $uc.GetValue('ProgId') }
$baseProgId = $null
$ek = Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\' + $ext) -ErrorAction SilentlyContinue
if($ek){ $baseProgId = $ek.GetValue('') }
$defaultExe = $null
if($defaultProgId){ $defaultExe = NormExe (CmdOf $defaultProgId) }
if(-not $defaultExe -and $baseProgId){ $defaultExe = NormExe (CmdOf $baseProgId) }
$progids = New-Object System.Collections.Generic.List[string]
if($defaultProgId){ $progids.Add($defaultProgId) }
if($baseProgId){ $progids.Add($baseProgId) }
$owp = Get-Item -LiteralPath ('Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\' + $ext + '\OpenWithProgids') -ErrorAction SilentlyContinue
if($owp){ foreach($n in $owp.GetValueNames()){ if($n){ $progids.Add($n) } } }
foreach($pid in ($progids | Select-Object -Unique)){
  $exe = NormExe (CmdOf $pid)
  if($exe){
    $isDef = [bool]($defaultExe -and ($exe.ToLower() -eq $defaultExe.ToLower()))
    AddExe $exe $isDef
  }
}
$owl = Get-Item -LiteralPath ('Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\' + $ext + '\OpenWithList') -ErrorAction SilentlyContinue
if($owl){
  foreach($n in $owl.GetValueNames()){
    if($n -eq 'MRUList'){ continue }
    $name = $owl.GetValue($n)
    $exe = ExeByName $name
    if($exe){
      $isDef = [bool]($defaultExe -and ($exe.ToLower() -eq $defaultExe.ToLower()))
      AddExe $exe $isDef
    }
  }
}
$items | ConvertTo-Json -Compress
`;

  const encoded = Buffer.from(ps, "utf16le").toString("base64");
  let list: SystemOpenerApp[] = [];
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { encoding: "utf8", windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 }
    );
    const text = String(stdout || "").trim();
    if (text) {
      const parsed = JSON.parse(text) as unknown;
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      list = arr
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof (x as { exePath?: unknown }).exePath === "string")
        .map((x) => {
          const b64 = typeof x.iconBase64 === "string" ? x.iconBase64 : "";
          return {
            exePath: String(x.exePath),
            appName: String(x.appName || "").trim() || path.basename(String(x.exePath)),
            isDefault: Boolean(x.isDefault),
            iconDataUrl: b64 ? `data:image/png;base64,${b64}` : undefined
          };
        });
    }
  } catch {
    list = [];
  }
  const stamp = Date.now();
  systemOpenersCache.set(cleanExt, { ts: stamp, list });
  const disk = loadOpenWithDiskCache();
  disk[cleanExt] = { ts: stamp, list };
  saveOpenWithDiskCache(disk);
  return list;
}

/**
 * 用子进程批量提取指定路径（exe 或其他文件）的关联图标（PNG dataURL），全部在独立进程完成，
 * 避免主进程 app.getFileIcon 原生调用阻塞造成的瞬间卡顿。
 */
async function extractExeIcons(pathsToExtract: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (process.platform !== "win32") return result;
  const uniq = [...new Set(pathsToExtract.filter((p) => p && fs.existsSync(p)))];
  if (uniq.length === 0) return result;
  const psList = uniq.map((p) => `'${p.replace(/'/g, "''")}'`).join(",");
  const ps = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$paths = @(${psList})
$out = @()
foreach($p in $paths){
  try {
    $ic = [System.Drawing.Icon]::ExtractAssociatedIcon($p)
    if($ic){
      $bmp = $ic.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $out += [pscustomobject]@{ exe = $p; iconBase64 = [Convert]::ToBase64String($ms.ToArray()) }
      $ms.Dispose()
      $bmp.Dispose()
    }
  } catch {}
}
$out | ConvertTo-Json -Compress
`;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
      { encoding: "utf8", windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 }
    );
    const text = String(stdout || "").trim();
    if (text) {
      const parsed = JSON.parse(text) as unknown;
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr) {
        const rec = item as { exe?: unknown; iconBase64?: unknown };
        if (typeof rec.exe === "string" && typeof rec.iconBase64 === "string" && rec.iconBase64) {
          result.set(rec.exe.toLowerCase(), `data:image/png;base64,${rec.iconBase64}`);
        }
      }
    }
  } catch {
    // 忽略，回退通用图标
  }
  return result;
}

/** 清洗新建文本文件名：去非法字符/Win 保留名/尾部点空格，缺省补 .txt */
function sanitizeNewTextName(rawName: string): string {
  let name = String(rawName || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
  if (!name) throw new Error("文件名不能为空或只包含非法字符");
  if (!path.extname(name)) name += ".txt";
  const ext = path.extname(name);
  let base = name.slice(0, name.length - ext.length).replace(/[ .]+$/, "");
  if (!base) throw new Error("文件名无效");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = `_${base}`;
  if (base.length > 180) base = base.slice(0, 180);
  return `${base}${ext}`;
}

function suffixName(fileName: string, index: number): string {
  const ext = path.extname(fileName);
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  return `${base} (${index})${ext}`;
}

/** 在指定目录新建文本文件并入库（用已导入的 core API 实现，避免依赖新导出） */
async function createTextFileInVault(payload: {
  sourceMode: "managed" | "linked";
  dirPath?: string;
  name: string;
  content?: string;
}): Promise<VaultAsset> {
  const fileName = sanitizeNewTextName(payload.name);
  const content = payload.content ?? "";

  if (payload.sourceMode === "managed") {
    const subDir = String(payload.dirPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const existing = new Set(
      listVaultFiles(MYVIBE_HOME)
        .items.filter((a) => a.sourceMode === "managed")
        .map((a) => a.title.toLowerCase())
    );
    const withDir = (n: string) => (subDir ? `${subDir}/${n}` : n);
    let candidate = fileName;
    for (let i = 2; existing.has(withDir(candidate).toLowerCase()); i += 1) {
      candidate = suffixName(fileName, i);
    }
    const tmp = path.join(
      os.tmpdir(),
      `myvibe_new_${Date.now()}_${Math.random().toString(16).slice(2, 8)}${path.extname(fileName)}`
    );
    try {
      fs.writeFileSync(tmp, content, "utf8");
      return await ingestVaultFile(MYVIBE_HOME, { sourcePath: tmp, sourceMode: "managed", title: withDir(candidate) });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  const dir = path.resolve(String(payload.dirPath || ""));
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`目标文件夹不存在或不可访问：${dir || "(未指定)"}`);
  }
  let candidate = fileName;
  for (let i = 2; fs.existsSync(path.join(dir, candidate)); i += 1) {
    candidate = suffixName(fileName, i);
  }
  const target = path.join(dir, candidate);
  fs.writeFileSync(target, content, "utf8");
  return await ingestVaultFile(MYVIBE_HOME, { sourcePath: target, sourceMode: "linked", title: candidate });
}

/** 已创建文件夹登记（用于展示空文件夹与层级嵌套） */
function getFoldersFile(): string {
  return path.join(MYVIBE_HOME, "vault-folders.json");
}
function loadCreatedFolders(): CreatedFolder[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(getFoldersFile(), "utf8")) as unknown;
    if (Array.isArray(parsed)) return parsed as CreatedFolder[];
  } catch {
    // 忽略
  }
  return [];
}
function saveCreatedFolders(list: CreatedFolder[]): void {
  try {
    fs.mkdirSync(path.dirname(getFoldersFile()), { recursive: true });
    fs.writeFileSync(getFoldersFile(), JSON.stringify(list), "utf8");
  } catch {
    // 忽略
  }
}
function sanitizeFolderName(raw: string): string {
  const name = String(raw || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().replace(/[ .]+$/, "");
  if (!name) throw new Error("文件夹名不能为空或只含非法字符");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return `_${name}`;
  return name;
}
function folderKey(mode: "managed" | "linked", dirPath: string): string {
  return `${mode}:${String(dirPath || "").toLowerCase()}`;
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
  handleIpc(IPC_CHANNELS.VAULT_CREATE_TEXT, (payload) => createTextFileInVault(payload));
  handleIpc(IPC_CHANNELS.FOLDERS_LIST, () => loadCreatedFolders());
  handleIpc(IPC_CHANNELS.FOLDERS_CREATE, (payload): CreatedFolder => {
    const list = loadCreatedFolders();
    const name = sanitizeFolderName(payload.name);
    let entry: CreatedFolder;
    if (payload.sourceMode === "linked") {
      const parent = path.resolve(String(payload.parentDirPath || ""));
      if (!parent || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
        throw new Error(`父文件夹不存在或不可访问：${parent || "(未指定)"}`);
      }
      const target = path.join(parent, name);
      if (fs.existsSync(target)) throw new Error(`同名文件夹已存在：${name}`);
      fs.mkdirSync(target);
      entry = {
        key: folderKey("linked", target),
        name,
        parentKey: folderKey("linked", parent),
        sourceMode: "linked",
        dirPath: target
      };
    } else {
      const parentV = String(payload.parentDirPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      const virtual = parentV ? `${parentV}/${name}` : name;
      entry = {
        key: folderKey("managed", virtual),
        name,
        parentKey: parentV ? folderKey("managed", parentV) : "managed:__root",
        sourceMode: "managed",
        dirPath: virtual
      };
    }
    if (!list.some((f) => f.key === entry.key)) list.push(entry);
    saveCreatedFolders(list);
    return entry;
  });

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
  // 解析某文件的「打开方式」：Windows 注册表枚举的真实应用 + 用户登记程序，默认项排第一并附带图标
  handleIpc(IPC_CHANNELS.OPENERS_RESOLVE, async (assetId): Promise<OpenWithResolveResult> => {
    const info = getVaultAssetPath(MYVIBE_HOME, assetId);
    const ext = (info.ext || "").toLowerCase();
    const preferred = getPreferredOpenerForExt(MYVIBE_HOME, ext);
    const custom = listCustomOpeners(MYVIBE_HOME);
    const systemApps = await enumerateWindowsOpeners(ext);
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
        const rc = loadResolvedCache();
        rc[cacheKey] = { ts: Date.now(), default: defaultOption, options };
        saveResolvedCache(rc);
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
    const entry = loadResolvedCache()[key];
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
