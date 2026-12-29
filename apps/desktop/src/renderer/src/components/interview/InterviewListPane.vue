<template>
  <aside class="interview-list-pane">
    <div class="interview-list-header">
      <div class="interview-list-title-row">
        <h2 class="interview-list-title">面试题单</h2>
        <span class="badge">{{ questions.length }}/{{ totalCount }}</span>
      </div>
      <div class="interview-list-actions">
        <button
          type="button"
          class="btn btn-sm interview-gen-btn"
          data-tip="按指定主题生成一道反背诵面试题"
          @click="emit('open-generate')"
        >
          <LineIcon name="sparkles" :size="13" />
          <span>AI 出题</span>
        </button>
        <button
          type="button"
          class="interview-collapse-btn"
          data-tip="收起题单"
          aria-label="收起题单"
          @click="emit('collapse')"
        >
          <LineIcon name="chevron-left" :size="14" />
        </button>
      </div>
    </div>

    <div ref="filterAreaRef" class="interview-filter-row">
      <div class="interview-search-toolbar">
        <div class="search-box interview-search-box">
          <span class="search-icon"><LineIcon name="search" :size="13" /></span>
          <input
            :value="query"
            class="input"
            placeholder="搜索题目或考察点…"
            @input="emit('update:query', ($event.target as HTMLInputElement).value)"
          />
          <button
            v-if="query"
            type="button"
            class="interview-search-clear"
            data-tip="清空搜索"
            aria-label="清空搜索"
            @click="emit('update:query', '')"
          >
            <LineIcon name="x" :size="12" />
          </button>
        </div>

        <button
          type="button"
          class="btn btn-sm interview-filter-toggle"
          :class="{ 'is-open': filterOpen, 'has-active': activeFilterCount > 0 }"
          :aria-expanded="filterOpen"
          data-tip="按板块、难度、状态或知识点筛选"
          @click="filterOpen = !filterOpen"
        >
          <LineIcon name="tag" :size="13" />
          <span>筛选</span>
          <span v-if="activeFilterCount > 0" class="interview-filter-badge">{{ activeFilterCount }}</span>
        </button>
      </div>

      <div v-if="!filterOpen && activeFilterCount > 0" class="interview-active-filters">
        <button
          v-if="category !== 'all'"
          type="button"
          class="interview-active-chip"
          @click="emit('update:category', 'all')"
        >
          <span>{{ INTERVIEW_CATEGORY_LABELS[category] }}</span>
          <LineIcon name="x" :size="10" />
        </button>
        <button
          v-if="difficulty !== 'all'"
          type="button"
          class="interview-active-chip"
          @click="emit('update:difficulty', 'all')"
        >
          <span>{{ INTERVIEW_DIFFICULTY_LABELS[difficulty] }}</span>
          <LineIcon name="x" :size="10" />
        </button>
        <button
          v-if="status !== 'all'"
          type="button"
          class="interview-active-chip"
          @click="emit('update:status', 'all')"
        >
          <span>{{ INTERVIEW_STATUS_LABELS[status] }}</span>
          <LineIcon name="x" :size="10" />
        </button>
        <button
          v-for="tag in selectedTags"
          :key="tag"
          type="button"
          class="interview-active-chip"
          @click="emit('toggle-tag', tag)"
        >
          <span>{{ tag }}</span>
          <LineIcon name="x" :size="10" />
        </button>
        <button
          type="button"
          class="interview-filter-link"
          @click="emit('reset-filters')"
        >
          清空
        </button>
      </div>

      <InterviewFilterPanel
        v-if="filterOpen"
        :category="category"
        :difficulty="difficulty"
        :status="status"
        :selected-tags="selectedTags"
        :tag-options="tagOptions"
        :matched-count="questions.length"
        :total-count="totalCount"
        :active-count="activeFilterCount"
        @update:category="emit('update:category', $event)"
        @update:difficulty="emit('update:difficulty', $event)"
        @update:status="emit('update:status', $event)"
        @toggle-tag="emit('toggle-tag', $event)"
        @reset="emit('reset-filters')"
        @close="filterOpen = false"
      />
    </div>

    <div ref="listRef" class="interview-q-list interview-list-scroll list-scroll">
      <div v-if="loading && questions.length === 0" class="interview-q-empty">加载题库中...</div>
      <div v-else-if="questions.length === 0" class="interview-q-empty">
        暂无匹配题目
      </div>
      <div
        v-for="item in questions"
        :key="item.id"
        class="interview-q-card"
        :class="{ 'is-active': item.id === selectedId }"
        @click="onSelectCard(item.id)"
      >
        <div class="interview-q-card-top">
          <span class="interview-q-status-dot" :class="`is-${item.status}`" />
          <div class="interview-q-title">{{ item.title }}</div>
        </div>
        <div class="interview-q-card-foot">
          <div class="interview-q-tags">
            <span class="interview-q-tag">{{ INTERVIEW_CATEGORY_LABELS[item.category] }}</span>
            <span class="interview-q-tag" :class="`is-diff-${item.difficulty}`">
              {{ INTERVIEW_DIFFICULTY_LABELS[item.difficulty] }}
            </span>
          </div>
          <div class="interview-q-foot-right">
            <span class="interview-status-pill" :class="`is-${item.status}`">
              {{ item.bestScore !== undefined ? `${item.bestScore}分` : INTERVIEW_STATUS_LABELS[item.status] }}
            </span>
            <button
              v-if="item.sourceType === 'ai_generated'"
              type="button"
              class="interview-card-del"
              data-tip="删除这道自定义题目"
              aria-label="删除自定义题目"
              @click.stop="confirmDeleteId = confirmDeleteId === item.id ? null : item.id"
            >
              <LineIcon name="trash" :size="12" />
            </button>
          </div>
        </div>
        <div v-if="confirmDeleteId === item.id" class="interview-card-confirm" @click.stop>
          <span>删除这道题？</span>
          <div class="interview-card-confirm-btns">
            <button type="button" class="interview-mini-btn" @click="confirmDeleteId = null">取消</button>
            <button
              type="button"
              class="interview-mini-btn is-danger"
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
import type {
  InterviewCategory,
  InterviewDifficulty,
  InterviewMasteryStatus,
  InterviewQuestionListItem
} from "@myvibe/core";
import { onBeforeUnmount, onMounted, ref } from "vue";
import { useScrollAnchor } from "../../utils/useScrollAnchor.js";
import LineIcon from "../icons/LineIcon.vue";
import InterviewFilterPanel, { type InterviewTagOption } from "./InterviewFilterPanel.vue";
import {
  INTERVIEW_CATEGORY_LABELS,
  INTERVIEW_DIFFICULTY_LABELS,
  INTERVIEW_STATUS_LABELS
} from "./interviewLabels.js";

defineProps<{
  questions: InterviewQuestionListItem[];
  totalCount: number;
  selectedId: string;
  loading: boolean;
  category: InterviewCategory | "all";
  difficulty: InterviewDifficulty | "all";
  status: InterviewMasteryStatus | "all";
  selectedTags: string[];
  tagOptions: InterviewTagOption[];
  activeFilterCount: number;
  query: string;
}>();

const emit = defineEmits<{
  (e: "select", id: string): void;
  (e: "delete-question", id: string): void;
  (e: "open-generate"): void;
  (e: "collapse"): void;
  (e: "update:category", val: InterviewCategory | "all"): void;
  (e: "update:difficulty", val: InterviewDifficulty | "all"): void;
  (e: "update:status", val: InterviewMasteryStatus | "all"): void;
  (e: "toggle-tag", tag: string): void;
  (e: "reset-filters"): void;
  (e: "update:query", val: string): void;
}>();

const filterOpen = ref(false);
const confirmDeleteId = ref<string | null>(null);
const filterAreaRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);

useScrollAnchor("interview:list", listRef);

function onSelectCard(id: string): void {
  if (confirmDeleteId.value && confirmDeleteId.value !== id) {
    confirmDeleteId.value = null;
  }
  emit("select", id);
}

function onConfirmDelete(id: string): void {
  confirmDeleteId.value = null;
  emit("delete-question", id);
}

function handleDocPointerDown(ev: PointerEvent): void {
  if (!filterOpen.value) return;
  const el = filterAreaRef.value;
  if (el && ev.target instanceof Node && !el.contains(ev.target)) {
    filterOpen.value = false;
  }
}

function handleKeyDown(ev: KeyboardEvent): void {
  if (ev.key === "Escape" && filterOpen.value) {
    filterOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener("pointerdown", handleDocPointerDown);
  document.addEventListener("keydown", handleKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handleDocPointerDown);
  document.removeEventListener("keydown", handleKeyDown);
});
</script>
