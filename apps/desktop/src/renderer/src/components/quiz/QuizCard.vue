<template>
  <article :id="`quiz-q-${q.id}`" class="quiz-card" :class="{ 'is-current': isCurrent, 'is-grouped-follow': groupedFollow }">
    <template v-if="hasGroupMaterial">
      <details v-if="viewMode === 'single'" class="quiz-group-material" open>
        <summary class="quiz-group-title">{{ q.groupTitle || "组合题材料" }}</summary>
        <div v-if="q.groupContext" class="quiz-group-context quiz-rich" v-html="quizRichHtml(q.groupContext)"></div>
      </details>
      <div v-else class="quiz-group-material">
        <div class="quiz-group-title">{{ q.groupTitle || "组合题材料" }}</div>
        <div v-if="q.groupContext" class="quiz-group-context quiz-rich" v-html="quizRichHtml(q.groupContext)"></div>
      </div>
    </template>
    <div class="quiz-card-top">
      <span class="quiz-index">第 {{ index + 1 }} / {{ total }} 题</span>
      <span class="quiz-type-tag">{{ typeLabelFor(q) }}</span>
      <span v-if="q.groupId && groupedFollow && !hasGroupMaterial" class="quiz-group-tag" :title="q.groupTitle || '与上一题同属一组大题'">
        {{ q.groupTitle ? `同组 · ${q.groupTitle}` : "同组大题" }}
      </span>
      <span v-if="missingAnswer" class="quiz-missing-badge">待补答案</span>
      <span v-if="wrongBadgeText" class="quiz-wrong-stat-badge" :class="wrongBadgeClass">{{ wrongBadgeText }}</span>
      <span v-for="t in visibleTags(q)" :key="t" class="quiz-tag">{{ t }}</span>
      <span v-if="sourceFile || q.source" class="quiz-source-text" :title="q.source || sourceFile">
        来源：{{ q.source || sourceFile }}
      </span>
      <div class="quiz-card-actions">
        <button
          v-if="inWrongBook && !isUnsubmittedExam"
          type="button"
          class="quiz-icon-btn quiz-remove-wrong-btn"
          data-tip="仅从错题本移除，保留答题记录"
          @click="emit('remove-wrong', q)"
        >
          移出错题
        </button>
        <button
          type="button"
          class="quiz-icon-btn"
          :class="{ 'is-fav': favorite }"
          :data-tip="favorite ? '取消收藏' : '收藏本题'"
          @click="emit('toggle-favorite', q)"
        >
          {{ favorite ? "★ 已收藏" : "☆ 收藏" }}
        </button>
        <button
          v-if="canRedo"
          type="button"
          class="quiz-icon-btn quiz-card-ghost-act"
          data-tip="清除本题作答并重新作答"
          @click="onRedo"
        >
          <LineIcon name="refresh" :size="12" />
          <span>重做</span>
        </button>
        <button
          type="button"
          class="quiz-icon-btn quiz-card-ghost-act"
          data-tip="编辑本题题干/答案/解析"
          @click="emit('edit', q)"
        >
          <LineIcon name="edit" :size="12" />
          <span>编辑</span>
        </button>
        <span v-if="outcome && graded && !missingAnswer" class="quiz-result-chip" :class="outcome.correct ? 'is-correct' : 'is-wrong'">
          {{ outcome.correct ? "✓ 答对" : "✗ 答错" }}
        </span>
        <span v-else-if="q.type === 'short' && shortSubmitted && mode !== 'exam'" class="quiz-result-chip is-pending">待自评</span>
      </div>
    </div>

    <div class="quiz-stem quiz-rich" v-html="quizRichHtml(q.stem)"></div>

    <div v-if="q.images.length > 0" class="quiz-images">
      <img
        v-for="(src, i) in q.images"
        :key="src"
        :src="assetUrl(src)"
        class="quiz-image"
        :alt="`题目图片 ${i + 1}`"
        title="点击放大查看"
        @click="openImages(src)"
      />
    </div>

    <!-- 主观题 -->
    <div v-if="q.type === 'short'" class="quiz-short">
      <textarea
        :value="shortText"
        class="quiz-short-input"
        rows="3"
        placeholder="输入你的答案（Ctrl+Enter 提交）"
        :disabled="shortInputDisabled"
        @input="emit('update-short', q.id, ($event.target as HTMLTextAreaElement).value)"
        @keydown.ctrl.enter.prevent="!shortInputDisabled && emit('submit-short', q)"
      ></textarea>
      <div v-if="!shortSubmitted && !(mode === 'exam' && examSubmitted) && !missingAnswer" class="quiz-actions">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="!shortText.trim() || busy"
          @click="emit('submit-short', q)"
        >
          提交主观题（Ctrl+Enter）
        </button>
      </div>
      <div v-if="showShortRef && !missingAnswer" class="quiz-short-answer">
        <div class="quiz-short-label">参考答案（主观题不自动判分，请对照自评）</div>
        <div class="quiz-rich" v-html="quizRichHtml(q.explanation || q.answer.join('\n'))"></div>
      </div>
      <div v-if="showShortRef && !missingAnswer && mode !== 'review'" class="quiz-short-actions">
        <span class="quiz-short-compare">{{ outcome ? "可反复改评：" : "对照答案自评：" }}</span>
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="emit('self-assess', q, true)">我答对了</button>
        <button type="button" class="btn btn-sm" :disabled="busy" @click="emit('self-assess', q, false)">没答对</button>
      </div>
      <div v-if="outcome && !missingAnswer && mode !== 'review'" class="quiz-short-state" :class="outcome.correct ? 'is-ok' : 'is-bad'">
        {{ outcome.correct ? "✓ 当前自评：答对" : "✗ 当前自评：没答对" }}
      </div>
    </div>

    <!-- 填空题（支持多空） -->
    <div v-else-if="q.type === 'fill'" class="quiz-fill">
      <template v-if="blankCount > 1">
        <div v-for="i in blankCount" :key="i" class="quiz-blank-row">
          <label class="quiz-blank-label">第 {{ i }} 空</label>
          <input
            :value="fillValues[i - 1] || ''"
            class="quiz-fill-input"
            type="text"
            placeholder="输入该空答案"
            :disabled="fillInputDisabled"
            @input="emit('update-blank', q.id, i - 1, ($event.target as HTMLInputElement).value)"
            @keydown.enter.prevent="canSubmitObj && !fillInputDisabled && emit('submit-answer', q)"
          />
        </div>
      </template>
      <input
        v-else
        :value="fillValues[0] || ''"
        class="quiz-fill-input"
        type="text"
        placeholder="输入你的答案后点击提交或按 Enter"
        :disabled="fillInputDisabled"
        @input="emit('update-blank', q.id, 0, ($event.target as HTMLInputElement).value)"
        @keydown.enter.prevent="canSubmitObj && !fillInputDisabled && emit('submit-answer', q)"
      />
    </div>

    <!-- 选择 / 判断题 -->
    <div v-else class="quiz-options">
      <button
        v-for="(key, idx) in displayKeys"
        :key="key"
        type="button"
        class="quiz-option"
        :class="optionClass(key)"
        :disabled="optionsLocked"
        @click="emit('toggle-option', q, key)"
      >
        <span class="quiz-option-key">{{ displayLetterAt(idx) }}</span>
        <span class="quiz-option-body">
          <span class="quiz-option-text quiz-rich" v-html="quizRichHtml(optionByKey(key)?.text || key)"></span>
          <img
            v-if="optionByKey(key)?.image"
            class="quiz-option-image"
            :src="assetUrl(optionByKey(key)!.image!)"
            alt="选项图片"
            title="点击放大查看"
            @click.stop="openImages(optionByKey(key)!.image!)"
          />
        </span>
        <span v-if="optionClass(key).includes('missed')" class="quiz-missed-badge">漏选</span>
      </button>
    </div>

    <div v-if="missingAnswer" class="quiz-missing-hint">
      本题暂未录入答案，可点击右上角「编辑」补充答案后再判分。
    </div>

    <!-- 客观题解析反馈（背题模式直接展示） -->
    <div v-if="showObjectiveFeedback && !missingAnswer" class="quiz-feedback" :class="outcome ? (outcome.correct ? 'is-right' : 'is-wrong') : 'is-review'">
      <div class="quiz-feedback-title">
        <span v-if="outcome">{{ outcome.correct ? "✓ 回答正确" : "✗ 回答错误" }}</span>
        <span v-else>背题模式</span>
        <span class="quiz-feedback-answer">正确答案：{{ correctAnswerLabel }}</span>
      </div>
      <div v-if="optionExplainRows.length > 0" class="quiz-option-explains">
        <div
          v-for="row in optionExplainRows"
          :key="row.key"
          class="quiz-option-explain-row"
          :class="optionExplainClass(row.key)"
        >
          <span class="quiz-option-explain-key">{{ row.letter }}.</span>
          <span class="quiz-option-explain-text quiz-rich" v-html="quizRichHtml(row.explain)"></span>
        </div>
      </div>
      <div v-if="feedbackExplanation" class="quiz-explanation quiz-rich" v-html="quizRichHtml(feedbackExplanation)"></div>
    </div>

    <!-- 底部操作：提交答案必须排在「下一题」之前 -->
    <div v-if="showCardFooter" class="quiz-actions quiz-card-footer">
      <button
        v-if="mode === 'practice' && !outcome && needsManualSubmit"
        type="button"
        class="btn btn-primary btn-sm"
        :disabled="!canSubmitObj || busy"
        @click="emit('submit-answer', q)"
      >
        提交答案
      </button>
      <button
        v-if="viewMode === 'single'"
        type="button"
        class="btn btn-sm"
        @click="emit('next')"
      >
        {{ index + 1 >= total ? "查看本轮结果" : "下一题 →" }}
      </button>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { QuizAnswerOutcome, QuizOption, QuizQuestion } from "@myvibe/core";
import { displayLetterAt, quizRichHtml, typeLabelFor, visibleTags } from "../quizViewHelpers.js";
import {
  buildOptionExplainRows,
  expectedDisplayLabels,
  fillBlankCount,
  optionStateClass
} from "./quizRoundHelpers.js";
import { openGlobalLightbox, type LightboxImageItem } from "../../utils/lightboxBus.js";
import LineIcon from "../icons/LineIcon.vue";
import type { AnswerModeValue } from "./quizBridge.js";

const props = defineProps<{
  q: QuizQuestion;
  index: number;
  total: number;
  isCurrent: boolean;
  viewMode: "waterfall" | "single";
  mode: AnswerModeValue;
  examSubmitted: boolean;
  displayKeys: string[];
  selectedKeys: string[];
  fillValues: string[];
  shortText: string;
  outcome?: QuizAnswerOutcome;
  shortSubmitted: boolean;
  favorite: boolean;
  inWrongBook?: boolean;
  wrongCount?: number;
  wrongStatus?: "still" | "recovered" | "none";
  sourceFile: string;
  busy: boolean;
  showGroupHeader?: boolean;
  groupedFollow?: boolean;
}>();

const emit = defineEmits<{
  (e: "toggle-option", q: QuizQuestion, key: string): void;
  (e: "update-short", qid: string, value: string): void;
  (e: "update-blank", qid: string, index: number, value: string): void;
  (e: "submit-answer", q: QuizQuestion): void;
  (e: "submit-short", q: QuizQuestion): void;
  (e: "self-assess", q: QuizQuestion, correct: boolean): void;
  (e: "redo-short", q: QuizQuestion): void;
  (e: "redo-question", q: QuizQuestion): void;
  (e: "next"): void;
  (e: "toggle-favorite", q: QuizQuestion): void;
  (e: "remove-wrong", q: QuizQuestion): void;
  (e: "edit", q: QuizQuestion): void;
}>();

const blankCount = computed(() => fillBlankCount(props.q));
const hasGroupMaterial = computed(() =>
  Boolean(props.q.groupId && props.showGroupHeader && (props.q.groupTitle || props.q.groupContext))
);
const missingAnswer = computed(() => props.q.answer.length === 0);
const wrongBadgeText = computed(() => {
  const count = props.wrongCount ?? 0;
  if (props.inWrongBook) {
    if (props.wrongStatus === "recovered") return count > 0 ? `已改对 · 错${count}次` : "已改对";
    return count > 0 ? `错${count}次` : "仍错";
  }
  return count > 0 ? `曾错${count}次` : "";
});
const wrongBadgeClass = computed(() => {
  if (!props.inWrongBook) return "is-history";
  return props.wrongStatus === "recovered" ? "is-recovered" : "is-still";
});
const isUnsubmittedExam = computed(() => props.mode === "exam" && !props.examSubmitted);
const graded = computed(() => Boolean(props.outcome) && !props.outcome?.pendingAnswer && !(props.mode === "exam" && !props.examSubmitted));
const optionsLocked = computed(() =>
  missingAnswer.value || props.mode === "review" || (props.mode === "exam" ? props.examSubmitted : Boolean(props.outcome))
);
const needsManualSubmit = computed(() => props.q.type === "multiple" || props.q.type === "fill");
const shortInputDisabled = computed(() =>
  missingAnswer.value || props.mode === "review" || (props.mode === "practice" ? props.shortSubmitted || Boolean(props.outcome) : props.mode === "exam" && props.examSubmitted)
);
const fillInputDisabled = computed(() =>
  missingAnswer.value || props.mode === "review" || (props.mode === "exam" ? props.examSubmitted : Boolean(props.outcome))
);
const showShortRef = computed(() =>
  props.mode === "review" || (props.mode === "exam" ? props.examSubmitted : props.shortSubmitted || Boolean(props.outcome))
);
const canSubmitObj = computed(() =>
  !missingAnswer.value && (props.q.type === "fill"
    ? props.fillValues.every((v) => Boolean(v.trim()))
    : props.selectedKeys.length > 0)
);
const showObjectiveFeedback = computed(() => props.q.type !== "short" && (graded.value || props.mode === "review"));
const correctAnswerLabel = computed(() =>
  expectedDisplayLabels(props.q, props.displayKeys, props.outcome ? props.outcome.expected : props.q.answer).join(" / ")
);
const feedbackExplanation = computed(() => props.q.explanation || props.outcome?.explanation);
const optionExplainRows = computed(() => buildOptionExplainRows(props.q, props.displayKeys));
const canRedo = computed(() =>
  props.mode === "practice" &&
  !missingAnswer.value &&
  (props.q.type === "short" ? props.shortSubmitted || Boolean(props.outcome) : Boolean(props.outcome))
);
const showCardFooter = computed(() =>
  (props.mode === "practice" && !props.outcome && needsManualSubmit.value) || props.viewMode === "single"
);

function onRedo(): void {
  if (props.q.type === "short") emit("redo-short", props.q);
  else emit("redo-question", props.q);
}

function assetUrl(rel: string): string {
  return window.myvibe.getQuizAssetUrl(rel);
}

function optionByKey(key: string): QuizOption | undefined {
  return props.q.options.find((o) => o.key === key);
}

function optionClass(key: string): string {
  return optionStateClass(props.q, key, props.selectedKeys, props.outcome, graded.value, props.mode === "review");
}

function optionExplainClass(key: string): string {
  const cls = optionClass(key);
  if (cls.includes("missed")) return "is-missed";
  if (cls.includes("wrong")) return "is-wrong";
  if (cls.includes("right")) return "is-right";
  return "";
}

function openImages(clickedRel: string): void {
  const rels: Array<{ rel: string; title: string }> = [
    ...props.q.images.map((r) => ({ rel: r, title: "题干图片" })),
    ...props.displayKeys
      .map((k) => optionByKey(k)?.image)
      .filter((r): r is string => Boolean(r))
      .map((r) => ({ rel: r, title: "选项图片" }))
  ];
  const items: LightboxImageItem[] = rels.map((it) => ({ src: assetUrl(it.rel), title: it.title }));
  const idx = Math.max(0, rels.findIndex((it) => it.rel === clickedRel));
  openGlobalLightbox(items, idx);
}
</script>

<style scoped>
.quiz-missing-badge {
  background: var(--warn-bg);
  color: var(--warn-text);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 12px;
}
.quiz-missing-hint {
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--text-2);
  background: var(--bg-subtle);
  border-radius: 6px;
  padding: 8px 10px;
}
</style>
