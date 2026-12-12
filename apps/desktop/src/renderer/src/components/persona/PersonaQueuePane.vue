<template>
  <!-- 左栏：待确认习惯 / 待提炼对话 / 不学习的目录 -->
  <section class="persona-pane">
    <div class="persona-pane-head">
      <div class="seg-group persona-seg-group" role="tablist" aria-label="画像待处理队列">
        <button
          type="button"
          class="seg-btn"
          :class="{ active: leftTab === 'candidates' }"
          data-tip="出现 1 次的新习惯，点采纳即长期生效"
          @click="emit('update:leftTab', 'candidates')"
        >
          待确认 ({{ overview?.candidates.length || 0 }})
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ active: leftTab === 'inbox' }"
          data-tip="攒满自动提炼，也可点右上角立即提炼"
          @click="emit('update:leftTab', 'inbox')"
        >
          待提炼 ({{ overview?.totalPendingCount || 0 }})
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ active: leftTab === 'excluded' }"
          data-tip="不参与画像学习的忽略目录"
          @click="emit('update:leftTab', 'excluded')"
        >
          忽略 ({{ overview?.config.excludedWorkspaces.length || 0 }})
        </button>
      </div>
      <div v-if="leftTab === 'candidates'" class="persona-head-actions">
        <button
          type="button"
          class="btn btn-sm persona-head-btn"
          data-tip="直接编辑 OBSERVATIONS.md 原始文件"
          @click="emit('update:obsRawEdit', !obsRawEdit)"
        >
          <LineIcon name="edit" :size="12" />
          <span>{{ obsRawEdit ? "卡片视图" : "编辑源码" }}</span>
        </button>
      </div>
      <div v-else-if="leftTab === 'inbox'" class="persona-head-actions">
        <button
          type="button"
          class="btn btn-sm persona-head-btn"
          :disabled="syncingSessions"
          data-tip="增量采集多 Agent 本地对话"
          @click="emit('sync-sessions')"
        >
          <LineIcon name="refresh" :size="13" :class="{ 'is-spinning': syncingSessions }" />
          <span>同步会话</span>
        </button>
        <button
          v-if="(overview?.totalPendingCount || 0) > 0"
          type="button"
          class="btn btn-sm persona-head-btn"
          @click="emit('clear-inbox')"
        >
          清空队列
        </button>
      </div>
    </div>

    <div class="persona-pane-body">
      <!-- Tab 1: 待确认习惯 -->
      <template v-if="leftTab === 'candidates'">
        <div v-if="obsRawEdit" class="persona-raw-wrap">
          <textarea
            :value="obsMarkdownDraft"
            class="textarea persona-raw-textarea"
            @input="emit('update:obsMarkdownDraft', ($event.target as HTMLTextAreaElement).value)"
          />
          <div class="persona-raw-footer">
            <span class="meta-line" style="margin-top: 0">直接修改 OBSERVATIONS.md 并保存</span>
            <button type="button" class="btn btn-primary btn-sm" :disabled="savingMd" @click="emit('save-obs')">
              保存 OBSERVATIONS.md
            </button>
          </div>
        </div>
        <div v-else-if="overview?.candidates.length" class="persona-card-list">
          <div
            v-for="c in overview.candidates"
            :id="`persona-item-${c.id}`"
            :key="c.id"
            class="persona-item-card"
            :class="{ 'is-highlighted': highlightedItemId === c.id }"
          >
            <div class="persona-item-top">
              <div class="persona-rule-tags">
                <span class="tag-pill">{{ formatDimension(c.dimension) }}</span>
                <span class="badge">{{ c.scope || "global" }}</span>
              </div>
              <div class="persona-rule-card-actions">
                <span class="persona-hit-count">命中 {{ c.hits }} 次</span>
              </div>
            </div>
            <div class="persona-item-rule">{{ c.rule }}</div>
            <div v-if="c.evidence" class="meta-line" style="margin-top: 4px">依据：{{ c.evidence }}</div>
            <div class="persona-item-actions">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-tip="正式写入右侧长期画像"
                @click="emit('promote', c.id)"
              >
                采纳
              </button>
              <button type="button" class="btn btn-sm" data-tip="丢弃这条候选习惯" @click="emit('remove-candidate', c.id)">
                忽略
              </button>
            </div>
          </div>
        </div>
        <div v-else class="empty-state" style="min-height: 240px">
          <div class="meta-line">暂无待确认习惯。</div>
        </div>
      </template>

      <!-- Tab 2: 待提炼队列（持续对话问答流 + 独立行为切片） -->
      <template v-else-if="leftTab === 'inbox'">
        <div v-if="(overview?.totalPendingCount || 0) > 0" class="persona-card-list">
          <div v-for="turn in overview?.dialogueTurns || []" :key="turn.turnId" class="persona-item-card">
            <div class="persona-item-top">
              <div class="persona-rule-tags">
                <span class="tag-pill">对话问答流</span>
                <span v-if="turn.workspaceLabel" class="badge">{{ turn.workspaceLabel }}</span>
                <span v-if="turn.sourceAgent" class="badge persona-agent-badge">
                  {{ formatSourceAgent(turn.sourceAgent) }}
                </span>
                <button
                  v-if="turn.attachments && turn.attachments.length > 0"
                  type="button"
                  class="badge badge-clickable"
                  title="点击查看截图附件"
                  @click="emit('preview-attachments', turn.attachments, 0)"
                >
                  <LineIcon name="file-image" :size="11" />
                  <span>查看截图 ({{ turn.attachments.length }})</span>
                </button>
                <span v-else-if="turn.hasAttachment" class="badge" title="旧记录未保存原图副本">含截图/附件</span>
              </div>
              <div class="persona-rule-card-actions">
                <button
                  type="button"
                  class="btn btn-sm btn-icon-only persona-card-icon-btn"
                  data-tip="移除该轮对话"
                  @click="emit('remove-turn', turn.turnId)"
                >
                  <LineIcon name="trash" :size="12" />
                </button>
              </div>
            </div>
            <div class="persona-item-rule">{{ turn.userQuery }}</div>
            <div v-if="turn.attachments && turn.attachments.length > 0" class="persona-turn-thumbs">
              <button
                v-for="(att, idx) in turn.attachments.slice(0, 4)"
                :key="att"
                type="button"
                class="persona-thumb-btn"
                title="点击放大查看截图"
                @click="emit('preview-attachments', turn.attachments, idx)"
              >
                <img :src="getAttachmentUrl(att)" alt="对话截图附件" loading="lazy" />
              </button>
              <button
                v-if="turn.attachments.length > 4"
                type="button"
                class="persona-thumb-more"
                title="查看其余截图"
                @click="emit('preview-attachments', turn.attachments, 4)"
              >
                +{{ turn.attachments.length - 4 }}
              </button>
            </div>
            <div v-if="turn.assistantSummary" class="meta-line" style="margin-top: 4px">
              AI 背景：{{ turn.assistantSummary }}
            </div>
          </div>

          <div v-for="item in overview?.inboxItems || []" :key="item.id" class="persona-item-card">
            <div class="persona-item-top">
              <div class="persona-rule-tags">
                <span class="tag-pill">{{ formatSignalType(item.signalType) }}</span>
                <span class="badge">{{ formatDimension(item.dimension) }}</span>
                <span v-if="item.workspaceLabel" class="meta-line" style="margin-top: 0">{{ item.workspaceLabel }}</span>
              </div>
              <div class="persona-rule-card-actions">
                <button
                  type="button"
                  class="btn btn-sm btn-icon-only persona-card-icon-btn"
                  data-tip="移除该切片"
                  @click="emit('remove-inbox-item', item.id)"
                >
                  <LineIcon name="trash" :size="12" />
                </button>
              </div>
            </div>
            <div class="persona-item-rule">{{ item.scene }}</div>
            <div v-if="item.userQuote" class="meta-line" style="margin-top: 4px">摘录：{{ item.userQuote }}</div>
            <div v-if="item.contextSummary" class="meta-line" style="margin-top: 2px">
              背景：{{ item.contextSummary }}
            </div>
          </div>
        </div>
        <div v-else class="empty-state" style="min-height: 240px">
          <div class="meta-line">待提炼对话为空（攒满 {{ overview?.config.autoReflectThreshold || 4 }} 条后自动提炼）。</div>
          <div v-if="activeTrace && activeTrace.status === 'succeeded'" class="persona-inbox-receipt">
            <div class="meta-line" style="margin-top: 0">
              最近已于 {{ formatTraceTime(activeTrace.completedAt || activeTrace.startedAt) }} 自动提炼
              {{ activeTrace.inputItemCount }} 条对话（采纳 {{ activeTrace.summary?.promotedCount || 0 }} · 待确认
              {{ activeTrace.summary?.observedCount || 0 }} · 滤噪 {{ activeTrace.summary?.ignoredCount || 0 }}）
            </div>
            <button type="button" class="btn btn-sm" @click="emit('open-latest-trace')">查看最近提炼</button>
          </div>
        </div>
      </template>

      <!-- Tab 3: 忽略项目列表 -->
      <template v-else>
        <div class="persona-exclude-add">
          <input
            v-model="excludePathDraft"
            class="input"
            placeholder="输入不参与画像学习的项目根目录..."
            @keydown.enter="submitExcludePath"
          />
          <button v-if="isElectron" type="button" class="btn btn-sm" @click="emit('pick-excluded-dir')">选择目录</button>
          <button type="button" class="btn btn-primary btn-sm" @click="submitExcludePath">添加</button>
        </div>
        <div v-if="unexcludedGitRepos.length > 0" class="persona-exclude-quick">
          <span class="meta-line" style="margin-top: 0">可一键忽略本机项目：</span>
          <button
            v-for="repo in unexcludedGitRepos"
            :key="repo.path"
            type="button"
            class="chip"
            :data-tip="repo.path"
            @click="emit('quick-exclude', repo.path)"
          >
            + {{ repo.name }}
          </button>
        </div>
        <div v-if="overview?.config.excludedWorkspaces.length" class="persona-card-list">
          <div v-for="dir in overview.config.excludedWorkspaces" :key="dir" class="persona-exclude-row">
            <span class="persona-exclude-path" :title="dir">{{ dir }}</span>
            <button type="button" class="btn btn-sm" @click="emit('remove-excluded', dir)">取消忽略</button>
          </div>
        </div>
        <div v-else class="empty-state" style="min-height: 180px">
          <div class="meta-line">暂无忽略目录。</div>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 画像左栏：待确认习惯 / 待提炼对话队列 / 忽略目录三个 Tab。
 * 状态（Tab、原文草稿）由壳层持有，通过 `update:*` 回写；所有写操作以 emit 交还壳层执行 IPC。
 */
import type { DiscoveredGitRepo, PersonaOverview, PersonaReflectionTrace } from "@myvibe/core";
import { ref } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import { formatDimension, formatSignalType, formatSourceAgent, formatTraceTime } from "./personaFormatters.js";

defineProps<{
  overview: PersonaOverview | null;
  leftTab: "candidates" | "inbox" | "excluded";
  obsRawEdit: boolean;
  obsMarkdownDraft: string;
  savingMd: boolean;
  syncingSessions: boolean;
  highlightedItemId: string;
  activeTrace: PersonaReflectionTrace | null;
  isElectron: boolean;
  unexcludedGitRepos: DiscoveredGitRepo[];
}>();

const emit = defineEmits<{
  (e: "update:leftTab", tab: "candidates" | "inbox" | "excluded"): void;
  (e: "update:obsRawEdit", v: boolean): void;
  (e: "update:obsMarkdownDraft", v: string): void;
  (e: "save-obs"): void;
  (e: "sync-sessions"): void;
  (e: "clear-inbox"): void;
  (e: "promote", id: string): void;
  (e: "remove-candidate", id: string): void;
  (e: "remove-turn", turnId: string): void;
  (e: "remove-inbox-item", id: string): void;
  (e: "preview-attachments", names: string[], startIndex: number): void;
  (e: "open-latest-trace"): void;
  (e: "add-excluded", dirPath: string): void;
  (e: "pick-excluded-dir"): void;
  (e: "remove-excluded", dirPath: string): void;
  (e: "quick-exclude", dirPath: string): void;
}>();

const excludePathDraft = ref("");

function getAttachmentUrl(fileName: string): string {
  return window.myvibe.getPersonaAttachmentUrl(fileName);
}

function submitExcludePath() {
  const p = excludePathDraft.value.trim();
  if (!p) return;
  excludePathDraft.value = "";
  emit("add-excluded", p);
}
</script>

<style scoped src="./personaPaneShared.css"></style>
<style scoped>
.persona-inbox-receipt {
  margin-top: 10px;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 360px;
  text-align: center;
}

.persona-agent-badge {
  background: var(--bg-canvas);
  border-color: var(--border-strong);
  color: var(--text-1);
  font-weight: 600;
}
</style>
