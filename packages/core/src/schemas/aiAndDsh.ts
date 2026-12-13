/**
 * 本地/兼容 AI 网关（Magpie / OpenAI-Compatible）、文档多模态分析与 DeepSeek Harness (dsh) 委派领域契约。
 */
import type { NoteTopic } from "./commonAndBricks.js";
import type { VaultAsset } from "./vaultAndGenerator.js";

export type ModelInputModality = "text" | "image" | "video" | "pdf" | "audio";

export interface AiGatewayConfig {
  preset: "magpie" | "openai-compatible";
  baseUrl: string;
  apiKey: string;
  defaultTextModel: string;
  defaultVisionModel: string;
  /** 随手记智能整理专用模型；空串或未设置时自动选用轻量 Flash 档低成本模型 */
  quickNoteModel?: string;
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
