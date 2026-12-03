/**
 * 本地零依赖 Git Hooks 自动挂载脚本（随 `pnpm install` prepare 生命周期幂等执行）：
 * 将仓库级 `core.hooksPath` 指向 `scripts/git-hooks` 并补齐可执行权限。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const GIT_DIR = path.join(REPO_ROOT, ".git");
const HOOKS_DIR = path.join(REPO_ROOT, "scripts", "git-hooks");

if (fs.existsSync(GIT_DIR) && fs.existsSync(HOOKS_DIR)) {
  try {
    for (const name of ["pre-commit", "commit-msg", "pre-push"]) {
      const p = path.join(HOOKS_DIR, name);
      if (fs.existsSync(p)) {
        // 确保为纯 LF 换行并赋予 755 权限
        const lf = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
        fs.writeFileSync(p, lf, "utf8");
        fs.chmodSync(p, 0o755);
      }
    }
    execFileSync("git", ["config", "--local", "core.hooksPath", "scripts/git-hooks"], {
      cwd: REPO_ROOT,
      stdio: "ignore"
    });
  } catch {
    // CI 只读或无 git 二进制环境静默跳过
  }
}
