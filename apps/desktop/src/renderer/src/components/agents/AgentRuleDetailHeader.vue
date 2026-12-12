<template>
  <div class="detail-header">
    <div class="detail-header-left">
      <button type="button" class="btn btn-sm mobile-back-btn" @click="emit('clear-selection')">
        <LineIcon name="arrow-left" :size="14" />
        <span>返回</span>
      </button>
      <div class="agent-detail-icon-frame">
        <img :src="activeMeta.iconSrc" :alt="activeMeta.title" class="agent-detail-icon-img" />
      </div>
      <div class="detail-header-main">
        <div class="detail-title">
          <span>{{ activeMeta.title }}</span>
          <span v-if="activeMeta.badges.length > 0" class="badge">
            {{ activeMeta.badges.join(' · ') }}
          </span>
        </div>
        <div class="detail-sub">{{ activeMeta.subtitle }}</div>
      </div>
    </div>

    <div class="detail-header-actions">
      <template v-if="editing">
        <button type="button" class="btn btn-sm" @click="emit('cancel-edit')">取消</button>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          :disabled="saving"
          data-tip="保存到磁盘 (Ctrl+S)"
          @click="emit('save-rule')"
        >
          <LineIcon name="check" :size="13" />
          <span>{{ saving ? '保存中…' : '保存' }}</span>
        </button>
      </template>
      <template v-else>
        <div
          v-if="activeMeta.editable && activeMeta.fileExists && hasContent"
          class="chips"
          style="margin-top: 0"
        >
          <button
            type="button"
            class="view-switch-inline"
            :class="{ 'is-active': viewMode === 'rendered' }"
            @click="emit('update:viewMode', 'rendered')"
          >
            预览
          </button>
          <button
            type="button"
            class="view-switch-inline"
            :class="{ 'is-active': viewMode === 'raw' }"
            @click="emit('update:viewMode', 'raw')"
          >
            原文
          </button>
        </div>

        <div v-if="backups.length > 0" ref="historyWrapRef" class="history-anchor">
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'is-history-open': historyPopoverOpen }"
            data-tip="查看或一键恢复历史自动备份"
            @click="emit('update:historyPopoverOpen', !historyPopoverOpen)"
          >
            <LineIcon name="history" :size="13" />
            <span>历史 ({{ backups.length }})</span>
          </button>

          <div v-if="historyPopoverOpen" class="history-popover">
            <div v-for="bk in backups" :key="bk.backupId" class="history-item">
              <div class="history-item-main">
                <div class="history-item-meta">
                  <span class="history-time">{{ formatBackupTime(bk.createdAt) }}</span>
                  <span class="history-reason" :class="`is-${bk.reason}`">
                    {{ backupReasonLabel(bk.reason) }}
                  </span>
                  <span class="history-size">{{ formatFileSize(bk.sizeBytes) }}</span>
                </div>
                <div class="history-snippet" :title="bk.previewSnippet">
                  {{ bk.previewSnippet || '(空内容)' }}
                </div>
              </div>
              <div class="history-item-actions">
                <button
                  type="button"
                  class="history-restore-btn"
                  :disabled="diffLoading || restoringBackupId === bk.backupId"
                  data-tip="对比当前内容与该快照的差异"
                  @click="emit('open-backup-diff', bk)"
                >
                  对比
                </button>
                <button
                  type="button"
                  class="history-restore-btn"
                  :disabled="restoringBackupId === bk.backupId"
                  @click="emit('restore-backup', bk.backupId)"
                >
                  {{ restoringBackupId === bk.backupId ? '恢复中' : '恢复' }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <button
          v-if="activeMeta.editable && activeMeta.fileExists && hasContent"
          type="button"
          class="btn btn-sm"
          data-tip="复制当前规则全文"
          @click="emit('copy-content')"
        >
          <LineIcon :name="copiedContent ? 'check' : 'clipboard'" :size="13" />
          <span>{{ copiedContent ? '已复制' : '复制内容' }}</span>
        </button>

        <button
          v-if="activeMeta.syncSupported"
          type="button"
          class="btn btn-sm"
          :class="{ 'is-sync-active': activeMeta.syncEnabled }"
          :disabled="togglingSync"
          data-tip="自动将常驻画像热同步至该文件，保留原有内容"
          @click="emit('toggle-sync')"
        >
          <LineIcon v-if="activeMeta.syncEnabled" name="check" :size="13" />
          <span>{{ activeMeta.syncEnabled ? '已同步画像' : '同步画像' }}</span>
        </button>

        <button
          v-if="activeMeta.syncSupported"
          type="button"
          class="btn btn-sm"
          :class="{ 'is-history-open': syncPreviewActive }"
          :disabled="diffLoading || togglingSync"
          data-tip="对比同步画像前后的文件内容差异"
          @click="emit('open-sync-preview')"
        >
          <LineIcon name="eye" :size="13" />
          <span>变更预览</span>
        </button>

        <button
          v-if="activeMeta.editable"
          type="button"
          class="btn btn-sm btn-primary"
          @click="emit('start-edit')"
        >
          <LineIcon name="edit" :size="13" />
          <span>{{ activeMeta.fileExists ? '编辑' : '创建并编辑' }}</span>
        </button>

        <button
          type="button"
          class="btn btn-sm btn-icon-only"
          data-tip="全屏阅读 / 退出全屏 (Esc)"
          @click="emit('toggle-immersive')"
        >
          <LineIcon :name="immersive ? 'minimize' : 'maximize'" :size="14" />
        </button>
      </template>
    </div>
  </div>

  <!-- 独立文件路径条：完整展示路径与快捷操作，避免与标题栏按钮挤占 -->
  <div class="agent-path-bar">
    <div class="agent-path-main">
      <LineIcon name="file-code" :size="13" class="agent-path-icon" />
      <code class="agent-path-text" :title="activeMeta.filePath">{{ activeMeta.filePath }}</code>
      <span v-if="activeMeta.fileExists && activeMeta.editable" class="agent-path-meta">
        {{ contentLineCount }} 行 · {{ formatFileSize(activeMeta.sizeBytes) }}
      </span>
    </div>
    <div class="agent-path-actions">
      <button
        type="button"
        class="agent-path-btn"
        data-tip="复制该规则文件完整路径"
        @click="emit('copy-path', activeMeta.filePath)"
      >
        <LineIcon :name="copiedPath ? 'check' : 'clipboard'" :size="12" />
        <span>{{ copiedPath ? '已复制' : '复制路径' }}</span>
      </button>
      <button
        v-if="isElectron"
        type="button"
        class="agent-path-btn"
        data-tip="在资源管理器中定位"
        @click="emit('reveal-rule')"
      >
        <LineIcon name="folder-open" :size="12" />
        <span>打开目录</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** Agent 规则详情顶栏与路径条：提供视图切换、历史自动快照弹窗、画像同步与路径快捷操作 */
import type { AgentRuleBackupEntry } from "@myvibe/core";
import { ref } from "vue";
import { formatFileSize } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";
import {
  backupReasonLabel,
  formatBackupTime,
  type ActiveRuleMeta
} from "./agentRuleHelpers.js";

defineProps<{
  activeMeta: ActiveRuleMeta;
  isElectron: boolean;
  editing: boolean;
  saving: boolean;
  viewMode: "rendered" | "raw";
  hasContent: boolean;
  backups: AgentRuleBackupEntry[];
  historyPopoverOpen: boolean;
  restoringBackupId: string;
  diffLoading: boolean;
  syncPreviewActive: boolean;
  togglingSync: boolean;
  copiedContent: boolean;
  copiedPath: boolean;
  immersive: boolean;
  contentLineCount: number;
}>();

const emit = defineEmits<{
  (e: "clear-selection"): void;
  (e: "cancel-edit"): void;
  (e: "save-rule"): void;
  (e: "update:viewMode", mode: "rendered" | "raw"): void;
  (e: "update:historyPopoverOpen", open: boolean): void;
  (e: "open-backup-diff", bk: AgentRuleBackupEntry): void;
  (e: "restore-backup", backupId: string): void;
  (e: "copy-content"): void;
  (e: "toggle-sync"): void;
  (e: "open-sync-preview"): void;
  (e: "start-edit"): void;
  (e: "toggle-immersive"): void;
  (e: "copy-path", filePath: string): void;
  (e: "reveal-rule"): void;
}>();

const historyWrapRef = ref<HTMLElement | null>(null);

defineExpose({
  containsHistoryTarget: (node: Node | null) => Boolean(node && historyWrapRef.value?.contains(node))
});
</script>

<style scoped>
.detail-header {
  flex-wrap: wrap;
  row-gap: 8px;
}

.detail-header-left {
  flex: 1 1 220px;
  min-width: 200px;
}

.detail-title {
  flex-wrap: nowrap;
  min-width: 0;
}

.detail-title > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-header-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.history-anchor {
  position: relative;
  display: inline-flex;
}

.btn.is-history-open {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

.history-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  width: 344px;
  max-width: min(360px, calc(100vw - 32px));
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-canvas);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.12);
  padding: 4px;
}

.history-popover::-webkit-scrollbar {
  width: 4px;
}

.history-popover::-webkit-scrollbar-track {
  background: transparent;
}

.history-popover::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.history-popover:hover::-webkit-scrollbar-thumb {
  background: rgba(18, 23, 33, 0.22);
}

.history-popover::-webkit-scrollbar-thumb:hover {
  background: rgba(18, 23, 33, 0.36);
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 9px;
  border-radius: 7px;
  transition: background 0.12s ease;
}

.history-item:hover {
  background: var(--bg-subtle);
}

.history-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.history-item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}

.history-time {
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-1);
  white-space: nowrap;
}

.history-reason {
  font-size: 10.5px;
  line-height: 1.2;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-2);
  white-space: nowrap;
}

.history-reason.is-sync {
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #1d4ed8;
}

.history-reason.is-restore {
  background: var(--warn-bg);
  border-color: var(--warn-border);
  color: var(--warn-text);
}

.history-size {
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
}

.history-snippet {
  font-size: 11.5px;
  color: var(--text-2);
  font-family: Consolas, "Cascadia Code", ui-monospace, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-restore-btn {
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: var(--bg-canvas);
  color: var(--text-1);
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  flex: none;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.history-restore-btn:hover:not(:disabled) {
  background: var(--btn-ink);
  border-color: var(--btn-ink);
  color: #ffffff;
}

.history-restore-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.history-item-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: none;
}
</style>
