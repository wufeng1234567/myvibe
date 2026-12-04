/**
 * 从本机代码仓受控列举并提取代码轮子源码文件：
 * 跳过构建产物、依赖目录与二进制文件，并在批量读取时自动折叠共同深层前缀目录，
 * 让提取入库的文件路径保持干净解耦的相对路径。
 */
import fs from "node:fs";
import path from "node:path";
import { assertAllowedLocalProjectDir } from "../persona/localRepoGuard.js";
import type { BrickFileEntry, RepoCandidateFileEntry } from "../schemas/index.js";
import { validateRelativeFilePath } from "./repoCommon.js";

const MAX_WALK_DEPTH = 6;
const MAX_SOURCE_FILE_BYTES = 256 * 1024;
const MAX_CANDIDATE_FILES = 300;
const MAX_EXTRACT_SELECTION = 20;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "out",
  "build",
  ".next",
  ".nuxt",
  ".output",
  "coverage",
  ".turbo",
  ".cache",
  "target",
  ".venv",
  "venv",
  "__pycache__"
]);

const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".ico",
  ".icns",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".node",
  ".sqlite",
  ".sqlite-wal",
  ".sqlite-shm",
  ".db",
  ".vscdb",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".zip",
  ".rar",
  ".7z",
  ".tar",
  ".gz",
  ".zstd",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp3",
  ".mp4",
  ".wav",
  ".avi"
]);

/** 列出指定本地项目目录内的候选源码文件（按后缀与路径过滤，最多返回 300 条） */
export function listRepoSourceFiles(
  root: string,
  repoPath: string,
  query?: string
): RepoCandidateFileEntry[] {
  const absRepo = assertAllowedLocalProjectDir(root, repoPath);
  const qLower = String(query || "").trim().toLowerCase();
  const out: RepoCandidateFileEntry[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > MAX_WALK_DEPTH || out.length >= MAX_CANDIDATE_FILES * 2) return;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    items.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const item of items) {
      if (out.length >= MAX_CANDIDATE_FILES * 2) break;
      if (item.isDirectory()) {
        if (IGNORED_DIRS.has(item.name) || item.name.startsWith(".git")) continue;
        walk(path.join(dir, item.name), depth + 1);
        continue;
      }
      if (!item.isFile()) continue;

      const ext = path.extname(item.name).toLowerCase();
      if (BINARY_EXTS.has(ext)) continue;
      if (item.name === "pnpm-lock.yaml" || item.name === "package-lock.json" || item.name === "yarn.lock") {
        continue;
      }

      const full = path.join(dir, item.name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile() || st.size > MAX_SOURCE_FILE_BYTES) continue;
        const rel = path.relative(absRepo, full).replace(/\\/g, "/");
        if (qLower && !rel.toLowerCase().includes(qLower)) continue;
        out.push({ path: rel, sizeBytes: st.size, ext });
      } catch {
        // 忽略权限受限文件
      }
    }
  };

  walk(absRepo, 0);
  return out
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, MAX_CANDIDATE_FILES);
}

/** 剥离多个相对路径的共同祖先目录前缀，保持提取入库路径精简解耦 */
function stripCommonDirPrefix(relPaths: string[]): string[] {
  if (relPaths.length === 0) return [];
  if (relPaths.length === 1) {
    return [path.posix.basename(relPaths[0])];
  }
  const dirPartsList = relPaths.map((p) => {
    const dir = path.posix.dirname(p);
    return dir === "." ? [] : dir.split("/");
  });
  const minLen = Math.min(...dirPartsList.map((parts) => parts.length));
  let commonLen = 0;
  for (let i = 0; i < minLen; i += 1) {
    const seg = dirPartsList[0][i];
    if (dirPartsList.every((parts) => parts[i] === seg)) {
      commonLen = i + 1;
    } else {
      break;
    }
  }
  if (commonLen === 0) return relPaths;
  return relPaths.map((p) => {
    const segs = p.split("/");
    return segs.slice(commonLen).join("/") || path.posix.basename(p);
  });
}

/** 从指定本地项目目录受控读取选定源码文件内容，用于一键创建代码轮子 */
export function readRepoSourceFiles(
  root: string,
  repoPath: string,
  relPaths: string[]
): BrickFileEntry[] {
  const absRepo = assertAllowedLocalProjectDir(root, repoPath);
  if (!Array.isArray(relPaths) || relPaths.length === 0) {
    throw new Error("请至少勾选 1 个源码文件");
  }
  if (relPaths.length > MAX_EXTRACT_SELECTION) {
    throw new Error(`单次最多提取 ${MAX_EXTRACT_SELECTION} 个源码文件`);
  }

  const normalizedRelPaths = [...new Set(relPaths.map((p) => validateRelativeFilePath(p)))];
  const shortPaths = stripCommonDirPrefix(normalizedRelPaths);

  const out: BrickFileEntry[] = [];
  for (let i = 0; i < normalizedRelPaths.length; i += 1) {
    const rel = normalizedRelPaths[i];
    const resolved = path.resolve(absRepo, rel);
    if (!resolved.startsWith(absRepo + path.sep)) {
      throw new Error(`文件路径越界：${rel}`);
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`源文件不存在：${rel}`);
    }
    const st = fs.statSync(resolved);
    if (!st.isFile()) {
      throw new Error(`目标不是普通文件：${rel}`);
    }
    if (st.size > MAX_SOURCE_FILE_BYTES) {
      throw new Error(`文件超过 256 KB 源码限制，请改用「文件台」纳管：${rel}`);
    }
    const buf = fs.readFileSync(resolved);
    if (buf.includes(0)) {
      throw new Error(`检测到二进制字节，不能作为纯文本轮子提取：${rel}`);
    }
    out.push({
      path: shortPaths[i],
      repoRelPath: rel,
      content: buf.toString("utf8").replace(/\r\n/g, "\n")
    });
  }
  return out;
}
