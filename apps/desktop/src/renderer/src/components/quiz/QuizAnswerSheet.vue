<template>
  <aside class="quiz-answer-sheet" aria-label="答题卡">
    <div class="quiz-sheet-head">
      <span class="quiz-sheet-title">{{ wrongOnlyActive ? "错题答题卡" : "答题卡" }}</span>
      <div class="quiz-sheet-head-right">
        <button v-if="hasUnanswered" type="button" class="quiz-sheet-jump-btn" title="跳到下一道未作答题" @click="emit('next-unanswered')">下一未答 →</button>
        <span class="quiz-sheet-count">{{ roundAnsweredCount }}/{{ roundTotalCount }}</span>
      </div>
    </div>
    <div class="quiz-sheet-record">
      <div>题库累计：已刷 {{ progress?.answered ?? 0 }}/{{ totalBankCount }} · 未刷 {{ progress?.untouched ?? 0 }}</div>
      <div class="quiz-sheet-stats-row">
        <span>答对 {{ progress?.correct ?? 0 }} · 错题本 {{ wrongBookCount }} · 收藏 {{ favoriteCount }}</span>
        <button
          v-if="wrongOnlyActive && wrongBookCount > 0"
          type="button"
          class="quiz-sheet-clear-wrong"
          title="清空本库全部错题（保留答题记录与收藏）"
          @click="emit('clear-wrong')"
        >清空错题</button>
      </div>
      <div>最近 {{ lastAnsweredText }}</div>
    </div>
    <div v-if="weakTags && weakTags.length > 0" class="quiz-sheet-weak">
      <div class="quiz-sheet-weak-title">薄弱知识点</div>
      <div class="quiz-sheet-weak-chips">
        <button
          v-for="item in weakTags"
          :key="item.tag"
          type="button"
          class="quiz-sheet-weak-chip"
          :class="{ 'is-active': activeTag === item.tag }"
          :title="activeTag === item.tag ? '取消该标签筛选' : `错 ${item.wrong}/${item.answered} 题，点击专练`"
          @click="emit('filter-tag', activeTag === item.tag ? '' : item.tag)"
        >
          <span class="quiz-sheet-weak-name">{{ item.tag }}</span>
          <span class="quiz-sheet-weak-rate">· {{ item.accuracy }}%</span>
        </button>
      </div>
    </div>
    <div class="quiz-sheet-legend">
      <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-correct" />答对</span>
      <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-wrong" />答错</span>
      <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-submitted" />已提交</span>
      <span v-if="hasPending" class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-pending" />待补</span>
      <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-todo" />未答</span>
    </div>
    <div class="quiz-sheet-groups">
      <section v-for="group in groups" :key="group.label" class="quiz-sheet-group">
        <div class="quiz-sheet-group-head">
          <i class="quiz-sheet-group-dot" :class="`is-type-${group.kind}`" />
          <span>{{ group.label }}</span>
          <span class="quiz-sheet-group-count">{{ group.items.length }}</span>
        </div>
        <div class="quiz-sheet-grid">
          <button
            v-for="item in group.items"
            :key="item.qid"
            type="button"
            class="quiz-sheet-cell"
            :class="[`is-${statusOf(item.qid)}`, { 'is-current': item.i === cursor }]"
            :title="cellTitle(item.i, item.qid)"
            @click="emit('jump', item.i)"
          >
            {{ item.i + 1 }}
          </button>
        </div>
      </section>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { QuizBankProgressSummary } from "@myvibe/core";

const props = defineProps<{
  groups: Array<{ label: string; kind: string; items: Array<{ i: number; qid: string }> }>;
  totalBankCount: number;
  roundAnsweredCount: number;
  roundTotalCount: number;
  wrongOnlyActive?: boolean;
  cursor: number;
  progress: QuizBankProgressSummary | null;
  favoriteCount: number;
  lastAnsweredText: string;
  statusOf: (qid: string) => string;
  weakTags?: Array<{ tag: string; wrong: number; answered: number; accuracy: number }>;
  activeTag?: string;
}>();

const hasPending = computed(() =>
  props.groups.some((g) => g.items.some((it) => props.statusOf(it.qid) === "pending"))
);
const hasUnanswered = computed(() =>
  props.groups.some((g) => g.items.some((it) => props.statusOf(it.qid) === "todo"))
);
const wrongBookCount = computed(() => props.progress?.wrongQuestionIds.length ?? 0);

const emit = defineEmits<{
  (e: "jump", index: number): void;
  (e: "next-unanswered"): void;
  (e: "clear-wrong"): void;
  (e: "filter-tag", tag: string): void;
}>();

function cellTitle(index: number, qid: string): string {
  return `第 ${index + 1} 题`;
}
</script>
