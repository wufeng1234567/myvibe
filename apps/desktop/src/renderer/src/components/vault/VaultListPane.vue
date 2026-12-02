<template>
  <div class="panel">
    <div class="panel-head">
      <div
        class="dropzone"
        :class="{ dragging }"
        style="width: 100%"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDropFiles"
      >
        <div>拖入任意本地文件到此处（Word / PDF / HTML / Markdown / 源码）</div>
        <div style="margin-top: 6px; display: flex; justify-content: center; gap: 8px; flex-wrap: wrap">
          <button class="btn" @click="$emit('pick-files')">选择文件</button>
          <button class="btn" @click="$emit('reload')">刷新</button>
          <button class="btn" title="检测外部原件断链并增量重建已变更文件索引" @click="$emit('refresh-health')">
            校验断链/增量索引
          </button>
        </div>
      </div>

      <div style="display: flex; gap: 6px; width: 100%">
        <input
          :value="searchQuery"
          class="input"
          placeholder="全文检索文件名、标签、伴生便签或正文..."
          @input="$emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          @keydown.enter="$emit('reload')"
        />
        <button class="btn btn-primary" @click="$emit('reload')">搜索</button>
      </div>

      <div class="chips">
        <button class="chip" :class="{ active: activeFilter === 'all' }" @click="$emit('set-filter', 'all')">
          全部 ({{ allTotal }})
        </button>
        <button
          class="chip"
          :class="{ active: activeFilter === 'light_text' }"
          @click="$emit('set-filter', 'light_text')"
        >
          轻文本直读
        </button>
        <button
          class="chip"
          :class="{ active: activeFilter === 'heavy_doc' }"
          @click="$emit('set-filter', 'heavy_doc')"
        >
          重格式原件
        </button>
        <button
          class="chip"
          :class="{ active: activeFilter === 'missing_source' }"
          @click="$emit('set-filter', 'missing_source')"
        >
          失效断链
        </button>
      </div>
    </div>

    <div class="panel-scroll">
      <div v-if="items.length === 0" class="meta-line" style="padding: 18px 4px; text-align: center">
        暂无匹配文件。可直接把本地文档拖进来，自行选择「原地链接」或「拷贝托管」。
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
          <span class="badge" :class="item.indexStatus === 'missing_source' ? 'danger' : 'accent'">
            {{ item.sourceMode === 'linked' ? '外部链接' : '本地托管' }}
          </span>
        </div>
        <div class="meta-line">
          <span>{{ item.ext || 'file' }}</span>
          <span> · {{ item.openMode === 'inline_edit' ? '内嵌读写' : '系统打开' }}</span>
          <span v-if="item.indexStatus === 'missing_source'" style="color: var(--danger-text)">
            · 原件失联
          </span>
          <span v-else-if="item.chunkCount > 0"> · {{ item.chunkCount }} 片段</span>
        </div>
        <div v-if="item.snippet || item.companionPreview" class="meta-line">
          {{ item.snippet || item.companionPreview }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台左侧检索与列表子面板：承载本地文件拖拽入库、关键词搜索、断链巡检及分级筛选标签。
 */
import type { VaultAsset, VaultSearchHit } from "@myvibe/core";
import { ref } from "vue";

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

function onDropFiles(e: DragEvent) {
  dragging.value = false;
  const files = Array.from(e.dataTransfer?.files || []);
  const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
  if (paths.length > 0) {
    emit("drop-paths", paths);
  }
}
</script>
