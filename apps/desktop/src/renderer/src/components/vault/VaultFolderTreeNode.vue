<template>
  <CollapsibleFolderSection
    class="vault-tree-section"
    :class="{ 'has-children-content': node.children.length > 0 || node.items.length > 0 }"
    :style="{
      '--tree-guide-left': `${15 + node.depth * 16}px`,
      '--tree-sep-left': `${26 + (node.depth + 1) * 16}px`
    }"
    :title="node.label"
    :hint="node.fullHint"
    :count="node.totalCount"
    :badge-text="node.depth === 0 ? (node.isManaged ? '本地' : '外链') : ''"
    :badge-tone="node.isManaged ? 'solid' : 'muted'"
    :expanded="expandedKeys.has(node.key)"
    :constrain-height="false"
    :depth="node.depth"
    :selected="selectedFolderKey === node.key"
    :drop-target="dropTargetFolderKey === node.key"
    :drop-mode="dropMode"
    @toggle="$emit('toggle-folder', node)"
    @contextmenu="$emit('contextmenu-folder', $event, node)"
    @header-dragover="$emit('folder-dragover', $event, node, 'header')"
    @header-dragleave="$emit('folder-dragleave', $event, node)"
    @header-drop="$emit('folder-drop', $event, node)"
  >
    <template #icon>
      <LineIcon :name="node.isManaged && node.dirPath === '' ? 'blocks' : 'folder'" :size="14" />
    </template>

    <!-- 1. 递归渲染子文件夹（同级子文件夹严格聚拢在前，缩进层级 +1） -->
    <div v-if="node.children.length > 0" class="folder-subfolders">
      <VaultFolderTreeNode
        v-for="child in node.children"
        :key="child.key"
        :node="child"
        :expanded-keys="expandedKeys"
        :selected-folder-key="selectedFolderKey"
        :selected-id="selectedId"
        :is-search-active="isSearchActive"
        :search-query="searchQuery"
        :dragging-file-id="draggingFileId"
        :drop-target-folder-key="dropTargetFolderKey"
        :drop-mode="dropMode"
        @toggle-folder="$emit('toggle-folder', $event)"
        @contextmenu-folder="(ev, n) => $emit('contextmenu-folder', ev, n)"
        @select-item="(id, loc) => $emit('select-item', id, loc)"
        @toggle-pin="$emit('toggle-pin', $event)"
        @contextmenu-file="(ev, entry) => $emit('contextmenu-file', ev, entry)"
        @drag-start-file="(ev, entry) => $emit('drag-start-file', ev, entry)"
        @drag-end-file="$emit('drag-end-file')"
        @folder-dragover="(ev, n, zone) => $emit('folder-dragover', ev, n, zone)"
        @folder-dragleave="(ev, n) => $emit('folder-dragleave', ev, n)"
        @folder-drop="(ev, n) => $emit('folder-drop', ev, n)"
      />
    </div>

    <!-- 2. 本级直属文件：严格聚拢在子文件夹块之后，与同级子文件夹图标/标题保持像素级左对齐 -->
    <div
      v-if="node.items.length > 0"
      class="folder-direct-files"
      :class="{
        'is-constrained': node.items.length > 8,
        'has-sibling-folders': node.children.length > 0
      }"
      :style="node.items.length > 8 ? { maxHeight: isSearchActive ? '360px' : '288px' } : undefined"
      @dragover="$emit('folder-dragover', $event, node, 'body')"
      @dragleave="$emit('folder-dragleave', $event, node)"
      @drop="$emit('folder-drop', $event, node)"
    >
      <div
        v-for="entry in node.items"
        :key="entry.item.id"
        class="compact-file-row"
        :class="{
          selected: selectedId === entry.item.id,
          'is-drag-source': draggingFileId === entry.item.id,
          'has-hit-snippet': isSearchActive && Boolean(entry.item.snippet) && entry.item.matchedIn !== 'title'
        }"
        :style="{ paddingLeft: `${26 + (node.depth + 1) * 16}px` }"
        :title="entry.item.resolvedPath"
        draggable="true"
        @dragstart="$emit('drag-start-file', $event, entry)"
        @dragend="$emit('drag-end-file')"
        @click="$emit('select-item', entry.item.id, isSearchActive ? entry.item.matchedLocator : undefined)"
        @contextmenu.prevent.stop="$emit('contextmenu-file', $event, entry)"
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
          <div
            v-if="isSearchActive && entry.item.snippet && entry.item.matchedIn !== 'title'"
            class="search-hit-snippet"
            v-html="highlightPlainTextToHtml(entry.item.snippet, searchQuery)"
          />
        </div>
      </div>
    </div>
  </CollapsibleFolderSection>
</template>

<script setup lang="ts">
/**
 * 递归目录树节点组件：
 * - 父目录收起时整棵子树一并折叠隐藏
 * - 同一层级的子文件夹图标与直属文件图标严格对齐到同一垂直坐标 (`26 + childDepth * 16 px`)
 */
import { highlightPlainTextToHtml } from "../../utils/highlight.js";
import { formatFileSize, getFileCategoryIcon } from "../../utils/i18nLabels.js";
import CollapsibleFolderSection from "../common/CollapsibleFolderSection.vue";
import LineIcon from "../icons/LineIcon.vue";
import type { DecoratedEntry, FolderTreeNode } from "./vaultTreeTypes.js";

withDefaults(
  defineProps<{
    node: FolderTreeNode;
    expandedKeys: Set<string>;
    selectedFolderKey: string | null;
    selectedId: string | null;
    isSearchActive: boolean;
    searchQuery?: string;
    draggingFileId?: string | null;
    dropTargetFolderKey?: string | null;
    dropMode?: "move" | "copy";
  }>(),
  {
    searchQuery: "",
    draggingFileId: null,
    dropTargetFolderKey: null,
    dropMode: "move"
  }
);

defineEmits<{
  (e: "toggle-folder", node: FolderTreeNode): void;
  (e: "contextmenu-folder", ev: MouseEvent, node: FolderTreeNode): void;
  (e: "select-item", id: string, matchedLocator?: string): void;
  (e: "toggle-pin", id: string): void;
  (e: "contextmenu-file", ev: MouseEvent, entry: DecoratedEntry): void;
  (e: "drag-start-file", ev: DragEvent, entry: DecoratedEntry): void;
  (e: "drag-end-file"): void;
  (e: "folder-dragover", ev: DragEvent, node: FolderTreeNode, zone: "header" | "body"): void;
  (e: "folder-dragleave", ev: DragEvent, node: FolderTreeNode): void;
  (e: "folder-drop", ev: DragEvent, node: FolderTreeNode): void;
}>();
</script>
