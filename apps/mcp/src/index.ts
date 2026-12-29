/**
 * @myvibe/mcp 独立 stdio MCP 服务端入口：
 * 启动时自动对账磁盘资产进 SQLite，按域注册全部工具，并将三层渐进式目录注入 Server instructions。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  closeAllDatabases,
  CORE_VERSION,
  ensureInterviewInitialized,
  ensureNotesInitialized,
  ensurePracticeInitialized,
  ensureQuizInitialized,
  ensureRepoInitialized,
  probeAndRecoverPersonaGateway,
  reconcileDiskAssetsToDb,
  shutdownAllDshJobs,
  syncPersonaToRuleFiles
} from "@myvibe/core";
import { registerAiTools } from "./tools/aiTools.js";
import { registerBricksTools } from "./tools/bricksTools.js";
import { registerDshTools } from "./tools/dshTools.js";
import { registerInterviewTools } from "./tools/interviewTools.js";
import { registerNotesTools } from "./tools/notesTools.js";
import { registerPersonaTools } from "./tools/personaTools.js";
import { registerPracticeTools } from "./tools/practiceTools.js";
import { registerQuizTools } from "./tools/quizTools.js";
import { registerSecurityTools } from "./tools/securityTools.js";
import { registerVaultCrudTools } from "./tools/vaultCrudTools.js";
import { registerVaultTools } from "./tools/vaultTools.js";
import { buildServerInstructions } from "./utils/response.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function readCliDataDir(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) return argv[i + 1];
    if (arg.startsWith("--data-dir=")) return arg.slice("--data-dir=".length);
  }
  return undefined;
}
const cliDataDir = readCliDataDir(process.argv.slice(2));
const MYVIBE_HOME = path.resolve(
  cliDataDir || process.env.MYVIBE_HOME || process.env.BRICKS_ROOT || path.resolve(__dirname, "../../../myvibe-data")
);

// 启动期安全对账（try/catch 兜底，避免首次空目录初始化异常中断 MCP 握手）
try {
  ensureRepoInitialized(MYVIBE_HOME);
  ensureNotesInitialized(MYVIBE_HOME);
  ensureQuizInitialized(MYVIBE_HOME);
  ensureInterviewInitialized(MYVIBE_HOME);
  ensurePracticeInitialized(MYVIBE_HOME);
  reconcileDiskAssetsToDb(MYVIBE_HOME);
  syncPersonaToRuleFiles(MYVIBE_HOME);
} catch (err) {
  console.error("[myvibe-mcp] init/reconcile warning:", err instanceof Error ? err.message : String(err));
}

const server = new McpServer(
  {
    name: "myvibe-mcp",
    version: CORE_VERSION
  },
  {
    instructions: buildServerInstructions(MYVIBE_HOME)
  }
);

registerBricksTools(server, MYVIBE_HOME);
registerNotesTools(server, MYVIBE_HOME);
registerVaultTools(server, MYVIBE_HOME);
registerVaultCrudTools(server, MYVIBE_HOME);
registerSecurityTools(server, MYVIBE_HOME);
registerAiTools(server, MYVIBE_HOME);
registerDshTools(server, MYVIBE_HOME);
registerPersonaTools(server, MYVIBE_HOME);
registerQuizTools(server, MYVIBE_HOME);
registerInterviewTools(server, MYVIBE_HOME);
registerPracticeTools(server, MYVIBE_HOME);

let startupProbeTimer: NodeJS.Timeout | undefined;

function cleanup(): void {
  if (startupProbeTimer) {
    clearTimeout(startupProbeTimer);
    startupProbeTimer = undefined;
  }
  shutdownAllDshJobs();
  closeAllDatabases();
}

process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  if (process.env.MYVIBE_SKIP_STARTUP_PROBE !== "1") {
    startupProbeTimer = setTimeout(() => {
      startupProbeTimer = undefined;
      void probeAndRecoverPersonaGateway(MYVIBE_HOME).catch(() => {});
    }, 1500);
    if (typeof startupProbeTimer.unref === "function") {
      startupProbeTimer.unref();
    }
  }
  console.error(`[myvibe-mcp] v${CORE_VERSION} running on stdio (MYVIBE_HOME=${MYVIBE_HOME})`);
}

main().catch((err) => {
  cleanup();
  console.error("[myvibe-mcp] fatal:", err);
  process.exit(1);
});
