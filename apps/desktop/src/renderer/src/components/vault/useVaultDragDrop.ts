/**
 * 文件台列表拖拽（Drag & Drop）组合式函数：
 * - 内部拖拽：文件行 → 目录（默认移动，按住 Ctrl/⌘ 为复制），含合法性校验（canDropVaultFileOnFolder）
 * - 外部拖入：系统文件/文件夹拖到整个面板（导入）或某个目录（导入到该目录）
 * - 拖拽悬停在折叠目录头部 550ms 后自动展开；离开目录时用 45ms 延迟清除高亮，避免子元素间闪烁
 *
 * 本模块只管理拖拽状态与事件处理，具体“移动/复制/导入”动作通过回调交给宿主组件（VaultListPane）向上 emit。
 */
import { ref } from "vue";
import {
  VAULT_INTERNAL_DRAG_MIME,
  canDropVaultFileOnFolder,
  type VaultDragPayload,
  type VaultFolderTarget
} from "./vaultTransferRules.js";
import type { DecoratedEntry, FolderTreeNode } from "./vaultTreeTypes.js";

/** 目录头部悬停多久后自动展开（毫秒） */
const AUTO_EXPAND_DELAY_MS = 550;
/** 离开目录后延迟清除高亮的时间（毫秒），用于吸收子元素之间的 dragleave 抖动 */
const CLEAR_DROP_DELAY_MS = 45;

export interface VaultDragDropOptions {
  /** 目录当前是否已展开（用于决定是否需要自动展开） */
  isFolderExpanded: (key: string) => boolean;
  /** 展开目录（含其祖先链） */
  expandFolderKey: (key: string) => void;
  /** 内部文件移动到目录 */
  onMoveFile: (payload: { id: string; target: VaultFolderTarget }) => void;
  /** 内部文件复制到目录 */
  onCopyFileToFolder: (payload: { id: string; target: VaultFolderTarget }) => void;
  /** 外部文件拖入到指定目录 */
  onDropExternalToFolder: (payload: { paths: string[]; files: File[]; target: VaultFolderTarget }) => void;
  /** 外部文件拖入到面板空白处（拿到本地路径时走导入） */
  onSubmitPaths: (paths: string[]) => void;
  /** 外部文件拖入但无本地路径（浏览器模式）时走上传 */
  onUploadBrowserFiles: (files: File[]) => void;
}

/**
 * 创建拖拽状态与处理函数。须在组件 setup 内调用。
 */
export function useVaultDragDrop(options: VaultDragDropOptions) {
  /** 外部文件正悬停在整个面板上（用于显示“拖入导入”提示态） */
  const dragging = ref(false);
  /** 正在被拖拽的内部文件 */
  const draggingFile = ref<VaultDragPayload | null>(null);
  const dropTargetFolderKey = ref<string | null>(null);
  const dropMode = ref<"move" | "copy">("move");

  let autoExpandTimer: number | undefined;
  let autoExpandTargetKey = "";
  let clearDropTimer: number | undefined;

  function cancelAutoExpand() {
    if (autoExpandTimer) {
      window.clearTimeout(autoExpandTimer);
      autoExpandTimer = undefined;
    }
    autoExpandTargetKey = "";
  }

  function cancelClearDropTarget() {
    if (clearDropTimer) {
      window.clearTimeout(clearDropTimer);
      clearDropTimer = undefined;
    }
  }

  function scheduleClearDropTarget(leavingKey: string) {
    cancelClearDropTarget();
    clearDropTimer = window.setTimeout(() => {
      clearDropTimer = undefined;
      if (dropTargetFolderKey.value === leavingKey) {
        dropTargetFolderKey.value = null;
        cancelAutoExpand();
      }
    }, CLEAR_DROP_DELAY_MS);
  }

  /** 重置全部拖拽状态与定时器（拖拽结束、放下、组件失活/卸载时调用） */
  function clearDragState() {
    dragging.value = false;
    draggingFile.value = null;
    dropTargetFolderKey.value = null;
    dropMode.value = "move";
    cancelAutoExpand();
    cancelClearDropTarget();
  }

  function isExternalFileDrag(e: DragEvent): boolean {
    if (draggingFile.value) return false;
    const types = e.dataTransfer?.types;
    if (!types) return false;
    const arr = Array.from(types);
    return arr.includes("Files") && !arr.includes(VAULT_INTERNAL_DRAG_MIME);
  }

  function readInternalDragPayload(e: DragEvent): VaultDragPayload | null {
    if (draggingFile.value) return draggingFile.value;
    try {
      const raw = e.dataTransfer?.getData(VAULT_INTERNAL_DRAG_MIME);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<VaultDragPayload>;
      if (parsed.id && parsed.folderKey) {
        return {
          id: String(parsed.id),
          folderKey: String(parsed.folderKey),
          shortName: String(parsed.shortName || "")
        };
      }
    } catch {
      // Ignore malformed payload
    }
    return null;
  }

  function onFileDragStart(e: DragEvent, entry: DecoratedEntry) {
    const payload: VaultDragPayload = {
      id: entry.item.id,
      folderKey: entry.folder.key,
      shortName: entry.shortName
    };
    draggingFile.value = payload;
    dragging.value = false;
    dropTargetFolderKey.value = null;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "copyMove";
      e.dataTransfer.setData(VAULT_INTERNAL_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData("text/plain", entry.shortName);
    }
  }

  function onFileDragEnd() {
    clearDragState();
  }

  function scheduleFolderAutoExpand(node: FolderTreeNode) {
    if (options.isFolderExpanded(node.key)) {
      cancelAutoExpand();
      return;
    }
    if (autoExpandTargetKey === node.key && autoExpandTimer) return;
    cancelAutoExpand();
    autoExpandTargetKey = node.key;
    autoExpandTimer = window.setTimeout(() => {
      autoExpandTimer = undefined;
      autoExpandTargetKey = "";
      options.expandFolderKey(node.key);
    }, AUTO_EXPAND_DELAY_MS);
  }

  function onFolderDragOver(e: DragEvent, node: FolderTreeNode, zone: "header" | "body") {
    cancelClearDropTarget();
    if (draggingFile.value) {
      const mode: "move" | "copy" = e.ctrlKey || e.metaKey ? "copy" : "move";
      if (!canDropVaultFileOnFolder(draggingFile.value, node.key, mode)) {
        e.stopPropagation();
        dropTargetFolderKey.value = null;
        cancelAutoExpand();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      dragging.value = false;
      dropTargetFolderKey.value = node.key;
      dropMode.value = mode;
      if (e.dataTransfer) e.dataTransfer.dropEffect = mode;
      if (zone === "header") scheduleFolderAutoExpand(node);
      else cancelAutoExpand();
      return;
    }

    if (isExternalFileDrag(e)) {
      e.preventDefault();
      e.stopPropagation();
      dragging.value = false;
      dropTargetFolderKey.value = node.key;
      dropMode.value = "copy";
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      if (zone === "header") scheduleFolderAutoExpand(node);
      else cancelAutoExpand();
    }
  }

  function onFolderDragLeave(e: DragEvent, node: FolderTreeNode) {
    const current = e.currentTarget as HTMLElement | null;
    const related = e.relatedTarget as Node | null;
    const sectionEl = current?.closest(".vault-tree-section");
    if (sectionEl && related && sectionEl.contains(related)) {
      return;
    }
    scheduleClearDropTarget(node.key);
  }

  function onFolderDrop(e: DragEvent, node: FolderTreeNode) {
    const target: VaultFolderTarget = {
      key: node.key,
      isManaged: node.isManaged,
      dirPath: node.dirPath,
      label: node.label
    };

    const internal = readInternalDragPayload(e);
    if (internal) {
      e.preventDefault();
      e.stopPropagation();
      const mode: "move" | "copy" = e.ctrlKey || e.metaKey ? "copy" : "move";
      const allowed = canDropVaultFileOnFolder(internal, node.key, mode);
      clearDragState();
      if (!allowed) return;
      if (mode === "copy") {
        options.onCopyFileToFolder({ id: internal.id, target });
      } else {
        options.onMoveFile({ id: internal.id, target });
      }
      return;
    }

    const files = Array.from(e.dataTransfer?.files || []);
    clearDragState();
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
    options.onDropExternalToFolder({ paths, files, target });
  }

  function onPaneDragOver(e: DragEvent) {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragging.value = true;
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  }

  function onPaneDragLeave() {
    dragging.value = false;
  }

  function onPaneDrop(e: DragEvent) {
    const wasInternal = Boolean(readInternalDragPayload(e));
    clearDragState();
    if (wasInternal) return;
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;

    const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
    if (paths.length > 0) {
      options.onSubmitPaths(paths);
    } else {
      options.onUploadBrowserFiles(files);
    }
  }

  return {
    dragging,
    draggingFile,
    dropTargetFolderKey,
    dropMode,
    clearDragState,
    onFileDragStart,
    onFileDragEnd,
    onFolderDragOver,
    onFolderDragLeave,
    onFolderDrop,
    onPaneDragOver,
    onPaneDragLeave,
    onPaneDrop
  };
}
