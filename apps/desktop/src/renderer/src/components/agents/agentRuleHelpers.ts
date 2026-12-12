/**
 * Agent 规则工作台纯类型与展示辅助函数（零 Vue/Electron 运行时依赖）：
 * - 统一全局规则与项目级规则的视图元数据映射、路径缩写、图标回退与状态文案计算
 */
import type {
  AgentGlobalRuleEntry,
  AgentRuleBackupEntry,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey
} from "@myvibe/core";
import { getBuiltinAgentIconDataUrl } from "../../utils/agentBrandMarks.js";

export type ScopeMode = "global" | "project";
export type AgentFilterMode = "installed" | "configured" | "synced" | "all";

export interface RuleDiffOverlay {
  mode: "backup" | "sync";
  title: string;
  subtitle: string;
  beforeText: string;
  afterText: string;
  backupId?: string;
  syncEnabledNext?: boolean;
}

export interface ActiveRuleMeta {
  iconSrc: string;
  title: string;
  badges: string[];
  subtitle: string;
  editable: boolean;
  fileExists: boolean;
  syncSupported: boolean;
  syncEnabled: boolean;
  hasSyncedBlock: boolean;
  fileName: string;
  filePath: string;
  sizeBytes: number;
}

const VALID_PROJECT_KEYS = new Set<ProjectRuleFileKey>([
  "AGENTS.md",
  "CLAUDE.md",
  ".cursorrules",
  "CODEBUDDY.md"
]);

const PROJECT_ICON_MAP: Record<ProjectRuleFileKey, { id: string; name: string }> = {
  "AGENTS.md": { id: "antigravity-plugin", name: "AGENTS" },
  "CLAUDE.md": { id: "claude-code", name: "Claude" },
  ".cursorrules": { id: "cursor", name: "Cursor" },
  "CODEBUDDY.md": { id: "codebuddy", name: "CodeBuddy" }
};

export function isProjectFileKey(val: unknown): val is ProjectRuleFileKey {
  return typeof val === "string" && VALID_PROJECT_KEYS.has(val as ProjectRuleFileKey);
}

export function resolveAgentIcon(entry: AgentGlobalRuleEntry): string {
  return entry.iconDataUrl || getBuiltinAgentIconDataUrl(entry.id, entry.name);
}

export function resolveProjectRuleIcon(fileKey: ProjectRuleFileKey): string {
  const spec = PROJECT_ICON_MAP[fileKey] || { id: fileKey, name: fileKey };
  return getBuiltinAgentIconDataUrl(spec.id, spec.name);
}

export function formatCompactPath(fp: string): string {
  return (fp || "")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+\\/i, "~/")
    .replace(/^\/(?:Users|home)\/[^/]+\//, "~/")
    .replace(/\\/g, "/");
}

export function formatBackupTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function backupReasonLabel(reason: AgentRuleBackupEntry["reason"]): string {
  if (reason === "sync") return "同步前";
  if (reason === "restore") return "回滚前";
  return "保存前";
}

export function agentStatusLabel(entry: AgentGlobalRuleEntry): string {
  if (entry.syncEnabled) return "已同步";
  if (!entry.editable) return "内置库";
  if (entry.fileExists) return entry.sizeBytes > 0 ? "已配置" : "空文件";
  if (entry.clientInstalled) return "待创建";
  return "未安装";
}

export function agentStatusClass(entry: AgentGlobalRuleEntry): string {
  if (entry.syncEnabled) return "is-synced";
  if (entry.fileExists && entry.sizeBytes > 0) return "is-existing";
  if (entry.fileExists || entry.clientInstalled) return "is-installed";
  return "is-absent";
}

export function projectStatusLabel(entry: ProjectAgentRuleEntry): string {
  if (entry.syncEnabled) return "已同步";
  if (entry.fileExists) return "已配置";
  return "待创建";
}

export function projectStatusClass(entry: ProjectAgentRuleEntry): string {
  if (entry.syncEnabled) return "is-synced";
  if (entry.fileExists) return "is-existing";
  return "is-installed";
}
