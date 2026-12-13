/**
 * 文件台重命名、人工导出与随手记快速唤起组合式逻辑：
 * - 将重命名与单文件/整目录导出交互从 `VaultView.vue` 下沉，保持壳组件行数紧凑
 */
import type { VaultTargetFolder } from "@myvibe/core";
import { ref, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { splitVaultTitle } from "../tray/trayModel.js";
import type { VaultDisplayItem } from "./vaultTreeTypes.js";

export interface RenameFolderTarget {
  isManaged: boolean;
  dirPath: string;
  label: string;
}

export interface UseVaultRenameExportDeps {
  notify: (msg: string, isError?: boolean) => void;
  refreshStatus: () => void;
  reloadList: () => Promise<void>;
  selectItem: (id: string, matchedLocator?: string) => Promise<void>;
  findAssetById: (id: string | null) => VaultDisplayItem | undefined;
  flushPendingInlineSave: () => void;
  selectedId: Ref<string | null>;
  foldersVersion: Ref<number>;
}

export function useVaultRenameExport(deps: UseVaultRenameExportDeps) {
  const renameModalOpen = ref(false);
  const renameKind = ref<"file" | "folder">("file");
  const renameTargetId = ref("");
  const renameFolderTarget = ref<RenameFolderTarget | null>(null);
  const renameInitialName = ref("");
  const renameBusy = ref(false);

  function openRenameFile(id: string): void {
    const asset = deps.findAssetById(id);
    if (!asset) return;
    renameKind.value = "file";
    renameTargetId.value = id;
    renameFolderTarget.value = null;
    renameInitialName.value =
      asset.sourceMode === "managed" ? splitVaultTitle(asset.title).name || asset.title : asset.title;
    renameModalOpen.value = true;
  }

  function openRenameFolder(target: RenameFolderTarget): void {
    const cleanDir = String(target.dirPath || "").trim();
    if (!cleanDir) {
      deps.notify("根目录不支持重命名", true);
      return;
    }
    const norm = cleanDir.replace(/\\/g, "/").replace(/\/+$/, "");
    const slash = norm.lastIndexOf("/");
    renameKind.value = "folder";
    renameTargetId.value = "";
    renameFolderTarget.value = target;
    renameInitialName.value = slash >= 0 ? norm.slice(slash + 1) : norm;
    renameModalOpen.value = true;
  }

  async function confirmRename(newName: string): Promise<void> {
    if (renameBusy.value) return;
    renameBusy.value = true;
    try {
      if (renameKind.value === "file") {
        const id = renameTargetId.value;
        if (deps.selectedId.value === id) deps.flushPendingInlineSave();
        const res = await runWithErrorToast(deps.notify, () =>
          window.myvibe.renameVaultFile({ id, newName })
        );
        if (!res) return;
        renameModalOpen.value = false;
        await deps.reloadList();
        if (deps.selectedId.value === id) await deps.selectItem(id);
        deps.notify(res.unchanged ? "名称未变化" : `已重命名为 ${splitVaultTitle(res.newTitle).name}`);
        return;
      }

      const folder = renameFolderTarget.value;
      if (!folder) return;
      const res = await runWithErrorToast(deps.notify, () =>
        window.myvibe.renameVaultCustomFolder({
          sourceMode: folder.isManaged ? "managed" : "linked",
          dirPath: folder.dirPath,
          newName
        })
      );
      if (!res) return;
      renameModalOpen.value = false;
      deps.foldersVersion.value += 1;
      await deps.reloadList();
      if (deps.selectedId.value) await deps.selectItem(deps.selectedId.value);
      deps.notify(
        res.unchanged
          ? "目录名称未变化"
          : `已重命名文件夹（更新 ${res.updatedAssetCount} 项）`
      );
    } finally {
      renameBusy.value = false;
    }
  }

  async function exportSingleFile(id: string): Promise<void> {
    const asset: VaultDisplayItem | undefined = deps.findAssetById(id);
    const defaultName = asset ? splitVaultTitle(asset.title).name || asset.title : undefined;
    const outputPath = await runWithErrorToast(deps.notify, () =>
      window.myvibe.pickSaveFile({ defaultPath: defaultName, title: "导出文件到本机" })
    );
    if (!outputPath) return;
    const res = await runWithErrorToast(deps.notify, () =>
      window.myvibe.exportVaultFile({ id, outputPath, overwrite: true })
    );
    if (res) {
      deps.notify(`已导出至 ${res.exportedPath}`);
    }
  }

  async function exportFolder(target: VaultTargetFolder): Promise<void> {
    const outputDir = await runWithErrorToast(deps.notify, () =>
      window.myvibe.pickDirectory("选择导出目标文件夹")
    );
    if (!outputDir) return;
    const res = await runWithErrorToast(deps.notify, () =>
      window.myvibe.exportVaultFolder({
        sourceMode: target.sourceMode,
        dirPath: target.dirPath || "",
        outputDir,
        overwrite: false
      })
    );
    if (!res) return;
    const skipHint =
      res.skippedMissing.length > 0 ? `，跳过缺失 ${res.skippedMissing.length} 项` : "";
    deps.notify(`已导出 ${res.exportedFiles.length} 个文件至 ${res.outputDir}${skipHint}`);
    deps.refreshStatus();
  }

  function openQuickNote(): void {
    void runWithErrorToast(deps.notify, () => window.myvibe.openQuickNoteWindow());
  }

  return {
    renameModalOpen,
    renameKind,
    renameInitialName,
    renameBusy,
    openRenameFile,
    openRenameFolder,
    confirmRename,
    exportSingleFile,
    exportFolder,
    openQuickNote
  };
}
