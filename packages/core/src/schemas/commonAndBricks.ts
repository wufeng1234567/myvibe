/**
 * 通用资产分类、安全扫描告警、代码积木（Bricks）、经验笔记（Notes）与数据仓同步领域契约。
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

export interface ApplyBrickResult {
  brickId: string;
  targetDir: string;
  writtenFiles: string[];
  skippedFiles: string[];
}

export interface ReconcileReport {
  syncedBricks: number;
  syncedNotes: number;
  removedStale: number;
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
