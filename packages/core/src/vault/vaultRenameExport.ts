/**
 * 文件台（Document Vault）重命名与导出能力聚合桶出口：
 * 将单文件重命名、目录重命名与导出拆分为三个 <=350 行的独立子模块并保持外部导入一致。
 */
export {
  renameVaultFile,
  type RenameVaultFilePayload,
  type RenameVaultFileResult
} from "./vaultRenameFile.js";
export {
  renameVaultCustomFolder,
  type RenameVaultFolderPayload,
  type RenameVaultFolderResult
} from "./vaultRenameFolder.js";
export {
  exportVaultFile,
  exportVaultFolder,
  type ExportVaultFilePayload,
  type ExportVaultFileResult,
  type ExportVaultFolderPayload,
  type ExportVaultFolderResult
} from "./vaultExport.js";
