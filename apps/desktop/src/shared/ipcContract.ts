/**
 * Electron 主进程、Preload 与渲染进程共享的强类型 IPC 通信契约。
 * 注意：仅允许 `import type` 引入 `@myvibe/core` 类型，避免预加载脚本打包阶段引入 Node 运行时依赖。
 */
import type {
  AgentGlobalRuleDetail,
  AgentGlobalRuleEntry,
  AgentRuleBackupEntry,
  AiGatewayConfig,
  ApplyBrickResult,
  BrickFileEntry,
  BrickMeta,
  BrickOriginStatus,
  CompiledPersonaContext,
  CopyBuffersToFolderPayload,
  CopyPathsToFolderPayload,
  CopyVaultFilePayload,
  CustomOpenerApp,
  DataRepoGitStatus,
  DataRepoGitSyncResult,
  DialogueSearchHit,
  DiscoveredGitRepo,
  ExportBundleOptions,
  ExportBundleResult,
  ExtractedChunk,
  GatewayCatalogResult,
  GatewayChatRequest,
  GatewayChatResponse,
  MoveVaultFilePayload,
  MoveVaultFileResult,
  MultiAgentSyncReport,
  NoteMeta,
  NoteTopic,
  OutboundSecurityReport,
  PersonaConfig,
  PersonaOverview,
  PersonaReflectionResult,
  PersonaReflectionTrace,
  ProjectAgentRuleDetail,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey,
  PublishBrickPayload,
  PublishBrickResult,
  RepoCandidateFileEntry,
  RuleBackupDetail,
  RuleSyncPreviewResult,
  SaveNotePayload,
  SaveNoteResult,
  SmartRelocateResult,
  SourceMode,
  UpsertPersonaRulePayload,
  VaultAiNoteDraft,
  VaultAiSummaryResult,
  VaultAsset,
  VaultFileDetail,
  VaultHealthReport,
  VaultListFilters,
  VaultMultimodalAnalyzeResult,
  VaultMultimodalMode,
  VaultSearchHit,
  VaultSubKind,
  VaultTargetFolder,
  WatchedVaultFolder,
  WorkbenchStatus
} from "@myvibe/core";
import {
  INTERVIEW_IPC_CHANNELS,
  INTERVIEW_STREAM_PROGRESS_EVENT,
  type InterviewIpcContract
} from "./interviewIpcContract.js";
import {
  PRACTICE_GEN_PROGRESS_EVENT,
  PRACTICE_IPC_CHANNELS,
  type PracticeIpcContract
} from "./practiceIpcContract.js";
import { QUIZ_IPC_CHANNELS, type QuizIpcContract } from "./quizIpcContract.js";
import {
  QUICK_NOTE_IPC_CHANNELS,
  QUICK_NOTE_ORGANIZE_PROGRESS_EVENT,
  QUICK_NOTE_SAVED_EVENT,
  type QuickNoteIpcContract,
  type QuickNoteWindowState,
  type WinContextMenuStatus
} from "./quickNoteIpcContract.js";
import type { DesktopTabId, DesktopUiSessionPatch, DesktopUiSessionState } from "./uiSessionState.js";

export interface TrayOpenMainPayload {
  tab?: DesktopTabId;
  vaultId?: string;
  noteId?: string;
  brickId?: string;
  openGlobalSearch?: boolean;
  openQuickNoteOrganize?: boolean;
}

export const IPC_CHANNELS = {
  STATUS_GET: "status:get",
  SECURITY_CHECK_OUTBOUND: "security:checkOutbound",
  VAULT_LIST: "vault:list",
  VAULT_SEARCH: "vault:search",
  VAULT_DETAIL: "vault:detail",
  VAULT_READ_CHUNK: "vault:readChunk",
  VAULT_INSPECT_PATHS: "vault:inspectPaths",
  VAULT_INGEST_FILES: "vault:ingestFiles",
  VAULT_INGEST_MIXED: "vault:ingestMixed",
  VAULT_INGEST_BUFFERS: "vault:ingestBuffers",
  VAULT_INGEST_DIR: "vault:ingestDir",
  VAULT_REFRESH_HEALTH: "vault:refreshHealth",
  VAULT_SAVE_INLINE: "vault:saveInline",
  VAULT_GET_COMPANION: "vault:getCompanion",
  VAULT_SAVE_COMPANION: "vault:saveCompanion",
  VAULT_RELOCATE: "vault:relocate",
  VAULT_RELOCATE_SMART: "vault:relocateSmart",
  VAULT_DELETE: "vault:delete",
  VAULT_CREATE_TEXT: "vault:createText",
  VAULT_TOGGLE_PIN: "vault:togglePin",
  VAULT_COPY_FILE: "vault:copyFile",
  VAULT_MOVE_FILE: "vault:moveFile",
  VAULT_COPY_PATHS_TO_FOLDER: "vault:copyPathsToFolder",
  VAULT_COPY_BUFFERS_TO_FOLDER: "vault:copyBuffersToFolder",
  DIALOGUES_SEARCH: "dialogues:search",
  FOLDERS_LIST: "folders:list",
  FOLDERS_CREATE: "folders:create",
  FOLDERS_DELETE: "folders:delete",
  FOLDERS_RESOLVE_PATH: "folders:resolvePath",
  WATCHED_FOLDERS_LIST: "watchedFolders:list",
  WATCHED_FOLDERS_REMOVE: "watchedFolders:remove",
  AI_GET_CONFIG: "ai:getConfig",
  AI_SAVE_CONFIG: "ai:saveConfig",
  AI_LIST_MODELS: "ai:listModels",
  AI_CHAT: "ai:chat",
  VAULT_ANALYZE_MULTIMODAL: "vault:analyzeMultimodal",
  VAULT_AI_SUMMARIZE: "vault:aiSummarize",
  VAULT_AI_DISTILL_NOTE: "vault:aiDistillNote",
  PERSONA_GET_OVERVIEW: "persona:getOverview",
  PERSONA_SAVE_CONFIG: "persona:saveConfig",
  PERSONA_SAVE_MARKDOWN: "persona:saveMarkdown",
  PERSONA_REFLECT_NOW: "persona:reflectNow",
  PERSONA_PROMOTE_CANDIDATE: "persona:promoteCandidate",
  PERSONA_DELETE_CANDIDATE: "persona:deleteCandidate",
  PERSONA_DELETE_INBOX_ITEM: "persona:deleteInboxItem",
  PERSONA_DELETE_TURN: "persona:deleteTurn",
  PERSONA_CLEAR_INBOX: "persona:clearInbox",
  PERSONA_LOG_EDIT_DIFF: "persona:logEditDiff",
  PERSONA_SCAN_GIT_REPO: "persona:scanGitRepo",
  PERSONA_LIST_GIT_REPOS: "persona:listGitRepos",
  PERSONA_TOGGLE_PIN: "persona:togglePin",
  PERSONA_DELETE_RULE: "persona:deleteRule",
  PERSONA_COMPILE_PREVIEW: "persona:compilePreview",
  PERSONA_LIST_AGENT_RULES: "persona:listAgentRules",
  PERSONA_READ_AGENT_RULE: "persona:readAgentRule",
  PERSONA_SAVE_AGENT_RULE: "persona:saveAgentRule",
  PERSONA_TOGGLE_AGENT_SYNC: "persona:toggleAgentSync",
  PERSONA_REVEAL_AGENT_RULE: "persona:revealAgentRule",
  PERSONA_SYNC_AGENT_SESSIONS: "persona:syncAgentSessions",
  PERSONA_UPSERT_RULE: "persona:upsertRule",
  PERSONA_LIST_RULE_BACKUPS: "persona:listRuleBackups",
  PERSONA_RESTORE_RULE_BACKUP: "persona:restoreRuleBackup",
  PERSONA_LIST_PROJECT_RULES: "persona:listProjectRules",
  PERSONA_READ_PROJECT_RULE: "persona:readProjectRule",
  PERSONA_SAVE_PROJECT_RULE: "persona:saveProjectRule",
  PERSONA_TOGGLE_PROJECT_SYNC: "persona:toggleProjectSync",
  PERSONA_REVEAL_PROJECT_RULE: "persona:revealProjectRule",
  PERSONA_READ_RULE_BACKUP: "persona:readRuleBackup",
  PERSONA_PREVIEW_RULE_SYNC: "persona:previewRuleSync",
  PERSONA_LIST_ALL_PROJECT_RULES: "persona:listAllProjectRules",
  CLIPBOARD_READ_PATHS: "clipboard:readPaths",
  CLIPBOARD_WRITE_PATHS: "clipboard:writePaths",
  OPENERS_LIST: "openers:list",
  OPENERS_PICK_APP: "openers:pickApp",
  OPENERS_SET_DEFAULT: "openers:setDefault",
  OPENERS_RESOLVE: "openers:resolve",
  OPENERS_QUICK_DEFAULT: "openers:quickDefault",
  OPENERS_CACHED: "openers:cached",
  BRICKS_LIST: "bricks:list",
  BRICKS_GET: "bricks:get",
  BRICKS_PUBLISH: "bricks:publish",
  BRICKS_DELETE: "bricks:delete",
  BRICKS_APPLY_TO_DIR: "bricks:applyToDir",
  BRICKS_LIST_REPO_FILES: "bricks:listRepoFiles",
  BRICKS_READ_REPO_FILES: "bricks:readRepoFiles",
  BRICKS_ORIGIN_STATUS: "bricks:originStatus",
  BRICKS_PULL_FROM_ORIGIN: "bricks:pullFromOrigin",
  NOTES_LIST: "notes:list",
  NOTES_GET: "notes:get",
  NOTES_SAVE: "notes:save",
  NOTES_DELETE: "notes:delete",
  BUNDLE_EXPORT: "bundle:export",
  BUNDLE_IMPORT: "bundle:import",
  DATA_REPO_GIT_STATUS: "dataRepo:gitStatus",
  DATA_REPO_GIT_SYNC: "dataRepo:gitSync",
  SHELL_OPEN_ASSET: "shell:openAsset",
  SHELL_OPEN_WITH_APP: "shell:openWithApp",
  SHELL_OPEN_WITH_DIALOG: "shell:openWithDialog",
  SHELL_REVEAL_ASSET: "shell:revealAsset",
  SHELL_OPEN_DIR: "shell:openDir",
  SHELL_OPEN_DATA_DIR: "shell:openDataDir",
  WINDOW_POPUP_MENU: "window:popupMenu",
  WINDOW_ACTION: "window:action",
  TRAY_OPEN_MAIN: "tray:openMain",
  TRAY_HIDE: "tray:hide",
  UI_STATE_GET: "uiState:get",
  UI_STATE_SAVE: "uiState:save",
  ...INTERVIEW_IPC_CHANNELS,
  ...PRACTICE_IPC_CHANNELS,
  ...QUICK_NOTE_IPC_CHANNELS,
  ...QUIZ_IPC_CHANNELS,
  DIALOG_PICK_FILES: "dialog:pickFiles",
  DIALOG_PICK_DIRECTORY: "dialog:pickDirectory"
} as const;

export {
  INTERVIEW_STREAM_PROGRESS_EVENT,
  PRACTICE_GEN_PROGRESS_EVENT,
  QUICK_NOTE_ORGANIZE_PROGRESS_EVENT,
  QUICK_NOTE_SAVED_EVENT,
  type QuickNoteWindowState,
  type WinContextMenuStatus
};

export const VAULT_AUTO_SYNCED_EVENT = "vault:autoSynced";
export const PERSONA_UPDATED_EVENT = "persona:updated";
export const PERSONA_REFLECT_PROGRESS_EVENT = "persona:reflectProgress";
export const WINDOW_RESET_LAYOUT_EVENT = "window:reset-layout";
export const WINDOW_NAVIGATE_TAB_EVENT = "window:navigate-tab";
export const WINDOW_TRAY_JUMP_EVENT = "window:tray-jump";
export const UI_STATE_GET_SYNC_EVENT = "uiState:getSync";
export const UI_STATE_SAVE_SYNC_EVENT = "uiState:saveSync";

export type AppMenuKey = "app" | "edit" | "view";
export type WindowActionKey =
  | "getZoom"
  | "zoomIn"
  | "zoomOut"
  | "resetZoom"
  | "reload"
  | "toggleDevTools"
  | "hideToTray"
  | "quit";

export interface WindowActionResult {
  ok: boolean;
  zoomPercent: number;
}

export interface PathInspectionSummary {
  fileCount: number;
  folderCount: number;
  validPaths: string[];
  invalidPaths: string[];
}

/** 单个「打开方式」候选：系统默认关联，或用户已登记的本地程序 */
export interface OpenerOption {
  /** 唯一键：系统默认固定为 "system"，自选程序为 "app:<小写绝对路径>" */
  key: string;
  kind: "system" | "custom";
  /** 自选程序的绝对路径（kind=custom 时存在） */
  appPath?: string;
  appName: string;
  /** 该应用/文件关联的 PNG dataURL 图标，缺失时前端回退通用图标 */
  iconDataUrl?: string;
  /** 是否为当前后缀的默认打开方式 */
  isDefault: boolean;
}

/** 某文件「打开方式」解析结果：主按钮用 default，下拉列出 options */
export interface OpenWithResolveResult {
  ext: string;
  default: OpenerOption;
  options: OpenerOption[];
}

/** 轻量默认打开方式（不触发注册表枚举，仅用于主按钮图标/名称的快速回显） */
export interface QuickDefaultOpener {
  ext: string;
  appName: string;
  iconDataUrl?: string;
  isCustom: boolean;
}

/** 某后缀已缓存的打开方式解析结果（用于进入页面瞬时回显图标，stale 表示需要后台刷新） */
export interface CachedOpenWithResult {
  ext: string;
  default: OpenerOption;
  options: OpenerOption[];
  stale: boolean;
}

/** 已创建的文件夹节点（用于展示空文件夹与层级嵌套） */
export interface CreatedFolder {
  key: string;
  name: string;
  parentKey: string;
  sourceMode: "managed" | "linked";
  /** managed 为虚拟子路径（"a/b"），linked 为真实绝对目录 */
  dirPath: string;
}

export interface IpcContract extends InterviewIpcContract, PracticeIpcContract, QuickNoteIpcContract, QuizIpcContract {
  [IPC_CHANNELS.STATUS_GET]: {
    args: [];
    result: WorkbenchStatus;
  };
  [IPC_CHANNELS.SECURITY_CHECK_OUTBOUND]: {
    args: [includeVaultCompanionNotes?: boolean];
    result: OutboundSecurityReport;
  };
  [IPC_CHANNELS.VAULT_LIST]: {
    args: [filters?: VaultListFilters];
    result: { allTotal: number; items: VaultAsset[] };
  };
  [IPC_CHANNELS.VAULT_SEARCH]: {
    args: [
      opts: {
        query: string;
        subKind?: VaultSubKind;
        category?: VaultListFilters["category"];
        tag?: string;
        limit?: number;
      }
    ];
    result: VaultSearchHit[];
  };
  [IPC_CHANNELS.VAULT_DETAIL]: {
    args: [id: string];
    result: VaultFileDetail;
  };
  [IPC_CHANNELS.VAULT_READ_CHUNK]: {
    args: [id: string, chunkIndex: number];
    result: ExtractedChunk & { totalChunks: number; title: string };
  };
  [IPC_CHANNELS.VAULT_INSPECT_PATHS]: {
    args: [paths: string[]];
    result: PathInspectionSummary;
  };
  [IPC_CHANNELS.VAULT_INGEST_FILES]: {
    args: [payload: { paths: string[]; sourceMode: SourceMode; tags?: string[] }];
    result: VaultAsset[];
  };
  [IPC_CHANNELS.VAULT_INGEST_MIXED]: {
    args: [payload: { paths: string[]; sourceMode: SourceMode; tags?: string[]; recursive?: boolean }];
    result: { imported: VaultAsset[]; skipped: string[]; folderCount: number };
  };
  [IPC_CHANNELS.VAULT_INGEST_BUFFERS]: {
    args: [payload: { files: Array<{ fileName: string; base64: string }>; tags?: string[] }];
    result: VaultAsset[];
  };
  [IPC_CHANNELS.VAULT_INGEST_DIR]: {
    args: [payload: { dirPath: string; sourceMode: SourceMode; tags?: string[]; recursive?: boolean }];
    result: { imported: VaultAsset[]; skipped: string[] };
  };
  [IPC_CHANNELS.VAULT_REFRESH_HEALTH]: {
    args: [];
    result: VaultHealthReport;
  };
  [IPC_CHANNELS.VAULT_SAVE_INLINE]: {
    args: [id: string, content: string];
    result: VaultAsset;
  };
  [IPC_CHANNELS.VAULT_GET_COMPANION]: {
    args: [id: string];
    result: { id: string; title: string; markdown: string };
  };
  [IPC_CHANNELS.VAULT_SAVE_COMPANION]: {
    args: [id: string, markdown: string, tags?: string[]];
    result: VaultAsset;
  };
  [IPC_CHANNELS.VAULT_RELOCATE]: {
    args: [id: string, newPath: string];
    result: VaultAsset;
  };
  [IPC_CHANNELS.VAULT_RELOCATE_SMART]: {
    args: [id: string, newPath: string];
    result: SmartRelocateResult;
  };
  [IPC_CHANNELS.VAULT_DELETE]: {
    args: [id: string];
    result: { deleted: string };
  };
  [IPC_CHANNELS.VAULT_CREATE_TEXT]: {
    args: [
      payload: {
        sourceMode: SourceMode;
        dirPath?: string;
        name: string;
        content?: string;
      }
    ];
    result: VaultAsset;
  };
  [IPC_CHANNELS.VAULT_TOGGLE_PIN]: {
    args: [id: string, pinned?: boolean];
    result: VaultAsset;
  };
  [IPC_CHANNELS.VAULT_COPY_FILE]: {
    args: [payload: CopyVaultFilePayload];
    result: VaultAsset;
  };
  [IPC_CHANNELS.VAULT_MOVE_FILE]: {
    args: [payload: MoveVaultFilePayload];
    result: MoveVaultFileResult;
  };
  [IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER]: {
    args: [payload: CopyPathsToFolderPayload];
    result: { imported: VaultAsset[]; skipped: string[]; folderCount: number };
  };
  [IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER]: {
    args: [payload: CopyBuffersToFolderPayload];
    result: VaultAsset[];
  };
  [IPC_CHANNELS.DIALOGUES_SEARCH]: {
    args: [
      opts: {
        query: string;
        workspace?: string;
        sessionId?: string;
        sourceAgent?: string;
        limit?: number;
      }
    ];
    result: DialogueSearchHit[];
  };
  [IPC_CHANNELS.FOLDERS_LIST]: {
    args: [];
    result: CreatedFolder[];
  };
  [IPC_CHANNELS.FOLDERS_CREATE]: {
    args: [payload: { sourceMode: "managed" | "linked"; parentDirPath?: string; name: string }];
    result: CreatedFolder;
  };
  [IPC_CHANNELS.FOLDERS_DELETE]: {
    args: [key: string];
    result: { deleted: boolean; removedCount: number };
  };
  [IPC_CHANNELS.FOLDERS_RESOLVE_PATH]: {
    args: [target: VaultTargetFolder];
    result: string;
  };
  [IPC_CHANNELS.WATCHED_FOLDERS_LIST]: {
    args: [];
    result: WatchedVaultFolder[];
  };
  [IPC_CHANNELS.WATCHED_FOLDERS_REMOVE]: {
    args: [dirPath: string];
    result: { removed: boolean };
  };
  [IPC_CHANNELS.AI_GET_CONFIG]: {
    args: [];
    result: AiGatewayConfig;
  };
  [IPC_CHANNELS.AI_SAVE_CONFIG]: {
    args: [patch: Partial<AiGatewayConfig>];
    result: AiGatewayConfig;
  };
  [IPC_CHANNELS.AI_LIST_MODELS]: {
    args: [opts?: { forceRefresh?: boolean; timeoutMs?: number; overrideConfig?: Partial<AiGatewayConfig> }];
    result: GatewayCatalogResult;
  };
  [IPC_CHANNELS.AI_CHAT]: {
    args: [req: GatewayChatRequest];
    result: GatewayChatResponse;
  };
  [IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL]: {
    args: [payload: { id: string; model?: string; mode?: VaultMultimodalMode; prompt?: string; maxPages?: number }];
    result: VaultMultimodalAnalyzeResult;
  };
  [IPC_CHANNELS.VAULT_AI_SUMMARIZE]: {
    args: [payload: { id: string; model?: string; save?: boolean }];
    result: VaultAiSummaryResult;
  };
  [IPC_CHANNELS.VAULT_AI_DISTILL_NOTE]: {
    args: [payload: { id: string; model?: string; preferredTopic?: NoteTopic }];
    result: VaultAiNoteDraft;
  };
  [IPC_CHANNELS.PERSONA_GET_OVERVIEW]: {
    args: [];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_SAVE_CONFIG]: {
    args: [patch: Partial<PersonaConfig>];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_SAVE_MARKDOWN]: {
    args: [target: "profile" | "observations", markdown: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_REFLECT_NOW]: {
    args: [opts?: { force?: boolean; modelOverride?: string }];
    result: PersonaReflectionResult;
  };
  [IPC_CHANNELS.PERSONA_PROMOTE_CANDIDATE]: {
    args: [candidateId: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_DELETE_CANDIDATE]: {
    args: [candidateId: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_DELETE_INBOX_ITEM]: {
    args: [itemId: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_DELETE_TURN]: {
    args: [turnId: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_CLEAR_INBOX]: {
    args: [];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_LOG_EDIT_DIFF]: {
    args: [payload: { scene: string; beforeText: string; afterText: string; cwd?: string }];
    result: { recorded: boolean; pendingCount: number };
  };
  [IPC_CHANNELS.PERSONA_SCAN_GIT_REPO]: {
    args: [repoDir: string];
    result: { scannedCommits: number; queuedSignals: number; summary: string[] };
  };
  [IPC_CHANNELS.PERSONA_LIST_GIT_REPOS]: {
    args: [];
    result: DiscoveredGitRepo[];
  };
  [IPC_CHANNELS.PERSONA_TOGGLE_PIN]: {
    args: [itemId: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_DELETE_RULE]: {
    args: [itemId: string];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_COMPILE_PREVIEW]: {
    args: [opts: { intent?: string; cwd?: string; mode?: "l0" | "contextual" | "full" }];
    result: CompiledPersonaContext;
  };
  [IPC_CHANNELS.PERSONA_LIST_AGENT_RULES]: {
    args: [opts?: { forceRefresh?: boolean }];
    result: AgentGlobalRuleEntry[];
  };
  [IPC_CHANNELS.PERSONA_READ_AGENT_RULE]: {
    args: [agentId: string];
    result: AgentGlobalRuleDetail;
  };
  [IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE]: {
    args: [payload: { agentId: string; content: string }];
    result: AgentGlobalRuleDetail;
  };
  [IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC]: {
    args: [payload: { agentId: string; enabled: boolean }];
    result: {
      entries: AgentGlobalRuleEntry[];
      detail: AgentGlobalRuleDetail;
      overview: PersonaOverview;
    };
  };
  [IPC_CHANNELS.PERSONA_REVEAL_AGENT_RULE]: {
    args: [agentId: string];
    result: boolean;
  };
  [IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS]: {
    args: [opts?: { force?: boolean }];
    result: MultiAgentSyncReport;
  };
  [IPC_CHANNELS.PERSONA_UPSERT_RULE]: {
    args: [payload: UpsertPersonaRulePayload];
    result: PersonaOverview;
  };
  [IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS]: {
    args: [target: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey }];
    result: AgentRuleBackupEntry[];
  };
  [IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP]: {
    args: [payload: { backupId: string; agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey }];
    result: { content: string; backups: AgentRuleBackupEntry[] };
  };
  [IPC_CHANNELS.PERSONA_LIST_PROJECT_RULES]: {
    args: [repoPath: string];
    result: ProjectAgentRuleEntry[];
  };
  [IPC_CHANNELS.PERSONA_READ_PROJECT_RULE]: {
    args: [repoPath: string, fileKey: ProjectRuleFileKey];
    result: ProjectAgentRuleDetail;
  };
  [IPC_CHANNELS.PERSONA_SAVE_PROJECT_RULE]: {
    args: [payload: { repoPath: string; fileKey: ProjectRuleFileKey; content: string }];
    result: ProjectAgentRuleDetail;
  };
  [IPC_CHANNELS.PERSONA_TOGGLE_PROJECT_SYNC]: {
    args: [payload: { repoPath: string; fileKey: ProjectRuleFileKey; enabled: boolean }];
    result: {
      entries: ProjectAgentRuleEntry[];
      detail: ProjectAgentRuleDetail;
      overview: PersonaOverview;
    };
  };
  [IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE]: {
    args: [repoPath: string, fileKey: ProjectRuleFileKey];
    result: boolean;
  };
  [IPC_CHANNELS.PERSONA_READ_RULE_BACKUP]: {
    args: [payload: { backupId: string; agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey }];
    result: RuleBackupDetail;
  };
  [IPC_CHANNELS.PERSONA_PREVIEW_RULE_SYNC]: {
    args: [payload: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey; enabled: boolean }];
    result: RuleSyncPreviewResult;
  };
  [IPC_CHANNELS.PERSONA_LIST_ALL_PROJECT_RULES]: {
    args: [];
    result: ProjectAgentRuleEntry[];
  };
  [IPC_CHANNELS.CLIPBOARD_READ_PATHS]: {
    args: [];
    result: string[];
  };
  [IPC_CHANNELS.CLIPBOARD_WRITE_PATHS]: {
    args: [paths: string[]];
    result: { ok: boolean };
  };
  [IPC_CHANNELS.OPENERS_LIST]: {
    args: [];
    result: CustomOpenerApp[];
  };
  [IPC_CHANNELS.OPENERS_PICK_APP]: {
    args: [ext?: string, setDefault?: boolean];
    result: { picked: CustomOpenerApp | null; openers: CustomOpenerApp[] };
  };
  [IPC_CHANNELS.OPENERS_SET_DEFAULT]: {
    args: [appPath: string | null, ext: string];
    result: CustomOpenerApp[];
  };
  [IPC_CHANNELS.OPENERS_RESOLVE]: {
    args: [assetId: string];
    result: OpenWithResolveResult;
  };
  [IPC_CHANNELS.OPENERS_QUICK_DEFAULT]: {
    args: [assetId: string];
    result: QuickDefaultOpener;
  };
  [IPC_CHANNELS.OPENERS_CACHED]: {
    args: [ext: string];
    result: CachedOpenWithResult | null;
  };
  [IPC_CHANNELS.BRICKS_LIST]: {
    args: [opts?: { query?: string; category?: string }];
    result: BrickMeta[];
  };
  [IPC_CHANNELS.BRICKS_GET]: {
    args: [id: string, includeFiles?: boolean];
    result: { meta: BrickMeta; brickMd: string; files?: BrickFileEntry[] };
  };
  [IPC_CHANNELS.BRICKS_PUBLISH]: {
    args: [payload: PublishBrickPayload];
    result: PublishBrickResult;
  };
  [IPC_CHANNELS.BRICKS_DELETE]: {
    args: [id: string];
    result: { deleted: string; gitCommitted: boolean; gitNote: string };
  };
  [IPC_CHANNELS.BRICKS_APPLY_TO_DIR]: {
    args: [payload: { id: string; targetDir: string; overwrite?: boolean }];
    result: ApplyBrickResult;
  };
  [IPC_CHANNELS.BRICKS_LIST_REPO_FILES]: {
    args: [payload: { repoPath: string; query?: string }];
    result: RepoCandidateFileEntry[];
  };
  [IPC_CHANNELS.BRICKS_READ_REPO_FILES]: {
    args: [payload: { repoPath: string; relPaths: string[] }];
    result: BrickFileEntry[];
  };
  [IPC_CHANNELS.BRICKS_ORIGIN_STATUS]: {
    args: [brickId: string];
    result: BrickOriginStatus;
  };
  [IPC_CHANNELS.BRICKS_PULL_FROM_ORIGIN]: {
    args: [payload: { brickId: string; allowSensitive?: boolean }];
    result: PublishBrickResult;
  };
  [IPC_CHANNELS.NOTES_LIST]: {
    args: [opts?: { query?: string; topic?: string; domain?: string; project?: string }];
    result: NoteMeta[];
  };
  [IPC_CHANNELS.NOTES_GET]: {
    args: [id: string];
    result: { meta: NoteMeta; content: string; filePath: string };
  };
  [IPC_CHANNELS.NOTES_SAVE]: {
    args: [payload: SaveNotePayload];
    result: SaveNoteResult;
  };
  [IPC_CHANNELS.NOTES_DELETE]: {
    args: [id: string];
    result: { deleted: string; gitCommitted: boolean; gitNote: string };
  };
  [IPC_CHANNELS.BUNDLE_EXPORT]: {
    args: [opts: ExportBundleOptions];
    result: ExportBundleResult;
  };
  [IPC_CHANNELS.BUNDLE_IMPORT]: {
    args: [srcDir: string];
    result: { importedBricks: number; importedNotes: number };
  };
  [IPC_CHANNELS.DATA_REPO_GIT_STATUS]: {
    args: [];
    result: DataRepoGitStatus;
  };
  [IPC_CHANNELS.DATA_REPO_GIT_SYNC]: {
    args: [opts?: { commitMessage?: string }];
    result: DataRepoGitSyncResult;
  };
  [IPC_CHANNELS.SHELL_OPEN_ASSET]: {
    args: [assetId: string];
    result: boolean;
  };
  [IPC_CHANNELS.SHELL_OPEN_WITH_APP]: {
    args: [assetId: string, appPath: string];
    result: boolean;
  };
  [IPC_CHANNELS.SHELL_OPEN_WITH_DIALOG]: {
    args: [assetId: string];
    result: boolean;
  };
  [IPC_CHANNELS.SHELL_REVEAL_ASSET]: {
    args: [assetId: string];
    result: boolean;
  };
  [IPC_CHANNELS.SHELL_OPEN_DIR]: {
    args: [target: string | VaultTargetFolder];
    result: boolean;
  };
  [IPC_CHANNELS.SHELL_OPEN_DATA_DIR]: {
    args: [];
    result: boolean;
  };
  [IPC_CHANNELS.WINDOW_POPUP_MENU]: {
    args: [menuKey: AppMenuKey, x?: number, y?: number];
    result: boolean;
  };
  [IPC_CHANNELS.WINDOW_ACTION]: {
    args: [action: WindowActionKey];
    result: WindowActionResult;
  };
  [IPC_CHANNELS.TRAY_OPEN_MAIN]: {
    args: [payload?: TrayOpenMainPayload];
    result: boolean;
  };
  [IPC_CHANNELS.TRAY_HIDE]: {
    args: [];
    result: boolean;
  };
  [IPC_CHANNELS.UI_STATE_GET]: {
    args: [];
    result: DesktopUiSessionState;
  };
  [IPC_CHANNELS.UI_STATE_SAVE]: {
    args: [patch: DesktopUiSessionPatch];
    result: DesktopUiSessionState;
  };
  [IPC_CHANNELS.DIALOG_PICK_FILES]: {
    args: [];
    result: string[];
  };
  [IPC_CHANNELS.DIALOG_PICK_DIRECTORY]: {
    args: [title?: string];
    result: string | null;
  };
}

export type IpcChannel = keyof IpcContract;
