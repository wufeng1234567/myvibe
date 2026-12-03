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

    <div class="list-toolbar">
      <!-- 主导入操作行：针对全屏/窄屏不便拖拽场景，突出 Ctrl+V 粘贴导入、选文件与选文件夹 -->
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

      <!-- 路径直传栏：支持直接粘贴本地文件或文件夹绝对路径回车自动解析映射 -->
      <div class="search-row">
        <input
          ref="pathInputRef"
          v-model="rawPathInput"
          class="input input-compact"
          placeholder="输入文件或文件夹路径，回车导入..."
          @keydown.enter.prevent="submitPathInput"
        />
        <button
          v-if="rawPathInput.trim()"
          type="button"
          class="btn btn-sm"
          @click="submitPathInput"
        >
          解析
        </button>
      </div>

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
          断链
        </button>
      </div>
    </div>

    <div class="list-scroll">
      <div v-if="items.length === 0" class="empty-state">
        <div class="empty-icon-well"><LineIcon name="folder" :size="22" /></div>
        <div>{{ allTotal === 0 && !searchQuery.trim() ? '暂无文件' : '无匹配结果' }}</div>
        <div class="meta-line">复制文件或文件夹后按 Ctrl+V 即可添加</div>
      </div>

      <div
        v-for="item in items"
        :key="item.id"
        class="item-card"
        :class="{ selected: selectedId === item.id }"
        @click="$emit('select-item', item.id)"
      >
        <div class="card-top">
          <div class="card-title file-card-title">
            <span class="file-type-icon">
              <LineIcon :name="getFileCategoryIcon(item.category)" :size="15" />
            </span>
            <span>{{ item.title }}</span>
          </div>
          <span class="badge" :class="item.indexStatus === 'missing_source' ? 'danger' : ''">
            {{ formatSourceMode(item.sourceMode) }}
          </span>
        </div>
        <div class="meta-line">
          <span>{{ item.formatLabel || item.ext || '文件' }}</span>
          <span v-if="'fileSize' in item && item.fileSize > 0"> · {{ formatFileSize(item.fileSize) }}</span>
          <span v-if="item.indexStatus === 'missing_source'" style="color: var(--danger-text)">
            · {{ formatIndexStatus(item.indexStatus) }}
          </span>
          <span v-else-if="item.chunkCount > 0"> · {{ item.chunkCount }} 段</span>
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
 * 文件台左侧检索与导入子面板：
 * 支持 `Ctrl+V` 粘贴导入、文件/文件夹选择、路径回车自动解析，以及按文件类型专属单色图标展示。
 */
import type { VaultAsset, VaultSearchHit } from "@myvibe/core";
import { onBeforeUnmount, ref } from "vue";
import {
  formatFileSize,
  formatIndexStatus,
  formatSourceMode,
  getFileCategoryIcon
} from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";

export type VaultFilterMode = "all" | "light_text" | "heavy_doc" | "missing_source";
export type VaultDisplayItem = (VaultAsset | VaultSearchHit) & { snippet?: string };

const isElectron = window.myvibe.isElectron !== false;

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
  (e: "pick-folder"): void;
  (e: "paste-clipboard"): void;
  (e: "submit-paths", paths: string[]): void;
  (e: "upload-browser-files", files: File[]): void;
  (e: "select-item", id: string): void;
}>();

const dragging = ref(false);
const rawPathInput = ref("");
const pathInputRef = ref<HTMLInputElement | null>(null);
const browserFileInputRef = ref<HTMLInputElement | null>(null);
let searchDebounce: number | undefined;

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
    pathInputRef.value?.focus();
  }
}

function submitPathInput() {
  const val = rawPathInput.value.trim();
  if (!val) return;
  rawPathInput.value = "";
  emit("submit-paths", [val]);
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
