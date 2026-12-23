/**
 * 模块一（代码轮子与四层笔记）共享仓库基础设施：
 * 收敛双段式纯 ASCII ID 校验、防路径穿越检查、目录扫描、模糊名称解析与 Git 自动提交。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const CORE_VERSION = "0.1.7";
export const ASSET_ID_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

export const LOCAL_MACHINE_IGNORED_FILES = [
  "ai-gateway.json",
  "dsh-delegate.json",
  "dsh-jobs/",
  "desktop-launcher.log",
  "desktop-ui-state.json",
  "openers.json",
  "openwith-cache.json",
  "openwith-resolved-cache.json",
  "vault-folders.json",
  "persona-config.json",
  "brick-origins.json",
  "persona-inbox.jsonl",
  "persona-runtime.json",
  "persona-last-trace.json",
  "persona-streams/",
  "persona.lock",
  "practice/progress.json",
  "practice/submissions.json",
  "practice/settings.json",
  "interview/progress.json",
  "interview/sessions.json",
  "interview/settings.json",
  "quiz/progress.json",
  "quiz/settings.json",
  "quiz/session-*.json"
] as const;

const DEFAULT_DATA_GITIGNORE_ENTRIES = [
  "blobs/",
  "*.sqlite",
  "*.sqlite-wal",
  "*.sqlite-shm",
  ".env",
  ".env.*",
  "Thumbs.db",
  "desktop.ini",
  ".DS_Store",
  "*.tmp",
  "*.swp",
  "*.bak",
  ".vscode/",
  ".idea/",
  ...LOCAL_MACHINE_IGNORED_FILES
];

/** 幂等确保数据仓 `.gitignore` 忽略本机网关密钥与本地打开器/目录缓存，防止误推送 */
export function ensureDataRepoGitignore(root: string): void {
  const absRoot = path.resolve(root);
  fs.mkdirSync(absRoot, { recursive: true });
  const gitignorePath = path.join(absRoot, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(gitignorePath, `${DEFAULT_DATA_GITIGNORE_ENTRIES.join("\n")}\n`, "utf8");
    return;
  }
  const existingRaw = fs.readFileSync(gitignorePath, "utf8");
  const lines = existingRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const existingSet = new Set(lines);
  const missing = LOCAL_MACHINE_IGNORED_FILES.filter((entry) => !existingSet.has(entry));
  if (missing.length > 0) {
    const prefix = existingRaw.endsWith("\n") || !existingRaw ? "" : "\n";
    fs.appendFileSync(gitignorePath, `${prefix}${missing.join("\n")}\n`, "utf8");
  }
}

/** 校验两段式纯小写 ASCII 资产 ID，确保磁盘目录名跨平台安全 */
export function validateTwoSegmentId(
  id: string,
  kindLabel: string,
  example = "utils/helper"
): { id: string; first: string; second: string } {
  if (typeof id !== "string" || !ASSET_ID_RE.test(id)) {
    throw new Error(
      `Invalid ${kindLabel} id "${String(id)}". Expected lowercase "<group>/<name>" using [a-z0-9-] (e.g. "${example}").`
    );
  }
  const [first, second] = id.split("/");
  return { id, first, second };
}

/** 解析并校验目标目录严格位于 sectionRoot 内部，防止路径逃逸 */
export function resolveContainedDir(
  sectionRoot: string,
  id: string,
  kindLabel: string,
  example?: string
): { dir: string; first: string; second: string } {
  const { first, second } = validateTwoSegmentId(id, kindLabel, example);
  const absRoot = path.resolve(sectionRoot);
  const dir = path.resolve(absRoot, first, second);
  if (!dir.startsWith(absRoot + path.sep)) {
    throw new Error(`Resolved ${kindLabel} path escapes root directory: ${id}`);
  }
  return { dir, first, second };
}

const WIN_ILLEGAL_SEGMENT_CHARS_RE = /[<>:"|?*\x00-\x1f]/;
const WIN_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function validateRelativeFilePath(filePath: string): string {
  if (typeof filePath !== "string") {
    throw new Error("File path must be a string.");
  }
  const normalized = filePath.replace(/\\/g, "/").trim();
  if (!normalized) {
    throw new Error("File path cannot be empty.");
  }
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.includes("\0")) {
    throw new Error(`Invalid relative file path "${filePath}": must be relative without drive letters.`);
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`Invalid relative file path "${filePath}": disallowed segment "${seg}".`);
    }
    if (WIN_ILLEGAL_SEGMENT_CHARS_RE.test(seg) || /[ .]$/.test(seg)) {
      throw new Error(
        `Invalid relative file path "${filePath}": disallowed Windows characters or trailing dot/space in "${seg}".`
      );
    }
    const stem = seg.split(".")[0] || "";
    if (WIN_RESERVED_DEVICE_RE.test(stem)) {
      throw new Error(
        `Invalid relative file path "${filePath}": reserved Windows device name "${seg}".`
      );
    }
  }
  return segments.join("/");
}

export function readJsonIfExists<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function scanTwoLevelMeta<T extends { id: string }>(sectionRoot: string, metaFileName: string): T[] {
  if (!fs.existsSync(sectionRoot)) return [];

  const results: T[] = [];
  for (const groupEntry of fs.readdirSync(sectionRoot, { withFileTypes: true })) {
    if (!groupEntry.isDirectory() || groupEntry.name.startsWith(".")) continue;
    const groupDir = path.join(sectionRoot, groupEntry.name);
    for (const itemEntry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!itemEntry.isDirectory() || itemEntry.name.startsWith(".")) continue;
      const metaPath = path.join(groupDir, itemEntry.name, metaFileName);
      const meta = readJsonIfExists<T>(metaPath);
      if (meta) results.push(meta);
    }
  }
  results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return results;
}

export function collectFilesRecursive(
  baseDir: string,
  currentDir = baseDir,
  out: Array<{ path: string; content: string }> = []
): Array<{ path: string; content: string }> {
  if (!fs.existsSync(currentDir)) return out;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(baseDir, fullPath, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      try {
        out.push({ path: rel, content: fs.readFileSync(fullPath, "utf8") });
      } catch {
        // Ignore unreadable files
      }
    }
  }
  return out;
}

/** 统一将本地 ID、中文标题或别名解析为唯一规范 ID；多匹配或缺失时明确报错 */
export function resolveAssetByQuery<T extends { id: string; title?: string; aliases?: string[] }>(
  items: T[],
  idOrName: string,
  opts: {
    emptyErr: string;
    notStringErr: string;
    multiErrPrefix: string;
    notFoundPrefix: string;
    kindEn: string;
    getSlug: (item: T) => string;
    getFuzzyExtras?: (item: T) => string[];
  }
): string {
  if (typeof idOrName !== "string") {
    throw new Error(opts.notStringErr);
  }
  const trimmed = idOrName.trim();
  if (!trimmed) {
    throw new Error(opts.emptyErr);
  }
  if (
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.includes(":") ||
    trimmed.startsWith("/") ||
    trimmed.includes("\0")
  ) {
    throw new Error(`Invalid ${opts.kindEn} id "${trimmed}": path traversal or disallowed characters.`);
  }

  if (ASSET_ID_RE.test(trimmed)) {
    return trimmed;
  }

  const targetLower = trimmed.toLowerCase();
  const exactMatches = items.filter((item) => {
    const title = String(item.title || "").toLowerCase();
    const slug = String(opts.getSlug(item) || "").toLowerCase();
    const aliases = (Array.isArray(item.aliases) ? item.aliases : []).map((a) => String(a).toLowerCase());
    return title === targetLower || slug === targetLower || aliases.includes(targetLower);
  });

  if (exactMatches.length === 1) return exactMatches[0].id;
  if (exactMatches.length > 1) {
    const list = exactMatches.map((item) => `${item.title || opts.getSlug(item)} (${item.id})`).join("、");
    throw new Error(`${opts.multiErrPrefix}: ${list}`);
  }

  const fuzzyMatches = items.filter((item) => {
    const title = String(item.title || "").toLowerCase();
    const aliases = (Array.isArray(item.aliases) ? item.aliases : []).map((a) => String(a).toLowerCase());
    const extras = opts.getFuzzyExtras ? opts.getFuzzyExtras(item).map((e) => String(e).toLowerCase()) : [];
    return (
      title.includes(targetLower) ||
      aliases.some((a) => a.includes(targetLower)) ||
      extras.some((e) => e.includes(targetLower))
    );
  });

  if (fuzzyMatches.length === 1) return fuzzyMatches[0].id;
  if (fuzzyMatches.length > 1) {
    const list = fuzzyMatches.map((item) => `${item.title || opts.getSlug(item)} (${item.id})`).join("、");
    throw new Error(`${opts.multiErrPrefix}: ${list}`);
  }

  throw new Error(`${opts.notFoundPrefix} "${trimmed}"`);
}

export function escapeTableCell(value: unknown): string {
  return String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

export function normalizeStringArray(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const val = String(item ?? "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function tryAutoCommit(root: string, message: string): { gitCommitted: boolean; gitNote: string } {
  const gitDir = path.join(root, ".git");
  if (!fs.existsSync(gitDir)) {
    return { gitCommitted: false, gitNote: "git not initialized in data repo" };
  }
  ensureDataRepoGitignore(root);
  if (process.env.MYVIBE_AUTO_COMMIT === "false" || process.env.BRICKS_AUTO_COMMIT === "false") {
    return { gitCommitted: false, gitNote: "auto-commit disabled" };
  }
  try {
    // 严格限定仅暂存知识资产、目录清单与白盒画像文档，禁止 git add -A 把密钥或本机私密状态带进提交历史
    const candidateTargets = ["bricks", "BRICKS_CATALOG.md", "notes", "NOTES_CATALOG.md", "persona"];
    const targets = candidateTargets.filter((rel) => {
      if (fs.existsSync(path.join(root, rel))) return true;
      const tracked = execFileSync("git", ["ls-files", "--", rel], {
        cwd: root,
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      return Boolean(tracked.trim());
    });
    if (targets.length === 0) {
      return { gitCommitted: false, gitNote: "no knowledge asset paths to stage" };
    }
    execFileSync("git", ["add", "-A", "--", ...targets], {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    const status = execFileSync("git", ["status", "--porcelain", "--", ...targets], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    if (!status.trim()) {
      return { gitCommitted: false, gitNote: "no git changes to commit" };
    }
    execFileSync("git", ["commit", "-m", message, "--", ...targets], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    return { gitCommitted: true, gitNote: `committed: ${message}` };
  } catch (err) {
    const detail = err instanceof Error ? err.message : "unknown git error";
    return { gitCommitted: false, gitNote: `git commit skipped: ${detail}` };
  }
}
