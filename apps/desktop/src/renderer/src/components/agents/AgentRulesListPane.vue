<template>
  <aside class="list-pane">
    <div class="list-toolbar">
      <div class="scope-switch" role="tablist" aria-label="规则范围">
        <button
          type="button"
          role="tab"
          class="scope-tab"
          :class="{ 'is-active': scopeMode === 'global' }"
          :aria-selected="scopeMode === 'global'"
          data-tip="管理各 AI 客户端全局规则"
          @click="emit('switch-scope', 'global')"
        >
          全局规则
        </button>
        <button
          type="button"
          role="tab"
          class="scope-tab"
          :class="{ 'is-active': scopeMode === 'project' }"
          :aria-selected="scopeMode === 'project'"
          data-tip="管理本地 Git 项目规则文件"
          @click="emit('switch-scope', 'project')"
        >
          项目规则
        </button>
      </div>

      <div v-if="scopeMode === 'project'" ref="repoPopoverWrapRef" class="project-selector-anchor">
        <button
          type="button"
          class="project-selector-btn"
          :class="{ 'is-open': repoPopoverOpen }"
          data-tip="切换本地 Git 项目仓库"
          @click="emit('toggle-repo-popover')"
        >
          <LineIcon name="folder" :size="14" class="project-selector-icon" />
          <div class="project-selector-text">
            <span class="project-selector-name">{{ selectedRepo?.name || '选择本地项目' }}</span>
            <span class="project-selector-path">
              {{ selectedRepo ? formatCompactPath(selectedRepo.path) : '点击选择本地仓库' }}
            </span>
          </div>
          <LineIcon name="chevron-down" :size="13" class="project-selector-chevron" />
        </button>

        <div v-if="repoPopoverOpen" class="project-repo-popover">
          <div class="project-repo-scroll">
            <div class="project-repo-sticky">
              <input
                ref="repoFilterInputRef"
                :value="repoFilterQuery"
                class="project-repo-filter"
                placeholder="筛选本地仓库…"
                @input="emit('update:repoFilterQuery', ($event.target as HTMLInputElement).value)"
                @keydown.stop
              />
            </div>
            <template v-if="filteredLocalRepos.length > 0">
              <button
                v-for="repo in filteredLocalRepos"
                :key="repo.path"
                type="button"
                class="project-repo-item"
                :class="{ 'is-selected': repo.path === selectedRepoPath }"
                @click="emit('select-repo', repo.path)"
              >
                <LineIcon name="folder" :size="13" />
                <span class="project-repo-item-name" :title="repo.name">{{ repo.name }}</span>
                <span class="project-repo-item-path" :title="repo.path">
                  {{ formatCompactPath(repo.path) }}
                </span>
              </button>
            </template>
            <div v-else class="project-repo-empty">
              {{ repoFilterQuery.trim() ? '无匹配仓库' : '未发现本地 Git 仓库' }}
            </div>
          </div>
          <div class="project-repo-foot">
            <button type="button" class="project-repo-other" @click="emit('pick-other-repo')">
              <LineIcon name="folder-open" :size="13" />
              <span>选择其他文件夹…</span>
            </button>
          </div>
        </div>
      </div>

      <div class="search-row">
        <div class="search-box">
          <span class="search-icon"><LineIcon name="search" :size="14" /></span>
          <input
            :value="query"
            class="input"
            :placeholder="scopeMode === 'global' ? '搜索客户端、文件名或路径...' : '搜索规则文件名或适用客户端...'"
            @compositionstart="emit('update:isComposing', true)"
            @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
            @input="emit('update:query', ($event.target as HTMLInputElement).value)"
          />
        </div>
        <button
          type="button"
          class="btn btn-icon-only"
          :disabled="scanning"
          :data-tip="scopeMode === 'global' ? '重新扫描本机安装的客户端' : '刷新项目与规则文件状态'"
          @click="emit('refresh-scope')"
        >
          <LineIcon name="refresh" :size="15" :class="{ 'is-spinning': scanning }" />
        </button>
      </div>

      <div v-if="scopeMode === 'global'" class="chips">
        <button
          type="button"
          class="chip"
          :class="{ active: filterMode === 'installed' }"
          data-tip="仅显示本机已安装或已有规则文件的客户端"
          @click="emit('update:filterMode', 'installed')"
        >
          已安装{{ listLoading && totalEntriesCount === 0 ? '' : ` (${installedCount})` }}
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: filterMode === 'configured' }"
          data-tip="仅显示已有实际规则内容的客户端"
          @click="emit('update:filterMode', 'configured')"
        >
          已有规则{{ listLoading && totalEntriesCount === 0 ? '' : ` (${configuredCount})` }}
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: filterMode === 'synced' }"
          data-tip="仅显示已开启常驻画像热同步的客户端"
          @click="emit('update:filterMode', 'synced')"
        >
          已同步{{ listLoading && totalEntriesCount === 0 ? '' : ` (${syncedCount})` }}
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: filterMode === 'all' }"
          data-tip="查看全部内置与自动发现客户端"
          @click="emit('update:filterMode', 'all')"
        >
          全部{{ listLoading && totalEntriesCount === 0 ? '' : ` (${totalEntriesCount})` }}
        </button>
      </div>
    </div>

    <div class="list-scroll">
      <template v-if="scopeMode === 'global'">
        <template v-if="listLoading && totalEntriesCount === 0">
          <div
            v-for="n in 7"
            :key="`sk-${n}`"
            class="item-card agent-list-card agent-skeleton-card"
            aria-hidden="true"
          >
            <div class="agent-card-row">
              <div class="mv-sk mv-sk-icon" />
              <div class="agent-card-body">
                <div class="agent-card-top">
                  <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '48%' : '62%' }" />
                  <div class="mv-sk mv-sk-pill" />
                </div>
                <div class="mv-sk mv-sk-path" :style="{ width: n % 3 === 0 ? '82%' : '70%' }" />
              </div>
            </div>
          </div>
        </template>
        <div v-else-if="filteredEntries.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="terminal" :size="22" /></div>
          <div>{{ query.trim() ? '暂无匹配的客户端或规则路径' : '当前筛选下暂无客户端' }}</div>
        </div>
        <div
          v-else
          v-for="entry in filteredEntries"
          :id="`agent-card-${entry.id}`"
          :key="entry.id"
          role="button"
          tabindex="0"
          class="item-card agent-list-card"
          :class="{ selected: selectedId === entry.id }"
          @click="emit('select-agent', entry.id)"
          @keydown.enter.prevent="emit('select-agent', entry.id)"
        >
          <div class="agent-card-row">
            <div class="agent-icon-frame">
              <img :src="resolveAgentIcon(entry)" :alt="entry.name" class="agent-icon-img" />
            </div>
            <div class="agent-card-body">
              <div class="agent-card-top">
                <span class="agent-card-name" :title="entry.name">{{ entry.name }}</span>
                <span class="badge persona-agent-status" :class="agentStatusClass(entry)">
                  {{ agentStatusLabel(entry) }}
                </span>
              </div>
              <div class="agent-card-path" :title="entry.filePath">
                {{ formatCompactPath(entry.filePath) }}
              </div>
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <template v-if="projectListLoading && totalProjectEntriesCount === 0">
          <div
            v-for="n in 4"
            :key="`psk-${n}`"
            class="item-card agent-list-card agent-skeleton-card"
            aria-hidden="true"
          >
            <div class="agent-card-row">
              <div class="mv-sk mv-sk-icon" />
              <div class="agent-card-body">
                <div class="agent-card-top">
                  <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '44%' : '56%' }" />
                  <div class="mv-sk mv-sk-pill" />
                </div>
                <div class="mv-sk mv-sk-path" style="width: 78%" />
              </div>
            </div>
          </div>
        </template>
        <div v-else-if="!selectedRepoPath" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="folder" :size="22" /></div>
          <div>请先选择本地项目</div>
        </div>
        <div v-else-if="filteredProjectEntries.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
          <div>暂无匹配的项目规则文件</div>
        </div>
        <div
          v-else
          v-for="entry in filteredProjectEntries"
          :id="`project-card-${entry.fileKey}`"
          :key="entry.fileKey"
          role="button"
          tabindex="0"
          class="item-card agent-list-card"
          :class="{ selected: selectedProjectFileKey === entry.fileKey }"
          @click="emit('select-project-file', entry.fileKey)"
          @keydown.enter.prevent="emit('select-project-file', entry.fileKey)"
        >
          <div class="agent-card-row">
            <div class="agent-icon-frame">
              <img :src="resolveProjectRuleIcon(entry.fileKey)" :alt="entry.fileKey" class="agent-icon-img" />
            </div>
            <div class="agent-card-body">
              <div class="agent-card-top">
                <span class="agent-card-name" :title="entry.fileKey">{{ entry.fileKey }}</span>
                <span class="badge persona-agent-status" :class="projectStatusClass(entry)">
                  {{ projectStatusLabel(entry) }}
                </span>
              </div>
              <div class="project-card-hint">{{ entry.clientHint }}</div>
              <div class="agent-card-path" :title="entry.filePath">
                {{ formatCompactPath(entry.filePath) }}
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
/** Agent 规则左侧列表栏：承载「全局/项目」范围切换、仓库选择器、过滤芯片与列表卡片 */
import type {
  AgentGlobalRuleEntry,
  DiscoveredGitRepo,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey
} from "@myvibe/core";
import { ref } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import {
  agentStatusClass,
  agentStatusLabel,
  formatCompactPath,
  projectStatusClass,
  projectStatusLabel,
  resolveAgentIcon,
  resolveProjectRuleIcon,
  type AgentFilterMode,
  type ScopeMode
} from "./agentRuleHelpers.js";

defineProps<{
  scopeMode: ScopeMode;
  selectedRepo: DiscoveredGitRepo | null;
  selectedRepoPath: string;
  repoPopoverOpen: boolean;
  repoFilterQuery: string;
  filteredLocalRepos: DiscoveredGitRepo[];
  query: string;
  scanning: boolean;
  filterMode: AgentFilterMode;
  listLoading: boolean;
  projectListLoading: boolean;
  totalEntriesCount: number;
  installedCount: number;
  configuredCount: number;
  syncedCount: number;
  filteredEntries: AgentGlobalRuleEntry[];
  selectedId: string;
  totalProjectEntriesCount: number;
  filteredProjectEntries: ProjectAgentRuleEntry[];
  selectedProjectFileKey: ProjectRuleFileKey | "";
}>();

const emit = defineEmits<{
  (e: "switch-scope", mode: ScopeMode): void;
  (e: "toggle-repo-popover"): void;
  (e: "update:repoFilterQuery", val: string): void;
  (e: "select-repo", repoPath: string): void;
  (e: "pick-other-repo"): void;
  (e: "update:query", val: string): void;
  (e: "update:isComposing", val: boolean): void;
  (e: "refresh-scope"): void;
  (e: "update:filterMode", mode: AgentFilterMode): void;
  (e: "select-agent", agentId: string): void;
  (e: "select-project-file", fileKey: ProjectRuleFileKey): void;
}>();

const repoPopoverWrapRef = ref<HTMLElement | null>(null);
const repoFilterInputRef = ref<HTMLInputElement | null>(null);

function onCompositionEnd(val: string) {
  emit("update:isComposing", false);
  emit("update:query", val);
}

defineExpose({
  containsRepoPopoverTarget: (node: Node | null) =>
    Boolean(node && repoPopoverWrapRef.value?.contains(node)),
  focusRepoFilter: () => repoFilterInputRef.value?.focus()
});
</script>

<style scoped>
.scope-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}

.scope-tab {
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.scope-tab:hover:not(.is-active) {
  color: var(--text-1);
  background: rgba(255, 255, 255, 0.55);
}

.scope-tab.is-active {
  background: var(--bg-canvas);
  color: var(--text-1);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.project-selector-anchor {
  position: relative;
}

.project-selector-btn {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-canvas);
  color: var(--text-1);
  font-family: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  transition: border-color 0.12s ease, background 0.12s ease;
}

.project-selector-btn:hover,
.project-selector-btn.is-open {
  border-color: var(--border-strong);
  background: var(--bg-subtle);
}

.project-selector-icon {
  color: var(--text-2);
  flex: none;
}

.project-selector-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.project-selector-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.project-selector-path {
  font-size: 11px;
  font-family: Consolas, "Cascadia Code", ui-monospace, monospace;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.project-selector-chevron {
  color: var(--text-3);
  flex: none;
  transition: transform 0.14s ease;
}

.project-selector-btn.is-open .project-selector-chevron {
  transform: rotate(180deg);
}

.project-repo-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 60;
  max-height: 260px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-canvas);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.12);
  overflow: hidden;
}

.project-repo-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 4px 4px;
}

.project-repo-scroll::-webkit-scrollbar {
  width: 4px;
}

.project-repo-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.project-repo-scroll::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.project-repo-scroll:hover::-webkit-scrollbar-thumb {
  background: rgba(18, 23, 33, 0.22);
}

.project-repo-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(18, 23, 33, 0.36);
}

.project-repo-sticky {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg-canvas);
  padding: 6px 6px 4px;
}

.project-repo-filter {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: var(--bg-subtle);
  color: var(--text-1);
  font-size: 12px;
  font-family: inherit;
  outline: none;
}

.project-repo-filter::placeholder {
  color: var(--text-3);
}

.project-repo-item {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 8px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  color: var(--text-1);
  text-align: left;
  font-family: inherit;
  transition: background 0.12s ease;
}

.project-repo-item:hover,
.project-repo-item.is-selected {
  background: var(--bg-hover);
}

.project-repo-item-name {
  font-size: 12.5px;
  font-weight: 600;
  flex: none;
  max-width: 46%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-repo-item-path {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-family: Consolas, "Cascadia Code", ui-monospace, monospace;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-repo-empty {
  padding: 14px 10px;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
}

.project-repo-foot {
  flex: none;
  border-top: 1px solid var(--border);
  padding: 4px;
  background: var(--bg-canvas);
}

.project-repo-other {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 9px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 6px;
  text-align: left;
  font-size: 12px;
  font-family: inherit;
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.project-repo-other:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

.project-card-hint {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-2);
  line-height: 1.35;
  word-break: break-word;
}
</style>
