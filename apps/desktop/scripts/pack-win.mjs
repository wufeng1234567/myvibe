/**
 * Windows 安装包打包脚本（pnpm workspace 安全版）：
 * 1. 构建 @myvibe/core 与 @myvibe/desktop
 * 2. 通过 `pnpm deploy --prod --node-linker hoisted` 生成扁平、零符号链接的独立 staging 目录
 * 3. 调用 electron-builder 生成 NSIS `.exe` 与 `latest.yml`（输出到 apps/desktop/release/）
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(DESKTOP_DIR, "../..");
const STAGE_DIR = path.join(DESKTOP_DIR, ".release-stage");
const RELEASE_DIR = path.join(DESKTOP_DIR, "release");

const isWin = process.platform === "win32";
const pnpmCmd = isWin ? "pnpm.cmd" : "pnpm";
const ebBin = path.join(DESKTOP_DIR, "node_modules", ".bin", isWin ? "electron-builder.cmd" : "electron-builder");

const args = process.argv.slice(2);
const publishIdx = args.indexOf("--publish");
const publishMode = publishIdx >= 0 && args[publishIdx + 1] ? args[publishIdx + 1] : "never";
const skipBuild = args.includes("--skip-build");
const dirOnly = args.includes("--dir");

function run(cmd, cmdArgs, cwd = REPO_ROOT) {
  console.log(`\n[pack-win] $ ${cmd} ${cmdArgs.join(" ")}`);
  execFileSync(cmd, cmdArgs, {
    cwd,
    stdio: "inherit",
    shell: isWin && cmd.endsWith(".cmd")
  });
}

function readJson(fp) {
  return JSON.parse(fs.readFileSync(fp, "utf8"));
}

function main() {
  if (!skipBuild) {
    run(pnpmCmd, ["--filter", "@myvibe/core", "build"], REPO_ROOT);
    run(pnpmCmd, ["--filter", "@myvibe/mcp", "build"], REPO_ROOT);
    run(pnpmCmd, ["--filter", "@myvibe/desktop", "typecheck"], REPO_ROOT);
    run(pnpmCmd, ["--filter", "@myvibe/desktop", "build"], REPO_ROOT);
  }

  console.log(`\n[pack-win] 清理并准备 staging 目录: ${STAGE_DIR}`);
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });

  // 用 pnpm deploy 生成完全独立的扁平生产依赖目录（自动解开 workspace:*，无 .pnpm 符号链接树）
  run(pnpmCmd, ["--filter", "@myvibe/desktop", "deploy", "--prod", "--node-linker", "hoisted", STAGE_DIR], REPO_ROOT);

  // 确保打包产物只含运行必须的文件（不带测试、源码、私有数据）
  for (const extra of ["src", "test", "dist-test", "scripts", "debug.log", "tsconfig.json", "tsconfig.test.json", "electron.vite.config.ts", "vite.web.config.ts", "pnpm-lock.yaml", path.join("node_modules", ".pnpm")]) {
    fs.rmSync(path.join(STAGE_DIR, extra), { recursive: true, force: true });
  }

  // 确保 out/ 和 resources/ 完整拷贝进 staging
  fs.cpSync(path.join(DESKTOP_DIR, "out"), path.join(STAGE_DIR, "out"), { recursive: true });
  fs.cpSync(path.join(DESKTOP_DIR, "resources"), path.join(STAGE_DIR, "resources"), { recursive: true });

  // 确认 @myvibe/core dist 已在 staging node_modules 里（防 deploy 漏 dist）
  const stageCoreDir = path.join(STAGE_DIR, "node_modules", "@myvibe", "core");
  const stageCoreDist = path.join(stageCoreDir, "dist");
  if (!fs.existsSync(stageCoreDist)) {
    console.log("[pack-win] 补拷 @myvibe/core/dist 至 staging...");
    fs.mkdirSync(stageCoreDir, { recursive: true });
    fs.cpSync(path.join(REPO_ROOT, "packages", "core", "dist"), stageCoreDist, { recursive: true });
  }
  for (const extra of ["src", "test", "dist-test", "tsconfig.json", "tsconfig.test.json"]) {
    fs.rmSync(path.join(stageCoreDir, extra), { recursive: true, force: true });
  }

  // 生成独立的扁平 MCP 服务端目录（打包进安装目录 resources/mcp/，避免放进 asar 与 .pnpm 重复膨胀）
  const mcpBundleDir = path.join(STAGE_DIR, "mcp-bundle");
  run(pnpmCmd, ["--filter", "@myvibe/mcp", "deploy", "--prod", "--node-linker", "hoisted", mcpBundleDir], REPO_ROOT);
  for (const extra of ["src", "test", "dist-test", "tsconfig.json", "tsconfig.test.json", "pnpm-lock.yaml", path.join("node_modules", ".pnpm")]) {
    fs.rmSync(path.join(mcpBundleDir, extra), { recursive: true, force: true });
  }
  fs.cpSync(path.join(REPO_ROOT, "apps", "mcp", "dist"), path.join(mcpBundleDir, "dist"), { recursive: true });
  const mcpCoreDir = path.join(mcpBundleDir, "node_modules", "@myvibe", "core");
  const mcpCoreDist = path.join(mcpCoreDir, "dist");
  if (!fs.existsSync(mcpCoreDist)) {
    fs.mkdirSync(mcpCoreDir, { recursive: true });
    fs.cpSync(path.join(REPO_ROOT, "packages", "core", "dist"), mcpCoreDist, { recursive: true });
  }
  for (const extra of ["src", "test", "dist-test", "tsconfig.json", "tsconfig.test.json"]) {
    fs.rmSync(path.join(mcpCoreDir, extra), { recursive: true, force: true });
  }

  // 注入 electronVersion 并移除 electron-builder 无需的 workspace/dev 干扰字段
  const desktopPkg = readJson(path.join(DESKTOP_DIR, "package.json"));
  const electronPkg = readJson(path.join(DESKTOP_DIR, "node_modules", "electron", "package.json"));
  const stagePkgPath = path.join(STAGE_DIR, "package.json");
  const stagePkg = readJson(stagePkgPath);
  stagePkg.name = "myvibe-desktop";
  stagePkg.version = desktopPkg.version;
  stagePkg.main = "./out/main/index.js";
  stagePkg.author = stagePkg.author || "MyVibe";
  stagePkg.description = stagePkg.description || "拾叶 · MyVibe 本地工作台与刷题软件";
  delete stagePkg.scripts;
  delete stagePkg.devDependencies;
  fs.writeFileSync(stagePkgPath, `${JSON.stringify(stagePkg, null, 2)}\n`, "utf8");

  // 拷贝配置文件并把 output 指回 apps/desktop/release、afterPack 指向 scripts/after-pack.cjs
  const afterPackAbs = path.join(DESKTOP_DIR, "scripts", "after-pack.cjs").replace(/\\/g, "/");
  const cfgRaw = fs.readFileSync(path.join(DESKTOP_DIR, "electron-builder.yml"), "utf8");
  const cfgPatched = cfgRaw
    .replace(/^(\s*output:\s*)release\s*$/m, `$1../release`)
    .replace(/^(\s*afterPack:\s*)scripts\/after-pack\.cjs\s*$/m, `$1"${afterPackAbs}"`);
  const stageCfgPath = path.join(STAGE_DIR, "electron-builder.yml");
  fs.writeFileSync(stageCfgPath, cfgPatched, "utf8");

  const ebArgs = [
    "--win",
    dirOnly ? "--dir" : "nsis",
    "--x64",
    "--config",
    stageCfgPath,
    "--projectDir",
    STAGE_DIR,
    `-c.electronVersion=${electronPkg.version}`,
    "--publish",
    publishMode
  ];

  // 优先复用本机镜像（国内网络下更快下载 winCodeSign / nsis 工具）
  if (process.env.ELECTRON_BUILDER_BINARIES_MIRROR === undefined) {
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/";
  }
  if (process.env.ELECTRON_MIRROR === undefined) {
    process.env.ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/";
  }

  run(ebBin, ebArgs, DESKTOP_DIR);

  // 打印产物清单
  if (fs.existsSync(RELEASE_DIR)) {
    console.log("\n[pack-win] 打包产物清单：");
    for (const f of fs.readdirSync(RELEASE_DIR)) {
      const full = path.join(RELEASE_DIR, f);
      const st = fs.statSync(full);
      const sizeMb = (st.size / (1024 * 1024)).toFixed(1);
      console.log(`  - ${f} ${st.isFile() ? `(${sizeMb} MB)` : "[dir]"}`);
    }
  }
}

main();
