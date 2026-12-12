<template>
  <section class="action-card">
    <div class="action-card-body">
      <div class="action-card-head">
        <div class="action-card-title">
          <LineIcon name="refresh" :size="18" />
          <h3>外链实时监听目录</h3>
        </div>
        <span class="badge">
          {{ watchedFolders.length > 0 ? `${watchedFolders.length} 个目录` : "未挂载" }}
        </span>
      </div>

      <div v-if="watchedFolders.length > 0" class="watched-list">
        <div v-for="wf in watchedFolders" :key="wf.dirPath" class="watched-row">
          <div class="watched-row-main">
            <div class="watched-dir-path" :title="wf.dirPath">{{ wf.dirPath }}</div>
            <div class="watched-row-sub">
              <span>同步：{{ formatSyncTime(wf.lastSyncedAt) }}</span>
              <span v-if="wf.tags.length > 0"> · {{ wf.tags.join(", ") }}</span>
            </div>
          </div>
          <div class="watched-row-actions">
            <button
              type="button"
              class="btn btn-sm"
              data-tip="在资源管理器中打开目录"
              @click="emit('open-dir', wf.dirPath)"
            >
              <LineIcon name="folder-open" :size="13" />
              <span>打开</span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-danger"
              data-tip="保留索引，仅移除后台监听"
              @click="emit('unwatch', wf.dirPath)"
            >
              取消监听
            </button>
          </div>
        </div>
      </div>
      <div v-else class="watched-empty">暂无外链监听目录，点击「添加目录」挂载。</div>
    </div>

    <div class="action-footer">
      <button
        type="button"
        class="btn btn-primary"
        :disabled="syncingHealth"
        data-tip="扫描并同步外链监听目录变更"
        @click="emit('sync-all')"
      >
        <LineIcon name="refresh" :size="14" />
        <span>{{ syncingHealth ? "巡检中…" : "全量巡检" }}</span>
      </button>

      <DirCandidatePopover
        :open="popoverOpen"
        direction="up"
        heading="一键添加外链监听目录"
        :candidates="candidates"
        :loading="loadingCandidates"
        :is-watched="isDirWatched"
        @select="(p) => emit('select-candidate', p)"
        @pick-other="emit('pick-other')"
        @close="emit('close-popover')"
      >
        <button
          type="button"
          class="btn"
          :disabled="ingesting"
          data-tip="选择本地目录建立外链监听"
          @click="emit('toggle-popover')"
        >
          <LineIcon name="folder-plus" :size="14" />
          <span>添加目录</span>
          <LineIcon name="chevron-down" :size="12" />
        </button>
      </DirCandidatePopover>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 外链实时监听目录卡片：列出已挂载目录，提供巡检、打开、取消监听与「添加目录」候选 Popover。
 * 业务动作全部以事件上抛，由 ExportView 统一调用 IPC。
 */
import type { DiscoveredGitRepo, WatchedVaultFolder } from "@myvibe/core";
import LineIcon from "../icons/LineIcon.vue";
import DirCandidatePopover from "./DirCandidatePopover.vue";
import { formatSyncTime } from "./exportFormatters.js";

defineProps<{
  watchedFolders: WatchedVaultFolder[];
  syncingHealth: boolean;
  ingesting: boolean;
  popoverOpen: boolean;
  candidates: DiscoveredGitRepo[];
  loadingCandidates: boolean;
  isDirWatched: (dirPath: string) => boolean;
}>();

const emit = defineEmits<{
  (e: "sync-all"): void;
  (e: "open-dir", dirPath: string): void;
  (e: "unwatch", dirPath: string): void;
  (e: "toggle-popover"): void;
  (e: "close-popover"): void;
  (e: "select-candidate", dirPath: string): void;
  (e: "pick-other"): void;
}>();
</script>

<style scoped>
.watched-list {
  margin-top: 0;
  max-height: 152px;
  overflow-y: auto;
  gap: 6px;
}

.watched-list::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.watched-list::-webkit-scrollbar-track {
  background: transparent;
}

.watched-list::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.watched-list:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.16);
}

.watched-list::-webkit-scrollbar-thumb:hover {
  background: rgba(22, 29, 41, 0.28);
}

.watched-row {
  padding: 7px 10px;
}

.watched-row-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.watched-empty {
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border);
  color: var(--text-2);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
