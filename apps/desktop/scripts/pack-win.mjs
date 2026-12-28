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

function listInstalledPackageNames(nmDir) {
  const names = [];
  if (!fs.existsSync(nmDir)) return names;
  for (const entry of fs.readdirSync(nmDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.name.startsWith("@")) {
      const scopeDir = path.join(nmDir, entry.name);
      if (!fs.statSync(scopeDir).isDirectory()) continue;
      for (const sub of fs.readdirSync(scopeDir, { withFileTypes: true })) {
        if (!sub.name.startsWith(".") && fs.statSync(path.join(scopeDir, sub.name)).isDirectory()) {
          names.push(`${entry.name}/${sub.name}`);
        }
      }
    } else if (fs.statSync(path.join(nmDir, entry.name)).isDirectory()) {
      names.push(entry.name);
    }
  }
  return names;
}

function readPkgVersion(pkgDir) {
  const pj = path.join(pkgDir, "package.json");
  if (!fs.existsSync(pj)) return null;
  try {
    return readJson(pj).version || null;
  } catch {
    return null;
  }
}

/** 合并 MCP 生产依赖进 staging/node_modules（共享依赖强校验版本一致，避免重复打包与静默冲突） */
function mergeNodeModules(srcNm, destNm) {
  let copied = 0;
  let shared = 0;
  for (const pkgName of listInstalledPackageNames(srcNm)) {
    const srcPkg = path.join(srcNm, ...pkgName.split("/"));
    const destPkg = path.join(destNm, ...pkgName.split("/"));
    if (!fs.existsSync(destPkg)) {
      fs.mkdirSync(path.dirname(destPkg), { recursive: true });
      fs.cpSync(srcPkg, destPkg, { recursive: true });
      copied += 1;
      continue;
    }
    const srcVer = readPkgVersion(srcPkg);
    const destVer = readPkgVersion(destPkg);
    if (srcVer && destVer && srcVer !== destVer) {
      throw new Error(`[pack-win] 共享依赖版本冲突: ${pkgName} (desktop=${destVer}, mcp=${srcVer})`);
    }
    shared += 1;
    const srcNested = path.join(srcPkg, "node_modules");
    const destNested = path.join(destPkg, "node_modules");
    if (fs.existsSync(srcNested)) {
      const nestedRes = mergeNodeModules(srcNested, destNested);
      copied += nestedRes.copied;
      shared += nestedRes.shared;
    }
  }
  return { copied, shared };
}

/** 按主进程与 MCP 实际运行根依赖做 BFS 可达性裁剪，安全剔除仅前端构建使用的 vue / @vue / @babel / markdown-it 等包 */
function pruneUnreachablePackages(nmDir, rootPackages) {
  const reachable = new Set();
  const queue = [...rootPackages];
  const resolvePkgDir = (fromDir, name) => {
    let cur = fromDir;
    while (cur.startsWith(nmDir)) {
      const cand = path.join(cur, "node_modules", ...name.split("/"));
      if (fs.existsSync(path.join(cand, "package.json"))) return cand;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    const top = path.join(nmDir, ...name.split("/"));
    return fs.existsSync(path.join(top, "package.json")) ? top : null;
  };
  const visitedDirs = new Set();
  while (queue.length > 0) {
    const item = queue.shift();
    const pkgName = typeof item === "string" ? item : item.name;
    const fromDir = typeof item === "string" ? nmDir : item.fromDir;
    const pkgDir = resolvePkgDir(fromDir, pkgName);
    if (!pkgDir || visitedDirs.has(pkgDir)) continue;
    visitedDirs.add(pkgDir);
    if (path.dirname(pkgDir) === nmDir || path.dirname(path.dirname(pkgDir)) === nmDir) {
      reachable.add(pkgName);
    }
    const pj = readJson(path.join(pkgDir, "package.json"));
    const deps = {
      ...(pj.dependencies || {}),
      ...(pj.optionalDependencies || {}),
      ...(pj.peerDependencies || {})
    };
    for (const dep of Object.keys(deps)) {
      queue.push({ name: dep, fromDir: pkgDir });
    }
  }
  let removed = 0;
  for (const pkgName of listInstalledPackageNames(nmDir)) {
    if (reachable.has(pkgName)) continue;
    fs.rmSync(path.join(nmDir, ...pkgName.split("/")), { recursive: true, force: true });
    removed += 1;
  }
  // 清理空的 @scope 目录
  for (const entry of fs.readdirSync(nmDir, { withFileTypes: true })) {
    if (!entry.name.startsWith("@")) continue;
    const scopeDir = path.join(nmDir, entry.name);
    if (fs.statSync(scopeDir).isDirectory() && fs.readdirSync(scopeDir).length === 0) {
      fs.rmSync(scopeDir, { recursive: true, force: true });
    }
  }
  return { kept: reachable.size, removed };
}

/** 清理 node_modules 内运行时无关的源码、map、文档、测试夹具与多余 TS 语言包 */
function pruneNodeModulesJunk(nmDir) {
  let removedFiles = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        if (fs.existsSync(full) && fs.readdirSync(full).length === 0) {
          fs.rmSync(full, { recursive: true, force: true });
        }
        continue;
      }
      const lower = entry.name.toLowerCase();
      const drop =
        lower.endsWith(".map") ||
        (lower.endsWith(".ts") && !lower.endsWith(".d.ts")) ||
        (lower.endsWith(".cts") && !lower.endsWith(".d.cts")) ||
        (lower.endsWith(".mts") && !lower.endsWith(".d.mts")) ||
        lower.endsWith(".yml") ||
        lower.endsWith(".yaml") ||
        lower.endsWith(".md") ||
        lower.endsWith(".markdown") ||
        lower.startsWith(".eslintrc") ||
        lower.startsWith(".prettierrc") ||
        lower.startsWith(".nycrc") ||
        lower === ".editorconfig" ||
        lower === ".npmignore" ||
        (lower.startsWith("tsconfig") && lower.endsWith(".json"));
      if (drop) {
        fs.rmSync(full, { force: true });
        removedFiles += 1;
      }
    }
  };
  walk(nmDir);

  // mammoth 附带的浏览器构建、测试夹具与 CI 配置在 Node 端无需携带
  for (const rel of [
    "mammoth/.github",
    "mammoth/browser",
    "mammoth/test",
    "mammoth/mammoth.browser.js",
    "mammoth/mammoth.browser.min.js",
    "mammoth/NEWS"
  ]) {
    fs.rmSync(path.join(nmDir, ...rel.split("/")), { recursive: true, force: true });
  }

  // typescript 仅保留运行时 typescript.js、package.json 及 lib.*.d.ts（剔除 CLI/tsserver 与非简体中文提示）
  const tsLibDir = path.join(nmDir, "typescript", "lib");
  if (fs.existsSync(tsLibDir)) {
    for (const entry of fs.readdirSync(tsLibDir, { withFileTypes: true })) {
      const full = path.join(tsLibDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() !== "zh-cn") {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } else if (
        [
          "_tsc.js",
          "_tsserver.js",
          "_typingsInstaller.js",
          "tsc.js",
          "tsserver.js",
          "tsserverlibrary.js",
          "typingsInstaller.js",
          "watchGuard.js"
        ].includes(entry.name)
      ) {
        fs.rmSync(full, { force: true });
        removedFiles += 1;
      }
    }
  }
  return removedFiles;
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

  // 生成独立的扁平 MCP 服务端目录，合并进 staging（与主程序共享 @myvibe/core 与重依赖，避免打进 resources/mcp 产生 6000+ 散文件）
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

  const mcpPkg = readJson(path.join(mcpBundleDir, "package.json"));
  const stageMcpDir = path.join(STAGE_DIR, "mcp");
  fs.rmSync(stageMcpDir, { recursive: true, force: true });
  fs.mkdirSync(stageMcpDir, { recursive: true });
  fs.cpSync(path.join(mcpBundleDir, "dist"), path.join(stageMcpDir, "dist"), { recursive: true });
  fs.writeFileSync(
    path.join(stageMcpDir, "package.json"),
    `${JSON.stringify({ name: "@myvibe/mcp", version: mcpPkg.version, private: true, type: "module", main: "./dist/index.js" }, null, 2)}\n`,
    "utf8"
  );

  const stageNmDir = path.join(STAGE_DIR, "node_modules");
  const mergeRes = mergeNodeModules(path.join(mcpBundleDir, "node_modules"), stageNmDir);
  console.log(`[pack-win] 已合并 MCP 依赖进 app.asar staging（复用 ${mergeRes.shared} 个共享包，新增 ${mergeRes.copied} 个 MCP 专属包）`);
  fs.rmSync(mcpBundleDir, { recursive: true, force: true });

  // 按主进程 + MCP 实际运行根依赖做可达性裁剪，剔除仅前端构建使用的 vue / @vue / @babel / markdown-it 等
  const mcpDepEntries = Object.entries(mcpPkg.dependencies || {}).filter(([k]) => k !== "@myvibe/core");
  const runtimeRoots = ["@myvibe/core", "electron-updater", ...mcpDepEntries.map(([k]) => k)];
  const pruneRes = pruneUnreachablePackages(stageNmDir, runtimeRoots);
  const junkRemoved = pruneNodeModulesJunk(stageNmDir);
  console.log(
    `[pack-win] 已裁剪 staging/node_modules（保留 ${pruneRes.kept} 个运行包，移除 ${pruneRes.removed} 个构建包，清理 ${junkRemoved} 个开发/文档文件）`
  );

  // 注入 electronVersion 并同步运行依赖清单（剔除 vue / markdown-it，登记 MCP 运行依赖）
  const desktopPkg = readJson(path.join(DESKTOP_DIR, "package.json"));
  const electronPkg = readJson(path.join(DESKTOP_DIR, "node_modules", "electron", "package.json"));
  const stagePkgPath = path.join(STAGE_DIR, "package.json");
  const stagePkg = readJson(stagePkgPath);
  stagePkg.name = "myvibe-desktop";
  stagePkg.version = desktopPkg.version;
  stagePkg.main = "./out/main/index.js";
  stagePkg.author = stagePkg.author || "MyVibe";
  stagePkg.description = stagePkg.description || "拾叶 · MyVibe 本地工作台与刷题软件";
  stagePkg.dependencies = {
    "@myvibe/core": stagePkg.dependencies?.["@myvibe/core"] || desktopPkg.version,
    "electron-updater": desktopPkg.dependencies?.["electron-updater"] || stagePkg.dependencies?.["electron-updater"],
    ...Object.fromEntries(mcpDepEntries)
  };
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
