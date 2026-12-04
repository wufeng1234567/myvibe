/**
 * 多编码 Agent 客户端 3 级本地真实图标解析与缓存器：
 * 1) Tier 1：直接读取已安装的 IDE 扩展 / 全局 NPM 包自带高清图标（PNG/SVG）
 * 2) Tier 2：单次批量探测本机桌面端安装注册表与程序目录，提取真实 `.exe` 原生应用图标（自动跳过卸载器图标）
 * 3) Tier 3：回退至内置 64×64 品牌矢量 SVG，保证 100% 客户端清晰可辨
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AgentGlobalRuleDetail, AgentGlobalRuleEntry } from "@myvibe/core";
import { getBuiltinAgentIconDataUrl } from "../renderer/src/utils/agentBrandMarks.js";

const execFileAsync = promisify(execFile);

const HIT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_EXTENSION_ICON_BYTES = 512 * 1024;

interface CachedIconRecord {
  status?: "hit" | "miss";
  dataUrl: string;
  sourcePath?: string;
  ts: number;
}

type DiskIconCache = Record<string, CachedIconRecord>;

const memIconCache = new Map<string, CachedIconRecord>();
let diskCacheLoadedRoot = "";
let inflightUninstallPromise: Promise<UninstallItem[]> | null = null;

const EXTENSION_PREFIX_MAP: Record<string, string[]> = {
  "claude-code": ["anthropic.claude-code-"],
  cline: ["saoudrizwan.claude-dev-"],
  "roo-code": ["rooveterinaryinc.roo-cline-"],
  codebuddy: ["tencent-cloud.coding-copilot-", "tencent.codebuddy-"],
  copilot: ["github.copilot-chat-", "github.copilot-"],
  codex: ["openai.chatgpt-", "openai.codex-"],
  "gemini-global": ["google.geminicodeassist-"]
};

interface DesktopAppRule {
  displayRegex: RegExp;
  fallbackExeRelPaths?: string[];
}

const DESKTOP_EXE_RULES: Record<string, DesktopAppRule> = {
  // 严格锚定主应用名称，避免误命中 Antigravity Tools / Antigravity CLI
  "antigravity-plugin": {
    displayRegex: /^Antigravity(\s+\d|$)/i,
    fallbackExeRelPaths: [path.join("antigravity", "Antigravity.exe")]
  },
  "deepseek-harness": {
    displayRegex: /DeepSeek\s*Harness/i
  },
  workbuddy: {
    displayRegex: /^WorkBuddy\b/i
  },
  codebuddy: {
    displayRegex: /^CodeBuddy\b/i
  },
  trae: {
    displayRegex: /^Trae(Work)?\b/i
  },
  qoder: {
    displayRegex: /^Qoder\b/i
  },
  codearts: {
    displayRegex: /CodeArts\s*(Doer|Agent)/i
  },
  cursor: {
    displayRegex: /^Cursor\b/i,
    fallbackExeRelPaths: [path.join("cursor", "Cursor.exe")]
  },
  windsurf: {
    displayRegex: /^Windsurf\b/i,
    fallbackExeRelPaths: [path.join("Windsurf", "Windsurf.exe")]
  }
};

const READ_UNINSTALL_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$keys = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\WOW6432Node\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$items = Get-ItemProperty $keys | Where-Object { $_.DisplayName } | ForEach-Object {
  [pscustomobject]@{
    DisplayName = [string]$_.DisplayName
    DisplayIcon = [string]$_.DisplayIcon
    InstallLocation = [string]$_.InstallLocation
  }
}
ConvertTo-Json -InputObject @($items) -Compress
`;

const ENCODED_UNINSTALL_CMD = Buffer.from(READ_UNINSTALL_PS, "utf16le").toString("base64");

const BATCH_EXTRACT_EXE_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$raw = $env:MYVIBE_AGENT_EXE_JSON
if (-not $raw) { '[]'; exit 0 }
$decoded = ConvertFrom-Json $raw
$paths = if ($decoded -is [System.Array]) { $decoded } else { @($decoded) }
$out = @()
foreach ($p in $paths) {
  try {
    $file = [string]$p
    if (-not $file -or -not (Test-Path -LiteralPath $file)) { continue }
    $ic = [System.Drawing.Icon]::ExtractAssociatedIcon($file)
    if ($ic) {
      $bmp = $ic.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $out += [pscustomobject]@{ exe = $file; iconBase64 = [Convert]::ToBase64String($ms.ToArray()) }
      $ms.Dispose()
      $bmp.Dispose()
      $ic.Dispose()
    }
  } catch {}
}
ConvertTo-Json -InputObject @($out) -Compress
`;

const ENCODED_EXTRACT_EXE_CMD = Buffer.from(BATCH_EXTRACT_EXE_PS, "utf16le").toString("base64");

function getCacheFilePath(root: string): string {
  return path.join(root, "persona-streams", "agent-icons-cache.json");
}

/**
 * 清理被 Windows Shell 通用空白窗口图标污染的 `.exe` 缓存项：
 * 同一 PNG dataUrl 在 >=2 个不同 `.exe` 路径上重复出现时，说明提取到了系统通用占位图标，应剔除以触发重写提取。
 */
export function purgePoisonedGenericIconEntries(cache: Map<string, CachedIconRecord>): boolean {
  const exeUrlSources = new Map<string, Set<string>>();
  for (const rec of cache.values()) {
    if (
      rec.status === "hit" &&
      rec.dataUrl &&
      rec.sourcePath &&
      rec.sourcePath.toLowerCase().endsWith(".exe")
    ) {
      let set = exeUrlSources.get(rec.dataUrl);
      if (!set) {
        set = new Set<string>();
        exeUrlSources.set(rec.dataUrl, set);
      }
      set.add(rec.sourcePath.toLowerCase());
    }
  }
  const poisonedUrls = new Set<string>();
  for (const [url, sources] of exeUrlSources.entries()) {
    if (sources.size >= 2) poisonedUrls.add(url);
  }
  if (poisonedUrls.size === 0) return false;
  let removed = false;
  for (const [id, rec] of cache.entries()) {
    if (
      rec.status === "hit" &&
      rec.sourcePath?.toLowerCase().endsWith(".exe") &&
      poisonedUrls.has(rec.dataUrl)
    ) {
      cache.delete(id);
      removed = true;
    }
  }
  return removed;
}

function loadDiskCache(root: string): void {
  if (diskCacheLoadedRoot === root && memIconCache.size > 0) return;
  diskCacheLoadedRoot = root;
  const fp = getCacheFilePath(root);
  try {
    if (!fs.existsSync(fp)) return;
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [id, rec] of Object.entries(parsed as DiskIconCache)) {
      if (!rec || typeof rec.ts !== "number") continue;
      if (rec.status === "miss") {
        if (now - rec.ts < MISS_TTL_MS) {
          memIconCache.set(id, rec);
        }
        continue;
      }
      if (
        typeof rec.dataUrl === "string" &&
        rec.dataUrl.startsWith("data:image/") &&
        now - rec.ts < HIT_TTL_MS &&
        (!rec.sourcePath || fs.existsSync(rec.sourcePath))
      ) {
        memIconCache.set(id, { ...rec, status: "hit" });
      }
    }
    if (purgePoisonedGenericIconEntries(memIconCache)) {
      persistDiskCache(root);
    }
  } catch {
    // 缓存文件损坏时静默回退实时探测
  }
}

function persistDiskCache(root: string): void {
  try {
    const out: DiskIconCache = {};
    for (const [id, rec] of memIconCache.entries()) {
      out[id] = rec;
    }
    const fp = getCacheFilePath(root);
    const nextJson = JSON.stringify(out);
    if (fs.existsSync(fp) && fs.readFileSync(fp, "utf8") === nextJson) {
      return;
    }
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, nextJson, "utf8");
  } catch {
    // 写缓存失败不影响图标返回
  }
}

function fileToImageDataUrl(filePath: string): string | undefined {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_EXTENSION_ICON_BYTES) return undefined;
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap: Record<string, string> = {
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".ico": "image/x-icon"
    };
    const mime = mimeMap[ext];
    if (!mime) return undefined;
    const bytes = fs.readFileSync(filePath);
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return undefined;
  }
}

function getExtensionRoots(home: string): string[] {
  return [
    path.join(home, ".vscode", "extensions"),
    path.join(home, ".cursor", "extensions"),
    path.join(home, ".trae-cn", "extensions"),
    path.join(home, ".trae", "extensions"),
    path.join(home, ".qoder-cn", "extensions"),
    path.join(home, ".qoder", "extensions"),
    path.join(home, ".windsurf", "extensions"),
    path.join(home, ".gemini", "antigravity", "extensions")
  ];
}

function getGlobalNodeModulesRoots(home: string): string[] {
  const candidates = [
    process.env.NVM_SYMLINK ? path.join(process.env.NVM_SYMLINK, "node_modules") : "",
    "C:\\Program Files\\nodejs\\node_modules",
    path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "npm", "node_modules"),
    "/usr/local/lib/node_modules",
    "/opt/homebrew/lib/node_modules"
  ];
  return candidates.filter((p) => Boolean(p) && fs.existsSync(p));
}

function findExtensionArtwork(agentId: string, home: string): { dataUrl: string; sourcePath: string } | null {
  const prefixes = EXTENSION_PREFIX_MAP[agentId];
  if (prefixes && prefixes.length > 0) {
    const lowerPrefixes = prefixes.map((p) => p.toLowerCase());
    for (const rootDir of getExtensionRoots(home)) {
      if (!fs.existsSync(rootDir)) continue;
      let dirs: fs.Dirent[] = [];
      try {
        dirs = fs.readdirSync(rootDir, { withFileTypes: true });
      } catch {
        continue;
      }
      const matched = dirs
        .filter((d) => d.isDirectory() && lowerPrefixes.some((p) => d.name.toLowerCase().startsWith(p)))
        .map((d) => d.name)
        .sort()
        .reverse();

      for (const dirName of matched) {
        const extDir = path.resolve(rootDir, dirName);
        const pkgPath = path.join(extDir, "package.json");
        if (!fs.existsSync(pkgPath)) continue;
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { icon?: unknown };
          if (typeof pkg.icon !== "string" || !pkg.icon.trim()) continue;
          const iconPath = path.resolve(extDir, pkg.icon.trim());
          // 严格校验扩展图标路径必须落在插件目录内部
          if (!iconPath.startsWith(`${extDir}${path.sep}`)) continue;
          const dataUrl = fileToImageDataUrl(iconPath);
          if (dataUrl) return { dataUrl, sourcePath: iconPath };
        } catch {
          // 忽略单个损坏 package.json
        }
      }
    }
  }

  // 全局 npm 包内置图标补充（例如 CodeBuddy Code CLI）
  if (agentId === "codebuddy") {
    for (const nmRoot of getGlobalNodeModulesRoots(home)) {
      const candidate = path.join(nmRoot, "@tencent-ai", "codebuddy-code", "vendor", "assets", "icon.png");
      const dataUrl = fileToImageDataUrl(candidate);
      if (dataUrl) return { dataUrl, sourcePath: candidate };
    }
  }

  return null;
}

interface UninstallItem {
  DisplayName?: string;
  DisplayIcon?: string;
  InstallLocation?: string;
}

async function queryWindowsUninstallEntries(): Promise<UninstallItem[]> {
  if (process.platform !== "win32") return [];
  if (inflightUninstallPromise) return inflightUninstallPromise;
  inflightUninstallPromise = (async () => {
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", ENCODED_UNINSTALL_CMD],
        { encoding: "utf8", windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }
      );
      const raw = String(stdout || "").trim();
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as UninstallItem[]) : [parsed as UninstallItem];
    } catch {
      return [];
    } finally {
      inflightUninstallPromise = null;
    }
  })();
  return inflightUninstallPromise;
}

function cleanRegistryPath(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^"+|"+$/g, "")
    .replace(/,-?\d+$/, "")
    .trim();
}

function findPrimaryExeInDir(dirPath: string): string | undefined {
  if (!dirPath || !fs.existsSync(dirPath)) return undefined;
  try {
    const files = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((f) => f.isFile() && f.name.toLowerCase().endsWith(".exe"))
      .map((f) => f.name)
      .filter((name) => !/(unins|uninstall|repair|elevate|updater|crash|helper)/i.test(name));
    if (files.length === 0) return undefined;
    const dirBase = path.basename(dirPath).toLowerCase().replace(/[^a-z0-9]/g, "");
    const best = files.find((f) => {
      const fBase = path.basename(f, ".exe").toLowerCase().replace(/[^a-z0-9]/g, "");
      return dirBase && fBase && (fBase.includes(dirBase) || dirBase.includes(fBase));
    });
    return path.join(dirPath, best || files[0]);
  } catch {
    return undefined;
  }
}

function resolveDesktopExePath(
  agentId: string,
  uninstallItems: UninstallItem[],
  localAppData: string
): string | undefined {
  const rule = DESKTOP_EXE_RULES[agentId];
  if (!rule) return undefined;

  for (const item of uninstallItems) {
    const name = String(item.DisplayName || "").trim();
    if (!name || !rule.displayRegex.test(name)) continue;

    const cleanIcon = cleanRegistryPath(item.DisplayIcon);
    const cleanLoc = cleanRegistryPath(item.InstallLocation);

    // 若注册表指向的是真实 .exe 且非卸载/修复程序，直接返回
    if (
      cleanIcon &&
      cleanIcon.toLowerCase().endsWith(".exe") &&
      !/(unins|uninstall|setup|repair|updater)/i.test(cleanIcon) &&
      fs.existsSync(cleanIcon)
    ) {
      return cleanIcon;
    }

    // 若 DisplayIcon 指向 uninstallerIcon.ico（如 Qoder CN），改扫同级目录或 InstallLocation 找主 exe
    const candidateDirs = [cleanLoc, cleanIcon ? path.dirname(cleanIcon) : ""].filter(Boolean);
    for (const dir of candidateDirs) {
      const mainExe = findPrimaryExeInDir(dir);
      if (mainExe) return mainExe;
    }
  }

  for (const rel of rule.fallbackExeRelPaths || []) {
    const full = path.join(localAppData, "Programs", rel);
    if (fs.existsSync(full)) return full;
  }

  return undefined;
}

async function batchExtractExeIconsFallback(exePaths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (process.platform !== "win32" || exePaths.length === 0) return out;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", ENCODED_EXTRACT_EXE_CMD],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, MYVIBE_AGENT_EXE_JSON: JSON.stringify(exePaths) }
      }
    );
    const raw = String(stdout || "").trim();
    if (!raw) return out;
    const parsed = JSON.parse(raw) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of arr) {
      const rec = row as { exe?: unknown; iconBase64?: unknown };
      if (typeof rec.exe === "string" && typeof rec.iconBase64 === "string" && rec.iconBase64) {
        out.set(rec.exe.toLowerCase(), `data:image/png;base64,${rec.iconBase64}`);
      }
    }
  } catch {
    // 忽略单个提取失败，调用方会自动回退 SVG 品牌标识
  }
  return out;
}

export interface AgentIconEnrichOptions {
  forceRefresh?: boolean;
  getNativeExeIcon?: (exePath: string) => Promise<string | undefined>;
}

/**
 * 为本机 Agent 清单注入 3 级本地真实图标（扩展图片 -> 原生 exe 图标 -> 品牌 SVG），带磁盘缓存加速。
 */
export async function enrichAgentEntriesWithIcons(
  root: string,
  entries: AgentGlobalRuleEntry[],
  opts: AgentIconEnrichOptions = {}
): Promise<AgentGlobalRuleEntry[]> {
  if (opts.forceRefresh) {
    memIconCache.clear();
  } else {
    loadDiskCache(root);
  }

  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const now = Date.now();
  let cacheDirty = false;

  const missingForExe: AgentGlobalRuleEntry[] = [];
  for (const entry of entries) {
    const cached = memIconCache.get(entry.id);
    if (cached) continue;

    // Tier 1：扩展或全局 npm 包自带高分图标
    const extArt = findExtensionArtwork(entry.id, home);
    if (extArt) {
      memIconCache.set(entry.id, {
        status: "hit",
        dataUrl: extArt.dataUrl,
        sourcePath: extArt.sourcePath,
        ts: now
      });
      cacheDirty = true;
      continue;
    }

    if (DESKTOP_EXE_RULES[entry.id]) {
      missingForExe.push(entry);
    } else {
      // 记录纯 CLI/无本地图标客户端的负向缓存，避免后续每次重扫扩展目录
      memIconCache.set(entry.id, { status: "miss", dataUrl: "", ts: now });
      cacheDirty = true;
    }
  }

  // Tier 2：仅当存在未命中缓存的桌面客户端时才发起一次注册表扫描与 exe 图标提取
  if (missingForExe.length > 0 && process.platform === "win32") {
    const uninstallItems = await queryWindowsUninstallEntries();
    const resolvedExes = new Map<string, string>();
    for (const entry of missingForExe) {
      const exePath = resolveDesktopExePath(entry.id, uninstallItems, localAppData);
      if (exePath) {
        resolvedExes.set(entry.id, exePath);
      }
    }

    // 优先通过 PowerShell ExtractAssociatedIcon 批量直取 PE 资源图标，避免 app.getFileIcon 并发时回退系统空白窗口图标
    const uniqueExes = Array.from(new Set(resolvedExes.values()));
    const extracted = await batchExtractExeIconsFallback(uniqueExes);
    const unresolved: Array<{ agentId: string; exePath: string }> = [];

    for (const [agentId, exePath] of resolvedExes.entries()) {
      const dataUrl = extracted.get(exePath.toLowerCase());
      if (dataUrl) {
        memIconCache.set(agentId, { status: "hit", dataUrl, sourcePath: exePath, ts: now });
        cacheDirty = true;
      } else {
        unresolved.push({ agentId, exePath });
      }
    }

    if (unresolved.length > 0 && opts.getNativeExeIcon) {
      for (const { agentId, exePath } of unresolved) {
        const dataUrl = await opts.getNativeExeIcon(exePath).catch(() => undefined);
        if (dataUrl) {
          memIconCache.set(agentId, { status: "hit", dataUrl, sourcePath: exePath, ts: now });
          cacheDirty = true;
        }
      }
    }

    if (purgePoisonedGenericIconEntries(memIconCache)) {
      cacheDirty = true;
    }

    // 为未安装或未提取到原生图标的桌面规则写入负向缓存，杜绝每次进入重复唤起 powershell 扫注册表
    for (const entry of missingForExe) {
      if (!memIconCache.has(entry.id)) {
        memIconCache.set(entry.id, { status: "miss", dataUrl: "", ts: now });
        cacheDirty = true;
      }
    }
  }

  if (cacheDirty) {
    persistDiskCache(root);
  }

  // Tier 3：未提取到原生图标的客户端（纯 CLI / 未安装 / 自动发现）使用精细品牌 SVG 兜底
  return entries.map((entry) => {
    const rec = memIconCache.get(entry.id);
    const iconDataUrl =
      rec && rec.status !== "miss" && rec.dataUrl
        ? rec.dataUrl
        : getBuiltinAgentIconDataUrl(entry.id, entry.name);
    return { ...entry, iconDataUrl };
  });
}

/**
 * 为单条客户端详情补充图标字段。
 */
export async function enrichAgentDetailWithIcon(
  root: string,
  detail: AgentGlobalRuleDetail,
  opts: AgentIconEnrichOptions = {}
): Promise<AgentGlobalRuleDetail> {
  const [enriched] = await enrichAgentEntriesWithIcons(root, [detail.entry], opts);
  return {
    ...detail,
    entry: enriched || detail.entry
  };
}
