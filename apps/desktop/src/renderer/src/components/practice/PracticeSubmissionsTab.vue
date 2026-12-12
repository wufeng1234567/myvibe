<template>
  <div class="practice-sub-wrap">
    <div class="practice-sub-summary">
      <span>共 {{ detail.submissions.length }} 条记录</span>
      <span v-if="detail.progress.blindRetryActive" class="practice-tag-mini practice-blind-pill">
        盲打中
      </span>
      <span
        v-else-if="detail.progress.status === 'blind_mastered'"
        class="practice-tag-mini practice-status-pill is-blind_mastered"
      >
        盲打已通关
      </span>
    </div>

    <div v-if="detail.submissions.length === 0" class="empty-state">
      <div class="empty-icon-well"><LineIcon name="history" :size="20" /></div>
      <div>暂无正式提交记录，按 Ctrl+Shift+Enter 提交判题</div>
    </div>

    <div v-else class="practice-sub-list">
      <div v-for="sub in detail.submissions" :key="sub.id" class="practice-sub-row">
        <div class="practice-sub-top">
          <span class="practice-verdict-pill" :class="`is-${sub.status}`">
            {{ PRACTICE_JUDGE_STATUS_LABELS[sub.status] }}
          </span>
          <span class="practice-judge-meta">{{ formatTime(sub.createdAt) }}</span>
        </div>

        <div class="practice-sub-meta">
          <span>用例 {{ sub.passedCount }}/{{ sub.totalCount }}</span>
          <span>判题 {{ sub.durationMs }}ms</span>
          <span>用时 {{ formatMmSs(sub.elapsedSeconds) }}</span>
          <span v-if="sub.isBlindRetry" class="practice-tag-mini practice-blind-pill">盲打</span>
        </div>

        <div v-if="sub.errorMessage" class="practice-case-err">{{ sub.errorMessage }}</div>

        <div class="practice-sub-actions">
          <button
            type="button"
            class="practice-mini-btn"
            :disabled="Boolean(editingDisabled)"
            data-tip="将该次提交代码载入编辑器"
            @click="onLoadClick(sub)"
          >
            <LineIcon name="file-code" :size="11" />
            <span>载入代码</span>
          </button>
          <button
            type="button"
            class="practice-mini-btn"
            data-tip="对比该次提交与当前编辑器代码差异"
            @click="openDiff('current', sub)"
          >
            <LineIcon name="columns" :size="11" />
            <span>与当前对比</span>
          </button>
          <button
            v-if="canCompareSolution"
            type="button"
            class="practice-mini-btn"
            data-tip="对比该次提交与参考实现差异"
            @click="openDiff('solution', sub)"
          >
            <LineIcon name="eye" :size="11" />
            <span>对比参考解</span>
          </button>
        </div>

        <div v-if="confirmLoadId === sub.id" class="practice-sub-confirm">
          <span>覆盖当前代码？</span>
          <div class="practice-card-confirm-btns">
            <button type="button" class="practice-mini-btn" @click="confirmLoadId = null">取消</button>
            <button
              type="button"
              class="practice-mini-btn is-warn"
              :disabled="Boolean(editingDisabled)"
              @click="onConfirmLoad(sub)"
            >
              确认载入
            </button>
          </div>
        </div>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="diffModalProps"
        class="modal-mask practice-diff-mask"
        @mousedown.self="onMaskMouseDown"
        @click.self="onMaskClick"
      >
        <div
          class="practice-diff-dialog"
          role="dialog"
          aria-modal="true"
          :aria-label="diffModalProps.title"
          @mousedown="maskPointerDown = false"
          @mouseup="maskPointerDown = false"
        >
          <InlineDiffViewer
            :title="diffModalProps.title"
            :subtitle="diffModalProps.subtitle"
            :before-text="diffModalProps.beforeText"
            :after-text="diffModalProps.afterText"
            :before-label="diffModalProps.beforeLabel"
            :after-label="diffModalProps.afterLabel"
            :removed-label="diffModalProps.removedLabel"
            :added-label="diffModalProps.addedLabel"
            :full-view-label="diffModalProps.fullViewLabel"
            max-height="min(68vh, calc(100vh - 200px))"
            @close="closeDiff"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 「古法编程」提交历史标签页：
 * - 展示单题最近提交摘要、判题状态与盲打标记
 * - 支持内联二次确认载入历史代码到编辑器，以及通过 InlineDiffViewer 弹窗对比当前代码或已解锁参考解
 */
import type { PracticeProblemDetail, PracticeSubmission } from "@myvibe/core";
import { computed, onDeactivated, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import InlineDiffViewer from "../common/InlineDiffViewer.vue";
import LineIcon from "../icons/LineIcon.vue";
import { formatMmSs } from "./practiceAsyncGuard.js";
import { PRACTICE_JUDGE_STATUS_LABELS } from "./usePracticeController.js";

interface SubmissionDiffState {
  mode: "current" | "solution";
  submission: PracticeSubmission;
}

const props = defineProps<{
  detail: PracticeProblemDetail;
  currentCode: string;
  editingDisabled?: boolean;
}>();

const emit = defineEmits<{
  (e: "load-code", code: string): void;
}>();

const confirmLoadId = ref<string | null>(null);
const diffState = ref<SubmissionDiffState | null>(null);
let maskPointerDown = false;

const canCompareSolution = computed(
  () => !props.detail.solutionLocked && Boolean(props.detail.problem.referenceSolution)
);

const diffModalProps = computed(() => {
  const state = diffState.value;
  if (!state) return null;
  const sub = state.submission;
  const subtitle = `${formatTime(sub.createdAt)} · 用例 ${sub.passedCount}/${sub.totalCount} · 用时 ${formatMmSs(sub.elapsedSeconds)}`;
  const verdict = PRACTICE_JUDGE_STATUS_LABELS[sub.status];
  if (state.mode === "current") {
    return {
      title: `提交与当前代码对比 · ${verdict}`,
      subtitle,
      beforeText: sub.code,
      afterText: props.currentCode,
      beforeLabel: "该次提交",
      afterLabel: "当前编辑器",
      removedLabel: "提交中有 / 当前已改",
      addedLabel: "当前新增",
      fullViewLabel: "当前代码"
    };
  }
  const refSolution = props.detail.problem.referenceSolution || "";
  if (props.detail.solutionLocked || !refSolution) return null;
  return {
    title: `提交与参考实现对比 · ${verdict}`,
    subtitle,
    beforeText: sub.code,
    afterText: refSolution,
    beforeLabel: "我的提交",
    afterLabel: "参考实现",
    removedLabel: "提交多余/不同",
    addedLabel: "参考实现",
    fullViewLabel: "参考实现全文"
  };
});

function onLoadClick(sub: PracticeSubmission): void {
  if (props.editingDisabled) return;
  if (sub.code === props.currentCode) {
    confirmLoadId.value = null;
    emit("load-code", sub.code);
    return;
  }
  confirmLoadId.value = confirmLoadId.value === sub.id ? null : sub.id;
}

function onConfirmLoad(sub: PracticeSubmission): void {
  if (props.editingDisabled) return;
  confirmLoadId.value = null;
  emit("load-code", sub.code);
}

function closeDiff(): void {
  maskPointerDown = false;
  diffState.value = null;
}

function openDiff(mode: "current" | "solution", submission: PracticeSubmission): void {
  if (mode === "solution" && !canCompareSolution.value) return;
  maskPointerDown = false;
  diffState.value = { mode, submission };
}

function onMaskMouseDown(e: MouseEvent): void {
  if (e.button === 0) maskPointerDown = true;
}

function onMaskClick(): void {
  const shouldClose = maskPointerDown;
  maskPointerDown = false;
  if (shouldClose) closeDiff();
}

function onDiffKeyDown(e: KeyboardEvent): void {
  if (e.isComposing || !diffModalProps.value || e.key !== "Escape") return;
  if (document.querySelector(".global-search-mask, .mv-lightbox-backdrop")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  closeDiff();
}

useActiveDomListeners(() => {
  window.addEventListener("keydown", onDiffKeyDown, true);
  return () => window.removeEventListener("keydown", onDiffKeyDown, true);
});

watch(
  [
    () => props.detail.problem.id,
    () => props.detail.solutionLocked,
    () => props.detail.submissions[0]?.id ?? "",
    () => props.detail.submissions.length
  ],
  ([nextId, locked], [prevId]) => {
    confirmLoadId.value = null;
    if (nextId !== prevId) {
      closeDiff();
      return;
    }
    if (locked && diffState.value?.mode === "solution") {
      closeDiff();
    }
  }
);

onDeactivated(() => {
  confirmLoadId.value = null;
  closeDiff();
});

function formatTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
</script>
