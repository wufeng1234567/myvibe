<template>
  <aside
    class="list-pane"
    :class="{ 'is-dragging-pane': dragging }"
    @dragover="onPaneDragOver"
    @dragleave.self="onPaneDragLeave"
    @drop="onPaneDrop"
  >
    <input
      ref="browserFileInputRef"
      type="file"
      multiple
      style="display: none"
      @change="onBrowserFilesChosen"
    />
    <input
      ref="browserDirInputRef"
      type="file"
      webkitdirectory
      multiple
      style="display: none"
      @change="onBrowserFilesChosen"
    />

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
    </div>

    <div class="list-scroll" @contextmenu.prevent.self="openCtxRoot($event)">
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
          <div
            v-for="entry in pinnedDecoratedItems"
            :key="`pinned-${entry.item.id}`"
            class="compact-file-row pinned-quick-row"
            :class="{
              selected: selectedId === entry.item.id,
              'is-drag-source': draggingFile?.id === entry.item.id,
              'has-hit-snippet': isSearchActive && Boolean(entry.item.snippet) && entry.item.matchedIn !== 'title'
            }"
            :title="entry.item.resolvedPath"
            draggable="true"
            @dragstart="onFileDragStart($event, entry)"
            @dragend="onFileDragEnd"
            @click="handleSelectFile(entry.item.id, isSearchActive ? entry.item.matchedLocator : undefined)"
            @contextmenu.prevent.stop="openCtxForFile($event, entry)"
          >
            <span class="file-type-icon">
              <LineIcon :name="getFileCategoryIcon(entry.item.category)" :size="14" />
            </span>
            <div class="compact-file-main">
              <div class="compact-file-top">
                <span class="compact-file-name">{{ entry.shortName }}</span>
                <button
                  type="button"
                  class="row-pin-btn is-pinned"
                  data-tip="取消置顶"
                  aria-label="取消置顶"
                  @dragstart.stop.prevent
                  @click.stop="$emit('toggle-pin', entry.item.id)"
                >
                  <LineIcon name="pin" :size="12" />
                </button>
                <span
                  v-if="isSearchActive && entry.item.matchCount && entry.item.matchCount > 0"
                  class="hit-count-pill"
                >
                  {{ entry.item.matchCount }} 处
                </span>
                <span
                  v-if="entry.item.indexStatus === 'missing_source'"
                  class="badge danger"
                  style="padding: 0 5px; font-size: 10px"
                >
                  断链
                </span>
              </div>
              <div class="compact-file-meta">
                <span>{{ entry.item.formatLabel || entry.item.ext || '文件' }}</span>
                <span v-if="'fileSize' in entry.item && entry.item.fileSize > 0">
                  · {{ formatFileSize(entry.item.fileSize) }}
                </span>
                <span> · {{ entry.folder.label }}</span>
                <span v-if="isSearchActive && entry.item.matchedLocator" class="hit-locator-tag">
                  · {{ entry.item.matchedLocator }}
                </span>
              </div>
              <div
                v-if="isSearchActive && entry.item.snippet && entry.item.matchedIn !== 'title'"
                class="search-hit-snippet"
                v-html="highlightPlainTextToHtml(entry.item.snippet, searchQuery)"
              />
            </div>
          </div>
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
        <div
          v-for="entry in flatDecoratedItems"
          :key="entry.item.id"
          class="compact-file-row flat-row"
          :class="{
            selected: selectedId === entry.item.id,
            'is-drag-source': draggingFile?.id === entry.item.id,
            'has-hit-snippet': isSearchActive && Boolean(entry.item.snippet) && entry.item.matchedIn !== 'title'
          }"
          :title="entry.item.resolvedPath"
          draggable="true"
          @dragstart="onFileDragStart($event, entry)"
          @dragend="onFileDragEnd"
          @click="handleSelectFile(entry.item.id, isSearchActive ? entry.item.matchedLocator : undefined)"
          @contextmenu.prevent="openCtxForFile($event, entry)"
        >
          <span class="file-type-icon">
            <LineIcon :name="getFileCategoryIcon(entry.item.category)" :size="14" />
          </span>
          <div class="compact-file-main">
            <div class="compact-file-top">
              <span class="compact-file-name">{{ entry.shortName }}</span>
              <button
                type="button"
                class="row-pin-btn"
                :class="{ 'is-pinned': Boolean(entry.item.pinned) }"
                :data-tip="entry.item.pinned ? '取消置顶' : '置顶文件'"
                :aria-label="entry.item.pinned ? '取消置顶' : '置顶文件'"
                @dragstart.stop.prevent
                @click.stop="$emit('toggle-pin', entry.item.id)"
              >
                <LineIcon name="pin" :size="12" />
              </button>
              <span
                v-if="isSearchActive && entry.item.matchCount && entry.item.matchCount > 0"
                class="hit-count-pill"
              >
                {{ entry.item.matchCount }} 处
              </span>
              <span
                class="source-tag"
                :class="[
                  entry.item.indexStatus === 'missing_source'
                    ? 'is-danger'
                    : entry.folder.isManaged
                      ? 'is-managed'
                      : 'is-linked'
                ]"
              >
                {{
                  entry.item.indexStatus === 'missing_source'
                    ? '断链'
                    : entry.folder.isManaged
                      ? '本地'
                      : '外链'
                }}
              </span>
            </div>
            <div class="compact-file-meta">
              <span>{{ entry.item.formatLabel || entry.item.ext || '文件' }}</span>
              <span v-if="'fileSize' in entry.item && entry.item.fileSize > 0">
                · {{ formatFileSize(entry.item.fileSize) }}
              </span>
              <span> · {{ entry.folder.label }}</span>
              <span v-if="isSearchActive && entry.item.matchedLocator" class="hit-locator-tag">
                · {{ entry.item.matchedLocator }}
              </span>
            </div>
            <div
              v-if="isSearchActive && entry.item.snippet && entry.item.matchedIn !== 'title'"
              class="search-hit-snippet"
              v-html="highlightPlainTextToHtml(entry.item.snippet, searchQuery)"
            />
          </div>
        </div>
      </template>
    </div>
    <!-- 右键气泡菜单：挂载至 body 并限制视口边界，按文件/文件夹/空白区分上下文操作 -->
    <Teleport to="body">
      <div v-if="ctxMenu" class="ctx-overlay" @mousedown.self="ctxMenu = null" @contextmenu.prevent>
        <div class="ctx-menu" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }">
          <template v-if="ctxMenu.kind === 'file'">
            <button type="button" class="action-menu-item" @click="ctxCopyFile">
              <LineIcon name="clipboard" :size="14" />
              <span>复制文件</span>
            </button>
            <button type="button" class="action-menu-item" @click="ctxTogglePin">
              <LineIcon name="pin" :size="14" />
              <span>{{ ctxMenu.file.pinned ? '取消置顶' : '置顶文件' }}</span>
            </button>
            <div class="action-menu-sep" />
            <template v-if="ctxMenu.file.indexStatus !== 'missing_source'">
              <button type="button" class="action-menu-item" @click="ctxOpenFile">
                <LineIcon name="external" :size="14" />
                <span>默认程序打开</span>
              </button>
              <button type="button" class="action-menu-item" @click="ctxRevealFile">
                <LineIcon name="folder-open" :size="14" />
                <span>打开所在文件夹</span>
              </button>
            </template>
            <button
              v-else
              type="button"
              class="action-menu-item"
              @click="ctxRelocateFile"
            >
              <LineIcon name="wrench" :size="14" />
              <span>重新关联原件</span>
            </button>
            <button type="button" class="action-menu-item" @click="ctxCopyPath(ctxMenu.file.resolvedPath, '已复制文件路径')">
              <LineIcon name="clipboard" :size="14" />
              <span>复制文件路径</span>
            </button>
            <div class="action-menu-sep" />
            <button type="button" class="action-menu-item" @click="ctxNewText">
              <LineIcon name="file-text" :size="14" />
              <span>在此目录新建文本</span>
            </button>
            <button type="button" class="action-menu-item" @click="ctxNewFolder">
              <LineIcon name="folder-plus" :size="14" />
              <span>在此目录新建文件夹</span>
            </button>
            <div class="action-menu-sep" />
            <button type="button" class="action-menu-item is-danger" @click="ctxDeleteFile">
              <LineIcon name="trash" :size="14" />
              <span>移除文件</span>
            </button>
          </template>

          <template v-else-if="ctxMenu.kind === 'folder'">
            <button type="button" class="action-menu-item" @click="ctxPasteToTarget">
              <LineIcon name="clipboard" :size="14" />
              <span>粘贴到此目录</span>
            </button>
            <div class="action-menu-sep" />
            <button type="button" class="action-menu-item" @click="ctxNewText">
              <LineIcon name="file-text" :size="14" />
              <span>新建文本文件</span>
            </button>
            <button type="button" class="action-menu-item" @click="ctxNewFolder">
              <LineIcon name="folder-plus" :size="14" />
              <span>新建文件夹</span>
            </button>
            <template v-if="!ctxMenu.target.isManaged && ctxMenu.target.dirPath">
              <button type="button" class="action-menu-item" @click="ctxOpenDir">
                <LineIcon name="folder-open" :size="14" />
                <span>在资源管理器中打开</span>
              </button>
              <button type="button" class="action-menu-item" @click="ctxCopyPath(ctxMenu.target.dirPath, '已复制目录路径')">
                <LineIcon name="clipboard" :size="14" />
                <span>复制目录路径</span>
              </button>
            </template>
            <template v-if="ctxMenu.canDeleteEmpty">
              <div class="action-menu-sep" />
              <button type="button" class="action-menu-item is-danger" @click="ctxDeleteEmptyFolder">
                <LineIcon name="trash" :size="14" />
                <span>移除此空文件夹</span>
              </button>
            </template>
          </template>

          <template v-else>
            <button type="button" class="action-menu-item" @click="ctxPasteToTarget">
              <LineIcon name="clipboard" :size="14" />
              <span>粘贴到此目录</span>
            </button>
            <div class="action-menu-sep" />
            <button type="button" class="action-menu-item" @click="ctxNewText">
              <LineIcon name="file-text" :size="14" />
              <span>新建文本文件</span>
            </button>
            <button type="button" class="action-menu-item" @click="ctxNewFolder">
              <LineIcon name="folder-plus" :size="14" />
              <span>新建文件夹</span>
            </button>
          </template>
        </div>
      </div>
    </Teleport>
  </aside>
</template>

<script setup lang="ts">
/**
 * 文件台左侧极简检索与分组列表面板：
 * - 移除多余路径输入框与快捷键按钮，统一合并至单入口 `FacetFilterBar`
 * - 采用无边框吸顶折叠组件 `CollapsibleFolderSection`，大文件夹内自带限高与悬停透明细滚动条
 */
import type { FileCategory, VaultAsset, VaultSearchHit } from "@myvibe/core";
import type { CreatedFolder } from "../../../../shared/ipcContract.js";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { highlightPlainTextToHtml } from "../../utils/highlight.js";
import {
  formatFileCategory,
  formatFileSize,
  getFileCategoryIcon
} from "../../utils/i18nLabels.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import CollapsibleFolderSection from "../common/CollapsibleFolderSection.vue";
import FacetFilterBar from "../common/FacetFilterBar.vue";
import type {
  ActiveFacetValues,
  FacetDimension,
  FacetScopeItem
} from "../common/facetFilterTypes.js";
import LineIcon from "../icons/LineIcon.vue";
import VaultFolderTreeNode from "./VaultFolderTreeNode.vue";
import {
  buildVaultFolderTree,
  collectSubtreeKeys,
  compareNaturalText,
  comparePinnedEntries,
  compareVaultFileEntries,
  computeVaultScopeItems,
  extractFolderAndShortName,
  filterVaultDecorated,
  findAncestorPathKeys,
  flattenFolderTree,
  getPinnedDecoratedItems
} from "./vaultTreeBuilder.js";
import type {
  DecoratedEntry,
  FolderIdentity,
  FolderTreeNode,
  VaultDisplayItem
} from "./vaultTreeTypes.js";
import {
  VAULT_INTERNAL_DRAG_MIME,
  canDropVaultFileOnFolder,
  type VaultDragPayload,
  type VaultFolderTarget
} from "./vaultTransferRules.js";

export type { VaultDisplayItem };

const CATEGORY_ORDER: FileCategory[] = [
  "pdf",
  "word",
  "excel",
  "presentation",
  "markdown",
  "text",
  "code",
  "html",
  "xml",
  "image",
  "archive",
  "other"
];

const isElectron = window.myvibe.isElectron !== false;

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
  (e: "create-text", folder: { isManaged: boolean; dirPath: string; label: string }): void;
  (e: "open-item", id: string): void;
  (e: "reveal-item", id: string): void;
  (e: "relocate-item", id: string): void;
  (e: "delete-item", id: string): void;
  (e: "open-dir", dirPath: string): void;
  (e: "delete-folder", key: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

function normalizeFolderKey(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

const dragging = ref(false);
const createdFolders = ref<CreatedFolder[]>([]);
const createdFolderKeySet = computed(() => new Set(createdFolders.value.map((f) => normalizeFolderKey(f.key))));
const selectedFolderKey = ref<string | null>(null);

type CtxCreateTarget = { isManaged: boolean; dirPath: string; label: string };
type CtxMenuState =
  | {
      x: number;
      y: number;
      kind: "file";
      target: CtxCreateTarget;
      file: { id: string; resolvedPath: string; indexStatus: VaultAsset["indexStatus"]; pinned: boolean };
    }
  | {
      x: number;
      y: number;
      kind: "folder";
      target: CtxCreateTarget;
      pasteTarget: VaultFolderTarget;
      folderKey: string;
      canDeleteEmpty: boolean;
    }
  | {
      x: number;
      y: number;
      kind: "root";
      target: CtxCreateTarget;
      pasteTarget: VaultFolderTarget;
    };
const ctxMenu = ref<CtxMenuState | null>(null);
const newMenuOpen = ref(false);
const newEntryRef = ref<HTMLElement | null>(null);
const savedVaultPane = getUiSessionState().vault;
const hasStoredExpandedKeys = Array.isArray(savedVaultPane?.expandedGroupKeys);
const groupedView = ref(savedVaultPane?.groupedView ?? true);
const activeScope = ref(savedVaultPane?.activeScope || "all");
const selectedFacets = ref<ActiveFacetValues>({ format: [], folder: [] });
const expandedGroupKeys = ref<Set<string>>(
  new Set(hasStoredExpandedKeys ? savedVaultPane!.expandedGroupKeys : [])
);
const hasInitializedCollapse = ref(hasStoredExpandedKeys);
const pinnedGroupExpanded = ref(savedVaultPane?.pinnedGroupExpanded ?? true);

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
  expandedGroupKeys,
  (keys) => {
    const isFiltering =
      Boolean(props.searchQuery.trim()) ||
      (selectedFacets.value.format?.length || 0) > 0 ||
      (selectedFacets.value.folder?.length || 0) > 0;
    if (isFiltering || !hasInitializedCollapse.value) return;
    patchUiSessionState({
      vault: { expandedGroupKeys: [...keys].slice(0, 200) }
    });
  }
);

const browserFileInputRef = ref<HTMLInputElement | null>(null);
const browserDirInputRef = ref<HTMLInputElement | null>(null);
const isComposing = ref(false);
let searchDebounce: number | undefined;

const allDecorated = computed<DecoratedEntry[]>(() => props.items.map(extractFolderAndShortName));

const scopeItems = computed<FacetScopeItem[]>(() =>
  computeVaultScopeItems(allDecorated.value, activeScope.value)
);

const scopeFiltered = computed(() =>
  filterVaultDecorated(allDecorated.value, { activeScope: activeScope.value })
);

const facetDimensions = computed<FacetDimension[]>(() => {
  const formatCounts = new Map<FileCategory, number>();
  const folderMap = new Map<string, { folder: FolderIdentity; count: number }>();

  const selectedFolders = selectedFacets.value.folder || [];
  const selectedFormats = selectedFacets.value.format || [];

  for (const entry of scopeFiltered.value) {
    if (selectedFolders.length === 0 || selectedFolders.includes(entry.folder.key)) {
      const cat = entry.item.category || "other";
      formatCounts.set(cat, (formatCounts.get(cat) || 0) + 1);
    }
    if (selectedFormats.length === 0 || selectedFormats.includes(entry.item.category || "other")) {
      const prev = folderMap.get(entry.folder.key);
      if (prev) prev.count += 1;
      else folderMap.set(entry.folder.key, { folder: entry.folder, count: 1 });
    }
  }

  const formatOptions = CATEGORY_ORDER.filter(
    (cat) => (formatCounts.get(cat) || 0) > 0 || selectedFormats.includes(cat)
  ).map((cat) => ({
    value: cat,
    label: formatFileCategory(cat),
    count: formatCounts.get(cat) || 0
  }));

  const folderOptions = [...folderMap.values()]
    .sort((a, b) => {
      if (a.folder.isManaged !== b.folder.isManaged) return a.folder.isManaged ? -1 : 1;
      if (a.folder.key === "managed:__root") return -1;
      if (b.folder.key === "managed:__root") return 1;
      return b.count - a.count || compareNaturalText(a.folder.label, b.folder.label);
    })
    .map(({ folder, count }) => ({
      value: folder.key,
      label: folder.label,
      hint: folder.fullHint,
      count,
      group: folder.isManaged ? "本地托管" : "外部文件夹"
    }));

  return [
    {
      key: "format",
      label: "格式",
      multiple: true,
      searchable: false,
      options: formatOptions
    },
    {
      key: "folder",
      label: "目录",
      multiple: true,
      searchable: folderOptions.length > 6,
      searchPlaceholder: "搜索目录名...",
      options: folderOptions
    }
  ];
});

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

watch(
  [folderTree, () => props.selectedId, () => props.searchQuery, selectedFacets],
  ([roots]) => {
    if (roots.length === 0) return;
    const isActivelyFiltering =
      Boolean(props.searchQuery.trim()) ||
      (selectedFacets.value.format?.length || 0) > 0 ||
      (selectedFacets.value.folder?.length || 0) > 0;

    if (isActivelyFiltering) {
      expandedGroupKeys.value = new Set(allFolderNodesFlat.value.map((g) => g.key));
      return;
    }

    if (!hasInitializedCollapse.value) {
      hasInitializedCollapse.value = true;
      if (roots.length >= 3 && filteredDecorated.value.length > 25) {
        const activePath = props.selectedId ? findAncestorPathKeys(roots, props.selectedId) : null;
        expandedGroupKeys.value = new Set(activePath || [roots[0].key]);
      } else {
        expandedGroupKeys.value = new Set(allFolderNodesFlat.value.map((g) => g.key));
      }
      return;
    }

    if (props.selectedId) {
      const ownerPath = findAncestorPathKeys(roots, props.selectedId);
      if (ownerPath && ownerPath.some((k) => !expandedGroupKeys.value.has(k))) {
        const next = new Set(expandedGroupKeys.value);
        for (const k of ownerPath) next.add(k);
        expandedGroupKeys.value = next;
      }
    }
  },
  { immediate: true }
);

const allGroupsExpanded = computed(
  () =>
    allFolderNodesFlat.value.length > 0 &&
    allFolderNodesFlat.value.every((g) => expandedGroupKeys.value.has(g.key))
);

function toggleGroupCollapse(node: FolderTreeNode) {
  const next = new Set(expandedGroupKeys.value);
  if (next.has(node.key)) {
    // 根目录/父目录收起时，连带收起下方所有子目录
    for (const k of collectSubtreeKeys(node)) {
      next.delete(k);
    }
  } else {
    next.add(node.key);
  }
  expandedGroupKeys.value = next;
}

function toggleAllGroups() {
  if (allGroupsExpanded.value) {
    expandedGroupKeys.value = new Set();
  } else {
    expandedGroupKeys.value = new Set(allFolderNodesFlat.value.map((g) => g.key));
  }
}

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

function triggerPickFiles() {
  emit("pick-files");
}

function onMenuPickAny() {
  newMenuOpen.value = false;
  emit("pick-any");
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

function onCreateTextInFolder(grp: FolderTreeNode) {
  emit("create-text", { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label });
}

function onCreateFolderInFolder(grp: FolderTreeNode) {
  emit("new-folder", { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label });
}

function handleSelectFile(id: string, matchedLocator?: string) {
  selectedFolderKey.value = null;
  emit("select-item", id, matchedLocator);
}

function onFolderHeaderToggle(grp: FolderTreeNode) {
  selectedFolderKey.value = grp.key;
  toggleGroupCollapse(grp);
}

function expandFolderKey(key: string) {
  const targetNorm = normalizeFolderKey(key);
  if (!targetNorm) return;
  const findChain = (nodes: FolderTreeNode[]): string[] | null => {
    for (const n of nodes) {
      if (normalizeFolderKey(n.key) === targetNorm) return [n.key];
      const sub = findChain(n.children);
      if (sub) return [n.key, ...sub];
    }
    return null;
  };
  const chain = findChain(folderTree.value) || [targetNorm];
  const next = new Set(expandedGroupKeys.value);
  let changed = false;
  for (const k of chain) {
    if (!next.has(k)) {
      next.add(k);
      changed = true;
    }
  }
  if (changed) {
    expandedGroupKeys.value = next;
  }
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
  if (ownerPath && ownerPath.length > 0) {
    const next = new Set(expandedGroupKeys.value);
    let changed = false;
    for (const k of ownerPath) {
      if (!next.has(k)) {
        next.add(k);
        changed = true;
      }
    }
    if (changed) {
      expandedGroupKeys.value = next;
    }
  }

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

function clampCtxPos(clientX: number, clientY: number, menuHeight = 140): { x: number; y: number } {
  const w = typeof window !== "undefined" ? window.innerWidth : 1280;
  const h = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    x: Math.max(8, Math.min(clientX, w - 196)),
    y: Math.max(8, Math.min(clientY, h - menuHeight))
  };
}

function openCtxForFolder(e: MouseEvent, grp: FolderTreeNode) {
  e.preventDefault();
  selectedFolderKey.value = grp.key;
  const canDeleteEmpty = grp.totalCount === 0 && createdFolderKeySet.value.has(normalizeFolderKey(grp.key));
  const estHeight = 132 + (!grp.isManaged && grp.dirPath ? 68 : 0) + (canDeleteEmpty ? 42 : 0);
  const pos = clampCtxPos(e.clientX, e.clientY, estHeight);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    kind: "folder",
    target: { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label },
    pasteTarget: { key: grp.key, isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label },
    folderKey: grp.key,
    canDeleteEmpty
  };
}

function openCtxForFile(e: MouseEvent, entry: DecoratedEntry) {
  e.preventDefault();
  const pos = clampCtxPos(e.clientX, e.clientY, 326);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    kind: "file",
    target: { isManaged: entry.folder.isManaged, dirPath: entry.folder.dirPath, label: entry.folder.label },
    file: {
      id: entry.item.id,
      resolvedPath: entry.item.resolvedPath,
      indexStatus: entry.item.indexStatus,
      pinned: Boolean(entry.item.pinned)
    }
  };
}

function openCtxRoot(e: MouseEvent) {
  e.preventDefault();
  const pos = clampCtxPos(e.clientX, e.clientY, 132);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    kind: "root",
    target: { isManaged: true, dirPath: "", label: "本地托管库" },
    pasteTarget: { key: "managed:__root", isManaged: true, dirPath: "", label: "本地托管库" }
  };
}

function ctxCopyFile() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "file") emit("copy-file", m.file.id);
}

function ctxPasteToTarget() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m && (m.kind === "folder" || m.kind === "root")) {
    emit("paste-to-folder", m.pasteTarget);
  }
}

function ctxNewText() {
  const target = ctxMenu.value?.target;
  ctxMenu.value = null;
  if (target) emit("create-text", target);
}

function ctxNewFolder() {
  const target = ctxMenu.value?.target;
  ctxMenu.value = null;
  if (target) emit("new-folder", target);
}

function ctxTogglePin() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "file") emit("toggle-pin", m.file.id);
}

function ctxOpenFile() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "file") emit("open-item", m.file.id);
}

function ctxRevealFile() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "file") emit("reveal-item", m.file.id);
}

function ctxRelocateFile() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "file") emit("relocate-item", m.file.id);
}

function ctxDeleteFile() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "file") emit("delete-item", m.file.id);
}

function ctxOpenDir() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "folder" && m.target.dirPath) emit("open-dir", m.target.dirPath);
}

function ctxDeleteEmptyFolder() {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (m?.kind === "folder") emit("delete-folder", m.folderKey);
}

async function ctxCopyPath(text: string, okMsg: string) {
  ctxMenu.value = null;
  try {
    await navigator.clipboard.writeText(text);
    emit("notify", okMsg);
  } catch {
    emit("notify", "剪贴板写入失败", true);
  }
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

function triggerPickFolder() {
  if (isElectron) {
    emit("pick-folder");
  } else {
    browserDirInputRef.value?.click();
  }
}

function onBrowserFilesChosen(e: Event) {
  const input = e.target as HTMLInputElement;
  const chosen = Array.from(input.files || []);
  input.value = "";
  if (chosen.length > 0) {
    emit("upload-browser-files", chosen);
  }
}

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
  }, 45);
}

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
  if (expandedGroupKeys.value.has(node.key)) {
    cancelAutoExpand();
    return;
  }
  if (autoExpandTargetKey === node.key && autoExpandTimer) return;
  cancelAutoExpand();
  autoExpandTargetKey = node.key;
  autoExpandTimer = window.setTimeout(() => {
    autoExpandTimer = undefined;
    autoExpandTargetKey = "";
    expandFolderKey(node.key);
  }, 550);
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
      emit("copy-file-to-folder", { id: internal.id, target });
    } else {
      emit("move-file", { id: internal.id, target });
    }
    return;
  }

  const files = Array.from(e.dataTransfer?.files || []);
  clearDragState();
  if (files.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
  emit("drop-external-to-folder", { paths, files, target });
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
    emit("submit-paths", paths);
  } else {
    emit("upload-browser-files", files);
  }
}

defineExpose({ expandFolderKey, selectFolderKey, revealTransferResult, revealFolderKey });

onMounted(() => {
  document.addEventListener("mousedown", onDocMouseDownNew);
  void loadCreatedFolders();
});

watch(
  () => props.items,
  () => {
    void loadCreatedFolders();
  }
);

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
  document.removeEventListener("mousedown", onDocMouseDownNew);
});
</script>
