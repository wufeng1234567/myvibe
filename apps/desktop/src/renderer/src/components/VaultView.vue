<template>
  <div class="split-pane" :class="{ 'has-detail': Boolean(detail) }">
    <VaultListPane
      :search-query="searchQuery"
      :active-filter="activeFilter"
      :all-total="allTotal"
      :items="items"
      :selected-id="selectedId"
      @update:search-query="searchQuery = $event"
      @set-filter="setFilter"
      @reload="reloadList"
      @refresh-health="runHealthCheck"
      @pick-files="pickFilesDialog"
      @pick-folder="pickFolderDialog"
      @paste-clipboard="pasteFromSystemClipboard"
      @submit-paths="inspectAndQueuePaths"
      @upload-browser-files="ingestBrowserFiles"
      @select-item="selectItem"
    />

    <VaultDetailPane
      :detail="detail"
      :editing-inline="editingInline"
      :inline-draft="inlineDraft"
      :companion-draft="companionDraft"
      :companion-tags-text="companionTagsText"
      :active-chunk-index="activeChunkIndex"
      :active-chunk-text="activeChunkText"
      @back="clearSelection"
      @update:inline-draft="inlineDraft = $event"
      @update:companion-draft="companionDraft = $event"
      @update:companion-tags-text="companionTagsText = $event"
      @open-asset="openInSystem"
      @choose-opener="openAppChooser"
      @reveal-asset="locateInFolder"
      @relocate="relocateCurrent"
      @remove="removeCurrent"
      @toggle-editing="editingInline = !editingInline"
      @save-inline="saveInline"
      @save-companion="saveCompanion"
      @load-chunk="loadFullChunk"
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
  </div>
</template>

<script setup lang="ts">
/**
 * 模块二文档工作台协调容器：
 * - 全局监听 `Ctrl+V` / `Cmd+V`（兼容系统资源管理器文件/文件夹复制、文本路径粘贴与内存文件流粘贴）
 * - 支持目录递归自动映射文件与双源入库（原地链接 / 拷贝托管）
 * - 支持重型文件快捷打开与自由选择任意外部程序打开
 */
import type { CustomOpenerApp, SourceMode, VaultFileDetail, VaultListFilters } from "@myvibe/core";
import { onBeforeUnmount, onMounted, ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import VaultDetailPane from "./vault/VaultDetailPane.vue";
import VaultIngestModal from "./vault/VaultIngestModal.vue";
import VaultListPane, { type VaultDisplayItem, type VaultFilterMode } from "./vault/VaultListPane.vue";
import VaultOpenWithModal from "./vault/VaultOpenWithModal.vue";

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const searchQuery = ref("");
const activeFilter = ref<VaultFilterMode>("all");
const allTotal = ref(0);
const items = ref<VaultDisplayItem[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<VaultFileDetail | null>(null);

const editingInline = ref(false);
const inlineDraft = ref("");
const companionDraft = ref("");
const companionTagsText = ref("");
const activeChunkIndex = ref<number | null>(null);
const activeChunkText = ref("");

const pendingPaths = ref<string[]>([]);
const pendingFileCount = ref(0);
const pendingFolderCount = ref(0);

const openerModalVisible = ref(false);
const customOpeners = ref<CustomOpenerApp[]>([]);

function clearSelection() {
  detail.value = null;
  selectedId.value = null;
}

function clearPendingIngest() {
  pendingPaths.value = [];
  pendingFileCount.value = 0;
  pendingFolderCount.value = 0;
}

async function reloadList() {
  const q = searchQuery.value.trim();
  if (q) {
    if (allTotal.value === 0) {
      const counts = await runWithErrorToast(notify, () => window.myvibe.listVaultFiles());
      if (counts) allTotal.value = counts.allTotal;
    }
    const hits = await runWithErrorToast(notify, () =>
      window.myvibe.searchVault({
        query: q,
        subKind:
          activeFilter.value === "light_text" || activeFilter.value === "heavy_doc"
            ? activeFilter.value
            : undefined
      })
    );
    if (hits) items.value = hits;
    return;
  }

  const filters: VaultListFilters = {};
  if (activeFilter.value === "light_text" || activeFilter.value === "heavy_doc") {
    filters.subKind = activeFilter.value;
  } else if (activeFilter.value === "missing_source") {
    filters.status = "missing_source";
  }

  const res = await runWithErrorToast(notify, () => window.myvibe.listVaultFiles(filters));
  if (res) {
    allTotal.value = res.allTotal;
    items.value = res.items;
  }
}

function setFilter(f: VaultFilterMode) {
  activeFilter.value = f;
  void reloadList();
}

async function selectItem(id: string) {
  selectedId.value = id;
  editingInline.value = false;
  activeChunkIndex.value = null;
  activeChunkText.value = "";
  const res = await runWithErrorToast(notify, () => window.myvibe.getVaultDetail(id));
  if (!res) return;
  detail.value = res;
  inlineDraft.value = res.inlineContent || "";
  companionDraft.value = res.companionMarkdown || "";
  companionTagsText.value = (res.asset.tags || []).join(", ");
}

/** 校验文件/文件夹路径集合并弹出入库确认框 */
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

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** 处理浏览器内存文件对象（例如截图粘贴或纯 Web 模式选择的文件） */
async function ingestBrowserFiles(files: File[]) {
  if (files.length === 0) return;
  const encoded: Array<{ fileName: string; base64: string }> = [];
  for (const f of files) {
    const buf = await f.arrayBuffer();
    const fallbackName = f.name || `粘贴文件_${Date.now()}.${(f.type.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "")}`;
    encoded.push({ fileName: fallbackName, base64: arrayBufferToBase64(buf) });
  }
  const imported = await runWithErrorToast(notify, () => window.myvibe.ingestVaultBuffers({ files: encoded }));
  if (!imported || imported.length === 0) return;
  await reloadList();
  emit("refresh-status");
  await selectItem(imported[0].id);
  notify(`已粘贴入库 ${imported.length} 个文件`);
}

/** 主动从系统剪贴板读取已复制的文件、文件夹或路径文本 */
async function pasteFromSystemClipboard() {
  const paths = await runWithErrorToast(notify, () => window.myvibe.readClipboardPaths());
  if (!paths || paths.length === 0) {
    notify("剪贴板中未检测到本地文件或文件夹", true);
    return;
  }
  await inspectAndQueuePaths(paths);
}

/** 全局键盘 Ctrl+V 粘贴监听（自动避让输入框正常文字编辑） */
async function onWindowPaste(e: ClipboardEvent) {
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
  ) {
    return;
  }

  // 1. 检查 Web DataTransfer 文件列表
  const dtFiles = Array.from(e.clipboardData?.files || []);
  if (dtFiles.length > 0) {
    e.preventDefault();
    const localPaths = dtFiles.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
    if (localPaths.length > 0) {
      await inspectAndQueuePaths(localPaths);
      return;
    }
    await ingestBrowserFiles(dtFiles);
    return;
  }

  // 2. 检查纯文本中是否粘贴了真实存在的本地文件/目录路径
  const plainText = e.clipboardData?.getData("text/plain")?.trim() || "";
  if (plainText) {
    const candidateLines = plainText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const looksLikePath = candidateLines.some(
      (l) => /^[a-zA-Z]:[\\/]/.test(l.replace(/^["']|["']$/g, "")) || l.startsWith("/") || l.startsWith("file://")
    );
    if (looksLikePath) {
      e.preventDefault();
      await inspectAndQueuePaths(candidateLines);
      return;
    }
  }

  // 3. 回退读取操作系统原生 FileDropList（Windows 资源管理器 Ctrl+C 复制的任意文件与文件夹）
  e.preventDefault();
  await pasteFromSystemClipboard();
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
  if (selectedId.value) await selectItem(selectedId.value);
  notify(`已校验 ${report.checked} 项：更新 ${report.reindexed} 项，断链 ${report.missing} 项`);
}

async function saveInline() {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const saved = await runWithErrorToast(notify, () => window.myvibe.saveLightText(id, inlineDraft.value));
  if (!saved) return;
  await selectItem(id);
  await reloadList();
  notify("文件已保存");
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

async function relocateCurrent() {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const picked = await runWithErrorToast(notify, () => window.myvibe.pickFiles());
  if (!picked || picked.length === 0) return;
  const relocated = await runWithErrorToast(notify, () => window.myvibe.relocateVaultFile(id, picked[0]));
  if (!relocated) return;
  await selectItem(id);
  await reloadList();
  notify("已重新关联原件");
}

async function removeCurrent() {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const deleted = await runWithErrorToast(notify, () => window.myvibe.deleteVaultFile(id));
  if (!deleted) return;
  clearSelection();
  await reloadList();
  emit("refresh-status");
  notify("已移除");
}

onMounted(() => {
  window.addEventListener("paste", onWindowPaste);
  void reloadList();
});

onBeforeUnmount(() => {
  window.removeEventListener("paste", onWindowPaste);
});
</script>
