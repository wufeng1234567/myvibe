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
export {
  buildProgressiveIndex,
  detectWorkspaceStack,
  recallContext,
  type RecallContextResult
} from "./bricks/recall.js";
export { classifyExtension, extractFileText } from "./extractors/extractText.js";
export {
  deleteVaultFile,
  getBlobsDir,
  getCompanionNote,
  getCompanionNotesDir,
  getVaultFileDetail,
  ingestVaultDirectory,
  ingestVaultFile,
  listVaultFiles,
  readFileChunk,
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
