/**
 * 文件台拖拽转移与 Ctrl+C / Ctrl+V 粘贴目标解析的纯函数规则模块：
 * - 无 Vue / Electron 运行时依赖，同时供渲染进程交互与桌面单元测试复用
 */
export interface VaultFolderTarget {
  key: string;
  isManaged: boolean;
  dirPath: string;
  label: string;
}

export interface VaultDragPayload {
  id: string;
  folderKey: string;
  shortName: string;
}

export const VAULT_INTERNAL_DRAG_MIME = "application/x-myvibe-vault-file";

/** 判定文件拖拽释放到目标文件夹是否合法（移动禁止落入原文件夹，Ctrl+拖拽复制允许落入原文件夹生成副本） */
export function canDropVaultFileOnFolder(
  drag: VaultDragPayload | null,
  targetFolderKey: string,
  mode: "move" | "copy"
): boolean {
  if (!drag || !drag.id || !targetFolderKey) return false;
  if (mode === "move" && drag.folderKey.toLowerCase() === targetFolderKey.toLowerCase()) {
    return false;
  }
  return true;
}

/** 解析内部副本粘贴的目标文件夹：优先鼠标选中的目录 -> 当前文件所属目录 -> 兜底本地托管库 */
export function resolveInternalPasteTarget(
  selectedFolder: VaultFolderTarget | null,
  selectedFileFolder: VaultFolderTarget | null
): VaultFolderTarget {
  if (selectedFolder) return selectedFolder;
  if (selectedFileFolder) return selectedFileFolder;
  return {
    key: "managed:__root",
    isManaged: true,
    dirPath: "",
    label: "本地托管库"
  };
}

/** 规范化本地路径用于内部 Ctrl+C 与系统剪贴板读取结果比对 */
export function normalizeClientPathForMatch(rawPath: string): string {
  return String(rawPath || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}
