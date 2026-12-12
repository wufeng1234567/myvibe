<template>
  <aside class="practice-list-pane">
    <div class="practice-list-head">
      <div class="practice-list-title-row">
        <h2 class="practice-list-title">古法题库</h2>
        <span class="badge">{{ countBadgeText }}</span>
      </div>
      <div class="practice-list-actions">
        <button
          type="button"
          class="btn btn-sm btn-icon-only"
          data-tip="收起题库栏"
          aria-label="收起题库栏"
          @click="emit('collapse')"
        >
          <LineIcon name="chevron-left" :size="14" />
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="practice-open-generate"
          data-tip="结合本地文档或指定主题让 AI 出题"
          @click="emit('open-generate')"
        >
          <LineIcon name="sparkles" :size="13" />
          <span>AI 出题</span>
        </button>
      </div>
    </div>

    <div class="practice-list-toolbar">
      <div class="search-box practice-search-box">
        <span class="search-icon"><LineIcon name="search" :size="13" /></span>
        <input
          :value="searchQuery"
          class="input"
          placeholder="搜索题目、标签或关键字..."
          @compositionstart="isComposing = true"
          @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
          @input="onSearchInput(($event.target as HTMLInputElement).value)"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="practice-search-clear"
          data-tip="清空搜索"
          aria-label="清空搜索"
          @click="emit('update:searchQuery', '')"
        >
          <LineIcon name="x" :size="12" />
        </button>
      </div>

      <div class="practice-cat-pills" role="tablist" aria-label="题目分类">
        <button
          v-for="cat in CATEGORY_OPTIONS"
          :key="cat.value"
          type="button"
          role="tab"
          class="practice-cat-pill"
          :class="{ active: category === cat.value }"
          :aria-selected="category === cat.value"
          @click="emit('update:category', cat.value)"
        >
          {{ cat.label }}
        </button>
      </div>

      <div class="practice-filter-selects">
        <select class="practice-select" aria-label="按难度筛选" data-tip="按难度筛选" :value="difficulty" @change="emit('update:difficulty', ($event.target as HTMLSelectElement).value as PracticeDifficultyFilter)">
          <option value="all">难度</option>
          <option value="easy">简单</option>
          <option value="medium">中等</option>
          <option value="hard">困难</option>
        </select>

        <select class="practice-select" aria-label="按练习状态筛选" data-tip="按完成状态筛选" :value="statusFilter" @change="emit('update:statusFilter', ($event.target as HTMLSelectElement).value as PracticeStatusFilter)">
          <option value="all">状态</option>
          <option value="unsolved">未做</option>
          <option value="solved">已通过</option>
          <option value="solution_viewed">待盲打</option>
          <option value="blind_mastered">盲打通关</option>
        </select>

        <select class="practice-select" aria-label="按题目来源筛选" data-tip="按来源筛选" :value="sourceType" @change="emit('update:sourceType', ($event.target as HTMLSelectElement).value as PracticeSourceTypeFilter)">
          <option value="all">来源</option>
          <option value="builtin">内置精选</option>
          <option value="ai_generated">AI 出题</option>
        </select>
      </div>
    </div>

    <div class="practice-list-scroll">
      <template v-if="loading && totalCount === 0">
        <div v-for="n in 5" :key="`sk-${n}`" class="practice-problem-card" aria-hidden="true">
          <div class="card-top">
            <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '68%' : '54%' }" />
            <div class="mv-sk mv-sk-pill" />
          </div>
          <div class="mv-sk mv-sk-path" style="width: 48%; margin-top: 8px" />
        </div>
      </template>

      <div v-else-if="problems.length === 0" class="empty-state">
        <div class="empty-icon-well"><LineIcon name="code" :size="20" /></div>
        <div>{{ totalCount === 0 ? "暂无可用练习题" : "当前筛选条件下无匹配题目" }}</div>
        <button v-if="hasActiveFilters" type="button" class="btn btn-sm" @click="emit('reset-filters')">
          清除筛选条件
        </button>
      </div>

      <div
        v-for="item in problems"
        v-else
        :key="item.id"
        class="practice-problem-card"
        :class="{ selected: selectedId === item.id }"
        @click="onSelectCard(item.id)"
      >
        <div class="practice-card-top">
          <div class="practice-card-title">{{ item.title }}</div>
          <span class="practice-tag-mini practice-status-pill" :class="`is-${item.status}`">
            {{ statusLabel(item) }}
          </span>
        </div>

        <div class="practice-card-foot">
          <div class="practice-card-badges">
            <span class="practice-tag-mini practice-diff-pill" :class="`is-${item.difficulty}`">
              {{ PRACTICE_DIFFICULTY_LABELS[item.difficulty] }}
            </span>
            <span class="practice-tag-mini">{{ PRACTICE_CATEGORY_LABELS[item.category] }}</span>
            <span v-if="item.sourceType === 'ai_generated'" class="practice-tag-mini practice-ai-tag">
              AI
            </span>
            <span
              v-if="item.hasDraft"
              class="practice-draft-dot"
              data-tip="存在未提交草稿"
              aria-label="存在未提交草稿"
            />
          </div>

          <button
            v-if="item.sourceType === 'ai_generated'"
            type="button"
            class="practice-card-del"
            data-tip="删除这道 AI 出题"
            aria-label="删除自定义题目"
            @click.stop="confirmDeleteId = confirmDeleteId === item.id ? null : item.id"
          >
            <LineIcon name="trash" :size="12" />
          </button>
        </div>

        <div v-if="confirmDeleteId === item.id" class="practice-card-confirm" @click.stop>
          <span>删除这道题及提交记录？</span>
          <div class="practice-card-confirm-btns">
            <button type="button" class="practice-mini-btn" @click="confirmDeleteId = null">取消</button>
            <button
              type="button"
              class="practice-mini-btn is-danger"
              @click="onConfirmDelete(item.id)"
            >
              确认删除
            </button>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 「古法编程」左侧可折叠题库列表面板：
 * 提供搜索、分类胶囊、难度/状态/来源下拉筛选、盲打进度角标及 AI 出题卡片内联二次确认删除。
 */
import type { PracticeProblemListItem } from "@myvibe/core";
import { computed, ref } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import {
  PRACTICE_CATEGORY_LABELS,
  PRACTICE_DIFFICULTY_LABELS,
  PRACTICE_STATUS_LABELS,
  type PracticeCategoryFilter,
  type PracticeDifficultyFilter,
  type PracticeSourceTypeFilter,
  type PracticeStatusFilter
} from "./usePracticeController.js";

const CATEGORY_OPTIONS: Array<{ value: PracticeCategoryFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "ts_basics", label: "TS 基础" },
  { value: "node_engineering", label: "Node 工程" },
  { value: "algorithm", label: "算法" }
];

const props = defineProps<{
  problems: PracticeProblemListItem[];
  totalCount: number;
  selectedId: string | null;
  loading: boolean;
  category: PracticeCategoryFilter;
  difficulty: PracticeDifficultyFilter;
  sourceType: PracticeSourceTypeFilter;
  statusFilter: PracticeStatusFilter;
  searchQuery: string;
}>();

const emit = defineEmits<{
  (e: "select", id: string): void;
  (e: "open-generate"): void;
  (e: "collapse"): void;
  (e: "delete-custom", id: string): void;
  (e: "reset-filters"): void;
  (e: "update:category", value: PracticeCategoryFilter): void;
  (e: "update:difficulty", value: PracticeDifficultyFilter): void;
  (e: "update:sourceType", value: PracticeSourceTypeFilter): void;
  (e: "update:statusFilter", value: PracticeStatusFilter): void;
  (e: "update:searchQuery", value: string): void;
}>();

const isComposing = ref(false);
const confirmDeleteId = ref<string | null>(null);

const hasActiveFilters = computed(
  () =>
    props.category !== "all" ||
    props.difficulty !== "all" ||
    props.sourceType !== "all" ||
    props.statusFilter !== "all" ||
    props.searchQuery.trim().length > 0
);

const countBadgeText = computed(() => {
  if (props.loading && props.totalCount === 0) return "加载中";
  if (props.problems.length !== props.totalCount) return `${props.problems.length}/${props.totalCount} 题`;
  return `${props.totalCount} 题`;
});

function statusLabel(item: PracticeProblemListItem): string {
  if (item.blindRetryActive) return "盲打中";
  return PRACTICE_STATUS_LABELS[item.status] || item.status;
}

function onSearchInput(val: string): void {
  if (isComposing.value) return;
  emit("update:searchQuery", val);
}

function onCompositionEnd(val: string): void {
  isComposing.value = false;
  emit("update:searchQuery", val);
}

function onSelectCard(id: string): void {
  if (confirmDeleteId.value && confirmDeleteId.value !== id) confirmDeleteId.value = null;
  emit("select", id);
}

function onConfirmDelete(id: string): void {
  confirmDeleteId.value = null;
  emit("delete-custom", id);
}
</script>
