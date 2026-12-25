<template>
  <div
    ref="rootRef"
    class="split-pane"
    :class="{ 'has-detail': Boolean(activeMeta), 'is-immersive': immersive }"
  >
    <AgentRulesListPane
      ref="listPaneRef"
      :scope-mode="scopeMode"
      :selected-repo="selectedRepo"
      :selected-repo-path="selectedRepoPath"
      :repo-popover-open="repoPopoverOpen"
      :repo-filter-query="repoFilterQuery"
      :filtered-local-repos="filteredLocalRepos"
      :query="query"
      :scanning="scanning"
      :filter-mode="filterMode"
      :list-loading="listLoading"
      :project-list-loading="projectListLoading"
      :total-entries-count="sortedEntries.length"
      :installed-count="installedCount"
      :configured-count="configuredCount"
      :synced-count="syncedCount"
      :filtered-entries="filteredEntries"
      :selected-id="selectedId"
      :total-project-entries-count="projectEntries.length"
      :filtered-project-entries="filteredProjectEntries"
      :selected-project-file-key="selectedProjectFileKey"
      @switch-scope="switchScope"
      @toggle-repo-popover="toggleRepoPopover"
      @update:repo-filter-query="repoFilterQuery = $event"
      @select-repo="selectRepo"
      @pick-other-repo="pickOtherRepoFolder"
      @update:query="query = $event"
      @update:is-composing="isComposing = $event"
      @refresh-scope="refreshCurrentScope"
      @update:filter-mode="filterMode = $event"
      @select-agent="selectAgent($event, { record: true })"
      @select-project-file="selectProjectFile($event, true)"
    />

    <PaneResizer
      storage-key="myvibe:pane-width:agents"
      :default-width="332"
      :min-width="250"
      :max-width="600"
    />

    <section class="detail-pane">
      <template v-if="activeMeta">
        <AgentRuleDetailHeader
          ref="detailHeaderRef"
          :active-meta="activeMeta"
          :is-electron="isElectron"
          :editing="editing"
          :saving="saving"
          :view-mode="viewMode"
          :has-content="Boolean(content.trim())"
          :backups="backups"
          :history-popover-open="historyPopoverOpen"
          :restoring-backup-id="restoringBackupId"
          :diff-loading="diffLoading"
          :sync-preview-active="diffOverlay?.mode === 'sync'"
          :toggling-sync="togglingSync"
          :copied-content="copiedContent"
          :copied-path="copiedPath"
          :immersive="immersive"
          :content-line-count="contentLineCount"
          @clear-selection="clearSelection"
          @cancel-edit="cancelEdit"
          @save-rule="saveRule"
          @update:view-mode="viewMode = $event"
          @update:history-popover-open="historyPopoverOpen = $event"
          @open-backup-diff="openBackupDiff"
          @restore-backup="restoreBackup"
          @copy-content="copyRuleContent"
          @toggle-sync="toggleSync()"
          @open-sync-preview="openSyncPreview"
          @start-edit="startEdit"
          @toggle-immersive="immersive = !immersive"
          @copy-path="copyPath"
          @reveal-rule="revealCurrentRule"
        />

        <AgentRuleStage
          ref="stageRef"
          :scope-mode="scopeMode"
          :active-meta="activeMeta"
          :diff-overlay="diffOverlay"
          :diff-applying="diffApplying"
          :editing="editing"
          :edit-buffer="editBuffer"
          :detail-loading="detailLoading"
          :immersive="immersive"
          :toggling-sync="togglingSync"
          :content="content"
          :view-mode="viewMode"
          :rendered-html="renderedHtml"
          @close-diff="diffOverlay = null"
          @confirm-diff="confirmDiffOverlay"
          @update:edit-buffer="editBuffer = $event"
          @copy-l0-cursor="copyL0ForCursor"
          @start-edit="startEdit"
          @toggle-sync="toggleSync()"
        />
      </template>

      <template v-else-if="scopeMode === 'global' ? listLoading : projectListLoading">
        <div class="detail-header" aria-hidden="true">
          <div class="detail-header-left">
            <div class="mv-sk mv-sk-icon-lg" />
            <div class="detail-header-main">
              <div class="mv-sk mv-sk-title" style="width: 160px; height: 16px" />
              <div class="mv-sk mv-sk-path" style="width: 280px; margin-top: 6px" />
            </div>
          </div>
          <div class="detail-header-actions">
            <div class="mv-sk mv-sk-pill" style="width: 76px; height: 30px; border-radius: 8px" />
            <div class="mv-sk mv-sk-pill" style="width: 68px; height: 30px; border-radius: 8px" />
          </div>
        </div>
        <div class="agent-path-bar" aria-hidden="true">
          <div class="mv-sk mv-sk-path" style="width: 340px; margin-top: 0" />
        </div>
        <div class="detail-scroll" aria-hidden="true">
          <div class="agent-prose-wrap agent-doc-skeleton">
            <div class="mv-sk mv-sk-line" style="width: 34%; height: 22px; margin-bottom: 18px" />
            <div class="mv-sk mv-sk-line" style="width: 90%" />
            <div class="mv-sk mv-sk-line" style="width: 84%" />
            <div class="mv-sk mv-sk-line" style="width: 68%" />
            <div class="mv-sk mv-sk-line" style="width: 82%; margin-top: 16px" />
            <div class="mv-sk mv-sk-line" style="width: 52%" />
          </div>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon-well">
          <LineIcon :name="scopeMode === 'global' ? 'terminal' : 'folder'" :size="22" />
        </div>
        <div>
          {{
            scopeMode === 'global'
              ? '从左侧选择一款 AI 客户端查看或编辑全局规则'
              : selectedRepoPath
                ? '从左侧选择项目规则文件查看或编辑'
                : '从左侧选择本地项目以管理项目规则'
          }}
        </div>
      </div>
    </section>

    <!-- 浏览器模式下的本地项目路径输入弹窗 -->
    <div v-if="webRepoModalOpen" class="modal-mask" @click.self="webRepoModalOpen = false">
      <div class="modal-card web-repo-modal">
        <div class="web-repo-modal-title">选择本地项目目录</div>
        <input
          ref="webRepoInputRef"
          v-model="webRepoPathDraft"
          class="input"
          placeholder="输入项目绝对路径（如 D:\my-project）"
          @keydown.enter.prevent="submitWebRepoPath"
          @keydown.esc.prevent="webRepoModalOpen = false"
        />
        <div class="web-repo-modal-actions">
          <button type="button" class="btn btn-sm" @click="webRepoModalOpen = false">取消</button>
          <button type="button" class="btn btn-sm btn-primary" @click="submitWebRepoPath">确定</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 本机 AI 客户端与项目级规则一级工作台（容器壳）：
 * - 组合左侧列表栏、详情顶栏/快照与主舞台，保持外部 props / emits 契约稳定
 */
import type { ProjectRuleFileKey } from "@myvibe/core";
import { ref, watch } from "vue";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import AgentRuleDetailHeader from "./agents/AgentRuleDetailHeader.vue";
import AgentRuleStage from "./agents/AgentRuleStage.vue";
import AgentRulesListPane from "./agents/AgentRulesListPane.vue";
import { useAgentRulesController } from "./agents/useAgentRulesController.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

const props = defineProps<{
  focusAgentId?: string | null;
  focusSeq?: number;
  focusProjectJump?: { repoPath: string; fileKey: ProjectRuleFileKey; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "catalog-updated", installedCount: number): void;
}>();

const listPaneRef = ref<InstanceType<typeof AgentRulesListPane> | null>(null);
const detailHeaderRef = ref<InstanceType<typeof AgentRuleDetailHeader> | null>(null);
const stageRef = ref<InstanceType<typeof AgentRuleStage> | null>(null);

const {
  isElectron,
  scopeMode,
  selectedId,
  content,
  editBuffer,
  listLoading,
  detailLoading,
  editing,
  viewMode,
  filterMode,
  query,
  isComposing,
  immersive,
  scanning,
  saving,
  togglingSync,
  copiedPath,
  copiedContent,
  selectedRepoPath,
  selectedRepo,
  projectEntries,
  selectedProjectFileKey,
  projectListLoading,
  repoPopoverOpen,
  repoFilterQuery,
  filteredLocalRepos,
  webRepoModalOpen,
  webRepoPathDraft,
  webRepoInputRef,
  backups,
  historyPopoverOpen,
  restoringBackupId,
  diffOverlay,
  diffLoading,
  diffApplying,
  sortedEntries,
  installedCount,
  configuredCount,
  syncedCount,
  filteredEntries,
  filteredProjectEntries,
  activeMeta,
  contentLineCount,
  renderedHtml,
  clearSelection,
  switchScope,
  refreshCurrentScope,
  toggleRepoPopover,
  selectRepo,
  pickOtherRepoFolder,
  submitWebRepoPath,
  selectAgent,
  selectProjectFile,
  startEdit,
  cancelEdit,
  saveRule,
  toggleSync,
  restoreBackup,
  openBackupDiff,
  openSyncPreview,
  confirmDiffOverlay,
  copyPath,
  copyRuleContent,
  revealCurrentRule,
  copyL0ForCursor
} = useAgentRulesController(props, {
  notify: (msg, isError) => emit("notify", msg, isError),
  refreshStatus: () => emit("refresh-status"),
  catalogUpdated: (count) => emit("catalog-updated", count),
  focusEditor: () => stageRef.value?.focusEditor(),
  focusRepoFilter: () => listPaneRef.value?.focusRepoFilter(),
  containsRepoWrap: (node) => listPaneRef.value?.containsRepoPopoverTarget(node) ?? false,
  containsHistoryWrap: (node) => detailHeaderRef.value?.containsHistoryTarget(node) ?? false
});

const rootRef = ref<HTMLElement | null>(null);
const listScrollRef = ref<HTMLElement | null>(null);
const detailScrollRef = ref<HTMLElement | null>(null);

useScrollAnchor("agents:list", listScrollRef);
useScrollAnchor(() => `agents:detail:${selectedId.value}`, detailScrollRef);

function syncAgentScrollEls(): void {
  const root = rootRef.value;
  const listEl = root?.querySelector<HTMLElement>(".list-scroll") ?? null;
  if (listScrollRef.value !== listEl) listScrollRef.value = listEl;
  const detailEl = activeMeta.value
    ? root?.querySelector<HTMLElement>(".detail-pane .detail-scroll") ?? null
    : null;
  if (detailScrollRef.value !== detailEl) detailScrollRef.value = detailEl;
}

watch(
  [
    rootRef, activeMeta, selectedId, scopeMode, selectedProjectFileKey,
    viewMode, editing, detailLoading, diffOverlay
  ],
  syncAgentScrollEls,
  { flush: "post" }
);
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

.detail-header-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.web-repo-modal {
  width: min(440px, 92vw);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.web-repo-modal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
}

.web-repo-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
