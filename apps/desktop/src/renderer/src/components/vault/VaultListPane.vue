<template>
  <aside
    class="list-pane"
    :class="{ 'is-dragging-pane': dragging }"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDropFiles"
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

      <div v-else-if="filteredItems.length === 0" class="empty-state">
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
              'has-hit-snippet': isSearchActive && Boolean(entry.item.snippet) && entry.item.matchedIn !== 'title'
            }"
            :title="entry.item.resolvedPath"
            @click="$emit('select-item', entry.item.id, isSearchActive ? entry.item.matchedLocator : undefined)"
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
          @toggle-folder="onFolderHeaderToggle"
          @contextmenu-folder="openCtxForFolder"
          @select-item="(id, loc) => $emit('select-item', id, loc)"
          @toggle-pin="$emit('toggle-pin', $event)"
          @contextmenu-file="openCtxForFile"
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
            'has-hit-snippet': isSearchActive && Boolean(entry.item.snippet) && entry.item.matchedIn !== 'title'
          }"
          :title="entry.item.resolvedPath"
          @click="$emit('select-item', entry.item.id, isSearchActive ? entry.item.matchedLocator : undefined)"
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
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { highlightPlainTextToHtml } from "../../utils/highlight.js";
import {
  formatFileCategory,
  formatFileSize,
  getFileCategoryIcon
} from "../../utils/i18nLabels.js";
import CollapsibleFolderSection from "../common/CollapsibleFolderSection.vue";
import FacetFilterBar from "../common/FacetFilterBar.vue";
import type {
  ActiveFacetValues,
  FacetDimension,
  FacetScopeItem
} from "../common/facetFilterTypes.js";
import LineIcon from "../icons/LineIcon.vue";
import VaultFolderTreeNode from "./VaultFolderTreeNode.vue";
import type {
  DecoratedEntry,
  FolderIdentity,
  FolderTreeNode,
  VaultDisplayItem
} from "./vaultTreeTypes.js";

export type { VaultDisplayItem };

const CATEGORY_ORDER: FileCategory[] = [
  "pdf",
  "word",
  "excel",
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
  (e: "toggle-pin", id: string): void;
  (e: "create-text", folder: { isManaged: boolean; dirPath: string; label: string }): void;
  (e: "open-item", id: string): void;
  (e: "reveal-item", id: string): void;
  (e: "delete-item", id: string): void;
  (e: "open-dir", dirPath: string): void;
  (e: "delete-folder", key: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const dragging = ref(false);
const createdFolders = ref<CreatedFolder[]>([]);
const createdFolderKeySet = computed(() => new Set(createdFolders.value.map((f) => f.key.toLowerCase())));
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
      folderKey: string;
      canDeleteEmpty: boolean;
    }
  | {
      x: number;
      y: number;
      kind: "root";
      target: CtxCreateTarget;
    };
const ctxMenu = ref<CtxMenuState | null>(null);
const newMenuOpen = ref(false);
const newEntryRef = ref<HTMLElement | null>(null);
const groupedView = ref(true);
const activeScope = ref("all");
const selectedFacets = ref<ActiveFacetValues>({ format: [], folder: [] });
const expandedGroupKeys = ref<Set<string>>(new Set());
const hasInitializedCollapse = ref(false);
const pinnedGroupExpanded = ref(true);

const browserFileInputRef = ref<HTMLInputElement | null>(null);
const browserDirInputRef = ref<HTMLInputElement | null>(null);
const isComposing = ref(false);
let searchDebounce: number | undefined;

function extractFolderAndShortName(item: VaultDisplayItem): DecoratedEntry {
  if (item.sourceMode === "managed") {
    const slashIdx = item.title.lastIndexOf("/");
    if (slashIdx > 0) {
      const subDir = item.title.slice(0, slashIdx);
      const shortName = item.title.slice(slashIdx + 1);
      return {
        item,
        shortName,
        folder: {
          key: `managed:${subDir.toLowerCase()}`,
          label: subDir,
          leafDirName: subDir.split("/").pop() || subDir,
          fullHint: `本地托管库 / ${subDir}`,
          isManaged: true,
          dirPath: subDir
        }
      };
    }
    return {
      item,
      shortName: item.title,
      folder: {
        key: "managed:__root",
        label: "本地托管库",
        leafDirName: "",
        fullHint: "拾叶本地托管目录（已保存独立副本）",
        isManaged: true,
        dirPath: ""
      }
    };
  }

  const normalized = (item.resolvedPath || "").replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  const parentDir = lastSlash > 0 ? normalized.slice(0, lastSlash) : normalized;
  const segments = parentDir.split("/").filter(Boolean);
  const leafDirName = segments[segments.length - 1] || parentDir;
  const compactLabel =
    segments.length <= 2
      ? parentDir.replace(/\//g, "\\")
      : `${segments[segments.length - 2]} / ${leafDirName}`;

  let shortName = item.title;
  const slashIdx = shortName.lastIndexOf("/");
  if (slashIdx > 0) {
    shortName = shortName.slice(slashIdx + 1);
  }

  return {
    item,
    shortName,
    folder: {
      key: `linked:${parentDir.toLowerCase()}`,
      label: compactLabel || "外部目录",
      leafDirName,
      fullHint: `外部目录：${(item.resolvedPath || "").replace(/[^\\/]+$/, "")}`,
      isManaged: false,
      dirPath: parentDir
    }
  };
}

const allDecorated = computed<DecoratedEntry[]>(() => props.items.map(extractFolderAndShortName));

const scopeItems = computed<FacetScopeItem[]>(() => {
  let managed = 0;
  let linked = 0;
  let missing = 0;
  for (const d of allDecorated.value) {
    if (d.item.sourceMode === "managed") managed += 1;
    else linked += 1;
    if (d.item.indexStatus === "missing_source") missing += 1;
  }
  const scopes: FacetScopeItem[] = [
    { value: "all", label: "全部", count: allDecorated.value.length },
    { value: "managed", label: "本地", count: managed },
    { value: "linked", label: "外链", count: linked }
  ];
  if (missing > 0 || activeScope.value === "missing") {
    scopes.push({ value: "missing", label: "断链", count: missing, tone: "danger" });
  }
  return scopes;
});

const scopeFiltered = computed(() => {
  if (activeScope.value === "managed") {
    return allDecorated.value.filter((d) => d.item.sourceMode === "managed");
  }
  if (activeScope.value === "linked") {
    return allDecorated.value.filter((d) => d.item.sourceMode === "linked");
  }
  if (activeScope.value === "missing") {
    return allDecorated.value.filter((d) => d.item.indexStatus === "missing_source");
  }
  return allDecorated.value;
});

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
      return b.count - a.count || a.folder.label.localeCompare(b.folder.label);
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

const filteredDecorated = computed<DecoratedEntry[]>(() => {
  const fmts = selectedFacets.value.format || [];
  const dirs = selectedFacets.value.folder || [];
  return scopeFiltered.value.filter((entry) => {
    if (fmts.length > 0 && !fmts.includes(entry.item.category || "other")) return false;
    if (dirs.length > 0 && !dirs.includes(entry.folder.key)) return false;
    return true;
  });
});

const filteredItems = computed(() => filteredDecorated.value.map((d) => d.item));

function comparePinnedEntries(a: DecoratedEntry, b: DecoratedEntry): number {
  const pinDiff = Number(Boolean(b.item.pinned)) - Number(Boolean(a.item.pinned));
  if (pinDiff !== 0) return pinDiff;
  if (a.item.pinned && b.item.pinned) {
    return (b.item.pinnedAt || "").localeCompare(a.item.pinnedAt || "");
  }
  return 0;
}

const pinnedDecoratedItems = computed<DecoratedEntry[]>(() =>
  filteredDecorated.value
    .filter((entry) => Boolean(entry.item.pinned))
    .sort((a, b) => comparePinnedEntries(a, b) || a.shortName.localeCompare(b.shortName))
);

watch(
  () => pinnedDecoratedItems.value.length,
  (nextLen, prevLen) => {
    if (nextLen > (prevLen ?? 0)) {
      pinnedGroupExpanded.value = true;
    }
  }
);

const flatDecoratedItems = computed(() => [...filteredDecorated.value].sort(comparePinnedEntries));

const SYSTEM_CONTAINER_NAMES = new Set(["users", "home", "desktop", "downloads", "documents"]);

function isGenericSystemContainer(normDir: string): boolean {
  const clean = normDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const segs = clean.split("/").filter(Boolean);
  if (segs.length <= 1) return true;
  if (/^[a-z]:\/users\/[^/]+$/i.test(clean) || /^\/home\/[^/]+$/i.test(clean)) return true;
  const tail = segs[segs.length - 1].toLowerCase();
  return SYSTEM_CONTAINER_NAMES.has(tail);
}

function makeLinkedContainerBucket(dirRaw: string): FolderTreeNode {
  const normDir = dirRaw.replace(/\\/g, "/").replace(/\/+$/, "");
  const segs = normDir.split("/").filter(Boolean);
  const leaf = segs[segs.length - 1] || normDir;
  const label = segs.length <= 2 ? normDir.replace(/\//g, "\\") : `${segs[segs.length - 2]} / ${leaf}`;
  return {
    key: `linked:${normDir.toLowerCase()}`,
    label,
    leafDirName: leaf,
    fullHint: `外部目录：${normDir}`,
    isManaged: false,
    dirPath: normDir,
    items: [],
    children: [],
    depth: 0,
    totalCount: 0
  };
}

const folderTree = computed<FolderTreeNode[]>(() => {
  const buckets = new Map<string, FolderTreeNode>();
  for (const entry of filteredDecorated.value) {
    let bucket = buckets.get(entry.folder.key);
    if (!bucket) {
      bucket = { ...entry.folder, items: [], children: [], depth: 0, totalCount: 0 };
      buckets.set(entry.folder.key, bucket);
    }
    bucket.items.push(entry);
  }

  // 合并「已创建的空文件夹」，使其即使没有文件也能显示（搜索/筛选时不掺入空目录）
  const filtering =
    Boolean(props.searchQuery.trim()) ||
    (selectedFacets.value.format?.length || 0) > 0 ||
    (selectedFacets.value.folder?.length || 0) > 0;
  if (!filtering) {
    for (const f of createdFolders.value) {
      if (buckets.has(f.key)) continue;
      buckets.set(f.key, {
        key: f.key,
        label: f.name,
        leafDirName: f.name,
        fullHint: f.sourceMode === "managed" ? `本地托管库 / ${f.dirPath}` : f.dirPath,
        isManaged: f.sourceMode === "managed",
        dirPath: f.dirPath,
        items: [],
        children: [],
        depth: 0,
        totalCount: 0
      });
    }
  }

  // 若存在本地托管目录或子文件夹，确保托管根节点及中间层级节点完整
  const managedNodes = [...buckets.values()].filter((n) => n.isManaged);
  if (managedNodes.length > 0 && !buckets.has("managed:__root")) {
    buckets.set("managed:__root", {
      key: "managed:__root",
      label: "本地托管库",
      leafDirName: "",
      fullHint: "拾叶本地托管目录（已保存独立副本）",
      isManaged: true,
      dirPath: "",
      items: [],
      children: [],
      depth: 0,
      totalCount: 0
    });
  }
  for (const mn of [...buckets.values()].filter((n) => n.isManaged && n.dirPath)) {
    const segs = mn.dirPath.replace(/\\/g, "/").split("/").filter(Boolean);
    for (let i = 1; i < segs.length; i += 1) {
      const sub = segs.slice(0, i).join("/");
      const k = `managed:${sub.toLowerCase()}`;
      if (!buckets.has(k)) {
        buckets.set(k, {
          key: k,
          label: sub,
          leafDirName: segs[i - 1],
          fullHint: `本地托管库 / ${sub}`,
          isManaged: true,
          dirPath: sub,
          items: [],
          children: [],
          depth: 0,
          totalCount: 0
        });
      }
    }
  }

  // 外链同父目录聚合：当 >= 2 个外链目录共享同一非系统父级目录（如 samples/*）时，自动合成父目录节点以便整组展开/收起
  for (let pass = 0; pass < 2; pass += 1) {
    const linkedList = [...buckets.values()].filter((n) => !n.isManaged);
    const parentGroups = new Map<string, string>();
    const counts = new Map<string, number>();

    for (const ln of linkedList) {
      const clean = ln.dirPath.replace(/\\/g, "/").replace(/\/+$/, "");
      const idx = clean.lastIndexOf("/");
      if (idx <= 0) continue;
      const pDir = clean.slice(0, idx);
      if (isGenericSystemContainer(pDir)) continue;
      const hasHigherAncestor = linkedList.some((other) => {
        if (other === ln) return false;
        const oc = other.dirPath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        return oc !== clean.toLowerCase() && pDir.toLowerCase().startsWith(`${oc}/`);
      });
      if (hasHigherAncestor) continue;
      const pk = `linked:${pDir.toLowerCase()}`;
      parentGroups.set(pk, pDir);
      counts.set(pk, (counts.get(pk) || 0) + 1);
    }

    let created = false;
    for (const [pk, count] of counts.entries()) {
      if (count >= 2 && !buckets.has(pk)) {
        buckets.set(pk, makeLinkedContainerBucket(parentGroups.get(pk)!));
        created = true;
      }
    }
    if (!created) break;
  }

  // 将每个节点挂载至其最近的父目录节点（无父节点则作为顶层根节点）
  const roots: FolderTreeNode[] = [];
  for (const node of buckets.values()) {
    let parent: FolderTreeNode | undefined;
    if (node.isManaged) {
      if (node.key !== "managed:__root") {
        const segs = node.dirPath.replace(/\\/g, "/").split("/").filter(Boolean);
        parent =
          segs.length > 1
            ? buckets.get(`managed:${segs.slice(0, -1).join("/").toLowerCase()}`)
            : buckets.get("managed:__root");
      }
    } else {
      let cur = node.dirPath.replace(/\\/g, "/").replace(/\/+$/, "");
      while (cur.includes("/")) {
        const idx = cur.lastIndexOf("/");
        if (idx <= 0) break;
        cur = cur.slice(0, idx);
        const candidate = buckets.get(`linked:${cur.toLowerCase()}`);
        if (candidate && candidate !== node) {
          parent = candidate;
          break;
        }
      }
    }

    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const finalizeNode = (node: FolderTreeNode, depth: number): number => {
    node.depth = depth;
    if (depth > 0 && node.leafDirName) {
      node.label = node.leafDirName;
    }
    node.items.sort(comparePinnedEntries);
    node.children.sort((a, b) => a.label.localeCompare(b.label));
    let sum = node.items.length;
    for (const child of node.children) {
      sum += finalizeNode(child, depth + 1);
    }
    node.totalCount = sum;
    return sum;
  };

  roots.sort((a, b) => {
    if (a.isManaged !== b.isManaged) return a.isManaged ? -1 : 1;
    if (a.key === "managed:__root") return -1;
    if (b.key === "managed:__root") return 1;
    return a.label.localeCompare(b.label);
  });

  for (const root of roots) {
    finalizeNode(root, 0);
  }
  return roots;
});

const allFolderNodesFlat = computed<FolderTreeNode[]>(() => {
  const flat: FolderTreeNode[] = [];
  const walk = (nodes: FolderTreeNode[]) => {
    for (const n of nodes) {
      flat.push(n);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(folderTree.value);
  return flat;
});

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

const isSearchActive = computed(() => Boolean(props.searchQuery.trim()));

const hasAnyFilterActive = computed(
  () =>
    activeScope.value !== "all" ||
    (selectedFacets.value.format?.length || 0) > 0 ||
    (selectedFacets.value.folder?.length || 0) > 0 ||
    isSearchActive.value
);

function findAncestorPathKeys(nodes: FolderTreeNode[], targetFileId: string): string[] | null {
  for (const n of nodes) {
    if (n.items.some((e) => e.item.id === targetFileId)) {
      return [n.key];
    }
    const childPath = findAncestorPathKeys(n.children, targetFileId);
    if (childPath) {
      return [n.key, ...childPath];
    }
  }
  return null;
}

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

function collectSubtreeKeys(node: FolderTreeNode, out: string[] = []): string[] {
  out.push(node.key);
  for (const child of node.children) {
    collectSubtreeKeys(child, out);
  }
  return out;
}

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

function onFolderHeaderToggle(grp: FolderTreeNode) {
  selectedFolderKey.value = grp.key;
  toggleGroupCollapse(grp);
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
  const canDeleteEmpty = grp.totalCount === 0 && createdFolderKeySet.value.has(grp.key.toLowerCase());
  const estHeight = 96 + (!grp.isManaged && grp.dirPath ? 68 : 0) + (canDeleteEmpty ? 42 : 0);
  const pos = clampCtxPos(e.clientX, e.clientY, estHeight);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    kind: "folder",
    target: { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label },
    folderKey: grp.key,
    canDeleteEmpty
  };
}

function openCtxForFile(e: MouseEvent, entry: DecoratedEntry) {
  e.preventDefault();
  const pos = clampCtxPos(e.clientX, e.clientY, 286);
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
  const pos = clampCtxPos(e.clientX, e.clientY, 96);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    kind: "root",
    target: { isManaged: true, dirPath: "", label: "本地托管库" }
  };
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

function onDropFiles(e: DragEvent) {
  dragging.value = false;
  const files = Array.from(e.dataTransfer?.files || []);
  if (files.length === 0) return;

  const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
  if (paths.length > 0) {
    emit("submit-paths", paths);
  } else {
    emit("upload-browser-files", files);
  }
}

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
  document.removeEventListener("mousedown", onDocMouseDownNew);
});
</script>
