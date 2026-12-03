<template>
  <aside class="list-pane">
    <div class="list-toolbar">
      <div
        class="dropzone"
        :class="{ dragging }"
        role="button"
        tabindex="0"
        @click="$emit('pick-files')"
        @keydown.enter.prevent="$emit('pick-files')"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDropFiles"
      >
        <LineIcon name="upload" :size="16" />
        <div>拖入或点击添加本地文件</div>
        <div class="dropzone-sub">支持 Word / PDF / HTML / Markdown / 源码</div>
      </div>

      <div class="list-actions-row">
        <button type="button" class="btn btn-sm" @click="$emit('pick-files')">
          <LineIcon name="plus" :size="13" />
          <span>添加文件</span>
        </button>
        <button type="button" class="btn btn-sm" @click="$emit('reload')">
          <LineIcon name="refresh" :size="13" />
          <span>刷新</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          title="检测外部原件断链并增量重建已变更文件索引"
          @click="$emit('refresh-health')"
        >
          <LineIcon name="wrench" :size="13" />
          <span>巡检</span>
        </button>
      </div>

      <div class="search-row">
        <div class="search-box">
          <span class="search-icon"><LineIcon name="search" :size="14" /></span>
          <input
            :value="searchQuery"
            class="input"
            placeholder="搜索文件、标签或正文..."
            @input="onQueryInput(($event.target as HTMLInputElement).value)"
            @keydown.enter="$emit('reload')"
          />
        </div>
      </div>

      <div class="chips">
        <button type="button" class="chip" :class="{ active: activeFilter === 'all' }" @click="$emit('set-filter', 'all')">
          全部 ({{ allTotal }})
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: activeFilter === 'light_text' }"
          @click="$emit('set-filter', 'light_text')"
        >
          轻文本
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: activeFilter === 'heavy_doc' }"
          @click="$emit('set-filter', 'heavy_doc')"
        >
          重格式
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: activeFilter === 'missing_source' }"
          @click="$emit('set-filter', 'missing_source')"
        >
          失效断链
        </button>
      </div>
    </div>

    <div class="list-scroll">
      <div v-if="items.length === 0" class="empty-state">
        <div class="empty-icon-well"><LineIcon name="folder" :size="22" /></div>
        <div>{{ allTotal === 0 && !searchQuery.trim() ? '文件台暂无文件' : '暂无匹配文件' }}</div>
        <div class="meta-line">将本地文档拖入上方区域，可选择「原地链接」或「拷贝托管」</div>
      </div>
      <div
        v-for="item in items"
        :key="item.id"
        class="item-card"
        :class="{ selected: selectedId === item.id }"
        @click="$emit('select-item', item.id)"
      >
        <div class="card-top">
          <div class="card-title">{{ item.title }}</div>
          <span class="badge" :class="item.indexStatus === 'missing_source' ? 'danger' : ''">
            {{ formatSourceMode(item.sourceMode) }}
          </span>
        </div>
        <div class="meta-line">
          <span>{{ item.ext || '未知格式' }}</span>
          <span> · {{ formatOpenMode(item.openMode) }}</span>
          <span v-if="item.indexStatus === 'missing_source'" style="color: var(--danger-text)">
            · {{ formatIndexStatus(item.indexStatus) }}
          </span>
          <span v-else-if="item.chunkCount > 0"> · {{ item.chunkCount }} 个分段</span>
        </div>
        <div v-if="item.snippet || item.companionPreview" class="meta-line">
          {{ item.snippet || item.companionPreview }}
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 文件台左侧检索与列表子面板：承载本地文件拖拽入库、实时防抖检索、断链巡检及分级筛选标签。
 */
import type { VaultAsset, VaultSearchHit } from "@myvibe/core";
import { onBeforeUnmount, ref } from "vue";
import { formatIndexStatus, formatOpenMode, formatSourceMode } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";

export type VaultFilterMode = "all" | "light_text" | "heavy_doc" | "missing_source";
export type VaultDisplayItem = (VaultAsset | VaultSearchHit) & { snippet?: string };

defineProps<{
  searchQuery: string;
  activeFilter: VaultFilterMode;
  allTotal: number;
  items: VaultDisplayItem[];
  selectedId: string | null;
}>();

const emit = defineEmits<{
  (e: "update:searchQuery", value: string): void;
  (e: "set-filter", value: VaultFilterMode): void;
  (e: "reload"): void;
  (e: "refresh-health"): void;
  (e: "pick-files"): void;
  (e: "drop-paths", paths: string[]): void;
  (e: "select-item", id: string): void;
}>();

const dragging = ref(false);
let searchDebounce: number | undefined;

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
  const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
  if (paths.length > 0) {
    emit("drop-paths", paths);
  }
}

onBeforeUnmount(() => {
  if (searchDebounce) window.clearTimeout(searchDebounce);
});
</script>
