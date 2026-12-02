export type AssetKind = "brick" | "note" | "file";
export type NoteTopic = "prefs" | "pitfalls" | "patterns" | "refs";
export type SourceMode = "managed" | "linked";
export type OpenMode = "inline_edit" | "external_app";
export type VaultSubKind = "light_text" | "heavy_doc";
export type IndexStatus =
  | "ready"
  | "pending"
  | "unsupported_binary"
  | "scanned_no_text"
  | "missing_source"
  | "error";

export interface SensitiveWarning {
  label: string;
  rule: string;
  sample: string;
}

export interface RedLightAlert {
  id: string;
  kind: AssetKind;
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
}

export interface NoteMeta {
  id: string;
  title: string;
  aliases: string[];
  topic: string;
  topicLabel: string;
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
  chunkCount: number;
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
  sourceMode: SourceMode;
  openMode: OpenMode;
  ext: string;
  resolvedPath: string;
  indexStatus: IndexStatus;
  tags: string[];
  snippet: string;
  companionPreview: string;
  chunkCount: number;
  score: number;
  updatedAt: string;
}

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

export interface VaultFileDetail {
  asset: VaultAsset;
  companionMarkdown: string;
  inlineContent?: string;
  chunks: VaultChunkSummary[];
}

export interface VaultHealthReport {
  checked: number;
  missing: number;
  reindexed: number;
}

export interface ReconcileReport {
  syncedBricks: number;
  syncedNotes: number;
  removedStale: number;
}
