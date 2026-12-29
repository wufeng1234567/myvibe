<template>
  <aside v-if="evaluation" class="interview-report-panel" aria-label="面试评估报告">
    <div class="interview-report-head">
      <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
        <h3 class="interview-report-title">面试评估报告</h3>
        <button
          v-if="questionId"
          type="button"
          class="interview-status-pill"
          :class="`is-${masteryStatus}`"
          :disabled="masteryBusy"
          data-tip="点击切换掌握度：已掌握 / 待复习"
          style="cursor: pointer; font-family: inherit;"
          @click="toggleMastery"
        >
          {{ masteryStatus === "mastered" ? "已掌握" : "待复习" }}
        </button>
      </div>
      <button
        type="button"
        class="interview-report-close"
        aria-label="关闭报告"
        @click="emit('close')"
      >
        <LineIcon name="x" :size="15" />
      </button>
    </div>

    <div class="interview-report-scroll detail-scroll">
      <div class="interview-report-score-row">
        <div
          class="interview-score-ring"
          :style="{ '--ring-pct': `${evaluation.overallScore}%`, '--ring-color': ringColor }"
        >
          <span class="interview-score-ring-value">{{ evaluation.overallScore }}</span>
        </div>
        <div class="interview-score-summary">
          <div style="margin-bottom: 6px; display: flex; align-items: center; gap: 8px;">
            <span class="interview-score-badge" :class="`is-${evaluation.verdict}`">
              {{ INTERVIEW_VERDICT_LABELS[evaluation.verdict] }}
            </span>
            <span style="font-size: 11px; color: var(--text-3);">{{ evaluation.model }}</span>
          </div>
          <div>综合得分 {{ evaluation.overallScore }} / 100</div>
        </div>
      </div>

      <div>
        <div class="interview-report-section-label">四维能力拆解</div>
        <div class="interview-rubric-list">
          <div v-for="item in INTERVIEW_RUBRIC_ITEMS" :key="item.key" class="interview-rubric-item">
            <div class="interview-rubric-head">
              <span class="interview-rubric-name">{{ item.label }}</span>
              <span class="interview-rubric-score">{{ evaluation.scores[item.key] }} / 5</span>
            </div>
            <div class="interview-rubric-bar">
              <div
                class="interview-rubric-bar-fill"
                :style="{ width: `${Math.min(100, (evaluation.scores[item.key] / 5) * 100)}%` }"
              />
            </div>
            <div class="interview-rubric-note">{{ item.desc }}</div>
          </div>
        </div>
      </div>

      <div v-if="evaluation.strengths.length > 0">
        <div class="interview-report-section-label">答得好的地方</div>
        <ul class="interview-point-list is-strengths">
          <li v-for="(s, idx) in evaluation.strengths" :key="idx">{{ s }}</li>
        </ul>
      </div>

      <div v-if="evaluation.blindSpots.length > 0">
        <div class="interview-report-section-label">暴露的盲区与失分点</div>
        <ul class="interview-point-list is-blind-spots">
          <li v-for="(b, idx) in evaluation.blindSpots" :key="idx">{{ b }}</li>
        </ul>
      </div>

      <div>
        <div class="interview-report-section-label">参考满分答法</div>
        <div
          class="interview-model-answer-card interview-md md-body"
          v-html="renderMarkdown(evaluation.modelAnswer)"
        />
      </div>

      <button
        type="button"
        class="btn btn-primary btn-sm interview-report-export-btn"
        :disabled="exporting"
        @click="emit('export-pitfall')"
      >
        {{ exporting ? "沉淀中..." : "沉淀盲区到踩坑笔记" }}
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { InterviewEvaluation, InterviewMasteryStatus } from "@myvibe/core";
import { computed, ref } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import { INTERVIEW_RUBRIC_ITEMS, INTERVIEW_VERDICT_LABELS } from "./interviewLabels.js";
import { renderMarkdown } from "../../utils/markdown.js";

const props = defineProps<{
  evaluation: InterviewEvaluation | null;
  exporting: boolean;
  questionId: string;
  masteryStatus: InterviewMasteryStatus;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "export-pitfall"): void;
  (e: "mastery-changed", status: InterviewMasteryStatus): void;
  (e: "mastery-error", message: string): void;
}>();

const masteryBusy = ref(false);

async function toggleMastery(): Promise<void> {
  if (!props.questionId || masteryBusy.value || !props.evaluation) return;
  const next: InterviewMasteryStatus = props.masteryStatus === "mastered" ? "needs_review" : "mastered";
  masteryBusy.value = true;
  try {
    const saved = await window.myvibe.updateInterviewMastery(props.questionId, next);
    emit("mastery-changed", saved?.status ?? next);
  } catch (err) {
    emit("mastery-error", err instanceof Error ? err.message : String(err));
  } finally {
    masteryBusy.value = false;
  }
}

const ringColor = computed(() => {
  if (!props.evaluation) return "var(--btn-ink)";
  if (props.evaluation.verdict === "pass") return "var(--ok-text)";
  if (props.evaluation.verdict === "borderline") return "var(--warn-text)";
  return "var(--danger-text)";
});
</script>
