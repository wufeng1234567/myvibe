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
      @pick-files="transfer.pickFilesDialog"
      @pick-folder="transfer.pickFolderDialog"
      @submit-paths="transfer.inspectAndQueuePaths"
      @upload-browser-files="transfer.ingestBrowserFiles"
      @select-item="selectItem"
      @copy-file="transfer.copyVaultAssetToClipboard"
      @paste-to-folder="transfer.pasteIntoExplicitFolder"
      @move-file="transfer.handleMoveVaultFile"
      @copy-file-to-folder="transfer.handleCopyVaultFileToFolder"
      @drop-external-to-folder="transfer.handleDropExternalToFolder"
      @toggle-pin="togglePinItem"
      @rename-item="renameExport.openRenameFile"
      @export-item="renameExport.exportSingleFile"
      @open-quick-note="renameExport.openQuickNote"
      @organize-quick-notes="openOrganizeQuickNotes"
      @create-text="openers.openNewTextFile"
      @new-folder="openers.openNewFolder"
      @rename-folder="renameExport.openRenameFolder"
      @export-folder="renameExport.exportFolder"
      @open-item="openers.openInSystem"
      @reveal-item="openers.locateInFolder"
      @relocate-item="openers.relocateById"
      @delete-item="openers.removeAssetById"
      @open-dir="openers.openDirectoryInSystem"
      @copy-dir-path="openers.copyFolderPath"
      @delete-folder="openers.removeEmptyFolder"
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
      @open-asset="openers.openInSystem"
      @open-with-app="openers.openWithSpecificApp"
      @pick-custom-app="openers.pickAndOpenWithCustomApp"
      @open-system-dialog="openers.openWithSystemChooser"
      @choose-opener="openers.openAppChooser"
      @reveal-asset="openers.locateInFolder"
      @relocate="openers.relocateCurrent"
      @remove="openers.removeCurrent"
      @toggle-editing="editingInline = !editingInline"
      @save-inline="saveInline"
      @save-companion="ai.saveCompanion"
      @load-chunk="ai.loadFullChunk"
      @analyze-multimodal="ai.runMultimodalAnalyze"
      @ai-summarize="ai.runAiSummarize"
      @ai-distill-note="ai.runAiDistillToNote"
      @distill-note="ai.distillCurrentToNote"
      @practice-from-vault="emit('practice-from-vault', $event)"
      @notify="notify"
    />

    <VaultIngestModal
      :file-count="pendingFileCount"
      :folder-count="pendingFolderCount"
      @cancel="transfer.clearPendingIngest"
      @confirm="transfer.confirmIngest"
    />

    <VaultOpenWithModal
      :visible="openerModalVisible"
      :ext="detail?.asset.ext || ''"
      :openers="customOpeners"
      @close="openerModalVisible = false"
      @open-with-app="openers.openWithSpecificApp"
      @pick-custom-app="openers.pickAndOpenWithCustomApp"
      @open-system-dialog="openers.openWithSystemChooser"
      @open-system-default="openers.openCurrentWithSystemDefault"
      @toggle-default="openers.setPreferredAppForExt"
    />

    <NewTextFileModal
      :visible="newFileOpen"
      :target-label="newFileTarget?.label || ''"
      @close="newFileOpen = false"
      @confirm="openers.doCreateNewTextFile"
    />

    <NewFolderModal
      :visible="newFolderOpen"
      :target-label="newFolderTarget?.label || ''"
      @close="newFolderOpen = false"
      @confirm="openers.doCreateNewFolder"
    />

    <RenameModal
      :visible="renameModalOpen"
      :kind="renameKind"
      :initial-name="renameInitialName"
      :busy="renameBusy"
      @close="renameModalOpen = false"
      @confirm="renameExport.confirmRename"
    />

    <QuickNoteOrganizeModal
      :visible="organizeModalOpen"
      :preselect-note-id="organizePreselectId"
      @close="organizeModalOpen = false"
      @applied="onQuickNotesOrganized"
      @open-vault="selectItem($event)"
      @open-note="emit('jump-note', $event)"
      @jump-ai="emit('jump-ai')"
      @notify="notify"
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
          @keydown.enter="openers.confirmWebRelocate"
        />
        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
          <button type="button" class="btn" @click="relocateModalOpen = false">取消</button>
          <button type="button" class="btn btn-primary" @click="openers.confirmWebRelocate">确认重定位</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 模块二文档工作台协调容器（壳组件）：
 * - 持有列表 / 选中 / 详情 / 行内编辑自动保存等核心状态，并负责与 App.vue 的 props/emits 对接
 * - 全局监听 `Ctrl+V` / `Cmd+V`（兼容系统资源管理器文件/文件夹复制、文本路径粘贴与内存文件流粘贴）与 `Ctrl+C`
 * - 传输 / AI 与便签 / 打开与重定位三类业务逻辑分别下沉到 vault/useVaultTransfer、
 *   vault/useVaultAiAndNotes、vault/useVaultOpeners 三个组合式函数，本文件仅做状态注入与事件接线
 */
import type { VaultAsset, VaultFileDetail } from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import type { LightboxImageItem } from "../utils/lightboxBus.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import {
  getCachedVaultItems,
  recordRecentVisit,
  setCachedVaultItems
} from "../utils/workbenchSwrStore.js";
import PaneResizer from "./common/PaneResizer.vue";
import VaultDetailPane from "./vault/VaultDetailPane.vue";
import VaultIngestModal from "./vault/VaultIngestModal.vue";
import VaultListPane, { type VaultDisplayItem } from "./vault/VaultListPane.vue";
import { useVaultAiAndNotes, type VaultNoteDraftSeed } from "./vault/useVaultAiAndNotes.js";
import { useVaultOpeners } from "./vault/useVaultOpeners.js";
import { useVaultRenameExport } from "./vault/useVaultRenameExport.js";
import { useVaultTransfer, type VaultListPaneApi } from "./vault/useVaultTransfer.js";
import type { VaultFolderTarget } from "./vault/vaultTransferRules.js";
import VaultOpenWithModal from "./vault/VaultOpenWithModal.vue";
import NewTextFileModal from "./vault/NewTextFileModal.vue";
import NewFolderModal from "./vault/NewFolderModal.vue";
import QuickNoteOrganizeModal from "./vault/QuickNoteOrganizeModal.vue";
import RenameModal from "./vault/RenameModal.vue";

export type NoteDraftSeed = VaultNoteDraftSeed;

const props = defineProps<{
  externalJump?: { id: string; query?: string; locator?: string; seq: number } | null;
  quickNoteRefreshSeq?: number;
  quickNoteOrganizeSeq?: number;
}>();

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "draft-note", seed: NoteDraftSeed): void;
  (e: "practice-from-vault", payload: { vaultId: string; vaultTitle: string }): void;
  (e: "jump-note", id: string): void;
  (e: "jump-ai"): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);
const refreshStatus = () => emit("refresh-status");

const cachedVault = getCachedVaultItems();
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
let inlineAutoSaveTimer: number | undefined;

const vaultListPaneRef = ref<InstanceType<typeof VaultListPane> | null>(null);
const selectedFolderTarget = ref<VaultFolderTarget | null>(null);
const foldersVersion = ref(0);
let reloadSeq = 0;
let lastLoadedAt = 0;
let stopAutoSyncListener: (() => void) | undefined;

/** 左栏对外方法子集（结构化适配，供组合式函数使用） */
const listPaneApi = {
  get value(): VaultListPaneApi | null {
    return vaultListPaneRef.value as unknown as VaultListPaneApi | null;
  }
};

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

function findAssetById(id: string | null): VaultDisplayItem | undefined {
  if (!id) return undefined;
  return allItems.value.find((a) => a.id === id) || items.value.find((a) => a.id === id);
}

// ───────────── 业务组合式函数（依赖通过参数注入；函数声明均已提升） ─────────────

const transfer = useVaultTransfer({
  notify,
  refreshStatus,
  reloadList,
  selectItem,
  findAssetById,
  flushPendingInlineSave,
  selectedId,
  detail,
  inlineDraft,
  savedInlineBaseline,
  activeMatchedLocator,
  selectedFolderTarget,
  listPaneRef: listPaneApi
});

const ai = useVaultAiAndNotes({
  notify,
  emitDraftNote: (seed) => emit("draft-note", seed),
  reloadList,
  selectItem,
  selectedId,
  detail,
  activeMatchedLocator
});

const openers = useVaultOpeners({
  notify,
  refreshStatus,
  reloadList,
  selectItem,
  clearSelection,
  selectedId,
  detail,
  activeMatchedLocator,
  editingInline,
  allItems,
  items,
  foldersVersion,
  listPaneRef: listPaneApi
});

const renameExport = useVaultRenameExport({
  notify,
  refreshStatus,
  reloadList,
  selectItem,
  findAssetById,
  flushPendingInlineSave,
  selectedId,
  foldersVersion
});

const { renameModalOpen, renameKind, renameInitialName, renameBusy } = renameExport;
const organizeModalOpen = ref(false);
const organizePreselectId = ref<string | null>(null);

function openOrganizeQuickNotes(noteId?: string) {
  organizePreselectId.value = noteId || null;
  organizeModalOpen.value = true;
}

async function onQuickNotesOrganized() {
  foldersVersion.value += 1;
  await reloadList();
  refreshStatus();
}

// 模板中事件处理函数通过 transfer / ai / openers 命名空间访问；仅解构需要双向绑定或直接读取的 ref
const { pendingFileCount, pendingFolderCount } = transfer;
const {
  companionDraft,
  companionTagsText,
  activeChunkIndex,
  activeChunkText,
  analyzingMultimodal,
  multimodalDoneSeq,
  aiSummarizing,
  aiDistilling,
  visionModels,
  defaultVisionModel
} = ai;
const {
  openerModalVisible,
  customOpeners,
  newFileOpen,
  newFileTarget,
  newFolderOpen,
  newFolderTarget,
  relocateModalOpen,
  relocatePathDraft
} = openers;

// ───────────── 选中与列表 ─────────────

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
      lastLoadedAt = Date.now();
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
  ai.resetForSelection();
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
  ai.hydrateCompanion(res);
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

async function runHealthCheck() {
  const report = await runWithErrorToast(notify, () => window.myvibe.refreshVaultHealth());
  if (!report) return;
  await reloadList();
  refreshStatus();
  if (selectedId.value) await selectItem(selectedId.value, activeMatchedLocator.value);
  const addedPart = report.added ? `新增 ${report.added} 项，` : "";
  notify(`已校验 ${report.checked} 项：${addedPart}更新 ${report.reindexed} 项，断链 ${report.missing} 项`);
}

// ───────────── 行内编辑自动保存 ─────────────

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
    if (detail.value?.asset.id === targetId) {
      savingInlineState.value = "idle";
    }
    return;
  }

  if (detail.value && detail.value.asset.id === targetId) {
    savedInlineBaseline.value = sentContent;
    detail.value.asset = saved;
    if (isDirectEditableAsset(saved)) {
      detail.value.inlineContent = sentContent;
    } else if (detail.value.preview && typeof detail.value.preview.text === "string") {
      detail.value.preview.text = sentContent;
    }
    savingInlineState.value = "saved";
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

// ───────────── 全局键盘 / 生命周期 ─────────────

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
    transfer.copyVaultAssetToClipboard(selectedId.value);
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

watch(
  () => props.quickNoteRefreshSeq,
  (seq) => {
    if (!seq) return;
    foldersVersion.value += 1;
    void reloadList();
  }
);

watch(
  () => props.quickNoteOrganizeSeq,
  (seq) => {
    if (!seq) return;
    openOrganizeQuickNotes();
  }
);

useActiveDomListeners(() => {
  window.addEventListener("paste", transfer.onWindowPaste);
  window.addEventListener("keydown", onWindowKeyDown);
  return () => {
    window.removeEventListener("paste", transfer.onWindowPaste);
    window.removeEventListener("keydown", onWindowKeyDown);
  };
});

let mountedJustNow = false;

onMounted(() => {
  mountedJustNow = true;
  stopAutoSyncListener = window.myvibe.onVaultAutoSynced(async (report) => {
    await reloadList();
    refreshStatus();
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
  void ai.loadVisionModels();
});

onActivated(() => {
  if (mountedJustNow) {
    mountedJustNow = false;
    return;
  }
  const stale = Date.now() - lastLoadedAt >= 60_000;
  if (allItems.value.length === 0 || stale) {
    void reloadList();
  }
  if (visionModels.value.length === 0 || stale) {
    void ai.loadVisionModels();
  }
});

onDeactivated(() => {
  flushPendingInlineSave();
});

onBeforeUnmount(() => {
  flushPendingInlineSave();
  stopAutoSyncListener?.();
});
</script>
