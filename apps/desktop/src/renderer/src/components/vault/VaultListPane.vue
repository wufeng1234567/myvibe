<template>
  <aside
    class="list-pane"
    :class="{ 'is-dragging-pane': dragging }"
    @dragover="onPaneDragOver"
    @dragleave.self="onPaneDragLeave"
    @drop="onPaneDrop"
  >

    <div class="list-toolbar">
      <!-- 搜索框 + 右侧紧凑导入/刷新图标（合并到一行，避免单独占行显得突兀） -->
      <div class="search-row">
        <div class="search-box">
          <span class="search-icon"><LineIcon name="search" :size="14" /></span>
          <input
            :value="searchQuery"
            class="input"
            :class="{ 'has-clear': Boolean(searchQuery) }"
            placeholder="搜索文件名、标签或正文..."
            @compositionstart="isComposing = true"
            @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
            @input="onQueryInput(($event.target as HTMLInputElement).value)"
            @keydown.enter="onEnterReload"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="search-clear-btn"
            title="清空搜索"
            @click="clearSearchInput"
          >
            <LineIcon name="x" :size="12" />
          </button>
        </div>
        <div ref="newEntryRef" class="new-entry-anchor">
          <button type="button" class="btn btn-sm btn-icon-only" title="添加文件或文件夹" @click="newMenuOpen = !newMenuOpen">
            <LineIcon name="upload" :size="15" />
          </button>
          <div v-if="newMenuOpen" class="action-menu-popover new-entry-menu" role="menu">
            <button type="button" class="action-menu-item" @click="onMenuPickFiles">
              <LineIcon name="file-text" :size="14" />
              <span>添加文件…</span>
            </button>
            <button type="button" class="action-menu-item" @click="onMenuPickFolder">
              <LineIcon name="folder" :size="14" />
              <span>添加文件夹…</span>
            </button>
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-icon-only" title="刷新与断链巡检" @click="$emit('refresh-health')">
          <LineIcon name="refresh" :size="15" />
        </button>
      </div>

      <!-- 合并后的单行等高对齐筛选组件（左侧范围胶囊 + 右侧单一「筛选」入口） -->
      <FacetFilterBar
        v-model:active-scope="activeScope"
        v-model="selectedFacets"
        :scopes="scopeItems"
        :facets="facetDimensions"
      >
        <template #extra>
          <button
            type="button"
            class="view-switch-inline"
            @click="groupedView = !groupedView"
          >
            <LineIcon :name="groupedView ? 'list-tree' : 'folder'" :size="12" />
            <span>{{ groupedView ? '切为平铺' : '切为目录分组' }}</span>
          </button>
        </template>
      </FacetFilterBar>
      <div v-if="pendingQuickNoteCount > 0" class="qn-pending-bar">
        <span>待整理速记 {{ pendingQuickNoteCount }}</span>
        <button type="button" class="btn btn-sm" @click="$emit('organize-quick-notes')">
          <LineIcon name="sparkles" :size="12" />
          <span>AI 整理</span>
        </button>
      </div>
    </div>

    <div ref="listScrollRef" class="list-scroll" @contextmenu.prevent.self="openCtxRoot($event)">
      <template v-if="loading && items.length === 0">
        <div
          v-for="n in 7"
          :key="`vault-sk-${n}`"
          class="compact-file-row flat-row vault-skeleton-row"
          aria-hidden="true"
        >
          <div class="mv-sk vault-sk-icon" />
          <div class="compact-file-main">
            <div class="compact-file-top">
              <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '54%' : '68%' }" />
              <div class="mv-sk mv-sk-pill" style="width: 34px; height: 15px" />
            </div>
            <div
              class="mv-sk mv-sk-path"
              :style="{ width: n % 3 === 0 ? '52%' : '38%', marginTop: '5px' }"
            />
          </div>
        </div>
      </template>

      <div
        v-else-if="filteredItems.length === 0 && (!groupedView || folderTree.length === 0)"
        class="empty-state"
      >
        <div class="empty-icon-well"><LineIcon name="folder" :size="22" /></div>
        <div>{{ items.length === 0 && !searchQuery.trim() ? '暂无文件' : '无匹配文件' }}</div>
        <button
          v-if="hasAnyFilterActive"
          type="button"
          class="btn btn-sm"
          @click="resetAllFilters"
        >
          清除筛选条件
        </button>
      </div>

      <!-- 模式 A：真·递归目录树（父级收起时子目录与文件同步全收起，同级图标与文字像素对齐） -->
      <template v-else-if="groupedView">
        <div class="group-summary-bar">
          <span>{{ allFolderNodesFlat.length }} 个目录 · {{ filteredItems.length }} 项</span>
          <div class="summary-actions">
            <button
              type="button"
              class="btn btn-sm btn-icon-only"
              :title="`在「${currentCreateTarget.label}」新建文本文件`"
              @click="onMenuNewText"
            >
              <LineIcon name="file-text" :size="14" />
            </button>
            <button
              type="button"
              class="btn btn-sm btn-icon-only"
              :title="`在「${currentCreateTarget.label}」新建文件夹`"
              @click="onMenuNewFolder"
            >
              <LineIcon name="folder-plus" :size="14" />
            </button>
            <button type="button" class="link-action-btn" @click="toggleAllGroups">
              {{ allGroupsExpanded ? '全部收起' : '全部展开' }}
            </button>
          </div>
        </div>

        <CollapsibleFolderSection
          v-if="pinnedDecoratedItems.length > 0"
          class="pinned-quick-section"
          title="已置顶"
          hint="已置顶的高频文件"
          :count="pinnedDecoratedItems.length"
          :expanded="pinnedGroupExpanded"
          :constrain-height="pinnedDecoratedItems.length > 6"
          :max-body-height="236"
          @toggle="pinnedGroupExpanded = !pinnedGroupExpanded"
        >
          <template #icon>
            <LineIcon name="pin" :size="13" />
          </template>
          <VaultFileRow
            v-for="entry in pinnedDecoratedItems"
            :key="`pinned-${entry.item.id}`"
            :entry="entry"
            variant="pinned"
            :selected="selectedId === entry.item.id"
            :is-drag-source="draggingFile?.id === entry.item.id"
            :is-search-active="isSearchActive"
            :search-query="searchQuery"
            @drag-start="onFileDragStart"
            @drag-end="onFileDragEnd"
            @select="handleSelectFile"
            @contextmenu-file="openCtxForFile"
            @toggle-pin="$emit('toggle-pin', $event)"
          />
        </CollapsibleFolderSection>

        <VaultFolderTreeNode
          v-for="rootNode in folderTree"
          :key="rootNode.key"
          :node="rootNode"
          :expanded-keys="expandedGroupKeys"
          :selected-folder-key="selectedFolderKey"
          :selected-id="selectedId"
          :is-search-active="isSearchActive"
          :search-query="searchQuery"
          :dragging-file-id="draggingFile?.id || null"
          :drop-target-folder-key="dropTargetFolderKey"
          :drop-mode="dropMode"
          @toggle-folder="onFolderHeaderToggle"
          @contextmenu-folder="openCtxForFolder"
          @select-item="handleSelectFile"
          @toggle-pin="$emit('toggle-pin', $event)"
          @contextmenu-file="openCtxForFile"
          @drag-start-file="onFileDragStart"
          @drag-end-file="onFileDragEnd"
          @folder-dragover="onFolderDragOver"
          @folder-dragleave="onFolderDragLeave"
          @folder-drop="onFolderDrop"
        />
      </template>

      <!-- 模式 B：平铺列表视图 -->
      <template v-else>
        <VaultFileRow
          v-for="entry in flatDecoratedItems"
          :key="entry.item.id"
          :entry="entry"
          variant="flat"
          :selected="selectedId === entry.item.id"
          :is-drag-source="draggingFile?.id === entry.item.id"
          :is-search-active="isSearchActive"
          :search-query="searchQuery"
          @drag-start="onFileDragStart"
          @drag-end="onFileDragEnd"
          @select="handleSelectFile"
          @contextmenu-file="openCtxForFile"
          @toggle-pin="$emit('toggle-pin', $event)"
        />
      </template>
    </div>
    <VaultContextMenu
      :menu="ctxMenu"
      @close="ctxMenu = null"
      @copy-file="$emit('copy-file', $event)"
      @toggle-pin="$emit('toggle-pin', $event)"
      @rename-item="$emit('rename-item', $event)"
      @open-item="$emit('open-item', $event)"
      @reveal-item="$emit('reveal-item', $event)"
      @relocate-item="$emit('relocate-item', $event)"
      @export-item="$emit('export-item', $event)"
      @delete-item="$emit('delete-item', $event)"
      @paste-to-folder="$emit('paste-to-folder', $event)"
      @open-quick-note="$emit('open-quick-note')"
      @organize-quick-notes="$emit('organize-quick-notes', $event)"
      @create-text="$emit('create-text', $event)"
      @new-folder="$emit('new-folder', $event)"
      @rename-folder="$emit('rename-folder', $event)"
      @export-folder="$emit('export-folder', $event)"
      @open-dir="$emit('open-dir', $event)"
      @copy-dir-path="$emit('copy-dir-path', $event)"
      @delete-folder="$emit('delete-folder', $event)"
      @notify="(msg, isError) => $emit('notify', msg, isError)"
    />
  </aside>
</template>

<script setup lang="ts">
/**
 * 文件台左侧检索与分组列表面板（编排层）：
 * - 搜索 / 范围 / 多维筛选统一合并至单入口 `FacetFilterBar`，支持「目录分组树 / 平铺」两种视图
 * - 采用无边框吸顶折叠组件 `CollapsibleFolderSection`，大文件夹内自带限高与悬停透明细滚动条
 * - 文件行 `VaultFileRow`、右键菜单 `VaultContextMenu`、拖拽逻辑 `useVaultDragDrop` 均已拆出，本文件只负责状态编排
 * - props / emits / defineExpose 为 VaultView 的契约，请勿随意改动
 */
import type { CreatedFolder } from "../../../../shared/ipcContract.js";
import type { VaultTargetFolder } from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { useScrollAnchor } from "../../utils/useScrollAnchor.js";
import CollapsibleFolderSection from "../common/CollapsibleFolderSection.vue";
import FacetFilterBar from "../common/FacetFilterBar.vue";
import type { ActiveFacetValues, FacetScopeItem } from "../common/facetFilterTypes.js";
import LineIcon from "../icons/LineIcon.vue";
import VaultContextMenu, {
  buildFileCtxMenu,
  buildFolderCtxMenu,
  buildRootCtxMenu,
  type CtxCreateTarget,
  type CtxMenuState
} from "./VaultContextMenu.vue";
import VaultFileRow from "./VaultFileRow.vue";
import VaultFolderTreeNode from "./VaultFolderTreeNode.vue";
import { useVaultDragDrop } from "./useVaultDragDrop.js";
import { useVaultFacetDimensions } from "./useVaultFacets.js";
import { normalizeFolderKey, useVaultFolderExpansion } from "./useVaultFolderExpansion.js";
import {
  buildVaultFolderTree,
  comparePinnedEntries,
  compareVaultFileEntries,
  computeVaultScopeItems,
  extractFolderAndShortName,
  filterVaultDecorated,
  findAncestorPathKeys,
  flattenFolderTree,
  getPinnedDecoratedItems
} from "./vaultTreeBuilder.js";
import type { DecoratedEntry, FolderTreeNode, VaultDisplayItem } from "./vaultTreeTypes.js";
import type { VaultFolderTarget } from "./vaultTransferRules.js";

export type { VaultDisplayItem };

const props = defineProps<{
  searchQuery: string;
  items: VaultDisplayItem[];
  selectedId: string | null;
  foldersVersion?: number;
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:searchQuery", value: string): void;
  (e: "reload"): void;
  (e: "refresh-health"): void;
  (e: "pick-files"): void;
  (e: "pick-folder"): void;
  (e: "pick-any"): void;
  (e: "new-folder", folder: { isManaged: boolean; dirPath: string; label: string }): void;
  (e: "submit-paths", paths: string[]): void;
  (e: "upload-browser-files", files: File[]): void;
  (e: "select-item", id: string, matchedLocator?: string): void;
  (e: "update:selectedFolder", target: VaultFolderTarget | null): void;
  (e: "copy-file", id: string): void;
  (e: "paste-to-folder", target: VaultFolderTarget): void;
  (e: "move-file", payload: { id: string; target: VaultFolderTarget }): void;
  (e: "copy-file-to-folder", payload: { id: string; target: VaultFolderTarget }): void;
  (e: "drop-external-to-folder", payload: { paths: string[]; files: File[]; target: VaultFolderTarget }): void;
  (e: "toggle-pin", id: string): void;
  (e: "rename-item", id: string): void;
  (e: "export-item", id: string): void;
  (e: "open-quick-note"): void;
  (e: "organize-quick-notes", noteId?: string): void;
  (e: "create-text", folder: { isManaged: boolean; dirPath: string; label: string }): void;
  (e: "rename-folder", folder: { isManaged: boolean; dirPath: string; label: string }): void;
  (e: "export-folder", target: VaultTargetFolder): void;
  (e: "open-item", id: string): void;
  (e: "reveal-item", id: string): void;
  (e: "relocate-item", id: string): void;
  (e: "delete-item", id: string): void;
  (e: "open-dir", target: VaultTargetFolder): void;
  (e: "copy-dir-path", target: VaultTargetFolder): void;
  (e: "delete-folder", key: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const createdFolders = ref<CreatedFolder[]>([]);
const createdFolderKeySet = computed(() => new Set(createdFolders.value.map((f) => normalizeFolderKey(f.key))));
const selectedFolderKey = ref<string | null>(null);

const ctxMenu = ref<CtxMenuState | null>(null);
const newMenuOpen = ref(false);
const newEntryRef = ref<HTMLElement | null>(null);
const savedVaultPane = getUiSessionState().vault;
const groupedView = ref(savedVaultPane?.groupedView ?? true);
const activeScope = ref(savedVaultPane?.activeScope || "all");
const savedFacets = savedVaultPane?.selectedFacets;
const selectedFacets = ref<ActiveFacetValues>({
  format: Array.isArray(savedFacets?.format) ? [...savedFacets.format] : [],
  folder: Array.isArray(savedFacets?.folder) ? [...savedFacets.folder] : []
});
const pinnedGroupExpanded = ref(savedVaultPane?.pinnedGroupExpanded ?? true);
const listScrollRef = ref<HTMLElement | null>(null);
useScrollAnchor("vault:list", listScrollRef);

watch([groupedView, activeScope, pinnedGroupExpanded], ([grouped, scope, pinnedOpen]) => {
  patchUiSessionState({
    vault: {
      groupedView: grouped,
      activeScope: scope,
      pinnedGroupExpanded: pinnedOpen
    }
  });
});

watch(
  selectedFacets,
  (facets) => {
    patchUiSessionState({
      vault: {
        selectedFacets: {
          format: [...(facets.format || [])],
          folder: [...(facets.folder || [])]
        }
      }
    });
  },
  { deep: true }
);

watch(
  () => props.searchQuery,
  (q) => patchUiSessionState({ vault: { searchQuery: q } })
);

const isComposing = ref(false);
let searchDebounce: number | undefined;

const allDecorated = computed<DecoratedEntry[]>(() => props.items.map(extractFolderAndShortName));
const pendingQuickNoteCount = computed(
  () => allDecorated.value.filter((e) => e.folder.isManaged && e.folder.dirPath.replace(/\\/g, "/") === "速记").length
);

const scopeItems = computed<FacetScopeItem[]>(() =>
  computeVaultScopeItems(allDecorated.value, activeScope.value)
);

const scopeFiltered = computed(() =>
  filterVaultDecorated(allDecorated.value, { activeScope: activeScope.value })
);

const facetDimensions = useVaultFacetDimensions(scopeFiltered, selectedFacets);

const filteredDecorated = computed<DecoratedEntry[]>(() =>
  filterVaultDecorated(allDecorated.value, {
    activeScope: activeScope.value,
    formats: selectedFacets.value.format,
    folders: selectedFacets.value.folder
  })
);

const filteredItems = computed(() => filteredDecorated.value.map((d) => d.item));

const pinnedDecoratedItems = computed<DecoratedEntry[]>(() =>
  getPinnedDecoratedItems(filteredDecorated.value)
);

watch(
  () => pinnedDecoratedItems.value.length,
  (nextLen, prevLen) => {
    if (nextLen > (prevLen ?? 0)) {
      pinnedGroupExpanded.value = true;
    }
  }
);

const isSearchActive = computed(() => Boolean(props.searchQuery.trim()));

const flatDecoratedItems = computed(() =>
  [...filteredDecorated.value].sort(isSearchActive.value ? comparePinnedEntries : compareVaultFileEntries)
);

const folderTree = computed<FolderTreeNode[]>(() => {
  const isFiltering =
    isSearchActive.value ||
    (selectedFacets.value.format?.length || 0) > 0 ||
    (selectedFacets.value.folder?.length || 0) > 0;
  return buildVaultFolderTree(filteredDecorated.value, createdFolders.value, {
    isFiltering,
    preserveItemOrder: isSearchActive.value,
    activeScope: activeScope.value
  });
});

const allFolderNodesFlat = computed<FolderTreeNode[]>(() => flattenFolderTree(folderTree.value));

const { expandedGroupKeys, allGroupsExpanded, expandKeys, toggleGroupCollapse, toggleAllGroups, expandFolderKey } =
  useVaultFolderExpansion({
    searchQuery: () => props.searchQuery,
    selectedId: () => props.selectedId,
    selectedFacets,
    folderTree,
    allFolderNodesFlat,
    filteredCount: () => filteredDecorated.value.length
  });

const selectedFolderTarget = computed<VaultFolderTarget | null>(() => {
  if (!selectedFolderKey.value) return null;
  const grp = allFolderNodesFlat.value.find((g) => g.key === selectedFolderKey.value);
  if (!grp) return null;
  return {
    key: grp.key,
    isManaged: grp.isManaged,
    dirPath: grp.dirPath,
    label: grp.label
  };
});

watch(
  selectedFolderTarget,
  (tgt, prev) => {
    if (tgt?.key === prev?.key && tgt?.dirPath === prev?.dirPath) return;
    emit("update:selectedFolder", tgt);
  },
  { immediate: true }
);

const currentCreateTarget = computed<CtxCreateTarget>(() => {
  if (selectedFolderKey.value) {
    const grp = allFolderNodesFlat.value.find((g) => g.key === selectedFolderKey.value);
    if (grp) {
      return { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label };
    }
  }
  if (props.selectedId) {
    const entry = allDecorated.value.find((e) => e.item.id === props.selectedId);
    if (entry) {
      return {
        isManaged: entry.folder.isManaged,
        dirPath: entry.folder.dirPath,
        label: entry.folder.label
      };
    }
  }
  return { isManaged: true, dirPath: "", label: "本地托管库" };
});

const hasAnyFilterActive = computed(
  () =>
    activeScope.value !== "all" ||
    (selectedFacets.value.format?.length || 0) > 0 ||
    (selectedFacets.value.folder?.length || 0) > 0 ||
    isSearchActive.value
);

function resetAllFilters() {
  if (searchDebounce) window.clearTimeout(searchDebounce);
  isComposing.value = false;
  activeScope.value = "all";
  selectedFacets.value = { format: [], folder: [] };
  if (props.searchQuery.trim()) {
    emit("update:searchQuery", "");
    emit("reload");
  }
}

function onMenuPickFiles() {
  newMenuOpen.value = false;
  emit("pick-files");
}

function onMenuPickFolder() {
  newMenuOpen.value = false;
  emit("pick-folder");
}

function onMenuNewText() {
  newMenuOpen.value = false;
  emit("create-text", currentCreateTarget.value);
}

function onMenuNewFolder() {
  newMenuOpen.value = false;
  emit("new-folder", currentCreateTarget.value);
}

function handleSelectFile(id: string, matchedLocator?: string) {
  selectedFolderKey.value = null;
  emit("select-item", id, matchedLocator);
}

function onFolderHeaderToggle(grp: FolderTreeNode) {
  selectedFolderKey.value = grp.key;
  toggleGroupCollapse(grp);
}

async function revealTransferResult(asset: VaultDisplayItem, targetKey?: string) {
  if (
    (activeScope.value === "managed" && asset.sourceMode !== "managed") ||
    (activeScope.value === "linked" && asset.sourceMode !== "linked") ||
    (activeScope.value === "missing" && asset.indexStatus !== "missing_source")
  ) {
    activeScope.value = "all";
  }

  const actualKey = extractFolderAndShortName(asset).folder.key;
  const actualNorm = normalizeFolderKey(actualKey);
  const targetNorm = targetKey ? normalizeFolderKey(targetKey) : "";

  const selectedFolders = selectedFacets.value.folder || [];
  if (
    selectedFolders.length > 0 &&
    !selectedFolders.some((k) => {
      const kn = normalizeFolderKey(k);
      return kn === actualNorm || (targetNorm !== "" && kn === targetNorm);
    })
  ) {
    selectedFacets.value = { ...selectedFacets.value, folder: [] };
  }

  const selectedFormats = selectedFacets.value.format || [];
  if (selectedFormats.length > 0 && !selectedFormats.includes(asset.category || "other")) {
    selectedFacets.value = { ...selectedFacets.value, format: [] };
  }

  await nextTick();

  const ownerPath = findAncestorPathKeys(folderTree.value, asset.id);
  if (ownerPath && ownerPath.length > 0) expandKeys(ownerPath);

  expandFolderKey(actualKey);
  if (targetNorm && targetNorm !== actualNorm && targetKey) {
    expandFolderKey(targetKey);
  }
}

async function revealFolderKey(key: string, sourceMode: "managed" | "linked") {
  if (
    (activeScope.value === "managed" && sourceMode !== "managed") ||
    (activeScope.value === "linked" && sourceMode !== "linked") ||
    activeScope.value === "missing"
  ) {
    activeScope.value = "all";
  }
  await loadCreatedFolders();
  await nextTick();
  expandFolderKey(key);
}

function selectFolderKey(key: string | null) {
  selectedFolderKey.value = key;
  if (key) expandFolderKey(key);
}

function openCtxForFolder(e: MouseEvent, grp: FolderTreeNode) {
  e.preventDefault();
  selectedFolderKey.value = grp.key;
  const canDeleteEmpty = grp.totalCount === 0 && createdFolderKeySet.value.has(normalizeFolderKey(grp.key));
  ctxMenu.value = buildFolderCtxMenu(e, grp, canDeleteEmpty);
}

function openCtxForFile(e: MouseEvent, entry: DecoratedEntry) {
  e.preventDefault();
  ctxMenu.value = buildFileCtxMenu(e, entry);
}

function openCtxRoot(e: MouseEvent) {
  e.preventDefault();
  ctxMenu.value = buildRootCtxMenu(e);
}

async function loadCreatedFolders() {
  try {
    createdFolders.value = await window.myvibe.listFolders();
  } catch {
    createdFolders.value = [];
  }
}

function onDocMouseDownNew(e: MouseEvent) {
  if (!newMenuOpen.value) return;
  const target = e.target as Node | null;
  if (newEntryRef.value && target && !newEntryRef.value.contains(target)) {
    newMenuOpen.value = false;
  }
}

/** 搜索防抖：180ms 内连续输入只触发一次后端检索 */
function scheduleReload() {
  if (searchDebounce) window.clearTimeout(searchDebounce);
  searchDebounce = window.setTimeout(() => {
    emit("reload");
  }, 180);
}

function onQueryInput(val: string) {
  emit("update:searchQuery", val);
  // 中文拼音预编辑期间不触发后端检索，避免半截字母闪烁空状态或高频请求堆积
  if (isComposing.value) return;
  scheduleReload();
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  emit("update:searchQuery", val);
  scheduleReload();
}

function clearSearchInput() {
  if (searchDebounce) window.clearTimeout(searchDebounce);
  isComposing.value = false;
  emit("update:searchQuery", "");
  emit("reload");
}

function onEnterReload() {
  if (isComposing.value) return;
  if (searchDebounce) window.clearTimeout(searchDebounce);
  emit("reload");
}

const {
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
} = useVaultDragDrop({
  isFolderExpanded: (key) => expandedGroupKeys.value.has(key),
  expandFolderKey,
  onMoveFile: (payload) => emit("move-file", payload),
  onCopyFileToFolder: (payload) => emit("copy-file-to-folder", payload),
  onDropExternalToFolder: (payload) => emit("drop-external-to-folder", payload),
  onSubmitPaths: (paths) => emit("submit-paths", paths),
  onUploadBrowserFiles: (files) => emit("upload-browser-files", files)
});

defineExpose({ expandFolderKey, selectFolderKey, revealTransferResult, revealFolderKey });

// 全局 mousedown 仅在页面激活期间监听（KeepAlive 缓存时自动解绑），用于点击外部收起「添加」菜单
useActiveDomListeners(() => {
  document.addEventListener("mousedown", onDocMouseDownNew);
  return () => document.removeEventListener("mousedown", onDocMouseDownNew);
});

onMounted(() => {
  void loadCreatedFolders();
  const savedQuery = savedVaultPane?.searchQuery || "";
  if (savedQuery && !props.searchQuery) {
    emit("update:searchQuery", savedQuery);
  }
});

// 切走（KeepAlive 失活）时收起 Teleport 到 body 的右键菜单与「添加」菜单，并重置拖拽态
onDeactivated(() => {
  ctxMenu.value = null;
  newMenuOpen.value = false;
  clearDragState();
});

// 目录列表仅在显式变更（foldersVersion 递增 / reveal / 新建删除）时重新拉取；
// 不再随 props.items（搜索按键）变化而重复请求。
watch(
  () => props.foldersVersion,
  () => {
    void loadCreatedFolders();
  }
);

watch(
  () => props.selectedId,
  (id) => {
    if (id) selectedFolderKey.value = null;
  }
);

onBeforeUnmount(() => {
  if (searchDebounce) window.clearTimeout(searchDebounce);
  clearDragState();
});
</script>
