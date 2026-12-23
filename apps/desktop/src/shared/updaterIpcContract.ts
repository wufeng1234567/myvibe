/**
 * 自动更新（electron-updater + GitHub Releases）独立 IPC 契约：
 * 保持 ipcContract.ts 不继续膨胀，仅暴露更新检测、下载、重启安装与打开下载页。
 */

export const MYVIBE_RELEASES_URL = "https://github.com/wufeng1234567/myvibe/releases";

export const UPDATER_IPC_CHANNELS = {
  GET_STATE: "updater:getState",
  CHECK: "updater:check",
  DOWNLOAD: "updater:download",
  INSTALL: "updater:install",
  OPEN_RELEASES: "updater:openReleases",
  SKIP_VERSION: "updater:skipVersion"
} as const;

export const UPDATER_STATUS_EVENT = "updater:status";

export type AppUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "error"
  | "dev";

export interface AppUpdateState {
  phase: AppUpdatePhase;
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  /** 逐条清洗后的纯文本更新说明（无 HTML，防 XSS） */
  releaseNoteLines?: string[];
  releaseDate?: string;
  fileSizeBytes?: number;
  /** 已被用户跳过的版本号：静默检测不再弹出，手动检查仍会弹出 */
  skippedVersion?: string;
  progressPercent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  error?: string;
  /** true 表示本次由用户主动点击「检查更新」触发，允许在无更新/失败时弹窗提示 */
  manual?: boolean;
  releaseUrl: string;
}

export const MCP_GET_CONNECT_INFO_CHANNEL = "mcp:getConnectInfo";
export const MCP_INSTALL_TO_DSH_CHANNEL = "mcp:installToDsh";

export interface McpInstallToDshResult {
  ok: boolean;
  action: "inserted" | "updated";
  configPath: string;
  backupPath?: string;
  error?: string;
}

export interface McpConnectInfo {
  name: string;
  bundled: boolean;
  available: boolean;
  entryPath: string;
  dataDir: string;
  command: string;
  args: string[];
  argsText: string;
  env: Record<string, string>;
  envText: string;
  jsonSnippet: string;
  dshDetected?: boolean;
  dshInstalled?: boolean;
  dshConfigPath?: string;
}
