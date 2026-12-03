/**
 * 提交日志格式守卫（目标 < 80ms）：
 * 强制遵循 Conventional Commits（`type(scope): 摘要`），拒绝 `update` / `fix bug` / `wip` 等无意义日志，
 * 保障 `git log` / `git bisect` / `git revert` 清晰可追溯。
 */
import fs from "node:fs";

const msgFile = process.argv[2];
if (!msgFile || !fs.existsSync(msgFile)) {
  process.exit(0);
}

const raw = fs.readFileSync(msgFile, "utf8");
const lines = raw
  .split(/\r?\n/)
  .filter((line) => !line.startsWith("#"))
  .map((line) => line.trimEnd());

const header = (lines[0] || "").trim();

const CONVENTIONAL_RE =
  /^(?:Merge\b|Revert\b|(?:feat|fix|refactor|style|docs|test|chore|perf|build|ci)(?:\([a-zA-Z0-9_./-]+\))?!?: \S.{2,})/;

const VAGUE_SUMMARY_RE =
  /^(?:feat|fix|refactor|style|docs|test|chore|perf|build|ci)(?:\([^)]+\))?!?: (?:update|fix|fix bug|bugfix|wip|temp|test|修改|更新|杂项|临时)\s*$/i;

if (!CONVENTIONAL_RE.test(header) || VAGUE_SUMMARY_RE.test(header)) {
  console.error("\n[MyVibe commit-msg 拦截] 提交标题不符合可追溯 Conventional Commits 规范：");
  console.error(`  当前标题: "${header}"`);
  console.error("  期望格式: <type>(<scope>): <清晰具体的摘要>（例如: fix(vault): 修复吸顶目录头间距）");
  console.error("  允许 type: feat | fix | refactor | style | docs | test | chore | perf | build | ci\n");
  process.exit(1);
}
