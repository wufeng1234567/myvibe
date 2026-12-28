/**
 * electron-builder afterPack 钩子：
 * 真实 MCP 代码与去重后的依赖已由 pack-win.mjs 并入 resources/app.asar（mcp/dist + node_modules），
 * 这里仅在 <appOutDir>/resources/mcp/ 写入极小的 ESM 启动跳板（2 个文件），
 * 避免散拷 6000+ 小文件导致 NSIS 安装与杀软扫描卡住两三分钟，同时兼容旧版 DSH 配置路径。
 */
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  const stageDir = context.packager.projectDir;
  const appAsarPath = path.join(context.appOutDir, "resources", "app.asar");
  const stagedMcpEntry = path.join(stageDir, "mcp", "dist", "index.js");
  const stagedSdkDir = path.join(stageDir, "node_modules", "@modelcontextprotocol", "sdk");
  const stagedCoreEntry = path.join(stageDir, "node_modules", "@myvibe", "core", "dist", "index.js");
  if (
    !fs.existsSync(appAsarPath) ||
    !fs.existsSync(stagedMcpEntry) ||
    !fs.existsSync(stagedSdkDir) ||
    !fs.existsSync(stagedCoreEntry)
  ) {
    throw new Error(
      `[afterPack] 内置 MCP 打包校验失败: asar=${fs.existsSync(appAsarPath)} mcpEntry=${fs.existsSync(stagedMcpEntry)} sdk=${fs.existsSync(stagedSdkDir)} core=${fs.existsSync(stagedCoreEntry)}`
    );
  }

  const destMcp = path.join(context.appOutDir, "resources", "mcp");
  const destDist = path.join(destMcp, "dist");
  fs.rmSync(destMcp, { recursive: true, force: true });
  fs.mkdirSync(destDist, { recursive: true });
  fs.writeFileSync(
    path.join(destMcp, "package.json"),
    `${JSON.stringify({ name: "@myvibe/mcp-loader", private: true, type: "module" }, null, 2)}\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(destDist, "index.js"),
    [
      'import path from "node:path";',
      'import { fileURLToPath, pathToFileURL } from "node:url";',
      "const here = path.dirname(fileURLToPath(import.meta.url));",
      'const target = path.resolve(here, "../../app.asar/mcp/dist/index.js");',
      "await import(pathToFileURL(target).href);"
    ].join("\n") + "\n",
    "utf8"
  );
  console.log(`[afterPack] 已写入内置 MCP 启动跳板（主体并入 app.asar）: ${destMcp}`);
};
