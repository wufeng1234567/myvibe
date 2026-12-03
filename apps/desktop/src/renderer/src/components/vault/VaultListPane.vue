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
      <!-- 顶部导入操作行（已移除冗余路径输入框） -->
      <div class="list-actions-row">
        <button type="button" class="btn btn-sm btn-primary" title="快捷键 Ctrl+V" @click="$emit('paste-clipboard')">
          <LineIcon name="clipboard" :size="13" />
          <span>粘贴 (Ctrl+V)</span>
        </button>
        <button type="button" class="btn btn-sm" @click="triggerPickFiles">
          <LineIcon name="plus" :size="13" />
          <span>文件</span>
        </button>
        <button type="button" class="btn btn-sm" @click="triggerPickFolder">
          <LineIcon name="folder-plus" :size="13" />
          <span>文件夹</span>
        </button>
        <button
          type="button"
          class="btn btn-sm btn-icon-only"
          title="刷新与断链巡检"
          @click="$emit('refresh-health')"
        >
          <LineIcon name="refresh" :size="13" />
        </button>
      </div>

      <!-- 搜索框 -->
      <div class="search-row">
        <div class="search-box">
          <span class="search-icon"><LineIcon name="search" :size="14" /></span>
          <input
            :value="searchQuery"
            class="input"
            placeholder="搜索标题、标签或正文..."
            @input="onQueryInput(($event.target as HTMLInputElement).value)"
            @keydown.enter="$emit('reload')"
          />
        </div>
      </div>

      <!-- 可复用紧凑多维弹出筛选栏（单行区分 本地/外链 + 多选格式 + 多选目录） -->
      <FacetFilterBar
        v-model:active-scope="activeScope"
        v-model="selectedFacets"
        :scopes="scopeItems"
        :facets="facetDimensions"
      >
        <template #extra>
          <button
            type="button"
            class="view-mode-btn"
            :class="{ active: groupedView }"
            :title="groupedView ? '当前：按目录折叠分组（点击切换平铺列表）' : '当前：平铺列表（点击切换按目录分组）'"
            @click="groupedView = !groupedView"
          >
            <LineIcon :name="groupedView ? 'folder' : 'list-tree'" :size="13" />
          </button>
        </template>
      </FacetFilterBar>
    </div>

    <div class="list-scroll">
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
        <div v-else class="meta-line">复制文件或文件夹后按 Ctrl+V 即可添加</div>
      </div>

      <!-- 模式 A：按目录可折叠分组视图（清晰区分「本地托管」与不同「外链目录」，不拥挤） -->
      <template v-else-if="groupedView">
        <div v-if="folderGroups.length > 1" class="group-summary-bar">
          <span>{{ folderGroups.length }} 个目录 · {{ filteredItems.length }} 个文件</span>
          <button type="button" class="link-action-btn" @click="toggleAllGroups">
            {{ allGroupsExpanded ? '全部收起' : '全部展开' }}
          </button>
        </div>

        <div v-for="grp in folderGroups" :key="grp.key" class="folder-group">
          <button
            type="button"
            class="folder-group-header"
            :title="grp.fullHint"
            @click="toggleGroupCollapse(grp.key)"
          >
            <span class="folder-chevron">
              <LineIcon :name="isGroupExpanded(grp.key) ? 'chevron-down' : 'chevron-right'" :size="12" />
            </span>
            <span class="folder-icon">
              <LineIcon :name="grp.isManaged ? 'blocks' : 'folder'" :size="13" />
            </span>
            <span class="folder-name">{{ grp.label }}</span>
            <span class="source-tag" :class="grp.isManaged ? 'is-managed' : 'is-linked'">
              {{ grp.isManaged ? '本地' : '外链' }}
            </span>
            <span class="folder-count">{{ grp.items.length }}</span>
          </button>

          <div v-if="isGroupExpanded(grp.key)" class="folder-group-body">
            <div
              v-for="entry in grp.items"
              :key="entry.item.id"
              class="compact-file-row"
              :class="{ selected: selectedId === entry.item.id }"
              :title="entry.item.resolvedPath"
              @click="$emit('select-item', entry.item.id)"
            >
              <span class="file-type-icon">
                <LineIcon :name="getFileCategoryIcon(entry.item.category)" :size="14" />
              </span>
              <div class="compact-file-main">
                <div class="compact-file-top">
                  <span class="compact-file-name">{{ entry.shortName }}</span>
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
                  <span v-if="entry.item.snippet"> · {{ entry.item.snippet }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- 模式 B：平铺列表视图（单行省略长文件名 + 精简目录角标） -->
      <template v-else>
        <div
          v-for="entry in flatDecoratedItems"
          :key="entry.item.id"
          class="item-card compact-card"
          :class="{ selected: selectedId === entry.item.id }"
          :title="entry.item.resolvedPath"
          @click="$emit('select-item', entry.item.id)"
        >
          <div class="card-top">
            <div class="card-title file-card-title single-line-title">
              <span class="file-type-icon">
                <LineIcon :name="getFileCategoryIcon(entry.item.category)" :size="14" />
              </span>
              <span class="truncate-text">{{ entry.shortName }}</span>
            </div>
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
          <div class="compact-file-meta" style="margin-top: 3px">
            <span>{{ entry.item.formatLabel || entry.item.ext || '文件' }}</span>
            <span v-if="'fileSize' in entry.item && entry.item.fileSize > 0">
              · {{ formatFileSize(entry.item.fileSize) }}
            </span>
            <span> · {{ entry.folder.label }}</span>
          </div>
          <div v-if="entry.item.snippet || entry.item.companionPreview" class="meta-line">
            {{ entry.item.snippet || entry.item.companionPreview }}
          </div>
        </div>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 文件台左侧面板：
 * - 集成可复用 `FacetFilterBar`（按「本地 / 外链 / 断链」范围 + 多选「文件格式」+ 多选「所属目录」筛选）
 * - 默认启用防拥挤「可折叠目录分组视图」，将目录路径与本地/外链标识收敛至组头，文件超多时默认智能折叠其他组
 */
import type { FileCategory, VaultAsset, VaultSearchHit } from "@myvibe/core";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  formatFileCategory,
  formatFileSize,
  getFileCategoryIcon
} from "../../utils/i18nLabels.js";
import FacetFilterBar from "../common/FacetFilterBar.vue";
import type {
  ActiveFacetValues,
  FacetDimension,
  FacetScopeItem
} from "../common/facetFilterTypes.js";
import LineIcon from "../icons/LineIcon.vue";

export type VaultDisplayItem = (VaultAsset | VaultSearchHit) & { snippet?: string };

interface FolderIdentity {
  key: string;
  label: string;
  leafDirName: string;
  fullHint: string;
  isManaged: boolean;
}

interface DecoratedEntry {
  item: VaultDisplayItem;
  shortName: string;
  folder: FolderIdentity;
}

interface FolderGroupBucket extends FolderIdentity {
  items: DecoratedEntry[];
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
}>();

const emit = defineEmits<{
  (e: "update:searchQuery", value: string): void;
  (e: "reload"): void;
  (e: "refresh-health"): void;
  (e: "pick-files"): void;
  (e: "pick-folder"): void;
  (e: "paste-clipboard"): void;
  (e: "submit-paths", paths: string[]): void;
  (e: "upload-browser-files", files: File[]): void;
  (e: "select-item", id: string): void;
}>();

const dragging = ref(false);
const groupedView = ref(true);
const activeScope = ref("all");
const selectedFacets = ref<ActiveFacetValues>({ format: [], folder: [] });
const expandedGroupKeys = ref<Set<string>>(new Set());
const hasInitializedCollapse = ref(false);

const browserFileInputRef = ref<HTMLInputElement | null>(null);
const browserDirInputRef = ref<HTMLInputElement | null>(null);
let searchDebounce: number | undefined;

/** 提取单个文件的所属目录身份与去前缀后的简洁文件名 */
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
          isManaged: true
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
        isManaged: true
      }
    };
  }

  // linked 外部文件：按原件真实父级文件夹归类，取末两级目录名保证窄栏清爽不截断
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
      fullHint: `外部原地链接目录：${(item.resolvedPath || "").replace(/[^\\/]+$/, "")}`,
      isManaged: false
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

/** 先按主范围（全部 / 本地 / 外链 / 断链）过滤 */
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

/** 动态生成「格式」与「目录」两个下拉筛选维度的实时候选项与计数 */
const facetDimensions = computed<FacetDimension[]>(() => {
  const formatCounts = new Map<FileCategory, number>();
  const folderMap = new Map<string, { folder: FolderIdentity; count: number }>();

  const selectedFolders = selectedFacets.value.folder || [];
  const selectedFormats = selectedFacets.value.format || [];

  for (const entry of scopeFiltered.value) {
    // 计算格式计数（受已选目录约束，联动精准）
    if (selectedFolders.length === 0 || selectedFolders.includes(entry.folder.key)) {
      const cat = entry.item.category || "other";
      formatCounts.set(cat, (formatCounts.get(cat) || 0) + 1);
    }
    // 计算目录计数（受已选格式约束）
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
      bucket = { ...entry.folder, items: [] };
      buckets.set(entry.folder.key, bucket);
    }
    bucket.items.push(entry);
  }
  return [...buckets.values()].sort((a, b) => {
    if (a.isManaged !== b.isManaged) return a.isManaged ? -1 : 1;
    return b.items.length - a.items.length || a.label.localeCompare(b.label);
  });
});

const hasAnyFilterActive = computed(
  () =>
    activeScope.value !== "all" ||
    (selectedFacets.value.format?.length || 0) > 0 ||
    (selectedFacets.value.folder?.length || 0) > 0 ||
    Boolean(props.searchQuery.trim())
);

/** 当用户主动筛选了格式/目录/搜索词时自动展开匹配组；初始目录较多(>4组且>25项)时仅展开当前选中组或首组，避免满屏拥挤 */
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
  activeScope.value = "all";
  selectedFacets.value = { format: [], folder: [] };
  if (props.searchQuery.trim()) {
    emit("update:searchQuery", "");
    emit("reload");
  }
}

function triggerPickFiles() {
  if (isElectron) {
    emit("pick-files");
  } else {
    browserFileInputRef.value?.click();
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

function onQueryInput(val: string) {
  emit("update:searchQuery", val);
  if (searchDebounce) window.clearTimeout(searchDebounce);
  searchDebounce = window.setTimeout(() => {
    emit("reload");
  }, 180);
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

onBeforeUnmount(() => {
  if (searchDebounce) window.clearTimeout(searchDebounce);
});
</script>
