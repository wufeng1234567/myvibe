/**
 * electron-builder afterPack 钩子：
 * electron-builder 的 extraResources 会默认忽略 node_modules，
 * 这里显式把已准备好的 mcp-bundle（dist + package.json + 生产 node_modules）
 * 拷贝进 <appOutDir>/resources/mcp/，确保打包出来的安装包自带零依赖 MCP 服务端。
 */
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  const stageDir = context.packager.projectDir;
  const srcMcp = path.join(stageDir, "mcp-bundle");
  if (!fs.existsSync(srcMcp)) {
    throw new Error(`[afterPack] 未找到 mcp-bundle 目录: ${srcMcp}`);
  }
  const destMcp = path.join(context.appOutDir, "resources", "mcp");
  fs.rmSync(destMcp, { recursive: true, force: true });
  fs.mkdirSync(destMcp, { recursive: true });
  // mcp-bundle 由 pack-win.mjs 通过 `pnpm deploy --prod --node-linker hoisted` 生成，
  // 已经是扁平且无符号链接的真实目录，直接快速拷贝，避免 dereference 遍历 .pnpm 导致重复膨胀。
  fs.cpSync(srcMcp, destMcp, { recursive: true });
  const entry = path.join(destMcp, "dist", "index.js");
  const sdkDir = path.join(destMcp, "node_modules", "@modelcontextprotocol", "sdk");
  const coreEntry = path.join(destMcp, "node_modules", "@myvibe", "core", "dist", "index.js");
  if (!fs.existsSync(entry) || !fs.existsSync(sdkDir) || !fs.existsSync(coreEntry)) {
    throw new Error(
      `[afterPack] resources/mcp 校验失败: entry=${fs.existsSync(entry)} sdk=${fs.existsSync(sdkDir)} core=${fs.existsSync(coreEntry)}`
    );
  }
  console.log(`[afterPack] 已完整拷贝内置 MCP 至 ${destMcp}`);
};
