/**
 * 推送前质量与外发红灯门禁（pre-push）：
 * 在代码真正推向远端仓库前，自动执行全量 `typecheck`、`test`（含 75 夹具回归）与数据仓外发红灯安检。
 * 如遇极端紧急情况可通过 `MYVIBE_SKIP_PREPUSH=1` 临时跳过。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.env.MYVIBE_SKIP_PREPUSH === "1") {
  console.log("[MyVibe pre-push] 已通过 MYVIBE_SKIP_PREPUSH=1 跳过推送前检查。");
  process.exit(0);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function runStep(label, args) {
  console.log(`[MyVibe pre-push] 正在执行 ${label}...`);
  const res = spawnSync(pnpmCmd, args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (res.status !== 0) {
    console.error(`\n[MyVibe pre-push 拦截] ${label} 未通过，已中止推送。\n`);
    process.exit(res.status || 1);
  }
}

runStep("源码行数上限检查 (pnpm check:lines)", ["check:lines"]);
runStep("全量类型检查 (pnpm typecheck)", ["typecheck"]);
runStep("核心与 75 夹具回归单测 (pnpm test)", ["test"]);

// 若本地已编译 @myvibe/core 且存在数据目录，顺带执行一次模块一外发红灯安检
const coreDist = path.join(REPO_ROOT, "packages", "core", "dist", "index.js");
const dataRoot = process.env.MYVIBE_HOME || path.resolve(REPO_ROOT, "..", "myvibe-data");
if (fs.existsSync(coreDist) && fs.existsSync(dataRoot)) {
  const coreMod = await import(pathToFileURL(coreDist).href);
  if (typeof coreMod.checkOutboundRedLight === "function") {
    const audit = coreMod.checkOutboundRedLight(dataRoot, { includeVaultCompanionNotes: false });
    if (!audit.passed) {
      console.error(`\n[MyVibe pre-push 红灯告警] 数据仓检测到 ${audit.alerts.length} 项疑似未脱敏凭据！`);
      process.exit(1);
    }
  }
}
