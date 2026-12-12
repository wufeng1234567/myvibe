/**
 * 双源文档工作台（Document Vault）、富预览模型与多格式文件生成器（Generator）领域契约。
 */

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
