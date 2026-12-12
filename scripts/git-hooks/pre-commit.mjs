/**
 * 极速提交前守卫（目标 < 300ms）：
 * 1. 拦截误暂存的 `.env`、`.sqlite`、`fixtures/samples/` 及 > 2MB 大二进制文件（防止 `git add -A` 事故）
 * 2. 扫描暂存区文本内容中的高危私钥与 API Token，从源头阻断密钥入库
 * 3. 检查暂存区源码文件行数（600 行预警 / 800 行硬拦截），防止巨石文件回潮
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MAX_LINES, WARN_LINES, countTextLines, isTrackedSourcePath } from "../check-file-lines.mjs";

const MAX_STAGED_FILE_BYTES = 2 * 1024 * 1024;

const SECRET_PATTERNS = [
  { name: "Private Key PEM", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Anthropic Key", re: /\bsk-ant-[a-zA-Z0-9_-]{16,}\b/ },
  { name: "OpenAI Project Key", re: /\bsk-proj-[a-zA-Z0-9_-]{20,}\b/ },
  { name: "GitHub Classic PAT", re: /\bghp_[a-zA-Z0-9]{20,}\b/ },
  { name: "GitHub Fine-Grained PAT", re: /\bgithub_pat_[a-zA-Z0-9_]{24,}\b/ },
  { name: "AWS Access Key", re: /\bAKIA[0-9A-Z]{16}\b/ }
];

const FORBIDDEN_PATH_RE = /(?:^|\/)(?:\.env(?:\.(?!example$)[^/]+)?|.*\.sqlite(?:-wal|-shm)?|fixtures\/samples\/.*)$/i;

function getStagedFiles() {
  const out = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], {
    encoding: "utf8"
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const staged = getStagedFiles();
const violations = [];
const lineWarnings = [];

for (const rel of staged) {
  const normalized = rel.replace(/\\/g, "/");
  if (FORBIDDEN_PATH_RE.test(normalized)) {
    violations.push(`禁止入库的本地敏感/样板路径: ${normalized}`);
    continue;
  }

  const abs = path.join(repoRoot, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;

  const stat = fs.statSync(abs);
  if (stat.size > MAX_STAGED_FILE_BYTES) {
    violations.push(`单文件体积超限 (${(stat.size / 1024 / 1024).toFixed(2)} MB > 2 MB): ${normalized}`);
    continue;
  }

  const buf = fs.readFileSync(abs);
  // 跳过明显二进制文件
  if (buf.subarray(0, 1024).includes(0)) continue;

  const content = buf.toString("utf8");
  for (const rule of SECRET_PATTERNS) {
    if (rule.re.test(content)) {
      violations.push(`疑似明文凭据 [${rule.name}]: ${normalized}`);
    }
  }

  if (isTrackedSourcePath(normalized)) {
    const lines = countTextLines(content);
    if (lines > MAX_LINES) {
      violations.push(`源码行数超限 (${lines} 行 > ${MAX_LINES} 行上限，请先拆分子模块): ${normalized}`);
    } else if (lines > WARN_LINES) {
      lineWarnings.push({ path: normalized, lines });
    }
  }
}

if (lineWarnings.length > 0) {
  lineWarnings.sort((a, b) => b.lines - a.lines);
  console.warn(
    `\n[MyVibe pre-commit 提醒] 以下暂存源码超过 ${WARN_LINES} 行预警线（上限 ${MAX_LINES} 行），建议尽早拆分子模块：`
  );
  for (const item of lineWarnings) {
    console.warn(`  - ${String(item.lines).padStart(4)} 行  ${item.path}`);
  }
}

if (violations.length > 0) {
  console.error("\n[MyVibe pre-commit 拦截] 检测到违规暂存项：");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  console.error("请移除敏感内容或取消暂存对应文件后再提交。\n");
  process.exit(1);
}
