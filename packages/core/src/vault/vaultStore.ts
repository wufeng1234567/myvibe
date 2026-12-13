/**
 * 模块二（杂乱文件管理与检索台）兼容桶出口：
 * 汇总重导出单向无环拆分的 5 个子模块与文件夹白名单模块，保持外部导入与类型签名 100% 兼容。
 */
export {
  assertAllowedVaultDirectory,
  createVaultCustomFolder,
  deleteVaultCustomFolder,
  listVaultCustomFolders,
  listWatchedFolders,
  normalizeCandidatePath,
  registerWatchedFolder,
  removeWatchedFolder,
  resolveVaultFolderPath
} from "./vaultFolders.js";
export { migrateLegacyManagedBlobs, resolveManagedSubDirAbsPath } from "./managedPaths.js";
export {
  expandVaultInputPaths,
  getBlobsDir,
  getCompanionNotesDir,
  resolveVaultSourcePath,
  type VaultAssetDbRow
} from "./vaultCommon.js";
export {
  ingestVaultBuffers,
  ingestVaultDirectory,
  ingestVaultFile,
  ingestVaultFileUnlocked,
  ingestVaultMixedPaths,
  type IngestVaultFilePayload
} from "./vaultIngest.js";
export {
  countVaultFiles,
  deleteVaultFile,
  getCompanionNote,
  getVaultAssetPath,
  getVaultFileDetail,
  getVaultRelativeImageAsset,
  listVaultFiles,
  readFileChunk,
  refreshVaultHealth,
  relocateVaultFile,
  relocateVaultFileSmart,
  saveCompanionNote,
  saveLightTextContent,
  syncWatchedFolders,
  toggleVaultFilePin
} from "./vaultCrudAndHealth.js";
export { searchVault } from "./vaultSearch.js";
export {
  copyBuffersToVaultFolder,
  copyPathsToVaultFolder,
  copyVaultFileToFolder,
  createVaultTextFile,
  moveVaultFileToFolder
} from "./vaultTransferOps.js";
export {
  exportVaultFile,
  exportVaultFolder,
  renameVaultCustomFolder,
  renameVaultFile,
  type ExportVaultFilePayload,
  type ExportVaultFileResult,
  type ExportVaultFolderPayload,
  type ExportVaultFolderResult,
  type RenameVaultFilePayload,
  type RenameVaultFileResult,
  type RenameVaultFolderPayload,
  type RenameVaultFolderResult
} from "./vaultRenameExport.js";
export {
  QUICK_NOTE_ARCHIVED_TAG,
  QUICK_NOTE_ARCHIVE_DIR,
  QUICK_NOTE_DIR,
  archiveQuickNote,
  buildQuickNoteFileName,
  countPendingQuickNotes,
  createQuickNote,
  listQuickNotes,
  updateVaultTextFile,
  type ArchiveQuickNoteResult,
  type CreateQuickNotePayload,
  type ListQuickNotesOptions,
  type QuickNoteItem,
  type QuickNotesListResult,
  type UpdateVaultTextFilePayload
} from "./quickNotes.js";
