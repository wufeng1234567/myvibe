<template>
  <div class="quiz-toolbar-wrap">
    <div class="quiz-toolbar">
      <div class="quiz-toolbar-group">
        <span class="quiz-view-switch" role="group" aria-label="答题模式">
          <button type="button" class="quiz-view-btn" :class="{ active: answerMode === 'practice' }" title="练习判分" @click="emit('set-answer-mode', 'practice')">刷题</button>
          <button type="button" class="quiz-view-btn" :class="{ active: answerMode === 'exam' }" title="只作答不判分，交卷统一出分" @click="emit('set-answer-mode', 'exam')">模拟考试</button>
          <button type="button" class="quiz-view-btn" :class="{ active: answerMode === 'review' }" title="直接看答案与解析" @click="emit('set-answer-mode', 'review')">背题</button>
        </span>

        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'is-active-btn': filtersOpen || activeFilterCount > 0 }"
          :aria-expanded="filtersOpen"
          @click="filtersOpen = !filtersOpen"
        >筛选<span v-if="activeFilterCount > 0"> · {{ activeFilterCount }}</span></button>

        <button
          type="button"
          class="btn btn-sm quiz-wrong-btn"
          :class="{ 'is-wrong-active': wrongOnlyActive }"
          :disabled="!wrongOnlyActive && wrongCount === 0"
          :title="wrongOnlyActive ? '点击退出错题专练并回到正常抽题' : wrongCount > 0 ? '只刷错题本中的题目' : '暂无错题'"
          @click="onBeginRound(!wrongOnlyActive)"
        >{{ wrongOnlyActive ? `错题专练 (${queueCount}) ×` : `刷错题 (${wrongCount})` }}</button>

        <div ref="settingsWrapRef" class="quiz-menu-wrap">
          <button type="button" class="btn btn-sm" :class="{ 'is-active-btn': openMenu === 'settings' }" :aria-expanded="openMenu === 'settings'" @click="toggleMenu('settings')">出题设置 ▾</button>
          <div v-if="openMenu === 'settings'" class="quiz-popover quiz-settings-popover">
            <div class="quiz-pop-row">
              <span class="quiz-pop-label">显示方式</span>
              <span class="quiz-view-switch" role="group" aria-label="显示方式">
                <button type="button" class="quiz-view-btn" :class="{ active: viewMode === 'waterfall' }" @click="emit('set-view-mode', 'waterfall')">瀑布流</button>
                <button type="button" class="quiz-view-btn" :class="{ active: viewMode === 'single' }" @click="emit('set-view-mode', 'single')">逐题</button>
              </span>
            </div>
            <label class="quiz-check quiz-pop-check"><input :checked="shuffleQuestions" type="checkbox" @change="onShuffleQuestions" />随机顺序</label>
            <label class="quiz-check quiz-pop-check"><input :checked="shuffleOptions" type="checkbox" @change="onShuffleOptions" />选项乱序</label>
            <div class="quiz-pop-row">
              <label class="quiz-pop-label" for="quiz-round-limit-select">本次题量</label>
              <select id="quiz-round-limit-select" :value="roundLimit" class="quiz-select" @change="onLimitChange">
                <option :value="0">全部</option><option :value="10">10</option><option :value="20">20</option><option :value="50">50</option>
              </select>
            </div>
            <div v-if="isExam" class="quiz-pop-row">
              <label class="quiz-pop-label" for="quiz-exam-limit-select">考试限时</label>
              <select id="quiz-exam-limit-select" :value="examLimitMinutes ?? 0" class="quiz-select" @change="onExamLimitChange">
                <option :value="0">不限时</option>
                <option :value="15">15 分钟</option>
                <option :value="30">30 分钟</option>
                <option :value="45">45 分钟</option>
                <option :value="60">60 分钟</option>
              </select>
            </div>
            <button type="button" class="btn btn-sm quiz-pop-full" @click="onBeginRound(false)">重新抽题</button>
            <details class="quiz-shortcut-details">
              <summary class="quiz-shortcut-summary">快捷键说明</summary>
              <ul class="quiz-shortcut-list">
                <li><span class="quiz-shortcut-keys"><kbd>←</kbd><kbd>→</kbd></span><span>切题</span></li>
                <li><span class="quiz-shortcut-keys"><kbd>1-4</kbd><kbd>A-D</kbd></span><span>逐题选选项</span></li>
                <li><span class="quiz-shortcut-keys"><kbd>Enter</kbd></span><span>提交</span></li>
                <li><span class="quiz-shortcut-keys"><kbd>Ctrl+Enter</kbd></span><span>主观题提交</span></li>
                <li><span class="quiz-shortcut-keys"><kbd>Esc</kbd></span><span>关闭弹窗</span></li>
              </ul>
            </details>
          </div>
        </div>
        <button
          v-if="roundNotice"
          type="button"
          class="quiz-stale-hint quiz-stale-btn"
          title="旧快照题量与当前设置不同，点击按新设置重抽"
          @click="onBeginRound(false)"
        >{{ roundNotice }} · 重抽</button>
      </div>

      <div class="quiz-toolbar-group quiz-toolbar-right">
        <template v-if="isExam">
          <span
            class="quiz-exam-timer"
            :class="{
              'is-warn': (examLimitMinutes ?? 0) > 0 && examCountdown?.isWarning,
              'is-overtime': (examLimitMinutes ?? 0) > 0 && examCountdown?.isOvertime
            }"
            :title="(examLimitMinutes ?? 0) > 0 ? `考试限时 ${examLimitMinutes} 分钟` : '考试计时'"
          >⏱ {{ (examLimitMinutes ?? 0) > 0 && examCountdown ? examCountdown.text : examElapsedText }}</span>
          <button v-if="!examSubmitted" type="button" class="btn btn-primary btn-sm" :disabled="examSubmitting || (examGradableCount ?? queueCount) === 0" @click="emit('submit-exam')">
            {{ examSubmitting ? "交卷中…" : `交卷 (已答 ${examAnsweredCount}/${examGradableCount ?? queueCount})` }}
          </button>
          <span v-else class="quiz-tag">已交卷</span>
        </template>

        <div ref="moreWrapRef" class="quiz-menu-wrap">
          <button type="button" class="btn btn-sm" :class="{ 'is-active-btn': openMenu === 'more' }" :aria-expanded="openMenu === 'more'" @click="toggleMenu('more')">更多 ▾</button>
          <div v-if="openMenu === 'more'" class="quiz-popover quiz-more-menu">
            <button type="button" class="quiz-menu-item" :disabled="wrongCount === 0 || exportingNote" @click="onMenuAction('export')">{{ exportingNote ? "导出中…" : "导出错题笔记" }}</button>
            <button type="button" class="quiz-menu-item" @click="onMenuAction('export-docs')">导出 Word / PDF…</button>
            <button type="button" class="quiz-menu-item" @click="onMenuAction('export-bank')">导出题库 JSON</button>
            <button type="button" class="quiz-menu-item" @click="onMenuAction('import')">导入 / 追加题目</button>
            <div class="quiz-menu-divider" role="separator" />
            <button type="button" class="quiz-menu-item is-danger" :disabled="wrongCount === 0" @click="onMenuAction('clear-wrong')">清空错题 ({{ wrongCount }})</button>
            <button type="button" class="quiz-menu-item is-danger" @click="onMenuAction('clear')">清除进度</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="filtersOpen" class="quiz-filter-bar">
      <div v-if="renderedTypeOptions.length > 0" class="quiz-chip-group">
        <button
          v-for="chip in renderedTypeOptions"
          :key="chip.value"
          type="button"
          class="quiz-chip"
          :class="{ active: selectedTypes.includes(chip.value) }"
          @click="emit('toggle-type', chip.value)"
        >{{ chip.label }}<span v-if="chip.count !== undefined" class="quiz-chip-count">{{ chip.count }}</span></button>
      </div>
      <select
        v-if="availableTags.length > 0 || Boolean(tagFilter)"
        :value="tagFilter"
        class="quiz-select"
        aria-label="标签筛选"
        @change="emit('set-tag', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">全部标签</option>
        <option v-if="tagFilter && !availableTags.includes(tagFilter)" :value="tagFilter">{{ tagFilter }}</option>
        <option v-for="t in availableTags" :key="t" :value="t">{{ t }}</option>
      </select>
      <select
        v-if="wrongCount > 0 || Boolean(wrongFilter)"
        :value="wrongFilter || ''"
        class="quiz-select"
        aria-label="错题筛选"
        @change="emit('set-wrong-filter', ($event.target as HTMLSelectElement).value as WrongFilterValue)"
      >
        <option value="">{{ wrongOnlyActive ? `全部错题 (${wrongCount})` : "错题：全部" }}</option>
        <option v-if="!wrongOnlyActive" value="all">错题本 ({{ wrongCount }})</option>
        <option value="still">仍答错 ({{ wrongStillCount ?? 0 }})</option>
        <option value="recovered">已改对 ({{ wrongRecoveredCount ?? 0 }})</option>
      </select>
      <select
        :value="sortBy || ''"
        class="quiz-select"
        aria-label="排序方式"
        @change="emit('set-sort-by', ($event.target as HTMLSelectElement).value as RoundSortValue)"
      >
        <option value="">默认排序</option>
        <option value="wrong-desc">错次最多</option>
        <option value="recent-desc">最近作答</option>
        <option value="recent-asc">最早作答</option>
      </select>
      <label class="quiz-check"><input type="checkbox" :checked="untouchedOnly" @change="emit('toggle-untouched')" />仅未答</label>
      <label class="quiz-check"><input type="checkbox" :checked="favoriteOnly" @change="emit('toggle-favorite')" />仅收藏</label>
      <label v-if="(missingAnswerCount ?? 0) > 0 || missingAnswerOnly" class="quiz-check">
        <input type="checkbox" :checked="missingAnswerOnly" @change="emit('toggle-missing')" />仅待补 ({{ missingAnswerCount ?? 0 }})
      </label>
      <div class="quiz-search-wrap">
        <input v-model="keywordModel" class="quiz-search-input" type="search" placeholder="搜索题干 / 选项 / 解析…" />
        <button v-if="keyword" type="button" class="quiz-search-clear" aria-label="清空搜索" @click="keywordModel = ''">×</button>
      </div>
      <span v-if="keyword.trim()" class="quiz-search-hint">本轮命中 {{ matchedCount }} / {{ queueCount }} 题</span>
      <button v-if="activeFilterCount > 0" type="button" class="btn btn-sm quiz-filter-clear" @click="emit('clear-filters')">清空筛选</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { QuizQuestionType } from "@myvibe/core";
import type { AnswerModeValue, RoundSortValue, WrongFilterValue } from "./quizBridge.js";
import type { ExamCountdown } from "./quizExamAndExport.js";

const props = defineProps<{
  answerMode: AnswerModeValue;
  viewMode: "waterfall" | "single";
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  roundLimit: number;
  isExam: boolean;
  examSubmitted: boolean;
  examSubmitting: boolean;
  examElapsedText: string;
  examLimitMinutes?: number;
  examCountdown?: ExamCountdown;
  examAnsweredCount: number;
  examGradableCount?: number;
  queueCount: number;
  wrongCount: number;
  wrongOnlyActive: boolean;
  exportingNote: boolean;
  roundNotice: string;
  selectedTypes: string[];
  typeOptions?: Array<{ value: QuizQuestionType; label: string; count: number }>;
  tagFilter: string;
  availableTags: string[];
  wrongFilter?: WrongFilterValue;
  wrongStillCount?: number;
  wrongRecoveredCount?: number;
  sortBy?: RoundSortValue;
  untouchedOnly: boolean;
  favoriteOnly: boolean;
  missingAnswerOnly?: boolean;
  missingAnswerCount?: number;
  keyword: string;
  matchedCount: number;
}>();

const emit = defineEmits<{
  (e: "set-answer-mode", mode: AnswerModeValue): void;
  (e: "set-view-mode", mode: "waterfall" | "single"): void;
  (e: "toggle-type", type: QuizQuestionType): void;
  (e: "set-tag", tag: string): void;
  (e: "set-wrong-filter", value: WrongFilterValue): void;
  (e: "set-sort-by", value: RoundSortValue): void;
  (e: "toggle-untouched"): void;
  (e: "toggle-favorite"): void;
  (e: "toggle-missing"): void;
  (e: "clear-filters"): void;
  (e: "update:keyword", value: string): void;
  (e: "shuffle-questions-change", value: boolean): void;
  (e: "shuffle-options-change", value: boolean): void;
  (e: "save-round-limit", value: number): void;
  (e: "set-exam-limit", minutes: number): void;
  (e: "begin-round", wrongOnly: boolean): void;
  (e: "submit-exam"): void;
  (e: "export-mistakes"): void;
  (e: "export-docs"): void;
  (e: "export-bank"): void;
  (e: "open-import"): void;
  (e: "clear-wrong"): void;
  (e: "clear-progress"): void;
}>();

const TYPE_CHIPS: Array<{ value: QuizQuestionType; label: string; count?: number }> = [
  { value: "single", label: "单选" }, { value: "multiple", label: "多选" }, { value: "judge", label: "判断" },
  { value: "fill", label: "填空" }, { value: "short", label: "主观" }
];
const renderedTypeOptions = computed<Array<{ value: QuizQuestionType; label: string; count?: number }>>(() =>
  props.typeOptions ? props.typeOptions : TYPE_CHIPS
);

const filtersOpen = ref(false);
const openMenu = ref<"settings" | "more" | null>(null);
const settingsWrapRef = ref<HTMLElement | null>(null);
const moreWrapRef = ref<HTMLElement | null>(null);

const keywordModel = computed({
  get: () => props.keyword,
  set: (value: string) => emit("update:keyword", value)
});
const activeFilterCount = computed(() => props.selectedTypes.length
  + (props.tagFilter ? 1 : 0)
  + (props.wrongFilter ? 1 : 0)
  + (props.sortBy ? 1 : 0)
  + (props.untouchedOnly ? 1 : 0)
  + (props.favoriteOnly ? 1 : 0)
  + (props.missingAnswerOnly ? 1 : 0)
  + (props.keyword.trim() ? 1 : 0));

function toggleMenu(which: "settings" | "more"): void {
  openMenu.value = openMenu.value === which ? null : which;
}

function onShuffleQuestions(e: Event): void { emit("shuffle-questions-change", (e.target as HTMLInputElement).checked); }
function onShuffleOptions(e: Event): void { emit("shuffle-options-change", (e.target as HTMLInputElement).checked); }
function onLimitChange(e: Event): void { emit("save-round-limit", Number((e.target as HTMLSelectElement).value)); }
function onExamLimitChange(e: Event): void { emit("set-exam-limit", Number((e.target as HTMLSelectElement).value)); }

function onBeginRound(wrongOnly: boolean): void {
  openMenu.value = null;
  emit("begin-round", wrongOnly);
}

function onMenuAction(action: "export" | "export-docs" | "export-bank" | "import" | "clear-wrong" | "clear"): void {
  openMenu.value = null;
  if (action === "export") emit("export-mistakes");
  else if (action === "export-docs") emit("export-docs");
  else if (action === "export-bank") emit("export-bank");
  else if (action === "import") emit("open-import");
  else if (action === "clear-wrong") emit("clear-wrong");
  else emit("clear-progress");
}

function onDocPointerDown(e: PointerEvent): void {
  if (!openMenu.value) return;
  const target = e.target as Node | null;
  if (!target) return;
  const inSettings = settingsWrapRef.value?.contains(target) ?? false;
  const inMore = moreWrapRef.value?.contains(target) ?? false;
  if (!inSettings && !inMore) openMenu.value = null;
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === "Escape") openMenu.value = null;
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown);
  window.addEventListener("keydown", onKeyDown);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown);
  window.removeEventListener("keydown", onKeyDown);
});
</script>
