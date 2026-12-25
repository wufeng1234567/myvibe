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
            class="btn btn-sm btn-icon-only"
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
          <div class="interview-toggle-group" role="group" aria-label="面试官模式">
            <button
              type="button"
              class="interview-toggle-btn"
              :class="{ active: settings.strictness === 'guided' }"
              data-tip="小白带练：用大白话和类比一步步带你理清思路，不会也能答"
              @click="setStrictness('guided')"
            >
              小白带练
            </button>
            <button
              type="button"
              class="interview-toggle-btn"
              :class="{ active: settings.strictness === 'standard' }"
              data-tip="标准模式：先简评你的思路，再针对性追问"
              @click="setStrictness('standard')"
            >
              标准模式
            </button>
            <button
              type="button"
              class="interview-toggle-btn"
              :class="{ active: settings.strictness === 'pressure' }"
              data-tip="高压追问：反背诵模式，直击盲区与极端边界"
              @click="setStrictness('pressure')"
            >
              高压追问
            </button>
          </div>

          <span class="interview-timer-pill" :class="{ 'is-tight': isTimerTight }">
            {{ formatTimerSeconds(elapsedSeconds) }}
          </span>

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
              @click="startFreshSession"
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
          <button
            type="button"
            class="btn btn-sm"
            data-tip="看不懂题目时先点这里：看大白话解释、术语翻译与口述步骤"
            @click="referenceOpen = !referenceOpen"
          >
            {{ referenceOpen ? "收起速懂卡" : "小白速懂 / 提示" }}
          </button>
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

      <div ref="feedRef" class="interview-chat-feed detail-scroll">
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
            <div class="interview-composer-controls">
              <select
                :value="settings.defaultModel"
                class="interview-composer-select"
                aria-label="面试官模型"
                data-tip="选择面试官大模型（已选配置自动持久化）"
                :disabled="gatewayModels.length === 0"
                @change="setDefaultModel(($event.target as HTMLSelectElement).value)"
              >
                <option v-if="gatewayModels.length === 0" value="" disabled>加载模型中...</option>
                <option v-for="m in gatewayModels" :key="m.id" :value="m.id">
                  {{ m.displayName || m.id }}
                </option>
              </select>

              <select
                v-if="availableReasoningLevels.length > 0"
                :value="settings.reasoningEffort"
                class="interview-composer-select is-effort"
                aria-label="模型思考强度"
                data-tip="调节大模型深度思考强度（关闭/低/高/最高等）"
                @change="setReasoningEffort(($event.target as HTMLSelectElement).value)"
              >
                <option v-for="lv in availableReasoningLevels" :key="lv" :value="lv">
                  思考：{{ formatReasoningLevelLabel(lv) }}
                </option>
              </select>
            </div>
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
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="submitting || evaluating || !draftAnswer.trim()"
                @click="submitAnswer"
              >
                {{ submitting ? "追问中..." : "发送回答" }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <InterviewReportPanel
        v-if="reportOpen"
        :evaluation="activeSession?.evaluation ?? null"
        :exporting="exporting"
        @close="reportOpen = false"
        @export-pitfall="exportCurrentPitfall"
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
import { computed, nextTick, ref, watch } from "vue";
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
  startFreshSession,
  setStrictness,
  setDefaultModel,
  setReasoningEffort,
  submitAnswer,
  evaluateCurrentSession,
  handleGenerateQuestion,
  deleteCustomQuestion,
  exportCurrentPitfall
} = useInterviewController(
  (msg, isError) => emit("notify", msg, isError),
  (id) => emit("jump-note", id)
);

const confirmHeaderDeleteId = ref<string | null>(null);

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

const feedAnchor = useScrollAnchor(
  () => (selectedId.value ? `interview:feed:${selectedId.value}` : ""),
  feedRef,
  { skipRestore: () => submitting.value || evaluating.value }
);

watch(referenceOpen, (open) => {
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
