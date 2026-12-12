/**
 * 文档工作台「传输」组合式函数模块：
 * - Ctrl+C 内部复制 / 系统剪贴板写入，Ctrl+V 粘贴（文件流、本地路径文本、原生 DropList、内部副本兜底）
 * - 文件树内拖拽复制 / 移动、外部文件拖入指定目录
 * - 浏览器 Buffer 上传（Web 调试环境）与导入队列（入库确认弹窗）
 *
 * 约束：不持有任何隐藏全局状态；所有依赖（列表刷新、选中、通知等）均由调用方以参数注入。
 */
import type { SourceMode, VaultAsset, VaultFileDetail, VaultTargetFolder } from "@myvibe/core";
import { ref, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { extractFolderAndShortName } from "./vaultTreeBuilder.js";
import {
  normalizeClientPathForMatch,
  resolveInternalPasteTarget,
  type VaultFolderTarget
} from "./vaultTransferRules.js";

/** 左侧列表面板对外暴露的方法子集（结构化类型，避免在 .ts 中依赖 .vue 组件类型） */
export interface VaultListPaneApi {
  revealTransferResult(asset: VaultAsset, targetKey?: string): Promise<void> | void;
  selectFolderKey(key: string | null): void;
  expandFolderKey(key: string): void;
  revealFolderKey(key: string, sourceMode: "managed" | "linked"): Promise<void> | void;
}

export interface UseVaultTransferOptions {
  notify: (msg: string, isError?: boolean) => void;
  refreshStatus: () => void;
  reloadList: () => Promise<void>;
  selectItem: (id: string, matchedLocator?: string) => Promise<void>;
  /** 在全量/当前列表中按 id 查找资产 */
  findAssetById: (id: string | null) => VaultAsset | undefined;
  flushPendingInlineSave: () => void;
  selectedId: Ref<string | null>;
  detail: Ref<VaultFileDetail | null>;
  inlineDraft: Ref<string>;
  savedInlineBaseline: Ref<string>;
  activeMatchedLocator: Ref<string>;
  selectedFolderTarget: Ref<VaultFolderTarget | null>;
  listPaneRef: { readonly value: VaultListPaneApi | null };
}

export function toCoreTarget(target: VaultFolderTarget): VaultTargetFolder {
  return {
    sourceMode: target.isManaged ? "managed" : "linked",
    dirPath: target.dirPath
  };
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function encodeBrowserFilesForUpload(
  files: File[]
): Promise<Array<{ fileName: string; base64: string }>> {
  const encoded: Array<{ fileName: string; base64: string }> = [];
  for (const f of files) {
    const buf = await f.arrayBuffer();
    const relName = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const fallbackName =
      relName || `粘贴文件_${Date.now()}.${(f.type.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "")}`;
    encoded.push({ fileName: fallbackName, base64: arrayBufferToBase64(buf) });
  }
  return encoded;
}

/**
 * 文件传输组合式函数：复制 / 粘贴 / 拖拽 / 缓冲上传 / 导入队列。
 * 返回值中的 ref 可直接在模板中使用（顶层解构自动解包）。
 */
export function useVaultTransfer(opts: UseVaultTransferOptions) {
  const { notify, listPaneRef } = opts;

  const pendingPaths = ref<string[]>([]);
  const pendingFileCount = ref(0);
  const pendingFolderCount = ref(0);
  const internalCopiedAsset = ref<{ id: string; shortName: string; normalizedPath: string } | null>(null);
  let clipboardWritePromise: Promise<unknown> | null = null;

  function getAssetFolderTarget(asset: VaultAsset | undefined): VaultFolderTarget | null {
    if (!asset) return null;
    const dec = extractFolderAndShortName(asset);
    return {
      key: dec.folder.key,
      isManaged: dec.folder.isManaged,
      dirPath: dec.folder.dirPath,
      label: dec.folder.label
    };
  }

  function clearPendingIngest() {
    pendingPaths.value = [];
    pendingFileCount.value = 0;
    pendingFolderCount.value = 0;
  }

  // ───────────── 导入队列（路径 → 确认弹窗 → 入库） ─────────────

  async function inspectAndQueuePaths(rawPaths: string[]) {
    const cleaned = rawPaths.map((s) => s.trim()).filter(Boolean);
    if (cleaned.length === 0) return;

    const summary = await runWithErrorToast(notify, () => window.myvibe.inspectPaths(cleaned));
    if (!summary) return;

    if (summary.fileCount === 0) {
      if (summary.invalidPaths.length > 0) {
        notify(`未找到有效路径：${summary.invalidPaths[0]}`, true);
      } else {
        notify("所选文件夹内没有可导入的文件", true);
      }
      return;
    }

    pendingPaths.value = cleaned;
    pendingFileCount.value = summary.fileCount;
    pendingFolderCount.value = summary.folderCount;
  }

  async function pickFilesDialog() {
    const picked = await runWithErrorToast(notify, () => window.myvibe.pickFiles());
    if (picked && picked.length > 0) {
      await inspectAndQueuePaths(picked);
    }
  }

  async function pickFolderDialog() {
    const dir = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择要导入的文件夹"));
    if (dir) {
      await inspectAndQueuePaths([dir]);
    }
  }

  async function confirmIngest(sourceMode: SourceMode, tagsText: string) {
    const paths = [...pendingPaths.value];
    const tags = tagsText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    clearPendingIngest();

    const res = await runWithErrorToast(notify, () =>
      window.myvibe.ingestVaultMixed({ paths, sourceMode, tags, recursive: true })
    );
    if (!res) return;

    await opts.reloadList();
    opts.refreshStatus();
    if (res.imported.length > 0) {
      await opts.selectItem(res.imported[0].id);
      const skipHint = res.skipped.length > 0 ? `（跳过 ${res.skipped.length} 项）` : "";
      notify(`已入库 ${res.imported.length} 个文件${skipHint}`);
    }
  }

  // ───────────── 浏览器 Buffer 上传 ─────────────

  async function ingestBrowserFiles(files: File[]) {
    if (files.length === 0) return;
    const encoded = await encodeBrowserFilesForUpload(files);
    const imported = await runWithErrorToast(notify, () => window.myvibe.ingestVaultBuffers({ files: encoded }));
    if (!imported || imported.length === 0) return;
    await opts.reloadList();
    opts.refreshStatus();
    await opts.selectItem(imported[0].id);
    notify(`已入库 ${imported.length} 个文件`);
  }

  async function copyBuffersIntoFolder(files: File[], target: VaultFolderTarget) {
    if (files.length === 0) return;
    const encoded = await encodeBrowserFilesForUpload(files);
    const imported = await runWithErrorToast(notify, () =>
      window.myvibe.copyBuffersToFolder({ files: encoded, target: toCoreTarget(target) })
    );
    if (!imported || imported.length === 0) return;
    await opts.reloadList();
    await listPaneRef.value?.revealTransferResult(imported[0], target.key);
    opts.refreshStatus();
    await opts.selectItem(imported[0].id);
    notify(`已复制到「${target.label}」（${imported.length} 项）`);
  }

  // ───────────── 复制 / 移动 ─────────────

  function copyVaultAssetToClipboard(id: string) {
    const asset = opts.findAssetById(id);
    if (!asset) return;
    const dec = extractFolderAndShortName(asset);
    internalCopiedAsset.value = {
      id: asset.id,
      shortName: dec.shortName,
      normalizedPath: normalizeClientPathForMatch(asset.resolvedPath)
    };
    clipboardWritePromise = window.myvibe
      .writeClipboardPaths(asset.resolvedPath ? [asset.resolvedPath] : [])
      .catch(() => ({ ok: false }))
      .finally(() => {
        clipboardWritePromise = null;
      });
    notify(`已复制「${dec.shortName}」`);
  }

  async function handleCopyVaultFileToFolder(payload: { id: string; target: VaultFolderTarget }) {
    const copied = await runWithErrorToast(notify, () =>
      window.myvibe.copyVaultFile({ id: payload.id, target: toCoreTarget(payload.target) })
    );
    if (!copied) return;
    await opts.reloadList();
    await listPaneRef.value?.revealTransferResult(copied, payload.target.key);
    opts.refreshStatus();
    await opts.selectItem(copied.id);
    notify(`已复制到「${payload.target.label}」`);
  }

  async function handleMoveVaultFile(payload: { id: string; target: VaultFolderTarget }) {
    if (opts.detail.value?.asset.id === payload.id && opts.inlineDraft.value !== opts.savedInlineBaseline.value) {
      opts.flushPendingInlineSave();
    }
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.moveVaultFile({ id: payload.id, target: toCoreTarget(payload.target) })
    );
    if (!res || res.unchanged) return;
    await opts.reloadList();
    await listPaneRef.value?.revealTransferResult(res.asset, payload.target.key);
    opts.refreshStatus();
    if (opts.selectedId.value === res.asset.id) {
      await opts.selectItem(res.asset.id, opts.activeMatchedLocator.value);
    }
    const movedShortName = extractFolderAndShortName(res.asset).shortName;
    const renameHint = res.renamedFrom ? `（重命名为 ${movedShortName}）` : "";
    notify(`已移动到「${payload.target.label}」${renameHint}`);
  }

  async function copyPathsIntoFolder(paths: string[], target: VaultFolderTarget) {
    const cleaned = paths.map((s) => s.trim()).filter(Boolean);
    if (cleaned.length === 0) return;
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.copyPathsToFolder({
        paths: cleaned,
        target: toCoreTarget(target),
        recursive: true
      })
    );
    if (!res) return;
    await opts.reloadList();
    if (res.imported.length > 0) {
      await listPaneRef.value?.revealTransferResult(res.imported[0], target.key);
    } else {
      listPaneRef.value?.expandFolderKey(target.key);
    }
    opts.refreshStatus();
    if (res.imported.length > 0) {
      await opts.selectItem(res.imported[0].id);
      const skipHint = res.skipped.length > 0 ? `，跳过 ${res.skipped.length} 项` : "";
      notify(`已复制到「${target.label}」（${res.imported.length} 项${skipHint}）`);
    } else if (res.skipped.length > 0) {
      notify(`未找到可复制的有效文件：${res.skipped[0]}`, true);
    } else {
      notify(`已复制到「${target.label}」`);
    }
  }

  async function handleDropExternalToFolder(payload: {
    paths: string[];
    files: File[];
    target: VaultFolderTarget;
  }) {
    if (payload.paths.length > 0) {
      await copyPathsIntoFolder(payload.paths, payload.target);
    } else if (payload.files.length > 0) {
      await copyBuffersIntoFolder(payload.files, payload.target);
    }
  }

  // ───────────── 粘贴 ─────────────

  /** 内部副本粘贴：目标目录优先级 = 鼠标选中目录 → 当前文件所属目录 → 本地托管根 */
  async function pasteInternalCopy(copiedId: string, folderTarget: VaultFolderTarget | null) {
    const selectedFileFolder = getAssetFolderTarget(opts.findAssetById(opts.selectedId.value));
    const target = resolveInternalPasteTarget(folderTarget, selectedFileFolder);
    await handleCopyVaultFileToFolder({ id: copiedId, target });
  }

  async function pasteResolvedPaths(
    paths: string[],
    folderTarget: VaultFolderTarget | null
  ): Promise<boolean> {
    if (paths.length === 0) return false;
    const copied = internalCopiedAsset.value;
    const isSingleInternalCopy =
      paths.length === 1 &&
      Boolean(copied) &&
      normalizeClientPathForMatch(paths[0]) === copied!.normalizedPath &&
      Boolean(opts.findAssetById(copied!.id));

    if (isSingleInternalCopy && copied) {
      await pasteInternalCopy(copied.id, folderTarget);
      return true;
    }

    internalCopiedAsset.value = null;
    if (folderTarget) {
      await copyPathsIntoFolder(paths, folderTarget);
    } else {
      await inspectAndQueuePaths(paths);
    }
    return true;
  }

  async function executePaste(e: ClipboardEvent | null, explicitTarget?: VaultFolderTarget | null) {
    const folderTarget = explicitTarget ?? opts.selectedFolderTarget.value;
    const dtFiles = Array.from(e?.clipboardData?.files || []);
    if (dtFiles.length > 0) {
      e?.preventDefault();
      const localPaths = dtFiles.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
      if (localPaths.length > 0) {
        await pasteResolvedPaths(localPaths, folderTarget);
        return;
      }
      if (folderTarget) {
        await copyBuffersIntoFolder(dtFiles, folderTarget);
      } else {
        await ingestBrowserFiles(dtFiles);
      }
      return;
    }

    const plainText = e?.clipboardData?.getData("text/plain")?.trim() || "";
    if (plainText) {
      const candidateLines = plainText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const looksLikePath = candidateLines.some(
        (l) => /^[a-zA-Z]:[\\/]/.test(l.replace(/^["']|["']$/g, "")) || l.startsWith("/") || l.startsWith("file://")
      );
      if (looksLikePath) {
        e?.preventDefault();
        await pasteResolvedPaths(candidateLines, folderTarget);
        return;
      }
    }

    e?.preventDefault();
    if (clipboardWritePromise) {
      await clipboardWritePromise;
    }
    const paths = await runWithErrorToast(notify, () => window.myvibe.readClipboardPaths());
    if (paths && paths.length > 0) {
      await pasteResolvedPaths(paths, folderTarget);
      return;
    }

    // Web 调试环境或无原生 DropList 支持时，兜底粘贴内部最近一次 Ctrl+C 的文件
    const copied = internalCopiedAsset.value;
    if (copied && opts.findAssetById(copied.id)) {
      await pasteInternalCopy(copied.id, folderTarget);
      return;
    }

    notify("剪贴板中未检测到本地文件或文件夹", true);
  }

  async function pasteIntoExplicitFolder(target: VaultFolderTarget) {
    listPaneRef.value?.selectFolderKey(target.key);
    await executePaste(null, target);
  }

  /** window 级 paste 监听：输入框 / 弹窗 / 灯箱打开时不接管 */
  async function onWindowPaste(e: ClipboardEvent) {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector(".modal-mask, .mv-lightbox-backdrop")) return;
    await executePaste(e);
  }

  return {
    pendingFileCount,
    pendingFolderCount,
    clearPendingIngest,
    inspectAndQueuePaths,
    pickFilesDialog,
    pickFolderDialog,
    confirmIngest,
    ingestBrowserFiles,
    copyVaultAssetToClipboard,
    handleCopyVaultFileToFolder,
    handleMoveVaultFile,
    handleDropExternalToFolder,
    pasteIntoExplicitFolder,
    onWindowPaste
  };
}
