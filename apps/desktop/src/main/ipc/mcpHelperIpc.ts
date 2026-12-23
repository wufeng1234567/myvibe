/**
 * 「接入 DSH (MCP)」信息构造与 IPC 注册：
 * - 打包版直接使用 `MyVibe.exe` + `ELECTRON_RUN_AS_NODE=1` 运行内置 `resources/mcp/dist/index.js`（同学零 Node 依赖）
 * - 开发版指向本机 `node` 与仓库 `apps/mcp/dist/index.js`
 */
import fs from "node:fs";
import path from "node:path";
import { app, ipcMain } from "electron";
import {
  MCP_GET_CONNECT_INFO_CHANNEL,
  MCP_INSTALL_TO_DSH_CHANNEL,
  type McpConnectInfo
} from "../../shared/updaterIpcContract.js";
import { getDshMcpInstallStatus, installMyVibeMcpToDsh } from "./dshMcpInstaller.js";

export function buildMcpConnectInfo(dataDir: string, repoRoot: string): McpConnectInfo {
  const absDataDir = path.resolve(dataDir);
  if (app.isPackaged) {
    const entryPath = path.join(process.resourcesPath, "mcp", "dist", "index.js");
    const command = process.execPath;
    const args = ["--no-warnings=ExperimentalWarning", entryPath, "--data-dir", absDataDir];
    const env: Record<string, string> = {
      ELECTRON_RUN_AS_NODE: "1",
      MYVIBE_HOME: absDataDir,
      MYVIBE_SKIP_STARTUP_PROBE: "1"
    };
    return {
      name: "myvibe",
      bundled: true,
      available: fs.existsSync(entryPath),
      entryPath,
      dataDir: absDataDir,
      command,
      args,
      argsText: args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "),
      env,
      envText: Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n"),
      jsonSnippet: JSON.stringify(
        { mcpServers: { myvibe: { command, args, env } } },
        null,
        2
      )
    };
  }

  const entryPath = path.join(repoRoot, "apps", "mcp", "dist", "index.js");
  const command = "node";
  const args = ["--no-warnings=ExperimentalWarning", entryPath, "--data-dir", absDataDir];
  const env: Record<string, string> = {
    MYVIBE_HOME: absDataDir,
    MYVIBE_SKIP_STARTUP_PROBE: "1"
  };
  return {
    name: "myvibe",
    bundled: false,
    available: fs.existsSync(entryPath),
    entryPath,
    dataDir: absDataDir,
    command,
    args,
    argsText: args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "),
    env,
    envText: Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
    jsonSnippet: JSON.stringify(
      { mcpServers: { myvibe: { command, args, env } } },
      null,
      2
    )
  };
}

export function registerMcpHelperIpc(opts: { dataDir: string; repoRoot: string }): void {
  ipcMain.handle(MCP_GET_CONNECT_INFO_CHANNEL, () => {
    const info = buildMcpConnectInfo(opts.dataDir, opts.repoRoot);
    const st = getDshMcpInstallStatus();
    return {
      ...info,
      dshDetected: st.dshDetected,
      dshInstalled: st.installed,
      dshConfigPath: st.configPath
    };
  });
  ipcMain.handle(MCP_INSTALL_TO_DSH_CHANNEL, () => {
    const info = buildMcpConnectInfo(opts.dataDir, opts.repoRoot);
    return installMyVibeMcpToDsh(info);
  });
}
