/**
 * MyVibe 核心领域模型与前后端/MCP 共享数据传输契约（DTO）。
 */
export type AssetKind = "brick" | "note" | "file";
export type NoteTopic = "prefs" | "pitfalls" | "patterns" | "refs";
/** 经验笔记所属工程端层/领域，用于跨项目区分前端、后端、全栈等维度的受控单选分类 */
export type NoteDomain =
  | "frontend"
  | "backend"
  | "fullstack"
  | "mobile"
  | "desktop"
  | "ai"
  | "engineering"
  | "personal";
/** 文件双源模式：managed 拷贝原件至本地 blobs；linked 仅原地引用外部绝对路径 */
export type SourceMode = "managed" | "linked";
/** 分级打开策略：轻文本内嵌读写；重格式原件交由操作系统程序启动 */
export type OpenMode = "inline_edit" | "external_app";
export type VaultSubKind = "light_text" | "heavy_doc";
export type FileCategory =
  | "pdf"
  | "word"
  | "excel"
  | "presentation"
  | "markdown"
  | "text"
  | "html"
  | "xml"
  | "code"
  | "archive"
  | "image"
  | "other";

export type IndexStatus =
  | "ready"
  | "pending"
  | "unsupported_binary"
  | "scanned_no_text"
  | "missing_source"
  | "error";

/** 本地保存时触发的非阻断软警告条目（已对密钥片段做脱敏截断） */
export interface SensitiveWarning {
  label: string;
  rule: string;
  sample: string;
}

/** 对外打包分享或外部 Git 推送前触发的出口红灯告警条目 */
export interface RedLightAlert {
  id: string;
  kind: AssetKind | "config" | "persona";
  title: string;
  reasons: string[];
  samples: string[];
}

export interface OutboundSecurityReport {
  passed: boolean;
  checkedCount: number;
  alerts: RedLightAlert[];
}

export interface BrickMeta {
  id: string;
  title: string;
  aliases: string[];
  category: string;
  categoryLabel: string;
  name: string;
  summary: string;
  stack: string[];
  tags: string[];
  triggers?: string[];
  version: string;
  fileCount: number;
  hasSensitiveHint?: boolean;
  securityWarnings?: SensitiveWarning[];
  updatedAt: string;
}

export interface BrickFileEntry {
  path: string;
  content: string;
  /** 源码仓内的相对路径（仅提取时回传，不落盘到积木文件） */
  repoRelPath?: string;
}

/** 积木文件与源码仓相对路径的绑定 */
export interface BrickOriginFileLink {
  brickPath: string;
  repoRelPath: string;
}

/** 积木来源（本机源码仓）记录，仅存本机 brick-origins.json */
export interface BrickOriginRecord {
  brickId: string;
  repoPath: string;
  repoName: string;
  files: BrickOriginFileLink[];
  updatedAt: string;
}

export interface BrickOriginChangedFile {
  brickPath: string;
  repoRelPath: string;
  brickContent: string;
  repoContent: string;
}

export interface BrickOriginStatus {
  linked: boolean;
  repoPath?: string;
  repoName?: string;
  hasDrift: boolean;
  changedFiles: BrickOriginChangedFile[];
  missingRepoFiles: string[];
  totalTrackedFiles: number;
}

export interface NoteMeta {
  id: string;
  title: string;
  aliases: string[];
  topic: string;
  topicLabel: string;
  /** 工程端层/领域（受控单选） */
  domain?: NoteDomain;
  /** 关联专项项目短名列表；为空或未配置表示跨项目通用经验 */
  projects?: string[];
  slug: string;
  summary: string;
  stack: string[];
  tags: string[];
  symptoms: string[];
  triggers?: string[];
  relatedBricks: string[];
  hasSensitiveHint?: boolean;
  securityWarnings?: SensitiveWarning[];
  updatedAt: string;
}

export interface VaultAsset {
  id: string;
  kind: "file";
  subKind: VaultSubKind;
  category: FileCategory;
  formatLabel: string;
  title: string;
  summary: string;
  sourceMode: SourceMode;
  openMode: OpenMode;
  filePath: string;
  resolvedPath: string;
  ext: string;
  companionNotePath: string;
  companionPreview: string;
  tags: string[];
  hasSensitiveHint: boolean;
  fileSize: number;
  fileMtimeMs: number;
  contentHash: string;
  indexStatus: IndexStatus;
  indexError?: string;
  chunkCount: number;
  pinned?: boolean;
  pinnedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedChunk {
  id?: number;
  assetId: string;
  chunkIndex: number;
  locator: string;
  rawText: string;
  tokenEstimate: number;
}

export interface VaultSearchHit {
  id: string;
  title: string;
  subKind: VaultSubKind;
  category: FileCategory;
  formatLabel: string;
  sourceMode: SourceMode;
  openMode: OpenMode;
  ext: string;
  resolvedPath: string;
  indexStatus: IndexStatus;
  tags: string[];
  fileSize: number;
  fileMtimeMs: number;
  snippet: string;
  matchCount?: number;
  matchedIn?: "title" | "content" | "remark";
  matchedLocator?: string;
  companionPreview: string;
  chunkCount: number;
  pinned?: boolean;
  pinnedAt?: string;
  score: number;
  updatedAt: string;
}

/** 桌面端与 MCP 状态栏共享的工作台概览统计 */
export interface WorkbenchStatus {
  root: string;
  exists: boolean;
  gitEnabled: boolean;
  totalBricks: number;
  categories: string[];
  totalNotes: number;
  noteTopics: string[];
  totalVaultFiles: number;
  serverVersion: string;
  version: string;
}

export interface VaultListFilters {
  subKind?: VaultSubKind;
  category?: FileCategory;
  sourceMode?: SourceMode;
  tag?: string;
  status?: IndexStatus;
}

export interface VaultChunkSummary {
  chunkIndex: number;
  locator: string;
  tokenEstimate: number;
  preview: string;
}

export interface SpreadsheetCellMerge {
  r: number;
  c: number;
  rowspan: number;
  colspan: number;
}

export interface SpreadsheetChartPreview {
  title: string;
  chartType: "bar" | "hbar" | "line" | "area" | "pie" | "doughnut" | "scatter";
  svg: string;
}

export interface SpreadsheetSheetPreview {
  name: string;
  totalRows: number;
  totalCols: number;
  rows: string[][];
  merges?: SpreadsheetCellMerge[];
  charts?: SpreadsheetChartPreview[];
}

export interface ArchiveEntrySummary {
  path: string;
  size: number;
  isDirectory: boolean;
}

export interface VaultRichPreview {
  kind:
    | "pdf"
    | "word_html"
    | "spreadsheet"
    | "presentation"
    | "markdown"
    | "code"
    | "html"
    | "archive"
    | "image"
    | "fallback";
  language?: string;
  html?: string;
  text?: string;
  sheets?: SpreadsheetSheetPreview[];
  archiveEntries?: ArchiveEntrySummary[];
  totalArchiveEntries?: number;
  errorMessage?: string;
}

export interface VaultFileDetail {
  asset: VaultAsset;
  companionMarkdown: string;
  inlineContent?: string;
  preview?: VaultRichPreview;
  chunks: VaultChunkSummary[];
}

export interface VaultHealthReport {
  checked: number;
  missing: number;
  reindexed: number;
  added?: number;
  watchedFolders?: number;
}

export interface CreatedVaultFolder {
  key: string;
  name: string;
  parentKey: string;
  sourceMode: SourceMode;
  dirPath: string;
}

export interface WatchedVaultFolder {
  dirPath: string;
  tags: string[];
  recursive: boolean;
  enabled: boolean;
  lastSyncedAt: string;
  createdAt: string;
}

export interface SmartRelocateResult {
  asset: VaultAsset;
  batchFixedCount: number;
  batchFixedIds: string[];
}

export interface VaultTargetFolder {
  sourceMode: SourceMode;
  dirPath?: string;
}

export interface CopyVaultFilePayload {
  id: string;
  target: VaultTargetFolder;
}

export interface MoveVaultFilePayload {
  id: string;
  target: VaultTargetFolder;
}

export interface MoveVaultFileResult {
  asset: VaultAsset;
  moved: boolean;
  unchanged?: boolean;
  previousPath: string;
  newPath: string;
  renamedFrom?: string;
}

export interface CopyPathsToFolderPayload {
  paths: string[];
  target: VaultTargetFolder;
  tags?: string[];
  recursive?: boolean;
}

export interface CopyBuffersToFolderPayload {
  files: Array<{ fileName: string; base64: string }>;
  target: VaultTargetFolder;
  tags?: string[];
}

export interface ApplyBrickResult {
  brickId: string;
  targetDir: string;
  writtenFiles: string[];
  skippedFiles: string[];
}

export type ModelInputModality = "text" | "image" | "video" | "pdf" | "audio";

export interface AiGatewayConfig {
  preset: "magpie" | "openai-compatible";
  baseUrl: string;
  apiKey: string;
  defaultTextModel: string;
  defaultVisionModel: string;
  /** 全局默认思考强度（如 none / low / medium / high / xhigh / max）；当单模型未单独覆盖时自动就近匹配 */
  defaultReasoningEffort: string;
  /** 按模型 ID 持久化保留的思考强度（reasoning_effort），空字符串或缺失表示跟随全局默认 */
  modelReasoningEfforts?: Record<string, string>;
  timeoutMs: number;
  updatedAt: string;
}

export interface GatewayModelPricing {
  promptPerMillion?: number;
  completionPerMillion?: number;
  cacheReadPerMillion?: number;
}

export interface GatewayModelInfo {
  id: string;
  providerGroup: string;
  displayName: string;
  magpieLabel?: string;
  ownedBy: string;
  inputModalities: ModelInputModality[];
  outputModalities: string[];
  isMultimodal: boolean;
  supportsImage: boolean;
  supportsVideo: boolean;
  supportsPdf: boolean;
  supportsAudio: boolean;
  supportsReasoning: boolean;
  reasoningLevels: string[];
  supportsToolCall: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  nativeEndpoints: string[];
  pricing?: GatewayModelPricing;
}

export interface GatewayCatalogResult {
  ok: boolean;
  baseUrl: string;
  latencyMs: number;
  fetchedAt: string;
  totalCount: number;
  multimodalCount: number;
  textOnlyCount: number;
  providerGroups: string[];
  models: GatewayModelInfo[];
  errorMessage?: string;
  attachedImageCount?: number;
}

export type GatewayContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; dataUrl: string; detail?: "auto" | "low" | "high" }
  | { type: "pdf_data"; filename: string; dataUrl: string };

export interface GatewayChatMessage {
  role: "system" | "user" | "assistant";
  content: string | GatewayContentPart[];
}

export interface GatewayChatRequest {
  model?: string;
  messages: GatewayChatMessage[];
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: string;
  /** 可选实时流式进度回调：用于前端实时透视推理模型的思维链与正式输出 */
  onStream?: (progress: {
    phase: "thinking" | "generating";
    reasoningContent: string;
    content: string;
    elapsedMs: number;
    model: string;
  }) => void;
}

export interface GatewayChatResponse {
  model: string;
  content: string;
  reasoningContent?: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  latencyMs: number;
}

export type VaultMultimodalMode = "transcribe" | "summary" | "structured";

export interface VaultMultimodalAnalyzeResult {
  asset: VaultAsset;
  model: string;
  content: string;
  charCount: number;
  chunkCount: number;
  latencyMs: number;
}

export interface VaultAiSummaryResult {
  assetId: string;
  model: string;
  summary: string;
  tags: string[];
  companionMarkdown: string;
  latencyMs: number;
  saved: boolean;
}

export interface VaultAiNoteDraft {
  id: string;
  topic: NoteTopic;
  title: string;
  summary: string;
  tags: string[];
  stack: string[];
  content: string;
  model: string;
  latencyMs: number;
}

export interface ReconcileReport {
  syncedBricks: number;
  syncedNotes: number;
  removedStale: number;
}

/** 用户自选关联打开程序记录（保存在本地数据目录，支持自由切换打开方式） */
export interface CustomOpenerApp {
  appPath: string;
  appName: string;
  defaultForExts: string[];
  lastUsedAt: string;
}

export type SupportedGenerateFormat =
  | "pdf"
  | "docx"
  | "doc"
  | "xlsx"
  | "xls"
  | "csv"
  | "md"
  | "txt"
  | "html"
  | "xml"
  | "json"
  | "zip"
  | "rar";

export interface DocumentSectionInput {
  heading?: string;
  body?: string;
  bullets?: string[];
  code?: string;
  table?: {
    headers: string[];
    rows: Array<Array<string | number>>;
  };
}

export interface SpreadsheetSheetInput {
  name: string;
  headers?: string[];
  rows: Array<Array<string | number>>;
}

export interface ArchiveFileEntryInput {
  path: string;
  content?: string;
  sourcePath?: string;
}

export interface GenerateFilePayload {
  outputPath: string;
  format?: SupportedGenerateFormat;
  title?: string;
  subtitle?: string;
  content?: string;
  sections?: DocumentSectionInput[];
  sheets?: SpreadsheetSheetInput[];
  entries?: ArchiveFileEntryInput[];
  overwrite?: boolean;
}

export interface GenerateFileResult {
  outputPath: string;
  format: SupportedGenerateFormat;
  sizeBytes: number;
  title: string;
}

/** 开发者画像采集开关模式 */
export type PersonaCaptureMode = "auto" | "review" | "off";

/** 开发者画像四正交工程维度 */
export type PersonaDimension = "communication" | "stack" | "workflow" | "anti_patterns";

/** 动态任务路由域标签（供 L1 按任务自动筛选相关画像规则，避免无关规则稀释注意力） */
export type PersonaDomainTag = "ui" | "git" | "test" | "code" | "docs" | "arch";

/** 白盒核心画像条目（支持条件触发、显式反例、置顶常驻、重要性淘汰与经验笔记互链） */
export interface PersonaProfileItem {
  id: string;
  dimension: PersonaDimension;
  /** "global" | "stack:<tech>" | "domain:<ui|git|test|code|docs|arch>" */
  scope: string;
  rule: string;
  /** 触发条件（如 "向下展开多子项时"，≤ 20 字） */
  when?: string;
  /** 明确反例（如 "禁 git add -A"，≤ 20 字） */
  dont?: string;
  hits: number;
  pinned?: boolean;
  updatedAt?: string;
  /** 关联的深度经验笔记 ID（如 "prefs/collapsible-disclosure-ux"） */
  noteRef?: string;
  /** 是否当前处于常驻底线层 L0（直接写入全局 AGENTS.md） */
  inL0?: boolean;
}

/** 分层按需编译后的 AI 画像上下文结果（L0 常驻底线 + L1 任务/技术栈动态召回 + L2 深度笔记互链） */
export interface CompiledPersonaContext {
  mode: "l0" | "contextual" | "full";
  promptBlock: string;
  estimatedTokens: number;
  l0Count: number;
  l1Count: number;
  totalProfileCount: number;
  matchedStacks: string[];
  matchedDomains: string[];
  linkedNotes: string[];
}

/** 行为与反馈切片来源类型 */
export type PersonaSignalKind =
  | "correction"
  | "choice"
  | "workflow"
  | "ui_taste"
  | "edit_diff"
  | "git_scan"
  | "dialogue_turn";

/** 网关异常分级错误码（用于 MCP 轻提示与桌面端显式排障告警） */
export type PersonaGatewayErrorCode =
  | "NONE"
  | "CONNECTION_FAILED"
  | "AUTH_INVALID"
  | "QUOTA_EXCEEDED"
  | "MODEL_UNAVAILABLE"
  | "PARSE_ERROR"
  | "UNKNOWN_ERROR";

export interface PersonaRuleSyncTargetStatus {
  path: string;
  label: string;
  synced: boolean;
  changed: boolean;
}

export interface PersonaRuleSyncReport {
  enabled: boolean;
  blockTokens: number;
  targets: PersonaRuleSyncTargetStatus[];
}

export interface AgentGlobalRuleEntry {
  id: string;
  name: string;
  fileName: string;
  filePath: string;
  clientDir: string;
  clientInstalled: boolean;
  fileExists: boolean;
  editable: boolean;
  syncSupported: boolean;
  syncEnabled: boolean;
  hasSyncedBlock: boolean;
  sizeBytes: number;
  scopeNote: string;
  detectedForms: string[];
  iconDataUrl?: string;
  autoDiscovered?: boolean;
}

export interface AgentGlobalRuleDetail {
  entry: AgentGlobalRuleEntry;
  content: string;
}

export interface PersonaConfig {
  enabled: boolean;
  mode: PersonaCaptureMode;
  /** 专用于后台反刍提炼的本地网关模型 ID；留空时自动跟随默认文本模型 */
  reflectionModel: string;
  /** 待反刍收件箱攒满多少条切片时自动后台触发提炼（设为 0 仅手动触发） */
  autoReflectThreshold: number;
  /** 不记录用户画像的排除项目目录前缀 */
  excludedWorkspaces: string[];
  /** 自定义同步 L0 常驻画像的全局规则文件路径列表；留空时自动同步已存在的宿主规则文件 */
  syncRuleTargets?: string[];
  updatedAt: string;
}

export interface PersonaObservationItem {
  id: string;
  createdAt: string;
  sessionKey: string;
  signalType: PersonaSignalKind;
  dimension: PersonaDimension;
  scene: string;
  userQuote: string;
  contextSummary: string;
  workspaceStack: string[];
  workspaceLabel?: string;
}

/** 从宿主对话轨迹中无感搬运的一轮标准问答切片（完整 Q + 瘦身 A） */
export interface PersonaDialogueTurn {
  turnId: string;
  sessionId: string;
  createdAt: string;
  /** 来源编码客户端标识（如 antigravity / deepseek-harness / claude-code / workbuddy） */
  sourceAgent?: string;
  workspaceLabel?: string;
  workspaceStack: string[];
  hasAttachment?: boolean;
  /** 本地安全暂存的截图附件文件名列表（仅 hex 哈希 basename，不存储宿主机原始绝对路径） */
  attachments?: string[];
  /** 对话中提及的本地文件名列表（仅保留安全文件名 basename，不含用户名或绝对目录路径） */
  mentionedFiles?: string[];
  userQuery: string;
  assistantSummary: string;
  reflected: boolean;
}

export interface PersonaCandidateItem {
  id: string;
  dimension: PersonaDimension;
  scope: string;
  rule: string;
  hits: number;
  sessions: string[];
  lastSeenAt: string;
  evidence: string;
}

export interface PersonaRuntimeState {
  pendingCount: number;
  lastReflectedAt: string;
  lastModelUsed: string;
  lastLatencyMs: number;
  consecutiveFailures: number;
  circuitOpen: boolean;
  lastErrorCode: PersonaGatewayErrorCode;
  lastErrorMessage: string;
  lastErrorAt: string;
  lastWarnedAt: string;
}

export interface PersonaReflectionTrace {
  startedAt: string;
  completedAt: string;
  status: "running" | "succeeded" | "failed";
  phase: "preparing" | "thinking" | "generating" | "applying" | "done" | "error";
  model: string;
  reasoningEffort?: string;
  latencyMs: number;
  inputItemCount: number;
  systemPrompt: string;
  userPrompt: string;
  reasoningContent: string;
  rawOutput: string;
  decisions: Array<{
    action: "IGNORE" | "OBSERVE" | "PROMOTE_CORE" | "SUPERSEDE";
    dimension: PersonaDimension;
    scope: string;
    rule: string;
    supersedesRule?: string;
    reason?: string;
  }>;
  summary?: {
    promotedCount: number;
    observedCount: number;
    ignoredCount: number;
    supersededCount: number;
  };
  errorMessage?: string;
  attachedImageCount?: number;
}

export interface DiscoveredGitRepo {
  name: string;
  path: string;
}

export interface PersonaOverview {
  config: PersonaConfig;
  runtime: PersonaRuntimeState;
  profileMarkdown: string;
  observationsMarkdown: string;
  candidates: PersonaCandidateItem[];
  inboxItems: PersonaObservationItem[];
  dialogueTurns: PersonaDialogueTurn[];
  totalPendingCount: number;
  coreBulletCount: number;
  maxProfileCapacity: number;
  profileItems: PersonaProfileItem[];
  estimatedTokens: number;
  profilePath: string;
  observationsPath: string;
  lastTrace?: PersonaReflectionTrace | null;
  syncedRuleFiles?: PersonaRuleSyncTargetStatus[];
}

export interface PersonaReflectionResult {
  ok: boolean;
  reflectedCount: number;
  promotedCount: number;
  observedCount: number;
  ignoredCount: number;
  supersededCount: number;
  model: string;
  latencyMs: number;
  errorCode?: PersonaGatewayErrorCode;
  errorMessage?: string;
  trace?: PersonaReflectionTrace;
}

export interface MultiAgentSyncReport {
  scannedFiles: number;
  importedTurns: number;
  byAgent: Record<string, number>;
}

/** 单份历史快照的完整正文（只读详情） */
export interface RuleBackupDetail {
  backupId: string;
  createdAt: string;
  sizeBytes: number;
  reason: "save" | "sync" | "restore";
  content: string;
}

/** 开关画像同步前的零写盘预览 */
export interface RuleSyncPreviewResult {
  currentContent: string;
  nextContent: string;
  changed: boolean;
}

export interface AgentRuleBackupEntry {
  backupId: string;
  createdAt: string;
  sizeBytes: number;
  reason: "save" | "sync" | "restore";
  previewSnippet: string;
}

export type ProjectRuleFileKey = "AGENTS.md" | "CLAUDE.md" | ".cursorrules" | "CODEBUDDY.md";

export interface ProjectAgentRuleEntry {
  fileKey: ProjectRuleFileKey;
  fileName: string;
  filePath: string;
  repoName: string;
  repoPath: string;
  fileExists: boolean;
  sizeBytes: number;
  hasSyncedBlock: boolean;
  syncEnabled: boolean;
  clientHint: string;
}

export interface ProjectAgentRuleDetail {
  entry: ProjectAgentRuleEntry;
  content: string;
}

export interface UpsertPersonaRulePayload {
  id?: string;
  dimension: PersonaDimension;
  scope: string;
  rule: string;
  when?: string;
  dont?: string;
  pinned?: boolean;
  noteRef?: string;
}

export interface RepoCandidateFileEntry {
  path: string;
  sizeBytes: number;
  ext: string;
}

export interface DataRepoGitStatus {
  isGitRepo: boolean;
  rootPath: string;
  branch: string;
  remoteUrl: string;
  dirtyCount: number;
  aheadCount: number;
  behindCount: number;
  lastCommitAt: string;
  lastCommitSubject: string;
}

export interface DataRepoGitSyncResult {
  pushed: boolean;
  committed: boolean;
  redLightBlocked: boolean;
  report: OutboundSecurityReport;
  status: DataRepoGitStatus;
  message: string;
}

export type DshPermissionMode = "read-only" | "workspace-write" | "danger-full-access";

export type DshJobStatus = "running" | "completed" | "failed" | "cancelled" | "timeout";

export interface DshDelegateConfig {
  defaultProvider: string;
  defaultModel: string;
  defaultReasoningEffort: string;
  defaultProfile: string;
  maxConcurrency: number;
  defaultTimeoutMs: number;
  updatedAt: string;
}

export interface DshModelEntry {
  id: string;
  name: string;
  contextWindow?: number;
  inputModalities: string[];
  reasoningEfforts: string[];
  isFlashTier: boolean;
}

export interface DshProviderCatalog {
  id: string;
  displayName: string;
  api?: string;
  models: DshModelEntry[];
}

export interface DshUsageSummary {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
}

export interface DshToolCallTrace {
  callId: string;
  tool: string;
  inputPreview: string;
  status?: string;
  resultPreview?: string;
}

export interface DshJobSummary {
  jobId: string;
  label: string;
  status: DshJobStatus;
  provider: string;
  model: string;
  reasoningEffort?: string;
  permissionMode: DshPermissionMode;
  cwd: string;
  sessionId?: string;
  startedAt: string;
  finishedAt?: string;
  elapsedMs: number;
  stepCount: number;
  toolCallsCount: number;
  error?: string;
}

export interface DshJobSnapshot extends DshJobSummary {
  profile: string;
  resumedFromSessionId?: string;
  exitCode?: number | null;
  usage?: DshUsageSummary;
  latestThinking?: string;
  latestText?: string;
  finalText?: string;
  stderrTail?: string;
  toolCalls?: DshToolCallTrace[];
  thinkingBlocks?: string[];
}

export interface DshStatusResult {
  installed: boolean;
  version?: string;
  runtimeCommand?: string;
  runtimeArgsPrefix?: string[];
  profile: string;
  configuredDefault?: {
    provider: string;
    model: string;
    reasoningEffort?: string;
  };
  effectiveDefault: {
    provider: string;
    model: string;
    reasoningEffort?: string;
  };
  maxConcurrency: number;
  runningJobsCount: number;
  providers: DshProviderCatalog[];
  activeJobs: DshJobSummary[];
  recentJobs: DshJobSummary[];
  errorMessage?: string;
}

export interface DelegateToDshRequest {
  task: string;
  cwd: string;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  permissionMode?: DshPermissionMode;
  sessionId?: string;
  background?: boolean;
  waitSeconds?: number;
  timeoutMs?: number;
  label?: string;
  profile?: string;
  includeTrace?: boolean;
}

/** 永久存入 SQLite 的跨会话问答档案记录（独立于 persona-streams 滑动窗口，不随反刍裁剪删除） */
export interface DialogueHistoryRecord {
  turnId: string;
  sessionId: string;
  sourceAgent: string;
  workspaceLabel: string;
  workspacePath: string;
  userQuery: string;
  assistantSummary: string;
  mentionedFiles: string[];
  createdAt: string;
  updatedAt: string;
}

/** 跨会话对话 FTS5 检索命中条目 */
export interface DialogueSearchHit {
  turnId: string;
  sessionId: string;
  sourceAgent: string;
  workspaceLabel: string;
  mentionedFiles: string[];
  userQuery: string;
  assistantSummary: string;
  snippet: string;
  matchedIn: "query" | "reply" | "file" | "workspace";
  score: number;
  createdAt: string;
  conversationUri?: string;
}
