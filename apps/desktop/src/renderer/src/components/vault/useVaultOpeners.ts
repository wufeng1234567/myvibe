/**
 * 文档工作台「打开 / 重定位 / 删除 / 新建」组合式函数模块：
 * - 系统默认打开、指定程序打开、自定义程序选择、「打开方式」弹窗与默认程序设置
 * - 在文件夹中定位、断链重新关联（Electron 文件选择 / Web 调试路径输入弹窗）
 * - 删除文件、移除空文件夹、新建文本文件 / 文件夹弹窗状态
 *
 * 约束：不持有隐藏全局状态；列表刷新、选中、通知等能力均由调用方注入。
 */
import type { CustomOpenerApp, VaultAsset, VaultFileDetail, VaultTargetFolder } from "@myvibe/core";
import { ref, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import type { VaultListPaneApi } from "./useVaultTransfer.js";

/** 新建文件 / 文件夹的目标目录 */
export interface VaultCreateTarget {
  isManaged: boolean;
  dirPath: string;
  label: string;
}

export interface UseVaultOpenersOptions {
  notify: (msg: string, isError?: boolean) => void;
  refreshStatus: () => void;
  reloadList: () => Promise<void>;
  selectItem: (id: string, matchedLocator?: string) => Promise<void>;
  clearSelection: () => void;
  selectedId: Ref<string | null>;
  detail: Ref<VaultFileDetail | null>;
  activeMatchedLocator: Ref<string>;
  editingInline: Ref<boolean>;
  /** 全量 / 当前列表（用于重定位时读取旧路径） */
  allItems: Ref<VaultAsset[]>;
  items: Ref<VaultAsset[]>;
  /** 自建文件夹版本号，变更后左栏重新读取 */
  foldersVersion: Ref<number>;
  listPaneRef: { readonly value: VaultListPaneApi | null };
}

export function useVaultOpeners(opts: UseVaultOpenersOptions) {
  const { notify, detail, selectedId, listPaneRef } = opts;

  const openerModalVisible = ref(false);
  const customOpeners = ref<CustomOpenerApp[]>([]);
  const newFileOpen = ref(false);
  const newFileTarget = ref<VaultCreateTarget | null>(null);
  const newFolderOpen = ref(false);
  const newFolderTarget = ref<VaultCreateTarget | null>(null);
  const relocateModalOpen = ref(false);
  const relocatePathDraft = ref("");
  const relocateTargetId = ref<string | null>(null);

  // ───────────── 打开 ─────────────

  async function openInSystem(id: string) {
    await runWithErrorToast(notify, () => window.myvibe.openAsset(id));
  }

  async function openAppChooser() {
    const list = await runWithErrorToast(notify, () => window.myvibe.listOpeners());
    if (list) customOpeners.value = list;
    openerModalVisible.value = true;
  }

  async function openWithSpecificApp(appPath: string) {
    if (!detail.value) return;
    const id = detail.value.asset.id;
    openerModalVisible.value = false;
    await runWithErrorToast(notify, () => window.myvibe.openAssetWithApp(id, appPath));
  }

  async function pickAndOpenWithCustomApp() {
    if (!detail.value) return;
    const id = detail.value.asset.id;
    const ext = detail.value.asset.ext;
    const res = await runWithErrorToast(notify, () => window.myvibe.pickOpenerApp(ext, false));
    if (!res || !res.picked) return;
    customOpeners.value = res.openers;
    openerModalVisible.value = false;
    await runWithErrorToast(notify, () => window.myvibe.openAssetWithApp(id, res.picked!.appPath));
  }

  async function openWithSystemChooser() {
    if (!detail.value) return;
    const id = detail.value.asset.id;
    openerModalVisible.value = false;
    await runWithErrorToast(notify, () => window.myvibe.openAssetWithDialog(id));
  }

  async function openCurrentWithSystemDefault() {
    if (!detail.value) return;
    const id = detail.value.asset.id;
    openerModalVisible.value = false;
    await runWithErrorToast(notify, () => window.myvibe.openAsset(id));
  }

  async function setPreferredAppForExt(appPath: string | null) {
    if (!detail.value) return;
    const ext = detail.value.asset.ext;
    if (!ext) return;
    const updated = await runWithErrorToast(notify, () => window.myvibe.setDefaultOpener(appPath, ext));
    if (updated) {
      customOpeners.value = updated;
      notify(appPath ? `已设为 ${ext} 默认打开程序` : `已恢复 ${ext} 系统默认关联`);
    }
  }

  async function locateInFolder(id: string) {
    await runWithErrorToast(notify, () => window.myvibe.revealAsset(id));
  }

  async function openDirectoryInSystem(target: string | VaultTargetFolder) {
    await runWithErrorToast(notify, () =>
      window.myvibe.openDirectory(typeof target === "string" ? target : toIpcPlain(target))
    );
  }

  async function copyFolderPath(target: VaultTargetFolder) {
    const absPath = await runWithErrorToast(notify, () =>
      window.myvibe.resolveFolderPath(toIpcPlain(target))
    );
    if (!absPath) return;
    try {
      await navigator.clipboard.writeText(absPath);
      notify("已复制目录路径");
    } catch {
      notify("剪贴板写入失败", true);
    }
  }

  // ───────────── 重新关联 ─────────────

  async function executeSmartRelocate(id: string, newPath: string) {
    const res = await runWithErrorToast(notify, () => window.myvibe.relocateVaultSmart(id, newPath));
    if (!res) return;
    await opts.selectItem(id, opts.activeMatchedLocator.value);
    await opts.reloadList();
    opts.refreshStatus();
    if (res.batchFixedCount > 0) {
      notify(`已重新关联原件，并自动修复同目录下 ${res.batchFixedCount} 个断链文件`);
    } else {
      notify("已重新关联原件");
    }
  }

  async function relocateById(id: string) {
    const row = opts.allItems.value.find((item) => item.id === id) || opts.items.value.find((item) => item.id === id);
    const currentPath = (detail.value?.asset.id === id ? detail.value.asset.resolvedPath : row?.resolvedPath) || "";
    if (window.myvibe.isElectron === false) {
      relocateTargetId.value = id;
      relocatePathDraft.value = currentPath;
      relocateModalOpen.value = true;
      return;
    }
    const picked = await runWithErrorToast(notify, () => window.myvibe.pickFiles());
    if (!picked || picked.length === 0) return;
    await executeSmartRelocate(id, picked[0]);
  }

  async function relocateCurrent() {
    if (!detail.value) return;
    await relocateById(detail.value.asset.id);
  }

  async function confirmWebRelocate() {
    const targetId = relocateTargetId.value || detail.value?.asset.id;
    if (!targetId) return;
    const targetPath = relocatePathDraft.value.trim();
    if (!targetPath) return;
    relocateModalOpen.value = false;
    relocateTargetId.value = null;
    await executeSmartRelocate(targetId, targetPath);
  }

  // ───────────── 删除 ─────────────

  async function removeAssetById(id: string) {
    const deleted = await runWithErrorToast(notify, () => window.myvibe.deleteVaultFile(id));
    if (!deleted) return;
    if (selectedId.value === id) {
      opts.clearSelection();
    }
    await opts.reloadList();
    opts.refreshStatus();
    notify("已移除文件");
  }

  async function removeCurrent() {
    if (!detail.value) return;
    await removeAssetById(detail.value.asset.id);
  }

  async function removeEmptyFolder(key: string) {
    const res = await runWithErrorToast(notify, () => window.myvibe.deleteFolder(key));
    if (!res) return;
    opts.foldersVersion.value += 1;
    notify(res.deleted ? "已移除空文件夹" : "未找到该空文件夹记录");
  }

  // ───────────── 新建 ─────────────

  function openNewTextFile(target: VaultCreateTarget) {
    newFileTarget.value = target;
    newFileOpen.value = true;
  }

  function openNewFolder(target: VaultCreateTarget) {
    newFolderTarget.value = target;
    newFolderOpen.value = true;
  }

  async function doCreateNewFolder(name: string) {
    const target = newFolderTarget.value;
    if (!target) return;
    const folder = await runWithErrorToast(notify, () =>
      window.myvibe.createFolder({
        sourceMode: target.isManaged ? "managed" : "linked",
        parentDirPath: target.dirPath,
        name
      })
    );
    if (!folder) return;
    newFolderOpen.value = false;
    opts.foldersVersion.value += 1;
    await listPaneRef.value?.revealFolderKey(folder.key, folder.sourceMode);
    notify(`已新建文件夹：${folder.name}`);
  }

  async function doCreateNewTextFile(name: string) {
    const target = newFileTarget.value;
    if (!target) return;
    const asset = await runWithErrorToast(notify, () =>
      window.myvibe.createVaultTextFile({
        sourceMode: target.isManaged ? "managed" : "linked",
        dirPath: target.dirPath,
        name
      })
    );
    if (!asset) return;
    newFileOpen.value = false;
    await opts.reloadList();
    await listPaneRef.value?.revealTransferResult(asset);
    opts.refreshStatus();
    await opts.selectItem(asset.id);
    opts.editingInline.value = true;
    notify(`已新建：${asset.title}`);
  }

  return {
    openerModalVisible,
    customOpeners,
    newFileOpen,
    newFileTarget,
    newFolderOpen,
    newFolderTarget,
    relocateModalOpen,
    relocatePathDraft,
    openInSystem,
    openAppChooser,
    openWithSpecificApp,
    pickAndOpenWithCustomApp,
    openWithSystemChooser,
    openCurrentWithSystemDefault,
    setPreferredAppForExt,
    locateInFolder,
    openDirectoryInSystem,
    copyFolderPath,
    relocateById,
    relocateCurrent,
    confirmWebRelocate,
    removeAssetById,
    removeCurrent,
    removeEmptyFolder,
    openNewTextFile,
    openNewFolder,
    doCreateNewFolder,
    doCreateNewTextFile
  };
}
