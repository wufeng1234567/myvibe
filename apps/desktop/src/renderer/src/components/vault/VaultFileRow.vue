<template>
  <div
    class="compact-file-row"
    :class="{
      'pinned-quick-row': variant === 'pinned',
      'flat-row': variant === 'flat',
      selected,
      'is-drag-source': isDragSource,
      'has-hit-snippet': showSnippet
    }"
    :title="entry.item.resolvedPath"
    draggable="true"
    @dragstart="$emit('drag-start', $event, entry)"
    @dragend="$emit('drag-end')"
    @click="$emit('select', entry.item.id, isSearchActive ? entry.item.matchedLocator : undefined)"
    @contextmenu="onContextMenu"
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
          :class="{ 'is-pinned': isPinned }"
          :data-tip="isPinned ? '取消置顶' : '置顶文件'"
          :aria-label="isPinned ? '取消置顶' : '置顶文件'"
          @dragstart.stop.prevent
          @click.stop="$emit('toggle-pin', entry.item.id)"
        >
          <LineIcon name="pin" :size="12" />
        </button>
        <span v-if="isSearchActive && entry.item.matchCount && entry.item.matchCount > 0" class="hit-count-pill">
          {{ entry.item.matchCount }} 处
        </span>
        <!-- 置顶区仅标记断链；平铺列表额外显示来源标签（本地/外链/断链） -->
        <template v-if="variant === 'pinned'">
          <span
            v-if="entry.item.indexStatus === 'missing_source'"
            class="badge danger"
            style="padding: 0 5px; font-size: 10px"
          >
            断链
          </span>
        </template>
        <span v-else class="source-tag" :class="sourceTagClass">{{ sourceTagText }}</span>
      </div>
      <div class="compact-file-meta">
        <span>{{ entry.item.formatLabel || entry.item.ext || "文件" }}</span>
        <span v-if="'fileSize' in entry.item && entry.item.fileSize > 0">
          · {{ formatFileSize(entry.item.fileSize) }}
        </span>
        <span> · {{ entry.folder.label }}</span>
        <span v-if="isSearchActive && entry.item.matchedLocator" class="hit-locator-tag">
          · {{ entry.item.matchedLocator }}
        </span>
      </div>
      <div
        v-if="showSnippet"
        class="search-hit-snippet"
        v-html="highlightPlainTextToHtml(entry.item.snippet || '', searchQuery)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台单行文件条目（置顶区 `pinned` 与平铺列表 `flat` 共用）：
 * - 纯展示 + 事件上抛，不持有任何业务状态；拖拽/右键/选中均由 VaultListPane 处理
 * - class 名与原实现保持一致（样式位于全局 styles.css）
 */
import { computed } from "vue";
import { highlightPlainTextToHtml } from "../../utils/highlight.js";
import { formatFileSize, getFileCategoryIcon } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";
import type { DecoratedEntry } from "./vaultTreeTypes.js";

const props = defineProps<{
  entry: DecoratedEntry;
  /** pinned：置顶快捷区；flat：平铺列表 */
  variant: "pinned" | "flat";
  selected: boolean;
  isDragSource: boolean;
  isSearchActive: boolean;
  searchQuery: string;
}>();

const emit = defineEmits<{
  (e: "select", id: string, matchedLocator?: string): void;
  (e: "toggle-pin", id: string): void;
  (e: "contextmenu-file", event: MouseEvent, entry: DecoratedEntry): void;
  (e: "drag-start", event: DragEvent, entry: DecoratedEntry): void;
  (e: "drag-end"): void;
}>();

/** 置顶区行额外阻止冒泡（保持与原实现一致），平铺行仅阻止浏览器默认菜单 */
function onContextMenu(e: MouseEvent) {
  e.preventDefault();
  if (props.variant === "pinned") e.stopPropagation();
  emit("contextmenu-file", e, props.entry);
}

const isPinned = computed(() => props.variant === "pinned" || Boolean(props.entry.item.pinned));

/** 搜索命中且非标题命中时，展示正文片段 */
const showSnippet = computed(
  () =>
    props.isSearchActive &&
    Boolean(props.entry.item.snippet) &&
    props.entry.item.matchedIn !== "title"
);

const sourceTagClass = computed(() => {
  if (props.entry.item.indexStatus === "missing_source") return "is-danger";
  return props.entry.folder.isManaged ? "is-managed" : "is-linked";
});

const sourceTagText = computed(() => {
  if (props.entry.item.indexStatus === "missing_source") return "断链";
  return props.entry.folder.isManaged ? "本地" : "外链";
});
</script>
