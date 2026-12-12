<template>
  <section class="action-card">
    <div class="action-card-body">
      <div class="action-card-head">
        <div class="action-card-title">
          <LineIcon name="git-branch" :size="18" />
          <h3>数据仓 Git 同步</h3>
          <span class="git-branch-pill">{{ gitStatus?.branch || "main" }}</span>
        </div>
        <span class="badge" :class="statusBadge.tone">
          {{ statusBadge.text }}
        </span>
      </div>

      <div class="git-meta-box">
        <div class="git-meta-row">
          <span class="git-repo-path" :title="gitStatus?.rootPath || ''">
            {{ gitStatus?.rootPath || "myvibe-data" }}
          </span>
          <span v-if="remoteLabel" class="git-remote-pill" :data-tip="sanitizedRemoteUrl">
            {{ remoteLabel }}
          </span>
          <span v-else-if="gitStatus?.isGitRepo" class="git-remote-pill is-muted">未配远端</span>
        </div>
        <div class="git-last-commit" :title="gitStatus?.lastCommitSubject || ''">
          <span class="git-commit-label">最近提交</span>
          <span class="git-commit-subject">
            {{ gitStatus?.lastCommitSubject || "暂无提交记录" }}
          </span>
          <span v-if="gitStatus?.lastCommitAt" class="git-commit-time">
            {{ formatSyncTime(gitStatus.lastCommitAt) }}
          </span>
        </div>
      </div>
    </div>

    <div class="action-footer">
      <button
        type="button"
        class="btn btn-primary action-btn-full"
        :disabled="syncing"
        data-tip="先跑红灯自检，绿灯后提交并推送"
        @click="emit('sync')"
      >
        <LineIcon name="git-branch" :size="14" />
        <span>{{ syncing ? "推送中…" : "安检并推送" }}</span>
      </button>
      <button
        type="button"
        class="btn"
        :disabled="loading || syncing"
        data-tip="刷新仓库与同步状态"
        @click="emit('refresh')"
      >
        <LineIcon name="refresh" :size="13" />
        <span>{{ loading ? "刷新中…" : "刷新" }}</span>
      </button>
      <button type="button" class="btn" data-tip="打开个人数据仓目录" @click="emit('open-dir')">
        <LineIcon name="folder-open" :size="13" />
        <span>打开目录</span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 数据仓（myvibe-data）Git 同步卡片：展示分支/远端/最近提交，并发出同步、刷新、打开目录意图。
 * 卡片外壳样式（.action-card-* / .badge.ok / .action-footer）由 ExportView 通过 :deep 提供。
 */
import type { DataRepoGitStatus } from "@myvibe/core";
import { computed } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import {
  buildGitStatusBadge,
  compactRemoteLabel,
  formatSyncTime,
  sanitizeRemoteUrl
} from "./exportFormatters.js";

const props = defineProps<{
  gitStatus: DataRepoGitStatus | null;
  loading: boolean;
  syncing: boolean;
}>();

const emit = defineEmits<{
  (e: "sync"): void;
  (e: "refresh"): void;
  (e: "open-dir"): void;
}>();

const sanitizedRemoteUrl = computed(() => sanitizeRemoteUrl(props.gitStatus?.remoteUrl || ""));
const remoteLabel = computed(() => compactRemoteLabel(sanitizedRemoteUrl.value));
const statusBadge = computed(() => buildGitStatusBadge(props.gitStatus));
</script>

<style scoped>
.git-branch-pill {
  font-size: 11px;
  font-weight: 600;
  font-family: Consolas, "Cascadia Code", monospace;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  color: var(--text-1);
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-meta-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border);
  min-width: 0;
}

.git-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.git-repo-path {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 600;
  font-family: Consolas, "Cascadia Code", monospace;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-remote-pill {
  flex: none;
  max-width: 180px;
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--bg-canvas);
  border: 1px solid var(--border);
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-remote-pill.is-muted {
  color: var(--text-3);
}

.git-last-commit {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-2);
  min-width: 0;
}

.git-commit-label {
  flex: none;
  color: var(--text-3);
}

.git-commit-subject {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-1);
}

.git-commit-time {
  flex: none;
  font-size: 11px;
  color: var(--text-3);
}
</style>
