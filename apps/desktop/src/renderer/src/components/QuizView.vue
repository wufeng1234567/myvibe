<template>
  <div class="quiz-workbench" :class="{ 'is-side-collapsed': sideCollapsed }">
    <QuizSidebar
      v-if="!sideCollapsed"
      :banks="banks"
      :selected-bank-id="selectedBankId"
      :loading="loading"
      @select="selectBank"
      @remove="removeBank"
      @rename="renameBank"
      @refresh="reloadBanks"
      @collapse="sideCollapsed = true"
      @open-import="importModalOpen = true"
      @import-sample="handleImportRequest({ kind: 'sample' })"
    />

    <PaneResizer
      v-if="!sideCollapsed"
      storage-key="myvibe:pane-width:quiz-side"
      css-var="--quiz-side-width"
      :default-width="268"
      :min-width="200"
      :max-width="460"
      :min-opposite-width="640"
      clear-var-on-reset
      target-selector=".quiz-side"
      title="拖拽调整题库栏宽度（双击恢复默认）"
    />

    <section ref="mainRef" class="quiz-main" @scroll.passive="onMainScroll">
      <template v-if="detail">
        <header class="quiz-head">
          <button
            v-if="sideCollapsed"
            type="button"
            class="quiz-icon-ghost quiz-side-expand-btn"
            data-tip="展开题库栏"
            aria-label="展开题库栏"
            @click="sideCollapsed = false"
          >
            <LineIcon name="chevron-right" :size="15" />
          </button>
          <div class="quiz-head-text">
            <h1 class="quiz-title" :title="detail.meta.name">{{ detail.meta.name }}</h1>
            <p class="quiz-desc">
              <span class="quiz-desc-text">{{ detail.meta.description || "题库刷题" }}</span>
              <template v-if="detail.meta.sourceFile">
                <span class="quiz-desc-sep" aria-hidden="true">·</span>
                <span class="quiz-source-file" :title="detail.meta.sourceFile">来源：{{ sourceFileBase }}</span>
              </template>
            </p>
          </div>
          <div class="quiz-head-stats">
            已答 {{ progress?.answered ?? 0 }} / {{ detail.meta.questionCount }} · 正确率 {{ progress?.accuracy ?? 0 }}% · 收藏 {{ favoriteIds.length }}
          </div>
        </header>

        <QuizToolbar
          :answer-mode="answerMode"
          :view-mode="viewMode"
          :shuffle-questions="settings.shuffleQuestions"
          :shuffle-options="settings.shuffleOptions"
          :round-limit="roundLimit"
          :is-exam="isExam"
          :exam-submitted="examSubmitted"
          :exam-submitting="examSubmitting"
          :exam-elapsed-text="examElapsedText"
          :exam-limit-minutes="examLimitMinutes"
          :exam-countdown="examCountdown"
          :exam-answered-count="examAnsweredCount"
          :exam-gradable-count="examGradableCount"
          :queue-count="queue.length"
          :wrong-count="progress?.wrongQuestionIds.length ?? 0"
          :wrong-only-active="wrongOnlyActive"
          :exporting-note="exportingNote"
          :round-notice="roundNotice"
          :selected-types="effectiveSelectedTypes"
          :type-options="availableBaseTypes"
          :tag-filter="tagFilter"
          :available-tags="availableTags"
          :wrong-filter="wrongFilter"
          :wrong-still-count="wrongStats.stillWrong"
          :wrong-recovered-count="wrongStats.recovered"
          :sort-by="sortBy"
          :untouched-only="untouchedOnly"
          :favorite-only="favoriteOnly"
          :missing-answer-only="missingAnswerOnly"
          :missing-answer-count="missingAnswerCount"
          :keyword="keyword"
          :matched-count="visibleEntries.length"
          @set-answer-mode="setAnswerMode"
          @set-view-mode="setViewMode"
          @toggle-type="toggleTypeFilter"
          @set-tag="setTagFilter"
          @set-wrong-filter="setWrongFilter"
          @set-sort-by="setSortBy"
          @toggle-untouched="toggleUntouchedFilter"
          @toggle-favorite="toggleFavoriteFilter"
          @toggle-missing="toggleMissingFilter"
          @clear-filters="clearAllFilters"
          @update:keyword="keyword = $event"
          @shuffle-questions-change="onShuffleQuestionsModel"
          @shuffle-options-change="onShuffleOptionsModel"
          @save-round-limit="onRoundLimitModel"
          @set-exam-limit="setExamLimitMinutes"
          @begin-round="redrawRound"
          @submit-exam="submitExam"
          @export-mistakes="exportMistakes('bank')"
          @export-docs="exportModalOpen = true"
          @export-bank="exportBankJson"
          @open-import="importModalOpen = true"
          @clear-wrong="clearAllWrongBook"
          @clear-progress="clearProgress"
        />

        <div v-if="visibleEntries.length > 0" class="quiz-questions" :class="{ 'is-waterfall': viewMode === 'waterfall' }">
          <QuizCard
            v-for="(entry, renderIdx) in renderedEntries"
            :key="entry.q.id"
            :q="entry.q"
            :index="entry.i"
            :total="queue.length"
            :is-current="entry.i === cursor"
            :view-mode="viewMode"
            :mode="answerMode"
            :exam-submitted="examSubmitted"
            :display-keys="displayKeysFor(entry.q)"
            :selected-keys="answers[entry.q.id] || []"
            :fill-values="entry.q.type === 'fill' ? readFillValues(entry.q, fillAnswers) : []"
            :short-text="fillAnswers[entry.q.id] || ''"
            :outcome="outcomes[entry.q.id]"
            :short-submitted="hasShortSubmitted(entry.q.id)"
            :favorite="isFavorite(entry.q.id)"
            :in-wrong-book="isInWrongBook(entry.q.id)"
            :wrong-count="wrongCountFor(entry.q.id)"
            :wrong-status="wrongStatusFor(entry.q.id)"
            :source-file="detail.meta.sourceFile"
            :busy="examSubmitting"
            :show-group-header="shouldShowGroupHeader(renderIdx)"
            :grouped-follow="isGroupedFollow(renderIdx)"
            @toggle-option="toggleOptionFor"
            @update-short="updateFill"
            @update-blank="updateBlank"
            @submit-answer="submitAnswerFor"
            @submit-short="submitShortAnswer"
            @self-assess="selfAssessShort"
            @redo-short="redoShort"
            @redo-question="redoQuestion"
            @next="nextQuestion"
            @toggle-favorite="toggleFavorite"
            @remove-wrong="removeFromWrongBook"
            @edit="editingQuestion = $event"
          />
          <div
            v-if="viewMode === 'waterfall' && renderedEntries.length < visibleEntries.length"
            class="quiz-waterfall-more"
          >
            <button type="button" class="btn btn-sm quiz-waterfall-more-btn" @click="loadMoreWaterfall">
              加载更多题目（已显示 {{ renderedEntries.length }} / {{ visibleEntries.length }} 题）
            </button>
          </div>
        </div>

        <div v-else class="quiz-empty quiz-main-empty">
          <p v-if="wrongOnlyActive && queue.length === 0">错题已全部移出，没有剩余错题。</p>
          <p v-else-if="keyword.trim() && queue.length > 0">当前关键词在本轮没有匹配题目。</p>
          <p v-else>当前没有可显示的题目，可清空筛选条件或导入新题目。</p>
          <div class="quiz-empty-btns">
            <button v-if="wrongOnlyActive && queue.length === 0" type="button" class="btn btn-primary btn-sm" @click="redrawRound(false)">返回正常练习</button>
            <template v-else>
              <button type="button" class="btn btn-primary btn-sm" @click="resetFiltersAndDraw">清空筛选并抽题</button>
              <button type="button" class="btn btn-sm" @click="importModalOpen = true">导入 / 模板</button>
            </template>
          </div>
        </div>
      </template>

      <template v-else>
        <header v-if="sideCollapsed" class="quiz-head quiz-head-empty">
          <button
            type="button"
            class="quiz-icon-ghost quiz-side-expand-btn"
            data-tip="展开题库栏"
            aria-label="展开题库栏"
            @click="sideCollapsed = false"
          >
            <LineIcon name="chevron-right" :size="15" />
          </button>
        </header>
        <div class="quiz-empty quiz-main-empty">
          <p>从左侧选择题库开始刷题，或导入你的 JSON 题库。</p>
          <div class="quiz-empty-btns">
            <button type="button" class="btn btn-primary" @click="importModalOpen = true">导入 / 模板</button>
          </div>
        </div>
      </template>
    </section>

    <PaneResizer
      v-if="detail && queue.length > 0"
      storage-key="myvibe:pane-width:quiz-sheet"
      css-var="--quiz-sheet-width"
      :default-width="238"
      :min-width="188"
      :max-width="440"
      :min-opposite-width="640"
      clear-var-on-reset
      reverse
      target-selector=".quiz-answer-sheet"
      title="拖拽调整答题卡宽度（双击恢复默认）"
    />

    <QuizAnswerSheet
      v-if="detail && queue.length > 0"
      :groups="answerSheetGroups"
      :total-bank-count="detail.meta.questionCount"
      :round-answered-count="roundAnsweredCount"
      :round-total-count="queue.length"
      :wrong-only-active="wrongOnlyActive"
      :cursor="cursor"
      :progress="progress"
      :favorite-count="favoriteIds.length"
      :last-answered-text="lastAnsweredText"
      :status-of="statusOf"
      :wrong-count-of="wrongCountFor"
      :weak-tags="weakTags"
      :wrong-stats="wrongStats"
      :active-tag="tagFilter"
      :show-summary="showSummary"
      :is-exam="isExam"
      :round-correct="roundCorrect"
      :round-wrong="roundWrong"
      :round-accuracy="roundAccuracy"
      :pending-short="shortPendingAssess"
      :missing-count="roundMissingCount"
      :elapsed-text="examElapsedText"
      :exporting="exportingNote"
      @jump="jumpToQuestion"
      @check-complete="checkRoundComplete"
      @scroll-top="scrollMainToEdge('top')"
      @scroll-bottom="scrollMainToEdge('bottom')"
      @retry-round="redrawRound(false)"
      @retry-wrong="retryRoundWrong"
      @export-wrong="exportMistakes('round')"
      @clear-wrong="clearAllWrongBook"
      @clear-recovered="clearRecoveredWrong"
      @filter-tag="setTagFilter"
    />

    <QuizImportModal
      :visible="importModalOpen"
      :current-bank-id="detail?.meta.id ?? null"
      :current-bank-name="detail?.meta.name ?? ''"
      :busy="importBusy"
      :receipt="importReceipt"
      :error="importError"
      @close="importModalOpen = false"
      @clear-feedback="clearImportFeedback"
      @submit="handleImportRequest"
    />
    <QuizExportModal
      :visible="exportModalOpen"
      :round-count="queue.length"
      :bank-count="detail?.meta.questionCount ?? 0"
      :shuffle-questions="settings.shuffleQuestions"
      :shuffle-options="settings.shuffleOptions"
      :wrong-only-active="wrongOnlyActive"
      :busy="exportDocsBusy"
      @close="exportModalOpen = false"
      @export="handleExportDocuments"
    />
    <QuizEditQuestionModal
      :question="editingQuestion"
      :busy="savingEdit"
      @close="editingQuestion = null"
      @save="saveEditedQuestion"
      @delete="deleteQuestion"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import { computeSheetStatus, computeWeakTagInsights, readFillValues } from "./quiz/quizRoundHelpers.js";
import { useQuizController } from "./quiz/useQuizController.js";
import QuizSidebar from "./quiz/QuizSidebar.vue";
import QuizToolbar from "./quiz/QuizToolbar.vue";
import QuizCard from "./quiz/QuizCard.vue";
import QuizAnswerSheet from "./quiz/QuizAnswerSheet.vue";
import QuizImportModal from "./quiz/QuizImportModal.vue";
import QuizExportModal from "./quiz/QuizExportModal.vue";
import QuizEditQuestionModal from "./quiz/QuizEditQuestionModal.vue";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";
import "./quizView.css";

const emit = defineEmits<{ (e: "notify", msg: string, isError?: boolean): void }>();
const {
  loading, banks, selectedBankId, detail, progress, settings, roundLimit, viewMode, waterfallScrollTop, jumpScrollTick, snapshotRestoreTick, sideCollapsed,
  queue, cursor, answers, fillAnswers, outcomes, shortSubmittedIds, examSubmitted, examSubmitting, examElapsedText, examLimitMinutes, examCountdown, examAnsweredCount, examGradableCount,
  exportingNote, savingEdit, wrongOnlyActive, tagFilter, keyword, untouchedOnly, favoriteOnly, missingAnswerOnly, wrongFilter, sortBy, missingAnswerCount, roundMissingCount,
  importModalOpen, exportModalOpen, exportDocsBusy, importBusy, importReceipt, importError, editingQuestion,
  answerMode, isExam, effectiveSelectedTypes, favoriteIds, wrongStats, questionById, visibleEntries, showSummary, roundNotice,
  roundAnsweredCount, roundCorrect, roundWrong, roundAccuracy, shortPendingAssess, availableTags, availableBaseTypes, answerSheetGroups, lastAnsweredText,
  init, reloadBanks, selectBank, removeBank, renameBank, beginRound, redrawRound, retryRoundWrong, setAnswerMode, setViewMode, saveRoundLimit, setExamLimitMinutes,
  toggleTypeFilter, toggleUntouchedFilter, toggleFavoriteFilter, toggleMissingFilter, setTagFilter, setWrongFilter, setSortBy, onShuffleOptionsChange, onShuffleQuestionsChange,
  displayKeysFor, isFavorite, isInWrongBook, wrongCountFor, wrongStatusFor, hasShortSubmitted, toggleOptionFor, updateFill, updateBlank,
  submitAnswerFor, submitShortAnswer, redoShort, redoQuestion, selfAssessShort, submitExam, toggleFavorite,
  removeFromWrongBook, clearAllWrongBook, clearRecoveredWrong,
  saveEditedQuestion, deleteQuestion, exportBankJson, handleExportDocuments, clearImportFeedback, handleImportRequest, exportMistakes, clearProgress,
  nextQuestion, jumpToQuestion, clearAllFilters, syncWaterfallView, flushPendingSnapshot
} = useQuizController((msg, isError) => emit("notify", msg, isError));

const WATERFALL_BATCH_SIZE = 40;
const waterfallLimit = ref(WATERFALL_BATCH_SIZE);
const renderedEntries = computed(() =>
  viewMode.value === "waterfall" ? visibleEntries.value.slice(0, waterfallLimit.value) : visibleEntries.value
);

function shouldShowGroupHeader(renderIdx: number): boolean {
  const entry = renderedEntries.value[renderIdx];
  const gid = entry?.q.groupId;
  if (!gid) return false;
  if (viewMode.value === "single") return true;
  if (renderIdx === 0 || renderedEntries.value[renderIdx - 1]?.q.groupId !== gid) return true;
  // 若同组前面连续条目均未携带标题/材料，则在本条首次补出共享材料
  const hasMaterial = Boolean(entry.q.groupTitle || entry.q.groupContext);
  if (!hasMaterial) return false;
  for (let k = renderIdx - 1; k >= 0 && renderedEntries.value[k]?.q.groupId === gid; k -= 1) {
    const prevQ = renderedEntries.value[k].q;
    if (prevQ.groupTitle || prevQ.groupContext) return false;
  }
  return true;
}

function isGroupedFollow(renderIdx: number): boolean {
  const entry = renderedEntries.value[renderIdx];
  const gid = entry?.q.groupId;
  if (!gid || viewMode.value === "single" || renderIdx === 0) return false;
  return renderedEntries.value[renderIdx - 1]?.q.groupId === gid;
}

function targetPositionForCursor(): number {
  const pos = visibleEntries.value.findIndex((e) => e.i === cursor.value);
  return pos >= 0 ? pos : Math.max(0, cursor.value);
}

function resetWaterfallLimit(): void {
  waterfallLimit.value = Math.max(WATERFALL_BATCH_SIZE, targetPositionForCursor() + 20);
}

function loadMoreWaterfall(): void {
  waterfallLimit.value = Math.min(visibleEntries.value.length, waterfallLimit.value + WATERFALL_BATCH_SIZE);
}

function maybeLoadMoreWaterfall(): void {
  if (viewMode.value !== "waterfall") return;
  const container = mainRef.value;
  if (!container) return;
  if (
    waterfallLimit.value < visibleEntries.value.length &&
    container.scrollTop + container.clientHeight >= container.scrollHeight - 600
  ) {
    loadMoreWaterfall();
  }
}

watch([selectedBankId, queue, viewMode], () => {
  if (viewMode.value === "waterfall") resetWaterfallLimit();
});

const sourceFileBase = computed(() => {
  const base = (detail.value?.meta.sourceFile || "").split(/[\\/]/).pop() || "";
  return base.replace(/\.(?:docx?|pdf|md|txt|json|xlsx?|csv|pptx?|html?|xml)$/i, "") || base;
});
const weakTags = computed(() =>
  detail.value ? computeWeakTagInsights(detail.value.questions, progress.value?.records ?? {}) : []
);

const mainRef = ref<HTMLElement | null>(null);
const skipAnchorRestore = ref(false);
let scrollTimer: number | undefined;
let scrollLastRun = 0;
let applyingRestore = false;
let jumpLock = false;
let jumpLockTimer: number | undefined;
let jumpScrollEndEl: HTMLElement | null = null;

useScrollAnchor(
  () => `quiz:main:${selectedBankId.value}:${wrongOnlyActive.value ? "wrong" : "norm"}:${viewMode.value}`,
  mainRef,
  { skipRestore: () => skipAnchorRestore.value }
);

function runWaterfallSync(): void {
  if (viewMode.value !== "waterfall" || jumpLock) return;
  const container = mainRef.value;
  if (!container) return;
  maybeLoadMoreWaterfall();
  const focusLine = container.getBoundingClientRect().top + Math.min(container.clientHeight * 0.32, 240);
  const entries = renderedEntries.value;
  let topIndex = -1;
  for (const entry of entries) {
    const el = document.getElementById(`quiz-q-${entry.q.id}`);
    if (!el) continue;
    if (el.getBoundingClientRect().bottom > focusLine) {
      topIndex = entry.i;
      break;
    }
  }
  if (topIndex < 0 || container.scrollTop + container.clientHeight >= container.scrollHeight - 16) {
    for (let k = entries.length - 1; k >= 0; k--) {
      if (document.getElementById(`quiz-q-${entries[k].q.id}`)) {
        topIndex = entries[k].i;
        break;
      }
    }
  }
  syncWaterfallView(topIndex, container.scrollTop);
}

function clearJumpLock(): void {
  jumpLock = false;
  if (jumpLockTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(jumpLockTimer);
    jumpLockTimer = undefined;
  }
  if (jumpScrollEndEl) {
    jumpScrollEndEl.removeEventListener("scrollend", endJumpLock);
    jumpScrollEndEl = null;
  }
}

function endJumpLock(): void {
  if (!jumpLock) return;
  const scrollTop = mainRef.value ? mainRef.value.scrollTop : waterfallScrollTop.value;
  clearJumpLock();
  syncWaterfallView(cursor.value, scrollTop);
}

async function onJumpScroll(): Promise<void> {
  if (viewMode.value !== "waterfall" || typeof window === "undefined") return;
  const tick = jumpScrollTick.value;
  if (scrollTimer !== undefined) {
    window.clearTimeout(scrollTimer);
    scrollTimer = undefined;
  }
  const targetPos = visibleEntries.value.findIndex((e) => e.i === cursor.value);
  if (targetPos >= 0 && targetPos >= waterfallLimit.value) {
    waterfallLimit.value = Math.min(visibleEntries.value.length, Math.max(waterfallLimit.value, targetPos + 20));
    await nextTick();
    if (tick !== jumpScrollTick.value) return;
  }
  const container = mainRef.value;
  if (!container || viewMode.value !== "waterfall") return;
  const qid = queue.value[cursor.value];
  const card = qid ? document.getElementById(`quiz-q-${qid}`) : null;
  const cardRect = card?.getBoundingClientRect();
  if (!cardRect) {
    syncWaterfallView(cursor.value, container.scrollTop);
    return;
  }
  clearJumpLock();
  jumpLock = true;
  jumpScrollEndEl = container;
  container.addEventListener("scrollend", endJumpLock);
  jumpLockTimer = window.setTimeout(endJumpLock, 650);
  const containerRect = container.getBoundingClientRect();
  const top = Math.max(0, container.scrollTop + cardRect.top - containerRect.top - 16);
  syncWaterfallView(cursor.value, top);
  container.scrollTo({ top, behavior: "smooth" });
}

watch(jumpScrollTick, onJumpScroll);

function onMainScroll(): void {
  if (applyingRestore || jumpLock || viewMode.value !== "waterfall" || typeof window === "undefined") return;
  const now = Date.now();
  const wait = 200 - (now - scrollLastRun);
  if (wait <= 0) {
    scrollLastRun = now;
    runWaterfallSync();
    return;
  }
  if (scrollTimer !== undefined) return;
  scrollTimer = window.setTimeout(() => {
    scrollTimer = undefined;
    scrollLastRun = Date.now();
    runWaterfallSync();
  }, wait);
}

function applyRestoredScroll(): void {
  if (viewMode.value !== "waterfall" || typeof document === "undefined") return;
  const container = mainRef.value;
  if (!container) return;
  const savedTop = waterfallScrollTop.value;
  if (savedTop > 0) {
    container.scrollTop = savedTop;
    return;
  }
  const qid = queue.value[cursor.value];
  const card = qid ? document.getElementById(`quiz-q-${qid}`) : null;
  if (!card) return;
  const delta = card.getBoundingClientRect().top - container.getBoundingClientRect().top;
  container.scrollTop = Math.max(0, container.scrollTop + delta - 12);
}

watch(snapshotRestoreTick, () => {
  resetWaterfallLimit();
  applyingRestore = true;
  skipAnchorRestore.value = true;
  void nextTick(() => {
    applyRestoredScroll();
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        applyRestoredScroll();
        window.requestAnimationFrame(() => {
          applyRestoredScroll();
          applyingRestore = false;
          skipAnchorRestore.value = false;
        });
      });
    } else {
      applyingRestore = false;
      skipAnchorRestore.value = false;
    }
  });
});

function flushWaterfallSync(): void {
  if (scrollTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(scrollTimer);
    scrollTimer = undefined;
    runWaterfallSync();
  }
  flushPendingSnapshot();
}

onDeactivated(() => flushWaterfallSync());

onBeforeUnmount(() => {
  flushWaterfallSync();
  clearJumpLock();
  if (typeof window !== "undefined") window.removeEventListener("beforeunload", flushWaterfallSync);
});

function onShuffleQuestionsModel(val: boolean): void { settings.value.shuffleQuestions = val; void onShuffleQuestionsChange(); }
function onShuffleOptionsModel(val: boolean): void { settings.value.shuffleOptions = val; void onShuffleOptionsChange(); }
function onRoundLimitModel(val: number): void { roundLimit.value = val; void saveRoundLimit(); }

function statusOf(qid: string): string {
  return computeSheetStatus({
    q: questionById.value.get(qid),
    qid,
    outcomes: outcomes.value,
    shortSubmittedIds: shortSubmittedIds.value,
    isExam: isExam.value,
    examSubmitted: examSubmitted.value,
    answers: answers.value,
    fillAnswers: fillAnswers.value
  });
}

async function scrollMainToEdge(edge: "top" | "bottom"): Promise<void> {
  const container = mainRef.value;
  if (!container) return;
  if (edge === "bottom" && viewMode.value === "waterfall" && waterfallLimit.value < visibleEntries.value.length) {
    waterfallLimit.value = visibleEntries.value.length;
    await nextTick();
  }
  clearJumpLock();
  const top = edge === "top" ? 0 : Math.max(0, container.scrollHeight - container.clientHeight);
  container.scrollTo({ top, behavior: "smooth" });
  if (viewMode.value === "waterfall") {
    const targetIdx = edge === "top" ? 0 : Math.max(0, queue.value.length - 1);
    syncWaterfallView(targetIdx, top);
  }
}

function checkRoundComplete(): void {
  if (queue.value.length === 0) {
    emit("notify", "当前没有题目");
    return;
  }
  if (answerMode.value === "review") {
    emit("notify", `背题模式共 ${queue.value.length} 题，无需作答`);
    return;
  }
  const todoIndices = queue.value
    .map((id, i) => (statusOf(id) === "todo" ? i : -1))
    .filter((i) => i >= 0);
  if (todoIndices.length > 0) {
    const nextIdx = todoIndices.find((i) => i > cursor.value) ?? todoIndices[0];
    jumpToQuestion(nextIdx);
    emit("notify", `还有 ${todoIndices.length} 题未答，已定位第 ${nextIdx + 1} 题`);
    return;
  }
  if (isExam.value && !examSubmitted.value) {
    emit("notify", "可判分题已全部作答，请点击上方「交卷」出分");
    return;
  }
  const shortPendingIdx = queue.value.findIndex((id) => {
    const q = questionById.value.get(id);
    return Boolean(q && q.type === "short" && q.answer.length > 0 && hasShortSubmitted(id) && !outcomes.value[id]);
  });
  if (shortPendingIdx >= 0) {
    jumpToQuestion(shortPendingIdx);
    emit("notify", `还有 ${shortPendingAssess.value} 道主观题待自评，已定位第 ${shortPendingIdx + 1} 题`);
    return;
  }
  const extra = roundMissingCount.value > 0 ? `（另 ${roundMissingCount.value} 题待补）` : "";
  emit("notify", `已全部完成：对 ${roundCorrect.value} · 错 ${roundWrong.value} · 正确率 ${roundAccuracy.value}%${extra}`);
}

async function resetFiltersAndDraw(): Promise<void> {
  await clearAllFilters();
}

onMounted(() => {
  if (typeof window !== "undefined") window.addEventListener("beforeunload", flushWaterfallSync);
  void init();
});
</script>
