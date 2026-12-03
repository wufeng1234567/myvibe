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
      @drop-paths="pendingPaths = $event"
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
      @reveal-asset="locateInFolder"
      @relocate="relocateCurrent"
      @remove="removeCurrent"
      @toggle-editing="editingInline = !editingInline"
      @save-inline="saveInline"
      @save-companion="saveCompanion"
      @load-chunk="loadFullChunk"
    />

    <VaultIngestModal
      :paths-count="pendingPaths.length"
      @cancel="pendingPaths = []"
      @confirm="confirmIngest"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 模块二文档工作台协调容器：
 * 协同左侧检索列表、右侧分级阅览/伴生便签详情及双源入库弹窗，过滤切换保持“全部 (allTotal)”角标稳定。
 */
import type { SourceMode, VaultFileDetail, VaultListFilters } from "@myvibe/core";
import { onMounted, ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import VaultDetailPane from "./vault/VaultDetailPane.vue";
import VaultIngestModal from "./vault/VaultIngestModal.vue";
import VaultListPane, { type VaultDisplayItem, type VaultFilterMode } from "./vault/VaultListPane.vue";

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

function clearSelection() {
  detail.value = null;
  selectedId.value = null;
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

async function pickFilesDialog() {
  const picked = await runWithErrorToast(notify, () => window.myvibe.pickFiles());
  if (picked && picked.length > 0) {
    pendingPaths.value = picked;
  }
}

async function confirmIngest(sourceMode: SourceMode, tagsText: string) {
  const paths = [...pendingPaths.value];
  const tags = tagsText
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  pendingPaths.value = [];

  const ingested = await runWithErrorToast(notify, () =>
    window.myvibe.ingestVaultFiles({ paths, sourceMode, tags })
  );
  if (!ingested) return;

  await reloadList();
  emit("refresh-status");
  if (ingested.length > 0) {
    await selectItem(ingested[0].id);
    notify(`已入库 ${ingested.length} 个文件（${sourceMode === "linked" ? "原地链接" : "拷贝托管"}）`);
  }
}

async function runHealthCheck() {
  const report = await runWithErrorToast(notify, () => window.myvibe.refreshVaultHealth());
  if (!report) return;
  await reloadList();
  if (selectedId.value) await selectItem(selectedId.value);
  notify(`已校验 ${report.checked} 项：增量重建 ${report.reindexed} 项，断链 ${report.missing} 项`);
}

async function saveInline() {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const saved = await runWithErrorToast(notify, () => window.myvibe.saveLightText(id, inlineDraft.value));
  if (!saved) return;
  await selectItem(id);
  await reloadList();
  notify("已保存原文件并刷新全文检索索引");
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
  notify("伴生便签与标签已保存");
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
  notify("已重新链接原件并重建索引");
}

async function removeCurrent() {
  if (!detail.value) return;
  const id = detail.value.asset.id;
  const deleted = await runWithErrorToast(notify, () => window.myvibe.deleteVaultFile(id));
  if (!deleted) return;
  clearSelection();
  await reloadList();
  emit("refresh-status");
  notify("已从拾叶文件台移除");
}

onMounted(() => {
  void reloadList();
});
</script>
