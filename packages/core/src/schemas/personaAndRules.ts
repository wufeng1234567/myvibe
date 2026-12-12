/**
 * 开发者画像（Persona 2.0）、跨 Agent 全局/项目规则文件同步与跨会话对话档案检索领域契约。
 */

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
  | "correction" | "choice" | "workflow" | "ui_taste" | "edit_diff" | "git_scan" | "dialogue_turn";

/** 网关异常分级错误码（用于 MCP 轻提示与桌面端显式排障告警） */
export type PersonaGatewayErrorCode =
  | "NONE" | "CONNECTION_FAILED" | "AUTH_INVALID" | "QUOTA_EXCEEDED"
  | "MODEL_UNAVAILABLE" | "PARSE_ERROR" | "UNKNOWN_ERROR";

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

export interface AgentGlobalRuleDetail { entry: AgentGlobalRuleEntry; content: string; }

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
  skippedReason?: "already_running" | "disabled" | "empty_queue";
  errorCode?: PersonaGatewayErrorCode;
  errorMessage?: string;
  trace?: PersonaReflectionTrace;
}

export interface PersonaGatewayRecoveryOptions {
  autoReflect?: boolean;
  forceProbe?: boolean;
  timeoutMs?: number;
  onProgress?: (trace: PersonaReflectionTrace) => void;
}

export interface PersonaGatewayRecoveryResult {
  probed: boolean;
  gatewayOnline: boolean;
  recoveredFromError: boolean;
  reflectionTriggered: boolean;
  reflectionResult?: PersonaReflectionResult;
  pendingCount: number;
  runtime: PersonaRuntimeState;
}

export interface MultiAgentSyncReport { scannedFiles: number; importedTurns: number; byAgent: Record<string, number>; }

/** 单份历史快照的完整正文（只读详情） */
export interface RuleBackupDetail {
  backupId: string;
  createdAt: string;
  sizeBytes: number;
  reason: "save" | "sync" | "restore";
  content: string;
}

/** 开关画像同步前的零写盘预览 */
export interface RuleSyncPreviewResult { currentContent: string; nextContent: string; changed: boolean; }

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

export interface ProjectAgentRuleDetail { entry: ProjectAgentRuleEntry; content: string; }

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
