<template>
  <aside class="quiz-answer-sheet" aria-label="答题卡">
    <div class="quiz-sheet-head">
      <span class="quiz-sheet-title">{{ wrongOnlyActive ? "错题答题卡" : "答题卡" }}</span>
      <span class="quiz-sheet-count">{{ roundAnsweredCount }}/{{ roundTotalCount }}</span>
    </div>

    <div class="quiz-sheet-scroll">
      <div v-if="showSummary" class="quiz-sheet-summary" :class="{ 'is-exam': isExam }">
        <div class="quiz-sheet-summary-head">
          <span class="quiz-sheet-summary-title">{{ isExam ? "考试成绩" : "本轮完成" }}</span>
          <strong class="quiz-sheet-summary-acc">{{ roundAccuracy ?? 0 }}%</strong>
        </div>
        <div class="quiz-sheet-summary-meta">
          对 <b class="is-ok">{{ roundCorrect ?? 0 }}</b> · 错 <b class="is-bad">{{ roundWrong ?? 0 }}</b><template v-if="isExam && elapsedText"> · {{ elapsedText }}</template>
        </div>
        <div v-if="(pendingShort ?? 0) > 0 || (missingCount ?? 0) > 0" class="quiz-sheet-substats">
          <template v-if="(pendingShort ?? 0) > 0">待自评 {{ pendingShort }}</template>
          <template v-if="(pendingShort ?? 0) > 0 && (missingCount ?? 0) > 0"> · </template>
          <template v-if="(missingCount ?? 0) > 0">待补 {{ missingCount }}</template>
        </div>
        <div v-if="(roundWrong ?? 0) > 0" class="quiz-sheet-summary-acts">
          <button type="button" class="btn btn-sm quiz-sheet-act-btn" @click="emit('retry-wrong')">刷本轮错题 ({{ roundWrong }})</button>
          <button type="button" class="btn btn-sm quiz-sheet-act-btn" :disabled="exporting" @click="emit('export-wrong')">{{ exporting ? "导出中" : "导出" }}</button>
        </div>
      </div>

      <div class="quiz-sheet-record">
        <div class="quiz-sheet-stat-line">
          <span class="quiz-sheet-stat-label">题库</span>
          <span class="quiz-sheet-stat-val">已刷 {{ progress?.answered ?? 0 }}/{{ totalBankCount }} · 藏 {{ favoriteCount }}</span>
        </div>
        <div class="quiz-sheet-stat-line">
          <span class="quiz-sheet-stat-label">累计</span>
          <span class="quiz-sheet-stat-val">对 {{ progress?.correct ?? 0 }} · 错 {{ wrongBookCount }}</span>
          <button
            v-if="wrongOnlyActive && wrongBookCount > 0"
            type="button"
            class="quiz-sheet-clear-wrong"
            title="清空本库全部错题（保留答题记录与收藏）"
            @click="emit('clear-wrong')"
          >清空</button>
        </div>
        <div v-if="wrongStats && (wrongStats.recovered > 0 || (wrongOnlyActive && wrongStats.total > 0))" class="quiz-sheet-stat-line quiz-sheet-substats">
          <span class="quiz-sheet-stat-label">错题</span>
          <span class="quiz-sheet-stat-val">仍错 {{ wrongStats.stillWrong }} · 改对 {{ wrongStats.recovered }}</span>
          <button
            v-if="wrongStats.recovered > 0"
            type="button"
            class="quiz-sheet-clear-recovered"
            title="批量移出已改对的错题"
            @click="emit('clear-recovered')"
          >移出</button>
        </div>
        <div v-if="wrongOnlyActive && wrongStats && wrongStats.byType.length > 0" class="quiz-sheet-stat-line quiz-sheet-substats">
          <span class="quiz-sheet-stat-label">题型</span>
          <span class="quiz-sheet-stat-val">{{ wrongStats.byType.map((t) => `${t.label}${t.count}`).join(" · ") }}</span>
        </div>
        <div v-if="lastAnsweredText && lastAnsweredText !== '—'" class="quiz-sheet-stat-line quiz-sheet-substats">
          <span class="quiz-sheet-stat-label">最近</span>
          <span class="quiz-sheet-stat-val quiz-sheet-ellipsis" :title="lastAnsweredText">{{ lastAnsweredText }}</span>
        </div>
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
        <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-correct" />对</span>
        <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-wrong" />错</span>
        <span class="quiz-sheet-legend-item"><i class="quiz-sheet-dot is-submitted" />已交</span>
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
              <span>{{ item.i + 1 }}</span>
              <sup v-if="cellWrongBadge(item.qid)" class="quiz-sheet-cell-wrong">×{{ cellWrongBadge(item.qid) }}</sup>
            </button>
          </div>
        </section>
      </div>
    </div>

    <div class="quiz-sheet-footer">
      <div class="quiz-sheet-foot-row">
        <button type="button" class="btn btn-sm quiz-sheet-foot-btn" title="检查本轮是否全部完成并定位遗漏题" @click="emit('check-complete')">查完成</button>
        <button type="button" class="btn btn-sm quiz-sheet-foot-btn" title="滚到题目顶部" @click="emit('scroll-top')">↑ 顶部</button>
        <button type="button" class="btn btn-sm quiz-sheet-foot-btn" title="滚到题目底部" @click="emit('scroll-bottom')">↓ 底部</button>
      </div>
      <button
        type="button"
        class="btn btn-sm quiz-sheet-retry-btn"
        :class="{ 'btn-primary': showSummary }"
        @click="emit('retry-round')"
      >再来一轮</button>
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
  wrongCountOf?: (qid: string) => number;
  weakTags?: Array<{ tag: string; wrong: number; answered: number; accuracy: number }>;
  wrongStats?: { total: number; stillWrong: number; recovered: number; byType: Array<{ type: string; label: string; count: number }> };
  activeTag?: string;
  showSummary?: boolean;
  isExam?: boolean;
  roundCorrect?: number;
  roundWrong?: number;
  roundAccuracy?: number;
  pendingShort?: number;
  missingCount?: number;
  elapsedText?: string;
  exporting?: boolean;
}>();

const hasPending = computed(() =>
  props.groups.some((g) => g.items.some((it) => props.statusOf(it.qid) === "pending"))
);
const wrongBookCount = computed(() => props.progress?.wrongQuestionIds.length ?? 0);

function cellWrongBadge(qid: string): number {
  const c = props.wrongCountOf?.(qid) ?? 0;
  if (c <= 0) return 0;
  // 错题专练显示每题错次；正常模式仅在重复答错(>=2)时标注角标，保持网格干净
  return props.wrongOnlyActive || c >= 2 ? c : 0;
}

function cellTitle(index: number, qid: string): string {
  const c = props.wrongCountOf?.(qid) ?? 0;
  return c > 0 ? `第 ${index + 1} 题 · 错 ${c} 次` : `第 ${index + 1} 题`;
}

const emit = defineEmits<{
  (e: "jump", index: number): void;
  (e: "check-complete"): void;
  (e: "scroll-top"): void;
  (e: "scroll-bottom"): void;
  (e: "retry-round"): void;
  (e: "retry-wrong"): void;
  (e: "export-wrong"): void;
  (e: "clear-wrong"): void;
  (e: "clear-recovered"): void;
  (e: "filter-tag", tag: string): void;
}>();
</script>
