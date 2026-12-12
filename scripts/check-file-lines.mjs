/**
 * 零依赖源码文件行数护栏脚本（600 行预警 / 800 行硬拦截）：
 * - 默认扫描 `packages/core/src`、`apps/mcp/src`、`apps/desktop/src` 下所有源码文件
 * - 支持 `--staged` 仅检查 Git 暂存区、支持显式传入文件列表，并导出纯函数供 pre-commit 复用
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const WARN_LINES = 600;
export const MAX_LINES = 800;

export const SOURCE_ROOTS = ["packages/core/src", "apps/mcp/src", "apps/desktop/src"];
export const TRACKED_EXTS = new Set([".ts", ".tsx", ".vue", ".css", ".mjs", ".cjs", ".js"]);
export const IGNORE_DIR_NAMES = new Set(["node_modules", "dist", "dist-test", "out", ".git"]);
export const IGNORE_FILE_RE = /\.(?:d\.ts|min\.\w+)$/i;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(HERE, "..");

/** 统计文本行数（对齐编辑器与 wc -l 语义，末尾单个换行不额外多算一行） */
export function countTextLines(content) {
  if (!content) return 0;
  const normalized = content.replace(/\r\n/g, "\n");
  const trimmed = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  return trimmed.length === 0 ? 0 : trimmed.split("\n").length;
}

/** 判断仓库相对路径是否属于受控源码文件 */
export function isTrackedSourcePath(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!SOURCE_ROOTS.some((root) => norm.startsWith(`${root}/`))) return false;
  const segments = norm.split("/");
  if (segments.some((seg) => IGNORE_DIR_NAMES.has(seg))) return false;
  if (IGNORE_FILE_RE.test(norm)) return false;
  return TRACKED_EXTS.has(path.posix.extname(norm).toLowerCase());
}

/** 递归收集全仓受控源码文件的 POSIX 相对路径 */
export function collectSourceFiles(repoRoot = DEFAULT_REPO_ROOT) {
  const results = [];

  function walk(absDir, relDir) {
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORE_DIR_NAMES.has(entry.name)) continue;
        walk(path.join(absDir, entry.name), `${relDir}/${entry.name}`);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = `${relDir}/${entry.name}`;
      if (isTrackedSourcePath(rel)) results.push(rel);
    }
  }

  for (const root of SOURCE_ROOTS) {
    const absRoot = path.join(repoRoot, root);
    if (fs.existsSync(absRoot)) walk(absRoot, root);
  }

  return results.sort();
}

/** 对给定文件列表执行行数检测并输出分级统计结果 */
export function evaluateFiles(repoRoot, filePaths, opts = {}) {
  const warnLines = Number.isFinite(opts.warnLines) ? opts.warnLines : WARN_LINES;
  const maxLines = Number.isFinite(opts.maxLines) ? opts.maxLines : MAX_LINES;

  const warnings = [];
  const violations = [];
  let checkedCount = 0;
  let maxObserved = 0;

  for (const rawPath of filePaths) {
    const abs = path.isAbsolute(rawPath) ? rawPath : path.resolve(repoRoot, rawPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;

    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 1024).includes(0)) continue;

    const lines = countTextLines(buf.toString("utf8"));
    checkedCount += 1;
    if (lines > maxObserved) maxObserved = lines;

    const relFromRoot = path.relative(repoRoot, abs).replace(/\\/g, "/");
    const displayPath =
      relFromRoot && !relFromRoot.startsWith("..") ? relFromRoot : abs.replace(/\\/g, "/");

    if (lines > maxLines) {
      violations.push({ path: displayPath, lines });
    } else if (lines > warnLines) {
      warnings.push({ path: displayPath, lines });
    }
  }

  warnings.sort((a, b) => b.lines - a.lines);
  violations.sort((a, b) => b.lines - a.lines);

  return { checkedCount, maxObserved, warnLines, maxLines, warnings, violations };
}

function getStagedTrackedFiles(repoRoot) {
  const out = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter(isTrackedSourcePath);
}

function parseCliArgs(argv) {
  let staged = false;
  let warnLines = WARN_LINES;
  let maxLines = MAX_LINES;
  const explicitFiles = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--staged") {
      staged = true;
    } else if (arg === "--max" && argv[i + 1]) {
      maxLines = Number(argv[++i]);
    } else if (arg.startsWith("--max=")) {
      maxLines = Number(arg.slice(6));
    } else if (arg === "--warn" && argv[i + 1]) {
      warnLines = Number(argv[++i]);
    } else if (arg.startsWith("--warn=")) {
      warnLines = Number(arg.slice(7));
    } else if (!arg.startsWith("-")) {
      explicitFiles.push(arg);
    }
  }

  return { staged, warnLines, maxLines, explicitFiles };
}

function runCli() {
  const repoRoot = DEFAULT_REPO_ROOT;
  const { staged, warnLines, maxLines, explicitFiles } = parseCliArgs(process.argv.slice(2));

  let targetFiles;
  if (staged) {
    targetFiles = getStagedTrackedFiles(repoRoot);
  } else if (explicitFiles.length > 0) {
    targetFiles = explicitFiles;
  } else {
    targetFiles = collectSourceFiles(repoRoot);
  }

  const report = evaluateFiles(repoRoot, targetFiles, { warnLines, maxLines });

  if (report.warnings.length > 0) {
    console.warn(`\n[check:lines 预警] 以下源码文件超过 ${report.warnLines} 行预警线（建议尽早拆分模块）：`);
    for (const item of report.warnings) {
      console.warn(`  - ${String(item.lines).padStart(4)} 行  ${item.path}`);
    }
  }

  if (report.violations.length > 0) {
    console.error(
      `\n[check:lines 拦截] 以下源码文件超过 ${report.maxLines} 行硬上限（请拆分子组件 / Composable / 工具模块）：`
    );
    for (const item of report.violations) {
      console.error(`  - ${String(item.lines).padStart(4)} 行  ${item.path}`);
    }
    console.error("");
    process.exit(1);
  }

  console.log(
    `[check:lines] 通过：共检查 ${report.checkedCount} 个源码文件（最长 ${report.maxObserved} 行 / 预警 ${report.warnLines} 行 / 上限 ${report.maxLines} 行）。`
  );
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli();
}
