<template>
  <div
    class="split-pane"
    :class="{ 'has-detail': Boolean(detail), 'is-stage-fullscreen': stageFullscreen && Boolean(detail) }"
  >
    <VaultListPane
      ref="vaultListPaneRef"
      :search-query="searchQuery"
      :items="items"
      :selected-id="selectedId"
      :folders-version="foldersVersion"
      :loading="listLoading"
      @update:search-query="searchQuery = $event"
      @update:selected-folder="selectedFolderTarget = $event"
      @reload="reloadList"
      @refresh-health="runHealthCheck"
      @pick-files="pickFilesDialog"
      @pick-folder="pickFolderDialog"
      @submit-paths="inspectAndQueuePaths"
      @upload-browser-files="ingestBrowserFiles"
      @select-item="selectItem"
      @copy-file="copyVaultAssetToClipboard"
      @paste-to-folder="pasteIntoExplicitFolder"
      @move-file="handleMoveVaultFile"
      @copy-file-to-folder="handleCopyVaultFileToFolder"
      @drop-external-to-folder="handleDropExternalToFolder"
      @toggle-pin="togglePinItem"
      @create-text="openNewTextFile"
      @new-folder="openNewFolder"
      @open-item="openInSystem"
      @reveal-item="locateInFolder"
      @relocate-item="relocateById"
      @delete-item="removeAssetById"
      @open-dir="openDirectoryInSystem"
      @delete-folder="removeEmptyFolder"
      @notify="notify"
    />

    <PaneResizer
      storage-key="myvibe:pane-width:vault"
      :default-width="332"
      :min-width="248"
      :max-width="640"
    />

    <VaultDetailPane
      :detail="detail"
      :search-query="searchQuery"
      :matched-locator="activeMatchedLocator"
      :stage-fullscreen="stageFullscreen"
      :editing-inline="editingInline"
      :is-direct-text="Boolean(detail && isDirectEditableAsset(detail.asset))"
      :save-state="savingInlineState"
      :is-dirty="inlineDraft !== savedInlineBaseline"
      :analyzing-multimodal="analyzingMultimodal"
      :multimodal-done-seq="multimodalDoneSeq"
      :ai-summarizing="aiSummarizing"
      :ai-distilling="aiDistilling"
      :vision-models="visionModels"
      :default-vision-model="defaultVisionModel"
      :inline-draft="inlineDraft"
      :companion-draft="companionDraft"
      :companion-tags-text="companionTagsText"
      :active-chunk-index="activeChunkIndex"
      :active-chunk-text="activeChunkText"
      :gallery-images="galleryImages"
      @back="clearSelection"
      @toggle-fullscreen="stageFullscreen = !stageFullscreen"
      @toggle-pin="togglePinItem"
      @update:inline-draft="onInlineDraftUpdate"
      @update:companion-draft="companionDraft = $event"
      @update:companion-tags-text="companionTagsText = $event"
      @open-asset="openInSystem"
      @open-with-app="openWithSpecificApp"
      @pick-custom-app="pickAndOpenWithCustomApp"
      @open-system-dialog="openWithSystemChooser"
      @choose-opener="openAppChooser"
      @reveal-asset="locateInFolder"
      @relocate="relocateCurrent"
      @remove="removeCurrent"
      @toggle-editing="editingInline = !editingInline"
      @save-inline="saveInline"
      @save-companion="saveCompanion"
      @load-chunk="loadFullChunk"
      @analyze-multimodal="runMultimodalAnalyze"
      @ai-summarize="runAiSummarize"
      @ai-distill-note="runAiDistillToNote"
      @distill-note="distillCurrentToNote"
      @notify="notify"
    />

    <VaultIngestModal
      :file-count="pendingFileCount"
      :folder-count="pendingFolderCount"
      @cancel="clearPendingIngest"
      @confirm="confirmIngest"
    />

    <VaultOpenWithModal
      :visible="openerModalVisible"
      :ext="detail?.asset.ext || ''"
      :openers="customOpeners"
      @close="openerModalVisible = false"
      @open-with-app="openWithSpecificApp"
      @pick-custom-app="pickAndOpenWithCustomApp"
      @open-system-dialog="openWithSystemChooser"
      @open-system-default="openCurrentWithSystemDefault"
      @toggle-default="setPreferredAppForExt"
    />

    <NewTextFileModal
      :visible="newFileOpen"
      :target-label="newFileTarget?.label || ''"
      @close="newFileOpen = false"
      @confirm="doCreateNewTextFile"
    />

    <NewFolderModal
      :visible="newFolderOpen"
      :target-label="newFolderTarget?.label || ''"
      @close="newFolderOpen = false"
      @confirm="doCreateNewFolder"
    />

    <!-- Web 调试模式下粘贴新路径完成同目录批量重定位 -->
    <div v-if="relocateModalOpen" class="modal-mask" @click.self="relocateModalOpen = false">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; font-size: 15px">重新关联原件</h3>
        <div class="meta-line" style="margin-bottom: 10px">
          请输入该文件移动后的新绝对路径，将自动扫描并批量修复同目录下其余断链文件：
        </div>
        <input
          v-model="relocatePathDraft"
          class="input"
          placeholder="例如：D:\资料\新目录\示例.pdf"
          @keydown.enter="confirmWebRelocate"
        />
        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
          <button type="button" class="btn" @click="relocateModalOpen = false">取消</button>
          <button type="button" class="btn btn-primary" @click="confirmWebRelocate">确认重定位</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 模块二文档工作台协调容器：
 * - 全局监听 `Ctrl+V` / `Cmd+V`（兼容系统资源管理器文件/文件夹复制、文本路径粘贴与内存文件流粘贴）
 * - 协同左侧多维格式/目录分组筛选列表与右侧富格式预览舞台
 */
import type {
  CustomOpenerApp,
  GatewayModelInfo,
  SourceMode,
  VaultAsset,
  VaultFileDetail,
  VaultTargetFolder
} from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import type { LightboxImageItem } from "../utils/lightboxBus.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import {
  getCachedGatewayCatalog,
  getCachedVaultItems,
  recordRecentVisit,
  setCachedVaultItems,
  warmGatewayCatalog
} from "../utils/workbenchSwrStore.js";
import PaneResizer from "./common/PaneResizer.vue";
import VaultDetailPane from "./vault/VaultDetailPane.vue";
import VaultIngestModal from "./vault/VaultIngestModal.vue";
import VaultListPane, { type VaultDisplayItem } from "./vault/VaultListPane.vue";
import { extractFolderAndShortName } from "./vault/vaultTreeBuilder.js";
import {
  normalizeClientPathForMatch,
  resolveInternalPasteTarget,
  type VaultFolderTarget
} from "./vault/vaultTransferRules.js";
import VaultOpenWithModal from "./vault/VaultOpenWithModal.vue";
import NewTextFileModal from "./vault/NewTextFileModal.vue";
import NewFolderModal from "./vault/NewFolderModal.vue";

export interface NoteDraftSeed {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  stack?: string[];
  content: string;
}

const props = defineProps<{
  externalJump?: { id: string; query?: string; locator?: string; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "draft-note", seed: NoteDraftSeed): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const cachedVault = getCachedVaultItems();
const cachedCatalog = getCachedGatewayCatalog();
const savedVaultState = getUiSessionState().vault;
let sessionSelectionSettled = Boolean(props.externalJump?.id || !savedVaultState?.selectedId);

const searchQuery = ref("");
const activeMatchedLocator = ref("");
const allItems = ref<VaultAsset[]>(cachedVault?.items ?? []);
const items = ref<VaultDisplayItem[]>(cachedVault?.items ?? []);
const listLoading = ref(!cachedVault || cachedVault.items.length === 0);
const selectedId = ref<string | null>(null);
const detail = ref<VaultFileDetail | null>(null);

const editingInline = ref(false);
const stageFullscreen = ref(false);
const inlineDraft = ref("");
const savedInlineBaseline = ref("");
const savingInlineState = ref<"idle" | "saving" | "saved">("idle");
const companionDraft = ref("");
const companionTagsText = ref("");
const activeChunkIndex = ref<number | null>(null);
const activeChunkText = ref("");
const analyzingMultimodal = ref(false);
const multimodalDoneSeq = ref(0);
const aiSummarizing = ref(false);
const aiDistilling = ref(false);
const visionModels = ref<GatewayModelInfo[]>(
  cachedCatalog?.ok ? cachedCatalog.models.filter((m) => m.isMultimodal && m.supportsImage) : []
);
const defaultVisionModel = ref("");
let inlineAutoSaveTimer: number | undefined;

function getLogicalFolderKey(asset: Pick<VaultAsset, "sourceMode" | "title" | "resolvedPath">): string {
  if (asset.sourceMode === "managed") {
    const slashIdx = asset.title.lastIndexOf("/");
    return slashIdx > 0 ? `managed:${asset.title.slice(0, slashIdx).toLowerCase()}` : "managed:__root";
  }
  const normalized = (asset.resolvedPath || "").replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  const parentDir = lastSlash > 0 ? normalized.slice(0, lastSlash) : normalized;
  return `linked:${parentDir.toLowerCase()}`;
}

const galleryImages = computed<LightboxImageItem[]>(() => {
  const current = detail.value?.asset;
  if (!current || current.category !== "image") return [];
  const folderKey = getLogicalFolderKey(current);
  const sourceList = allItems.value.length > 0 ? allItems.value : items.value;
  const siblings = sourceList.filter(
    (a) =>
      a.category === "image" &&
      a.indexStatus !== "missing_source" &&
      getLogicalFolderKey(a) === folderKey
  );
  const list = siblings.some((a) => a.id === current.id) ? siblings : [current, ...siblings];
  return list.map((a) => ({
    src: window.myvibe.getAssetStreamUrl(a.id, a.fileMtimeMs),
    title: a.title,
    sub: a.formatLabel || a.ext
  }));
});

function isDirectEditableAsset(asset: VaultAsset): boolean {
  return (
    asset.openMode === "inline_edit" &&
    asset.indexStatus !== "missing_source" &&
    !["markdown", "excel", "image"].includes(asset.category) &&
    asset.fileSize <= 512 * 1024
  );
}

const pendingPaths = ref<string[]>([]);
const pendingFileCount = ref(0);
const pendingFolderCount = ref(0);

const openerModalVisible = ref(false);
const customOpeners = ref<CustomOpenerApp[]>([]);
const newFileOpen = ref(false);
const newFileTarget = ref<{ isManaged: boolean; dirPath: string; label: string } | null>(null);
const newFolderOpen = ref(false);
const newFolderTarget = ref<{ isManaged: boolean; dirPath: string; label: string } | null>(null);
const relocateModalOpen = ref(false);
const relocatePathDraft = ref("");
const relocateTargetId = ref<string | null>(null);
const vaultListPaneRef = ref<InstanceType<typeof VaultListPane> | null>(null);
const selectedFolderTarget = ref<VaultFolderTarget | null>(null);
const internalCopiedAsset = ref<{ id: string; shortName: string; normalizedPath: string } | null>(null);
let clipboardWritePromise: Promise<unknown> | null = null;
const foldersVersion = ref(0);
let reloadSeq = 0;
let stopAutoSyncListener: (() => void) | undefined;
let aiSummaryBaseline = "";

function toCoreTarget(target: VaultFolderTarget): VaultTargetFolder {
  return {
    sourceMode: target.isManaged ? "managed" : "linked",
    dirPath: target.dirPath
  };
}

function findAssetById(id: string | null): VaultDisplayItem | undefined {
  if (!id) return undefined;
  return allItems.value.find((a) => a.id === id) || items.value.find((a) => a.id === id);
}

function getAssetFolderTarget(asset: VaultDisplayItem | undefined): VaultFolderTarget | null {
  if (!asset) return null;
  const dec = extractFolderAndShortName(asset);
  return {
    key: dec.folder.key,
    isManaged: dec.folder.isManaged,
    dirPath: dec.folder.dirPath,
    label: dec.folder.label
  };
}

function flushPendingInlineSave() {
  if (inlineAutoSaveTimer) {
    window.clearTimeout(inlineAutoSaveTimer);
    inlineAutoSaveTimer = undefined;
  }
  if (!detail.value || inlineDraft.value === savedInlineBaseline.value) return;
  const prevId = detail.value.asset.id;
  const prevDraft = inlineDraft.value;
  if (!isDirectEditableAsset(detail.value.asset)) return;
  savedInlineBaseline.value = prevDraft;
  void window.myvibe.saveLightText(prevId, prevDraft).catch(() => {});
}

function clearSelection() {
  flushPendingInlineSave();
  stageFullscreen.value = false;
  detail.value = null;
  selectedId.value = null;
  activeMatchedLocator.value = "";
  inlineDraft.value = "";
  savedInlineBaseline.value = "";
  savingInlineState.value = "idle";
}

function clearPendingIngest() {
  pendingPaths.value = [];
  pendingFileCount.value = 0;
  pendingFolderCount.value = 0;
}

async function reloadList() {
  const seq = ++reloadSeq;
  const q = searchQuery.value.trim();
  if (items.value.length === 0) {
    listLoading.value = true;
  }
  try {
    if (q) {
      const hits = await runWithErrorToast(notify, () => window.myvibe.searchVault({ query: q, limit: 50 }));
      if (seq === reloadSeq && hits) items.value = hits;
      return;
    }

    const res = await runWithErrorToast(notify, () => window.myvibe.listVaultFiles());
    if (seq === reloadSeq && res) {
      items.value = res.items;
      allItems.value = res.items;
      setCachedVaultItems({ allTotal: res.allTotal, items: res.items });
      if (!sessionSelectionSettled) {
        sessionSelectionSettled = true;
        const targetId = savedVaultState?.selectedId;
        if (!props.externalJump?.id && selectedId.value === null && targetId) {
          if (res.items.some((a) => a.id === targetId)) {
            const wantFullscreen = Boolean(savedVaultState?.stageFullscreen);
            void selectItem(targetId).then(() => {
              if (wantFullscreen && detail.value?.asset.id === targetId) {
                stageFullscreen.value = true;
              }
            });
          } else {
            patchUiSessionState({ vault: { selectedId: null, stageFullscreen: false } });
          }
        }
      }
    }
  } finally {
    if (seq === reloadSeq) {
      listLoading.value = false;
    }
  }
}

async function selectItem(id: string, matchedLocator?: string) {
  if (selectedId.value && selectedId.value !== id) {
    flushPendingInlineSave();
  }
  selectedId.value = id;
  activeMatchedLocator.value = matchedLocator || "";
  editingInline.value = false;
  savingInlineState.value = "idle";
  activeChunkIndex.value = null;
  activeChunkText.value = "";
  aiSummaryBaseline = "";
  const res = await runWithErrorToast(notify, () => window.myvibe.getVaultDetail(id));
  if (!res || selectedId.value !== id) return;
  detail.value = res;
  // 若点开文件时触发了后台断链检测或重索引，同步左栏状态以防树形列表 / 已置顶徽标滞后
  const prevRow = allItems.value.find((item) => item.id === id);
  if (
    prevRow &&
    (prevRow.indexStatus !== res.asset.indexStatus ||
      prevRow.fileSize !== res.asset.fileSize ||
      prevRow.fileMtimeMs !== res.asset.fileMtimeMs ||
      Boolean(prevRow.pinned) !== Boolean(res.asset.pinned))
  ) {
    const syncRow = <T extends VaultDisplayItem>(list: T[]): T[] =>
      list.map((item) =>
        item.id === id
          ? {
              ...item,
              indexStatus: res.asset.indexStatus,
              fileSize: res.asset.fileSize,
              fileMtimeMs: res.asset.fileMtimeMs,
              pinned: res.asset.pinned,
              pinnedAt: res.asset.pinnedAt,
              updatedAt: res.asset.updatedAt
            }
          : item
      );
    allItems.value = syncRow(allItems.value);
    items.value = syncRow(items.value);
    setCachedVaultItems({ allTotal: allItems.value.length, items: allItems.value });
  }
  inlineDraft.value = res.inlineContent ?? "";
  savedInlineBaseline.value = inlineDraft.value;
  companionDraft.value = res.companionMarkdown || "";
  companionTagsText.value = (res.asset.tags || []).join(", ");
  if (isDirectEditableAsset(res.asset) && !searchQuery.value.trim()) {
    editingInline.value = true;
  }
  recordRecentVisit({
    uid: `vault:${res.asset.id}`,
    kind: "vault",
    id: res.asset.id,
    title: res.asset.title,
    sub: res.asset.resolvedPath,
    badge: res.asset.formatLabel
  });
}

watch(searchQuery, (q) => {
  if (!q.trim()) {
    activeMatchedLocator.value = "";
  }
});

function sortVaultByPin<T extends { pinned?: boolean; pinnedAt?: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    if (a.pinned && b.pinned) {
      return (b.pinnedAt || "").localeCompare(a.pinnedAt || "");
    }
    return 0;
  });
}

async function togglePinItem(id: string) {
  if (typeof window.myvibe.toggleVaultFilePin !== "function") {
    notify("请重启桌面端以启用新版本置顶接口", true);
    return;
  }
  const updated = await runWithErrorToast(notify, () => window.myvibe.toggleVaultFilePin(id));
  if (!updated) return;

  const patchList = <T extends VaultDisplayItem>(list: T[], resort: boolean): T[] => {
    const patched = list.map((item) =>
      item.id === id
        ? { ...item, pinned: updated.pinned, pinnedAt: updated.pinnedAt }
        : item
    );
    return resort ? sortVaultByPin(patched) : patched;
  };

  allItems.value = patchList(allItems.value, true);
  setCachedVaultItems({ allTotal: allItems.value.length, items: allItems.value });
  items.value = patchList(items.value, !searchQuery.value.trim());

  if (detail.value?.asset.id === id) {
    detail.value = {
      ...detail.value,
      asset: {
        ...detail.value.asset,
        pinned: updated.pinned,
        pinnedAt: updated.pinnedAt
      }
    };
  }
  notify(updated.pinned ? "已置顶文件" : "已取消置顶");
}

function openNewTextFile(target: { isManaged: boolean; dirPath: string; label: string }) {
  newFileTarget.value = target;
  newFileOpen.value = true;
}

function openNewFolder(target: { isManaged: boolean; dirPath: string; label: string }) {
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
  foldersVersion.value += 1;
  await vaultListPaneRef.value?.revealFolderKey(folder.key, folder.sourceMode);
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
  await reloadList();
  await vaultListPaneRef.value?.revealTransferResult(asset);
  emit("refresh-status");
  await selectItem(asset.id);
  editingInline.value = true;
  notify(`已新建：${asset.title}`);
}

async function inspectAndQueuePaths(rawPaths: string[]) {  const cleaned = rawPaths.map((s) => s.trim()).filter(Boolean);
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

async function ingestBrowserFiles(files: File[]) {
  if (files.length === 0) return;
  const encoded = await encodeBrowserFilesForUpload(files);
  const imported = await runWithErrorToast(notify, () => window.myvibe.ingestVaultBuffers({ files: encoded }));
  if (!imported || imported.length === 0) return;
  await reloadList();
  emit("refresh-status");
  await selectItem(imported[0].id);
  notify(`已入库 ${imported.length} 个文件`);
}

function copyVaultAssetToClipboard(id: string) {
  const asset = findAssetById(id);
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
  await reloadList();
  await vaultListPaneRef.value?.revealTransferResult(copied, payload.target.key);
  emit("refresh-status");
  await selectItem(copied.id);
  notify(`已复制到「${payload.target.label}」`);
}

async function handleMoveVaultFile(payload: { id: string; target: VaultFolderTarget }) {
  if (detail.value?.asset.id === payload.id && inlineDraft.value !== savedInlineBaseline.value) {
    flushPendingInlineSave();
  }
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.moveVaultFile({ id: payload.id, target: toCoreTarget(payload.target) })
  );
  if (!res || res.unchanged) return;
  await reloadList();
  await vaultListPaneRef.value?.revealTransferResult(res.asset, payload.target.key);
  emit("refresh-status");
  if (selectedId.value === res.asset.id) {
    await selectItem(res.asset.id, activeMatchedLocator.value);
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
  await reloadList();
  if (res.imported.length > 0) {
    await vaultListPaneRef.value?.revealTransferResult(res.imported[0], target.key);
  } else {
    vaultListPaneRef.value?.expandFolderKey(target.key);
  }
  emit("refresh-status");
  if (res.imported.length > 0) {
    await selectItem(res.imported[0].id);
    const skipHint = res.skipped.length > 0 ? `，跳过 ${res.skipped.length} 项` : "";
    notify(`已复制到「${target.label}」（${res.imported.length} 项${skipHint}）`);
  } else if (res.skipped.length > 0) {
    notify(`未找到可复制的有效文件：${res.skipped[0]}`, true);
  } else {
    notify(`已复制到「${target.label}」`);
  }
}

async function copyBuffersIntoFolder(files: File[], target: VaultFolderTarget) {
  if (files.length === 0) return;
  const encoded = await encodeBrowserFilesForUpload(files);
  const imported = await runWithErrorToast(notify, () =>
    window.myvibe.copyBuffersToFolder({ files: encoded, target: toCoreTarget(target) })
  );
  if (!imported || imported.length === 0) return;
  await reloadList();
  await vaultListPaneRef.value?.revealTransferResult(imported[0], target.key);
  emit("refresh-status");
  await selectItem(imported[0].id);
  notify(`已复制到「${target.label}」（${imported.length} 项）`);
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
    Boolean(findAssetById(copied!.id));

  if (isSingleInternalCopy && copied) {
    const selectedFileFolder = getAssetFolderTarget(findAssetById(selectedId.value));
    const target = resolveInternalPasteTarget(folderTarget, selectedFileFolder);
    await handleCopyVaultFileToFolder({ id: copied.id, target });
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
  const folderTarget = explicitTarget ?? selectedFolderTarget.value;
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
  if (copied && findAssetById(copied.id)) {
    const selectedFileFolder = getAssetFolderTarget(findAssetById(selectedId.value));
    const target = resolveInternalPasteTarget(folderTarget, selectedFileFolder);
    await handleCopyVaultFileToFolder({ id: copied.id, target });
    return;
  }

  notify("剪贴板中未检测到本地文件或文件夹", true);
}

async function pasteIntoExplicitFolder(target: VaultFolderTarget) {
  vaultListPaneRef.value?.selectFolderKey(target.key);
  await executePaste(null, target);
}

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

  await reloadList();
  emit("refresh-status");
  if (res.imported.length > 0) {
    await selectItem(res.imported[0].id);
    const skipHint = res.skipped.length > 0 ? `（跳过 ${res.skipped.length} 项）` : "";
    notify(`已入库 ${res.imported.length} 个文件${skipHint}`);
  }
}

async function runHealthCheck() {
  const report = await runWithErrorToast(notify, () => window.myvibe.refreshVaultHealth());
  if (!report) return;
  await reloadList();
  emit("refresh-status");
  if (selectedId.value) await selectItem(selectedId.value, activeMatchedLocator.value);
  const addedPart = report.added ? `新增 ${report.added} 项，` : "";
  notify(`已校验 ${report.checked} 项：${addedPart}更新 ${report.reindexed} 项，断链 ${report.missing} 项`);
}

function onInlineDraftUpdate(val: string) {
  inlineDraft.value = val;
  if (!detail.value || !isDirectEditableAsset(detail.value.asset)) return;
  if (savingInlineState.value === "saved") {
    savingInlineState.value = "idle";
  }
  if (inlineAutoSaveTimer) window.clearTimeout(inlineAutoSaveTimer);
  inlineAutoSaveTimer = window.setTimeout(() => {
    inlineAutoSaveTimer = undefined;
    void saveInlineCore(true);
  }, 900);
}

async function saveInlineCore(silent: boolean) {
  if (!detail.value) return;
  const targetId = detail.value.asset.id;
  const sentContent = inlineDraft.value;
  if (silent && sentContent === savedInlineBaseline.value) return;

  savingInlineState.value = "saving";
  const saved = await runWithErrorToast(notify, () => window.myvibe.saveLightText(targetId, sentContent));
  if (!saved) {
    savingInlineState.value = "idle";
    return;
  }

  savedInlineBaseline.value = sentContent;
  if (detail.value && detail.value.asset.id === targetId) {
    detail.value.asset = saved;
    if (isDirectEditableAsset(saved)) {
      detail.value.inlineContent = sentContent;
    } else if (detail.value.preview && typeof detail.value.preview.text === "string") {
      detail.value.preview.text = sentContent;
    }
  }
  items.value = items.value.map((item) =>
    item.id === targetId
      ? {
          ...item,
          fileSize: saved.fileSize,
          fileMtimeMs: saved.fileMtimeMs,
          indexStatus: saved.indexStatus,
          updatedAt: saved.updatedAt
        }
      : item
  );
  savingInlineState.value = "saved";
  if (!silent) {
    notify("文件已保存");
  }
}

async function saveInline() {
  if (inlineAutoSaveTimer) {
    window.clearTimeout(inlineAutoSaveTimer);
    inlineAutoSaveTimer = undefined;
  }
  await saveInlineCore(false);
}

async function saveCompanion() {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const tags = companionTagsText.value
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveCompanionNote(id, companionDraft.value, tags)
  );
  if (!saved) return;
  if (aiSummaryBaseline && companionDraft.value.trim() !== aiSummaryBaseline.trim()) {
    void window.myvibe
      .logPersonaEditDiff({
        scene: "文件伴生摘要修订",
        beforeText: aiSummaryBaseline,
        afterText: companionDraft.value
      })
      .catch(() => {});
  }
  aiSummaryBaseline = "";
  await selectItem(id);
  await reloadList();
  notify("便签已保存");
}

async function loadFullChunk(chunkIndex: number) {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const chunk = await runWithErrorToast(notify, () => window.myvibe.readFileChunk(id, chunkIndex));
  if (!chunk) return;
  activeChunkIndex.value = chunkIndex;
  activeChunkText.value = chunk.rawText;
}

async function runMultimodalAnalyze(modelId?: string) {
  if (!detail.value || analyzingMultimodal.value) return;
  const id = detail.value.asset.id;
  analyzingMultimodal.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.analyzeVaultMultimodal({ id, model: modelId || undefined })
    );
    if (!res) return;
    await reloadList();
    if (selectedId.value === id) {
      await selectItem(id, activeMatchedLocator.value);
      multimodalDoneSeq.value += 1;
      await loadFullChunk(0);
    }
    notify(`多模态解析完成（${res.model} · ${(res.latencyMs / 1000).toFixed(1)}s），已提取 ${res.charCount} 字并建立索引`);
  } finally {
    analyzingMultimodal.value = false;
  }
}

async function runAiSummarize() {
  if (!detail.value || aiSummarizing.value) return;
  const id = detail.value.asset.id;
  aiSummarizing.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.summarizeVaultWithAi({ id, save: false })
    );
    if (!res || selectedId.value !== id) return;
    const existingTags = companionTagsText.value
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const mergedTags = [...new Set([...existingTags, ...res.tags])];
    companionTagsText.value = mergedTags.join(", ");
    companionDraft.value = res.companionMarkdown;
    aiSummaryBaseline = res.companionMarkdown;
    notify(`已由 ${res.model} 提炼标签与摘要，确认后点击「保存」生效`);
  } finally {
    aiSummarizing.value = false;
  }
}

async function runAiDistillToNote() {
  if (!detail.value || aiDistilling.value) return;
  const id = detail.value.asset.id;
  aiDistilling.value = true;
  try {
    notify("正在调用网关提炼四层经验笔记…");
    const draft = await runWithErrorToast(notify, () =>
      window.myvibe.distillVaultToNoteWithAi({ id })
    );
    if (!draft) return;
    emit("draft-note", {
      id: draft.id,
      title: draft.title,
      summary: draft.summary,
      tags: draft.tags,
      stack: draft.stack,
      content: draft.content
    });
    notify(`已由 ${draft.model} 生成经验笔记草稿，请核对后保存`);
  } finally {
    aiDistilling.value = false;
  }
}

async function loadVisionModels() {
  try {
    const [cfg, cat] = await Promise.all([
      window.myvibe.getAiConfig(),
      warmGatewayCatalog()
    ]);
    if (cfg?.defaultVisionModel) defaultVisionModel.value = cfg.defaultVisionModel;
    if (cat?.ok) {
      visionModels.value = cat.models.filter((m) => m.isMultimodal && m.supportsImage);
    }
  } catch {
    // 网关未启动时静默降级
  }
}

function distillCurrentToNote() {
  if (!detail.value) return;
  const { asset, companionMarkdown, inlineContent, chunks } = detail.value;
  const rawName = asset.title.replace(/^.*\//, "");
  const baseTitle = rawName.replace(/\.[^.]+$/, "") || rawName;
  const asciiSlug = baseTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const slug = asciiSlug && asciiSlug.length >= 3 ? asciiSlug : `vault-${Date.now().toString(36).slice(-5)}`;
  const bodySeed = (
    companionMarkdown.trim() ||
    (inlineContent || "").trim().slice(0, 1200) ||
    chunks[0]?.preview ||
    ""
  ).trim();
  const summary =
    asset.companionPreview.trim() ||
    asset.summary.trim() ||
    `提炼自文件《${asset.title}》的核心要点`;

  const lines = [
    `# ${baseTitle}`,
    "",
    `> 来源文件：\`${asset.title}\`（\`${asset.resolvedPath}\`）`,
    "",
    "## 核心要点",
    "",
    bodySeed || "- 待补充提炼结论",
    ""
  ];

  emit("draft-note", {
    id: `refs/${slug}`,
    title: baseTitle,
    summary,
    tags: [...(asset.tags || [])],
    content: lines.join("\n")
  });
}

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

async function executeSmartRelocate(id: string, newPath: string) {
  const res = await runWithErrorToast(notify, () => window.myvibe.relocateVaultSmart(id, newPath));
  if (!res) return;
  await selectItem(id, activeMatchedLocator.value);
  await reloadList();
  emit("refresh-status");
  if (res.batchFixedCount > 0) {
    notify(`已重新关联原件，并自动修复同目录下 ${res.batchFixedCount} 个断链文件`);
  } else {
    notify("已重新关联原件");
  }
}

async function relocateById(id: string) {
  const row = allItems.value.find((item) => item.id === id) || items.value.find((item) => item.id === id);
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

async function removeAssetById(id: string) {
  const deleted = await runWithErrorToast(notify, () => window.myvibe.deleteVaultFile(id));
  if (!deleted) return;
  if (selectedId.value === id) {
    clearSelection();
  }
  await reloadList();
  emit("refresh-status");
  notify("已移除文件");
}

async function removeCurrent() {
  if (!detail.value) return;
  await removeAssetById(detail.value.asset.id);
}

async function openDirectoryInSystem(dirPath: string) {
  await runWithErrorToast(notify, () => window.myvibe.openDirectory(dirPath));
}

async function removeEmptyFolder(key: string) {
  const res = await runWithErrorToast(notify, () => window.myvibe.deleteFolder(key));
  if (!res) return;
  foldersVersion.value += 1;
  notify(res.deleted ? "已移除空文件夹" : "未找到该空文件夹记录");
}

function onWindowKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    if (document.querySelector(".modal-mask, .mv-lightbox-backdrop")) return;
    if (stageFullscreen.value) {
      stageFullscreen.value = false;
    }
    return;
  }

  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector(".modal-mask, .mv-lightbox-backdrop")) return;
    if (window.getSelection()?.toString().trim()) return;
    if (!selectedId.value) return;
    e.preventDefault();
    copyVaultAssetToClipboard(selectedId.value);
  }
}

watch(
  [selectedId, stageFullscreen],
  ([sid, fs]) => {
    if (!sessionSelectionSettled) return;
    patchUiSessionState({ vault: { selectedId: sid, stageFullscreen: fs } });
  }
);

watch(
  () => props.externalJump?.seq,
  () => {
    const jump = props.externalJump;
    if (!jump?.id) return;
    sessionSelectionSettled = true;
    if (typeof jump.query === "string") {
      searchQuery.value = jump.query;
      void reloadList();
    }
    void selectItem(jump.id, jump.locator);
  },
  { immediate: true }
);

useActiveDomListeners(() => {
  window.addEventListener("paste", onWindowPaste);
  window.addEventListener("keydown", onWindowKeyDown);
  return () => {
    window.removeEventListener("paste", onWindowPaste);
    window.removeEventListener("keydown", onWindowKeyDown);
  };
});

let mountedJustNow = false;

onMounted(() => {
  mountedJustNow = true;
  stopAutoSyncListener = window.myvibe.onVaultAutoSynced(async (report) => {
    await reloadList();
    emit("refresh-status");
    if (selectedId.value) {
      const stillExists = allItems.value.some((item) => item.id === selectedId.value);
      if (!stillExists) {
        clearSelection();
      } else if ((report.missing > 0 || report.reindexed > 0) && inlineDraft.value === savedInlineBaseline.value) {
        await selectItem(selectedId.value, activeMatchedLocator.value);
      }
    }
    if ((report.added || 0) > 0) {
      notify(`监听目录自动同步：新增 ${report.added} 项`);
    }
  });
  void reloadList();
  void loadVisionModels();
});

onActivated(() => {
  if (mountedJustNow) {
    mountedJustNow = false;
    return;
  }
  void reloadList();
  void loadVisionModels();
});

onDeactivated(() => {
  flushPendingInlineSave();
});

onBeforeUnmount(() => {
  flushPendingInlineSave();
  stopAutoSyncListener?.();
});
</script>
