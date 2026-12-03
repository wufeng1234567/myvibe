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
            placeholder="搜索文件名、标签或文档正文内容..."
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
      <div v-if="filteredItems.length === 0" class="empty-state">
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

      <!-- 模式 A：无边框融合 + 悬浮吸顶收起/展开 + 内部限高细滚动条 -->
      <template v-else-if="groupedView">
        <div class="group-summary-bar">
          <span>{{ folderGroups.length }} 个目录 · {{ filteredItems.length }} 项</span>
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
          v-for="grp in folderGroups"
          :key="grp.key"
          :title="grp.label"
          :hint="grp.fullHint"
          :count="grp.items.length"
          :badge-text="grp.isManaged ? '本地' : '外链'"
          :badge-tone="grp.isManaged ? 'solid' : 'muted'"
          :expanded="isGroupExpanded(grp.key)"
          :constrain-height="grp.items.length > 7"
          :max-body-height="isSearchActive ? 360 : 288"
          :depth="grp.depth"
          :selected="selectedFolderKey === grp.key"
          @toggle="onFolderHeaderToggle(grp)"
          @contextmenu="openCtxForFolder($event, grp)"
        >
          <template #icon>
            <LineIcon :name="grp.isManaged ? 'blocks' : 'folder'" :size="13" />
          </template>

          <div
            v-for="entry in grp.items"
            :key="entry.item.id"
            class="compact-file-row"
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
                <!-- 文件名保持干净原样，绝不高亮文件名，仅高亮文件内部匹配到的文本内容 -->
                <span class="compact-file-name">{{ entry.shortName }}</span>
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
                <span v-if="isSearchActive && entry.item.matchedLocator" class="hit-locator-tag">
                  · {{ entry.item.matchedLocator }}
                </span>
              </div>
              <!-- 搜索激活时仅对文件内部匹配到的文本片段做高亮展示 -->
              <div
                v-if="isSearchActive && entry.item.snippet && entry.item.matchedIn !== 'title'"
                class="search-hit-snippet"
                v-html="highlightPlainTextToHtml(entry.item.snippet, searchQuery)"
              />
            </div>
          </div>
        </CollapsibleFolderSection>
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
    <!-- 右键气泡菜单：挂载至 body 并限制视口边界，防止窄栏裁剪与底部溢出 -->
    <Teleport to="body">
      <div v-if="ctxMenu" class="ctx-overlay" @mousedown.self="ctxMenu = null" @contextmenu.prevent>
        <div class="ctx-menu" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }">
          <button type="button" class="action-menu-item" @click="ctxNewText">
            <LineIcon name="file-text" :size="14" />
            <span>新建文本文件</span>
          </button>
          <button type="button" class="action-menu-item" @click="ctxNewFolder">
            <LineIcon name="folder-plus" :size="14" />
            <span>新建文件夹</span>
          </button>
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

export type VaultDisplayItem = (VaultAsset | VaultSearchHit) & {
  snippet?: string;
  matchCount?: number;
  matchedIn?: "title" | "content" | "remark";
  matchedLocator?: string;
};

interface FolderIdentity {
  key: string;
  label: string;
  leafDirName: string;
  fullHint: string;
  isManaged: boolean;
  /** 新建文件时的目标目录：linked 为真实绝对目录，managed 为虚拟子目录（根为空串） */
  dirPath: string;
}

interface DecoratedEntry {
  item: VaultDisplayItem;
  shortName: string;
  folder: FolderIdentity;
}

interface FolderGroupBucket extends FolderIdentity {
  items: DecoratedEntry[];
  depth: number;
}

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
  (e: "create-text", folder: { isManaged: boolean; dirPath: string; label: string }): void;
}>();

const dragging = ref(false);
const createdFolders = ref<CreatedFolder[]>([]);
const selectedFolderKey = ref<string | null>(null);

type CtxCreateTarget = { isManaged: boolean; dirPath: string; label: string };
const ctxMenu = ref<{ x: number; y: number; target: CtxCreateTarget } | null>(null);
const newMenuOpen = ref(false);
const newEntryRef = ref<HTMLElement | null>(null);
const groupedView = ref(true);
const activeScope = ref("all");
const selectedFacets = ref<ActiveFacetValues>({ format: [], folder: [] });
const expandedGroupKeys = ref<Set<string>>(new Set());
const hasInitializedCollapse = ref(false);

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
const flatDecoratedItems = computed(() => filteredDecorated.value);

const folderGroups = computed<FolderGroupBucket[]>(() => {
  const buckets = new Map<string, FolderGroupBucket>();
  for (const entry of filteredDecorated.value) {
    let bucket = buckets.get(entry.folder.key);
    if (!bucket) {
      bucket = { ...entry.folder, items: [], depth: 0 };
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
        depth: 0
      });
    }
  }
  const list = [...buckets.values()];
  const norm = (p: string) =>
    String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  // 计算层级深度（同一来源下，统计有多少上级目录前缀），子目录仅保留末端目录名以消除路径重复
  for (const node of list) {
    const p = norm(node.dirPath);
    let d = 0;
    if (p) {
      for (const other of list) {
        if (other === node || other.isManaged !== node.isManaged) continue;
        const op = norm(other.dirPath);
        if (op && op !== p && p.startsWith(op + "/")) d += 1;
      }
    }
    node.depth = d;
    if (d > 0 && node.leafDirName) {
      node.label = node.leafDirName;
    }
  }
  // 排序：本地在前；同源下根托管库置顶，其余按完整路径前缀字典序排列（父目录始终紧邻其子目录之上）
  list.sort((a, b) => {
    if (a.isManaged !== b.isManaged) return a.isManaged ? -1 : 1;
    const ap = norm(a.dirPath);
    const bp = norm(b.dirPath);
    if (!ap && bp) return -1;
    if (ap && !bp) return 1;
    if (ap === bp) return 0;
    if (ap.startsWith(bp + "/")) return 1;
    if (bp.startsWith(ap + "/")) return -1;
    return ap.localeCompare(bp);
  });
  return list;
});

const currentCreateTarget = computed<CtxCreateTarget>(() => {
  if (selectedFolderKey.value) {
    const grp = folderGroups.value.find((g) => g.key === selectedFolderKey.value);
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

watch(
  [folderGroups, () => props.selectedId, () => props.searchQuery, selectedFacets],
  ([groups]) => {
    if (groups.length === 0) return;
    const isActivelyFiltering =
      Boolean(props.searchQuery.trim()) ||
      (selectedFacets.value.format?.length || 0) > 0 ||
      (selectedFacets.value.folder?.length || 0) > 0;

    if (isActivelyFiltering) {
      expandedGroupKeys.value = new Set(groups.map((g) => g.key));
      return;
    }

    if (!hasInitializedCollapse.value) {
      hasInitializedCollapse.value = true;
      if (groups.length >= 4 && filteredDecorated.value.length > 25) {
        const activeGroup = groups.find((g) => g.items.some((e) => e.item.id === props.selectedId));
        expandedGroupKeys.value = new Set([activeGroup ? activeGroup.key : groups[0].key]);
      } else {
        expandedGroupKeys.value = new Set(groups.map((g) => g.key));
      }
      return;
    }

    if (props.selectedId) {
      const owner = groups.find((g) => g.items.some((e) => e.item.id === props.selectedId));
      if (owner && !expandedGroupKeys.value.has(owner.key)) {
        const next = new Set(expandedGroupKeys.value);
        next.add(owner.key);
        expandedGroupKeys.value = next;
      }
    }
  },
  { immediate: true }
);

const allGroupsExpanded = computed(
  () =>
    folderGroups.value.length > 0 &&
    folderGroups.value.every((g) => expandedGroupKeys.value.has(g.key))
);

function isGroupExpanded(key: string): boolean {
  return expandedGroupKeys.value.has(key);
}

function toggleGroupCollapse(key: string) {
  const next = new Set(expandedGroupKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedGroupKeys.value = next;
}

function toggleAllGroups() {
  if (allGroupsExpanded.value) {
    expandedGroupKeys.value = new Set();
  } else {
    expandedGroupKeys.value = new Set(folderGroups.value.map((g) => g.key));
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

function onCreateTextInFolder(grp: FolderGroupBucket) {
  emit("create-text", { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label });
}

function onCreateFolderInFolder(grp: FolderGroupBucket) {
  emit("new-folder", { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label });
}

function onFolderHeaderToggle(grp: FolderGroupBucket) {
  selectedFolderKey.value = grp.key;
  toggleGroupCollapse(grp.key);
}

function clampCtxPos(clientX: number, clientY: number): { x: number; y: number } {
  const w = typeof window !== "undefined" ? window.innerWidth : 1280;
  const h = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    x: Math.max(8, Math.min(clientX, w - 188)),
    y: Math.max(8, Math.min(clientY, h - 92))
  };
}

function openCtxForFolder(e: MouseEvent, grp: FolderGroupBucket) {
  e.preventDefault();
  const pos = clampCtxPos(e.clientX, e.clientY);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    target: { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label }
  };
}

function openCtxForFile(e: MouseEvent, entry: DecoratedEntry) {
  e.preventDefault();
  const pos = clampCtxPos(e.clientX, e.clientY);
  ctxMenu.value = {
    x: pos.x,
    y: pos.y,
    target: { isManaged: entry.folder.isManaged, dirPath: entry.folder.dirPath, label: entry.folder.label }
  };
}

function openCtxRoot(e: MouseEvent) {
  e.preventDefault();
  const pos = clampCtxPos(e.clientX, e.clientY);
  ctxMenu.value = { x: pos.x, y: pos.y, target: { isManaged: true, dirPath: "", label: "本地托管库" } };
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
