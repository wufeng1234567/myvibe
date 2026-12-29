<template>
  <div class="interview-workbench" :class="{ 'is-list-collapsed': listCollapsed }">
    <InterviewListPane
      v-if="!listCollapsed"
      :questions="filteredQuestions"
      :total-count="questions.length"
      :selected-id="selectedId"
      :loading="listLoading"
      :category="category"
      :difficulty="difficulty"
      :status="statusFilter"
      :selected-tags="selectedTags"
      :tag-options="tagOptions"
      :active-filter-count="activeFilterCount"
      :query="query"
      @select="selectQuestion"
      @delete-question="deleteCustomQuestion"
      @open-generate="generateModalOpen = true"
      @collapse="listCollapsed = true"
      @update:category="category = $event"
      @update:difficulty="difficulty = $event"
      @update:status="statusFilter = $event"
      @toggle-tag="toggleTag"
      @reset-filters="resetFilters"
      @update:query="query = $event"
    />

    <PaneResizer
      v-if="!listCollapsed"
      storage-key="myvibe:pane-width:interview-list"
      css-var="--interview-list-width"
      :default-width="280"
      :min-width="240"
      :max-width="360"
      :min-opposite-width="480"
    />

    <section class="interview-main-stage">
      <header class="interview-stage-header">
        <div class="interview-stage-title-row">
          <button
            v-if="listCollapsed"
            type="button"
            class="interview-collapse-btn"
            data-tip="展开题单"
            aria-label="展开题单"
            @click="listCollapsed = false"
          >
            <LineIcon name="chevron-right" :size="14" />
          </button>
          <h1 class="interview-stage-title">
            {{ detail?.question.title || "选择一道题开始模拟面试" }}
          </h1>
          <div v-if="detail" class="interview-stage-tags">
            <span class="interview-q-tag">{{ INTERVIEW_CATEGORY_LABELS[detail.question.category] }}</span>
            <span class="interview-q-tag" :class="`is-diff-${detail.question.difficulty}`">
              {{ INTERVIEW_DIFFICULTY_LABELS[detail.question.difficulty] }}
            </span>
          </div>
        </div>

        <div class="interview-stage-controls">
          <span
            class="interview-mode-pill"
            :class="`is-mode-${settings.strictness}`"
          >
            {{ strictnessShortLabel }}
          </span>

          <span class="interview-timer-pill" :class="{ 'is-tight': isTimerTight }">
            {{ formatTimerSeconds(elapsedSeconds) }}
          </span>

          <div ref="settingsMenuRef" class="interview-menu-wrap">
            <button
              type="button"
              class="btn btn-sm"
              :class="{ 'is-active-btn': openPopover === 'settings' }"
              :aria-expanded="openPopover === 'settings'"
              @click="togglePopover('settings')"
            >
              面试设置 ▾
            </button>
            <div v-if="openPopover === 'settings'" class="interview-popover interview-settings-popover">
              <div class="interview-pop-field">
                <span class="interview-pop-label">面试官模式</span>
                <div class="interview-toggle-group is-full" role="group" aria-label="面试官模式">
                  <button
                    type="button"
                    class="interview-toggle-btn"
                    :class="{ active: settings.strictness === 'guided' }"
                    data-tip="用大白话与类比逐步引导思路"
                    @click="setStrictness('guided')"
                  >
                    带练
                  </button>
                  <button
                    type="button"
                    class="interview-toggle-btn"
                    :class="{ active: settings.strictness === 'standard' }"
                    data-tip="简评思路后针对性追问"
                    @click="setStrictness('standard')"
                  >
                    标准
                  </button>
                  <button
                    type="button"
                    class="interview-toggle-btn"
                    :class="{ active: settings.strictness === 'pressure' }"
                    data-tip="反背诵直击盲区与边界"
                    @click="setStrictness('pressure')"
                  >
                    高压
                  </button>
                </div>
              </div>

              <div class="interview-pop-field">
                <label class="interview-pop-label" for="interview-model-select">模型</label>
                <select
                  id="interview-model-select"
                  :value="settings.defaultModel"
                  class="interview-pop-select"
                  :disabled="gatewayModels.length === 0"
                  @change="setDefaultModel(($event.target as HTMLSelectElement).value)"
                >
                  <option v-if="modelOptions.length === 0" value="" disabled>加载中...</option>
                  <option v-for="opt in modelOptions" :key="opt.id" :value="opt.id">
                    {{ opt.label }}
                  </option>
                </select>
              </div>

              <div v-if="availableReasoningLevels.length > 0" class="interview-pop-field">
                <label class="interview-pop-label" for="interview-effort-select">思考强度</label>
                <select
                  id="interview-effort-select"
                  :value="settings.reasoningEffort"
                  class="interview-pop-select"
                  @change="setReasoningEffort(($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="lv in availableReasoningLevels" :key="lv" :value="lv">
                    {{ formatReasoningLevelLabel(lv) }}
                  </option>
                </select>
              </div>
            </div>
          </div>

          <div class="interview-stage-actions">
            <button
              v-if="activeSession?.evaluation"
              type="button"
              class="btn btn-sm"
              @click="reportOpen = !reportOpen"
            >
              {{ reportOpen ? "收起报告" : "查看报告" }}
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="submitting || evaluating"
              @click="onStartFreshSession"
            >
              新开一轮
            </button>
            <button
              v-if="detail?.question.sourceType === 'ai_generated' && confirmHeaderDeleteId !== detail.question.id"
              type="button"
              class="btn btn-sm btn-icon-only interview-header-del"
              :disabled="submitting || evaluating"
              data-tip="删除当前自定义题目"
              aria-label="删除当前自定义题目"
              @click="confirmHeaderDeleteId = detail.question.id"
            >
              <LineIcon name="trash" :size="13" />
            </button>
            <div
              v-else-if="detail?.question.sourceType === 'ai_generated'"
              class="interview-header-confirm"
            >
              <button type="button" class="interview-mini-btn" @click="confirmHeaderDeleteId = null">取消</button>
              <button
                type="button"
                class="interview-mini-btn is-danger"
                @click="onConfirmHeaderDelete(detail.question.id)"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      </header>

      <div v-if="detail" class="interview-hint-bar">
        <div class="interview-hint-bar-row">
          <span class="interview-hint-meta">
            {{ roundSummaryText }}
          </span>
          <div class="interview-hint-bar-actions">
            <div
              v-if="(detail.sessions?.length ?? 0) > 1"
              ref="historyMenuRef"
              class="interview-menu-wrap"
            >
              <button
                type="button"
                class="btn btn-sm"
                :class="{ 'is-active-btn': openPopover === 'history' }"
                :aria-expanded="openPopover === 'history'"
                :disabled="submitting || evaluating"
                @click="togglePopover('history')"
              >
                历史会话 ({{ detail.sessions.length }}) ▾
              </button>
              <div v-if="openPopover === 'history'" class="interview-popover interview-history-popover detail-scroll">
                <div
                  v-for="(sess, idx) in detail.sessions"
                  :key="sess.id"
                  class="interview-history-row"
                  :class="{ 'is-active': activeSession?.id === sess.id }"
                >
                  <button
                    type="button"
                    class="interview-history-main"
                    @click="onSelectHistorySession(sess.id)"
                  >
                    <span class="interview-history-index">#{{ detail.sessions.length - idx }}</span>
                    <span class="interview-history-sep">·</span>
                    <span>{{ formatSessionDate(sess.startedAt || sess.updatedAt) }}</span>
                    <span class="interview-history-sep">·</span>
                    <span
                      class="interview-history-score"
                      :class="sess.evaluation ? 'is-scored' : 'is-ongoing'"
                    >
                      {{ sess.evaluation ? `${sess.evaluation.overallScore}分` : "进行中" }}
                    </span>
                  </button>
                  <div v-if="confirmDeleteSessionId === sess.id" class="interview-history-confirm">
                    <button
                      type="button"
                      class="interview-mini-btn"
                      @click.stop="confirmDeleteSessionId = null"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      class="interview-mini-btn is-danger"
                      @click.stop="onDeleteHistorySession(sess.id)"
                    >
                      删除
                    </button>
                  </div>
                  <button
                    v-else
                    type="button"
                    class="interview-history-del"
                    aria-label="删除该次历史会话"
                    data-tip="删除该次历史会话"
                    @click.stop="confirmDeleteSessionId = sess.id"
                  >
                    <LineIcon name="trash" :size="12" />
                  </button>
                </div>
              </div>
            </div>
            <button
              type="button"
              class="btn btn-sm"
              data-tip="查看大白话解释、术语翻译与答题步骤"
              @click="referenceOpen = !referenceOpen"
            >
              {{ referenceOpen ? "收起速懂卡" : "小白速懂 / 提示" }}
            </button>
          </div>
        </div>

        <div v-if="referenceOpen" class="interview-prompt-drawer detail-scroll">
          <template v-if="detail.question.plainGuide">
            <div class="interview-guide-hero">
              <div class="interview-guide-card">
                <div class="interview-drawer-section-title">用人话讲，这是啥？</div>
                <div class="interview-drawer-text">{{ detail.question.plainGuide.whatIsIt }}</div>
              </div>
              <div class="interview-guide-card">
                <div class="interview-drawer-section-title">不管它会出什么事？</div>
                <div class="interview-drawer-text">{{ detail.question.plainGuide.whyCare }}</div>
              </div>
            </div>

            <div v-if="detail.question.plainGuide.glossary.length > 0" class="interview-drawer-section">
              <div class="interview-drawer-section-title">先听懂这些专业词（术语翻译）</div>
              <div class="interview-glossary-grid">
                <div
                  v-for="(g, idx) in detail.question.plainGuide.glossary"
                  :key="idx"
                  class="interview-glossary-item"
                >
                  <span class="interview-glossary-term">{{ g.term }}</span>
                  <span class="interview-glossary-explain">{{ g.explain }}</span>
                </div>
              </div>
            </div>

            <div v-if="detail.question.plainGuide.stepByStep.length > 0" class="interview-drawer-section">
              <div class="interview-drawer-section-title">怎么张嘴回答（照着顺序讲）</div>
              <div class="interview-step-list">
                <div
                  v-for="(step, idx) in detail.question.plainGuide.stepByStep"
                  :key="idx"
                  class="interview-step-item"
                >
                  <span class="interview-step-num">{{ idx + 1 }}</span>
                  <span class="interview-drawer-text">{{ step }}</span>
                </div>
              </div>
            </div>
          </template>

          <template v-else>
            <div class="interview-drawer-section">
              <div class="interview-drawer-section-title">这题考什么</div>
              <div class="interview-drawer-text">{{ detail.question.targetAbility }}</div>
            </div>
            <div class="interview-drawer-section">
              <div class="interview-drawer-section-title">参考答题步骤</div>
              <div class="interview-step-list">
                <div
                  v-for="(step, idx) in detail.question.answerSkeleton"
                  :key="idx"
                  class="interview-step-item"
                >
                  <span class="interview-step-num">{{ idx + 1 }}</span>
                  <span class="interview-drawer-text">{{ step }}</span>
                </div>
              </div>
            </div>
          </template>

          <div class="interview-drawer-section">
            <div class="interview-drawer-section-title is-pitfalls">新手最容易踩的坑</div>
            <div v-for="(pit, idx) in detail.question.pitfalls" :key="idx" class="interview-drawer-text is-pitfalls">
              • {{ pit }}
            </div>
          </div>
        </div>
      </div>

      <div ref="feedRef" class="interview-chat-feed interview-feed detail-scroll">
        <div class="interview-chat-inner">
          <template v-if="activeSession && activeSession.turns.length > 0">
            <div
              v-for="turn in activeSession.turns"
              :key="turn.id"
              class="interview-turn"
              :class="turn.role === 'interviewer' ? 'is-interviewer' : 'is-candidate'"
            >
              <div class="interview-turn-meta">
                <span class="interview-turn-role">
                  {{ turn.role === "interviewer" ? "技术面试官" : "我的回答" }}
                </span>
                <button
                  v-if="canRegenerateTurn(turn.role, $index)"
                  type="button"
                  class="interview-collapse-btn"
                  data-tip="复用上一条回答，重新生成面试官追问"
                  style="width: auto; height: 18px; padding: 0 5px; font-size: 10.5px; font-family: inherit; opacity: 0.6;"
                  @click="regenerateLastReply"
                >
                  重答
                </button>
              </div>
              <div class="interview-md md-body" v-html="renderChatMarkdown(turn.content)" />
            </div>
          </template>
          <template v-else-if="detail">
            <div class="interview-turn is-interviewer">
              <div class="interview-turn-meta">
                <span class="interview-turn-role">技术面试官 · 开场提问</span>
              </div>
              <div class="interview-md md-body" v-html="renderChatMarkdown(detail.question.prompt)" />
            </div>
            <div class="interview-starter-hint">
              没思路也没关系：先点右上角「小白速懂 / 提示」看人话解释，或者切到「小白带练」直接说“这题我不太懂”，让面试官一步步带你。
            </div>
          </template>

          <div
            v-if="submitting || evaluating"
            class="interview-turn is-interviewer is-streaming"
          >
            <div class="interview-turn-meta">
              <span class="interview-turn-role">
                {{ evaluating ? "正在生成四维评估报告" : "面试官思考追问中" }}
              </span>
              <span class="interview-stream-dots">
                <span class="interview-stream-dot" />
                <span class="interview-stream-dot" />
                <span class="interview-stream-dot" />
              </span>
            </div>
            <div v-if="streamReasoning" class="interview-reasoning-box">
              <button
                type="button"
                class="interview-reasoning-toggle"
                @click="reasoningExpanded = !reasoningExpanded"
              >
                <span>深度思考过程</span>
                <span>{{ reasoningExpanded ? "收起" : "展开" }}</span>
              </button>
              <div v-if="reasoningExpanded" class="interview-reasoning-body">{{ streamReasoning }}</div>
            </div>
            <div
              v-if="streamKind === 'reply' && streamContent"
              class="interview-md md-body"
              v-html="renderChatMarkdown(streamContent, true)"
            />
          </div>
        </div>
      </div>

      <div v-if="detail" class="interview-composer-wrap">
        <div class="interview-composer">
          <textarea
            v-model="draftAnswer"
            class="interview-composer-textarea"
            :disabled="submitting || evaluating"
            placeholder="写下你的核心思路、底层机制与边界兜底（Ctrl + Enter 发送）..."
            @keydown.ctrl.enter.prevent="submitAnswer"
          />
          <div class="interview-composer-row">
            <span class="interview-composer-model" :title="activeModelLabel">
              {{ activeModelLabel }}
            </span>
            <div class="interview-composer-btns">
              <button
                type="button"
                class="btn btn-sm"
                :disabled="!canEvaluate"
                @click="evaluateCurrentSession"
              >
                {{ evaluating ? "评分中..." : "结束并评分" }}
              </button>
              <button
                v-if="submitting || evaluating"
                type="button"
                class="btn btn-sm interview-stop-btn"
                @click="cancelActiveStream"
              >
                停止生成
              </button>
              <button
                v-else
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="!draftAnswer.trim()"
                @click="submitAnswer"
              >
                发送回答
              </button>
            </div>
          </div>
        </div>
      </div>

      <InterviewReportPanel
        v-if="reportOpen"
        :evaluation="activeSession?.evaluation ?? null"
        :exporting="exporting"
        :question-id="detail?.question.id || ''"
        :mastery-status="detail?.progress.status || 'unseen'"
        @close="reportOpen = false"
        @export-pitfall="exportCurrentPitfall"
        @mastery-changed="onMasteryChanged"
        @mastery-error="(msg) => emit('notify', '更新掌握度失败：' + msg, true)"
      />
    </section>

    <InterviewGenerateModal
      :visible="generateModalOpen"
      :generating="generating"
      :progress-text="streamPhase === 'thinking' ? '正在构思真实工程场景与追问链...' : '正在输出题目结构...'"
      @close="generateModalOpen = false"
      @submit="handleGenerateQuestion"
    />
  </div>
</template>

<script setup lang="ts">
import type { GatewayModelInfo, InterviewMasteryStatus } from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";
import InterviewGenerateModal from "./interview/InterviewGenerateModal.vue";
import InterviewListPane from "./interview/InterviewListPane.vue";
import InterviewReportPanel from "./interview/InterviewReportPanel.vue";
import {
  INTERVIEW_CATEGORY_LABELS,
  INTERVIEW_DIFFICULTY_LABELS,
  formatReasoningLevelLabel,
  formatTimerSeconds
} from "./interview/interviewLabels.js";
import { useInterviewController } from "./interview/useInterviewController.js";
import { renderMarkdown } from "../utils/markdown.js";
import "./interview/interview.css";

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "jump-note", id: string): void;
}>();

const referenceOpen = ref(getUiSessionState().interview?.referenceOpen === true);
const reasoningExpanded = ref(true);
const feedRef = ref<HTMLElement | null>(null);

/** 聊天消息 Markdown 渲染：流式输出时自动补齐未闭合代码围栏，防止排版错乱 */
function renderChatMarkdown(text: string, isStreaming = false): string {
  let source = text || "";
  if (isStreaming) {
    const fenceCount = (source.match(/```/g) || []).length;
    if (fenceCount % 2 === 1) {
      source += "\n```\n";
    }
  }
  return renderMarkdown(source);
}

const {
  questions,
  filteredQuestions,
  listLoading,
  selectedId,
  detail,
  activeSession,
  category,
  difficulty,
  statusFilter,
  selectedTags,
  tagOptions,
  activeFilterCount,
  query,
  toggleTag,
  resetFilters,
  listCollapsed,
  settings,
  gatewayModels,
  availableReasoningLevels,
  draftAnswer,
  submitting,
  evaluating,
  exporting,
  generating,
  reportOpen,
  generateModalOpen,
  streamContent,
  streamReasoning,
  streamPhase,
  streamKind,
  elapsedSeconds,
  isTimerTight,
  selectQuestion,
  selectSession,
  deleteSessionById,
  cancelActiveStream,
  startFreshSession,
  setStrictness,
  setDefaultModel,
  setReasoningEffort,
  submitAnswer, regenerateLastReply,
  evaluateCurrentSession,
  handleGenerateQuestion,
  deleteCustomQuestion,
  exportCurrentPitfall
} = useInterviewController(
  (msg, isError) => emit("notify", msg, isError),
  (id) => emit("jump-note", id)
);

const confirmHeaderDeleteId = ref<string | null>(null);
const openPopover = ref<"settings" | "history" | null>(null);
const confirmDeleteSessionId = ref<string | null>(null);
const settingsMenuRef = ref<HTMLElement | null>(null);
const historyMenuRef = ref<HTMLElement | null>(null);

const strictnessShortLabel = computed(() => {
  if (settings.value.strictness === "guided") return "带练";
  if (settings.value.strictness === "standard") return "标准";
  return "高压";
});

const ROUTE_GROUP_LABELS: Record<string, string> = {
  auto: "自动路由", workbuddy: "WorkBuddy", openrouter: "OpenRouter",
  openai: "OpenAI", anthropic: "Anthropic", google: "Google", deepseek: "DeepSeek"
};

function formatProviderTag(m: GatewayModelInfo): string {
  const raw = (m.providerGroup || (m.id.includes("/") ? m.id.slice(0, m.id.indexOf("/")) : "")).trim();
  return raw ? (ROUTE_GROUP_LABELS[raw.toLowerCase()] || raw) : m.id;
}

const modelOptions = computed<Array<{ id: string; label: string }>>(() => {
  const baseCounts = new Map<string, number>();
  for (const m of gatewayModels.value) {
    const key = (m.displayName || m.id).trim().toLowerCase();
    baseCounts.set(key, (baseCounts.get(key) ?? 0) + 1);
  }
  const staged = gatewayModels.value.map((m) => {
    const base = (m.displayName || m.id).trim();
    const label = (baseCounts.get(base.toLowerCase()) ?? 0) > 1 ? `${base} · ${formatProviderTag(m)}` : base;
    return { id: m.id, base, label };
  });
  const stagedCounts = new Map<string, number>();
  for (const item of staged) {
    const key = item.label.toLowerCase();
    stagedCounts.set(key, (stagedCounts.get(key) ?? 0) + 1);
  }
  return staged.map((item) => ({
    id: item.id,
    label: (stagedCounts.get(item.label.toLowerCase()) ?? 0) > 1 ? `${item.base} · ${item.id}` : item.label
  }));
});

const activeModelLabel = computed(() => {
  const id = settings.value.defaultModel;
  const name = modelOptions.value.find((m) => m.id === id)?.label || id || "";
  if (!name) return "";
  if (availableReasoningLevels.value.length > 0 && settings.value.reasoningEffort) {
    return `${name} · ${formatReasoningLevelLabel(settings.value.reasoningEffort)}`;
  }
  return name;
});

function formatSessionDate(iso?: string): string {
  if (!iso) return "--/--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--/--";
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

function togglePopover(target: "settings" | "history"): void {
  openPopover.value = openPopover.value === target ? null : target;
  confirmDeleteSessionId.value = null;
}

function closePopovers(): void {
  openPopover.value = null;
  confirmDeleteSessionId.value = null;
}

function onSelectHistorySession(sessionId: string): void {
  selectSession(sessionId);
  closePopovers();
}

async function onDeleteHistorySession(sessionId: string): Promise<void> {
  confirmDeleteSessionId.value = null;
  await deleteSessionById(sessionId);
  if ((detail.value?.sessions?.length ?? 0) <= 1) closePopovers();
}

function onStartFreshSession(): void {
  closePopovers();
  startFreshSession();
}

function onDocPointerDown(event: PointerEvent): void {
  if (!openPopover.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (settingsMenuRef.value?.contains(target) || historyMenuRef.value?.contains(target)) return;
  closePopovers();
}

function onDocKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape" && openPopover.value) closePopovers();
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown);
  document.addEventListener("keydown", onDocKeyDown);
});

onDeactivated(() => {
  closePopovers();
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown);
  document.removeEventListener("keydown", onDocKeyDown);
});

function onConfirmHeaderDelete(id: string): void {
  confirmHeaderDeleteId.value = null;
  void deleteCustomQuestion(id);
}

const candidateTurnCount = computed(
  () => activeSession.value?.turns.filter((t) => t.role === "candidate").length ?? 0
);

const roundSummaryText = computed(() => {
  if (activeSession.value?.evaluation) {
    return `本场已结束 · 综合得分 ${activeSession.value.evaluation.overallScore} 分`;
  }
  if (candidateTurnCount.value > 0) {
    return `已作答 ${candidateTurnCount.value} 轮 · 可继续回应追问或随时结束评分`;
  }
  return "开场提问 · 先独立作答，再展开提示对照";
});

const canEvaluate = computed(() => {
  if (submitting.value || evaluating.value || !activeSession.value) return false;
  return candidateTurnCount.value > 0;
});

function canRegenerateTurn(role: string, index: number): boolean {
  const turns = activeSession.value?.turns ?? [];
  return role === "interviewer" && index === turns.length - 1 && turns.slice(0, index).some((t) => t.role === "candidate") && !submitting.value && !evaluating.value && activeSession.value?.status === "in_progress";
}

function onMasteryChanged(status: InterviewMasteryStatus): void {
  const id = detail.value?.question.id;
  if (detail.value) detail.value.progress.status = status;
  const item = id ? questions.value.find((q) => q.id === id) : undefined;
  if (item) item.status = status;
  emit("notify", status === "mastered" ? "已标记为掌握" : "已加入待复习");
}

const feedAnchor = useScrollAnchor(
  () => (selectedId.value ? `interview:feed:${selectedId.value}` : ""),
  feedRef,
  { skipRestore: () => submitting.value || evaluating.value }
);

watch(generateModalOpen, (open) => {
  if (open) closePopovers();
});

watch(referenceOpen, (open) => {
  if (open) closePopovers();
  patchUiSessionState({ interview: { referenceOpen: open } });
});

watch(
  () => submitting.value || evaluating.value,
  (active) => {
    if (active) reasoningExpanded.value = true;
  }
);

watch(selectedId, (nextId, prevId) => {
  if (prevId && nextId !== prevId) referenceOpen.value = false;
  confirmHeaderDeleteId.value = null;
  closePopovers();
});

watch(
  () => [selectedId.value, activeSession.value?.turns.length ?? -1, streamContent.value] as const,
  async ([id, turnsLen, stream], prev) => {
    const prevId = prev?.[0] ?? "";
    const prevTurnsLen = prev?.[1] ?? -1;
    const isActivelyStreaming = submitting.value || evaluating.value || Boolean(stream);
    const isNewTurnInSameQuestion = prevId === id && prevTurnsLen >= 0 && turnsLen > prevTurnsLen;
    if (isActivelyStreaming || isNewTurnInSameQuestion) {
      await nextTick();
      if (feedRef.value) feedRef.value.scrollTop = feedRef.value.scrollHeight;
      return;
    }
    if (id && turnsLen >= 0) feedAnchor.restoreNow();
  }
);
</script>
