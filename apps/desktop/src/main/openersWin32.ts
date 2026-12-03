/**
 * Windows 平台应用「打开方式」枚举、图标提取与授权校验模块：
 * - 汇总注册表 UserChoice / ProgID / OpenWithList 并按后缀持久化磁盘缓存
 * - 全部图标提取与注册表枚举在独立 PowerShell 子进程完成，避免阻塞 Electron 主线程
 * - 严格校验渲染层传入的启动程序路径归属已登记/枚举白名单，禁止随意启动任意二进制
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { listCustomOpeners } from "@myvibe/core";
import type { OpenerOption } from "../shared/ipcContract.js";

const execFileAsync = promisify(execFile);

/** 系统枚举出的可打开某后缀的应用（Windows 注册表解析结果，含 PNG 图标 dataURL） */
export interface SystemOpenerApp {
  exePath: string;
  appName: string;
  isDefault: boolean;
  iconDataUrl?: string;
}

export type ResolvedOpenWithEntry = {
  ts: number;
  default: OpenerOption;
  options: OpenerOption[];
};

export const RESOLVED_OPENWITH_TTL_MS = 10 * 60 * 1000;
const SYSTEM_OPENERS_TTL_MS = 300_000;
const SYSTEM_OPENERS_DISK_TTL_MS = 24 * 60 * 60 * 1000;

type OpenWithDiskCache = Record<string, { ts: number; list: SystemOpenerApp[] }>;

const openerIconCache = new Map<string, string | undefined>();
const systemOpenersCache = new Map<string, { ts: number; list: SystemOpenerApp[] }>();

const EXTRACT_EXE_ICONS_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$raw = $env:MYVIBE_ICON_PATHS_JSON
if(-not $raw){ '[]'; exit 0 }
$paths = @($raw | ConvertFrom-Json)
$out = @()
foreach($p in $paths){
  try {
    $ic = [System.Drawing.Icon]::ExtractAssociatedIcon([string]$p)
    if($ic){
      $bmp = $ic.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $out += [pscustomobject]@{ exe = [string]$p; iconBase64 = [Convert]::ToBase64String($ms.ToArray()) }
      $ms.Dispose()
      $bmp.Dispose()
    }
  } catch {}
}
$out | ConvertTo-Json -Compress
`;

const ENCODED_EXTRACT_ICONS_CMD = Buffer.from(EXTRACT_EXE_ICONS_PS, "utf16le").toString("base64");

/** 读取文件或可执行程序的原生图标并转为 PNG dataURL（失败返回 undefined） */
export async function getFileIconDataUrl(targetPath: string): Promise<string | undefined> {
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

/** 部分默认程序是 UWP（注册表无 exe）时的常见补充项（如 Win11 记事本） */
export function getCuratedOpeners(ext: string): Array<{ exePath: string; appName: string }> {
  const list: Array<{ exePath: string; appName: string }> = [];
  const winDir = process.env.SystemRoot || "C:\\Windows";
  if ([".txt", ".log", ".ini", ".conf", ".properties"].includes(ext)) {
    const notepad = path.join(winDir, "System32", "notepad.exe");
    if (fs.existsSync(notepad)) list.push({ exePath: notepad, appName: "记事本" });
  }
  return list;
}

function getOpenWithCacheFile(root: string): string {
  return path.join(root, "openwith-cache.json");
}

function loadOpenWithDiskCache(root: string): OpenWithDiskCache {
  try {
    const parsed = JSON.parse(fs.readFileSync(getOpenWithCacheFile(root), "utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as OpenWithDiskCache;
  } catch {
    // 缓存缺失/损坏时回退为空
  }
  return {};
}

function saveOpenWithDiskCache(root: string, cache: OpenWithDiskCache): void {
  try {
    fs.mkdirSync(path.dirname(getOpenWithCacheFile(root)), { recursive: true });
    fs.writeFileSync(getOpenWithCacheFile(root), JSON.stringify(cache), "utf8");
  } catch {
    // 写缓存失败不影响主流程
  }
}

export function loadResolvedCache(root: string): Record<string, ResolvedOpenWithEntry> {
  try {
    const file = path.join(root, "openwith-resolved-cache.json");
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as Record<string, ResolvedOpenWithEntry>;
  } catch {
    // 忽略
  }
  return {};
}

export function saveResolvedCache(
  root: string,
  cache: Record<string, ResolvedOpenWithEntry>
): void {
  try {
    const file = path.join(root, "openwith-resolved-cache.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache), "utf8");
  } catch {
    // 忽略
  }
}

/** 枚举 Windows 注册表中关联指定扩展名的应用程序及图标 */
export async function enumerateWindowsOpeners(
  root: string,
  ext: string
): Promise<SystemOpenerApp[]> {
  if (process.platform !== "win32") return [];
  const cleanExt = String(ext || "").trim().toLowerCase();
  if (!/^\.[a-z0-9]+$/.test(cleanExt)) return [];
  const cached = systemOpenersCache.get(cleanExt);
  if (cached && Date.now() - cached.ts < SYSTEM_OPENERS_TTL_MS) return cached.list;
  const diskEntry = loadOpenWithDiskCache(root)[cleanExt];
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
  foreach($r in @('HKEY_LOCAL_MACHINE','HKEY_CURRENT_USER')){
    $ap = Get-Item -LiteralPath ('Registry::' + $r + '\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + $name) -ErrorAction SilentlyContinue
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
  const disk = loadOpenWithDiskCache(root);
  disk[cleanExt] = { ts: stamp, list };
  saveOpenWithDiskCache(root, disk);
  return list;
}

/** 批量在子进程中提取可执行程序或文件关联图标（PNG dataURL） */
export async function extractExeIcons(pathsToExtract: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (process.platform !== "win32") return result;
  const uniq = [...new Set(pathsToExtract.filter((p) => p && fs.existsSync(p)))];
  if (uniq.length === 0) return result;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", ENCODED_EXTRACT_ICONS_CMD],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 8000,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          MYVIBE_ICON_PATHS_JSON: JSON.stringify(uniq)
        }
      }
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

/** 校验待启动或设默认的外部程序路径已通过文件选择器或系统注册表枚举授权 */
export async function assertAllowedOpenerApp(
  root: string,
  ext: string,
  appPath: string
): Promise<string> {
  const abs = path.resolve(String(appPath || ""));
  if (!abs || !fs.existsSync(abs)) {
    throw new Error(`指定的应用程序不存在：${abs}`);
  }
  const key = abs.toLowerCase();
  const customAllowed = listCustomOpeners(root).some((o) => o.appPath.toLowerCase() === key);
  if (customAllowed) return abs;

  const curatedAllowed = getCuratedOpeners(ext).some((c) => path.resolve(c.exePath).toLowerCase() === key);
  if (curatedAllowed) return abs;

  if (ext) {
    const systemApps = await enumerateWindowsOpeners(root, ext);
    if (systemApps.some((a) => path.resolve(a.exePath).toLowerCase() === key)) {
      return abs;
    }
  }
  throw new Error("未授权的外部程序路径，请通过「选择本地程序」对话框添加");
}
