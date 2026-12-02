/**
 * @myvibe/core 统一出口：汇总模式类型、SQLite/FTS5 数据库、安全扫描、
 * 模块一（代码轮子与四层经验库）、文本提取 Worker、模块二（双源文档工作台）及导出导入包能力。
 */
export * from "./schemas/index.js";
export {
  closeAllDatabases,
  closeDatabase,
  getDatabase,
  tokenizeForFts,
  buildFtsMatchQueries
} from "./db/database.js";
export {
  checkOutboundRedLight,
  scanCouplingWarnings,
  scanSensitivePatterns
} from "./security/scanner.js";
export {
  BRICK_ID_RE,
  CORE_VERSION,
  deleteBrick,
  ensureRepoInitialized,
  getBrick,
  getBricksRoot,
  getStatus,
  listBricks,
  publishBrick,
  readAllBricks,
  regenerateCatalog,
  resolveBrickId,
  syncBrickToDb,
  type PublishBrickPayload,
  type PublishBrickResult
} from "./bricks/bricksStore.js";
export {
  deleteNote,
  ensureNotesInitialized,
  getNote,
  getNotesRoot,
  getNotesStats,
  listNotes,
  readAllNotes,
  regenerateNotesCatalog,
  resolveNoteId,
  saveNote,
  syncNoteToDb,
  type SaveNotePayload,
  type SaveNoteResult
} from "./bricks/notesStore.js";
export { reconcileDiskAssetsToDb } from "./bricks/reconcile.js";
export {
  buildProgressiveIndex,
  detectWorkspaceStack,
  recallContext,
  type RecallContextResult
} from "./bricks/recall.js";
export { classifyExtension, extractFileText, isHeavyExtractExt } from "./extractors/extractText.js";
export { extractFileInBackground, terminateExtractWorker } from "./extractors/workerRunner.js";
export {
  deleteVaultFile,
  getBlobsDir,
  getCompanionNote,
  getCompanionNotesDir,
  getVaultAssetPath,
  getVaultFileDetail,
  ingestVaultDirectory,
  ingestVaultFile,
  listVaultFiles,
  readFileChunk,
  refreshVaultHealth,
  relocateVaultFile,
  saveCompanionNote,
  saveLightTextContent,
  searchVault
} from "./vault/vaultStore.js";
export {
  exportMyVibeBundle,
  importMyVibeBundle,
  type ExportBundleOptions,
  type ExportBundleResult
} from "./vault/bundle.js";
