<template>
  <div class="interview-filter-panel" role="dialog" aria-label="题目筛选">
    <div class="interview-filter-group">
      <div class="interview-filter-label">板块</div>
      <div class="interview-filter-chips">
        <button
          v-for="opt in CATEGORY_OPTIONS"
          :key="opt.value"
          type="button"
          class="interview-chip"
          :class="{ 'is-active': category === opt.value }"
          @click="emit('update:category', opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <div class="interview-filter-group">
      <div class="interview-filter-label">难度</div>
      <div class="interview-filter-chips">
        <button
          v-for="opt in DIFFICULTY_OPTIONS"
          :key="opt.value"
          type="button"
          class="interview-chip"
          :class="{ 'is-active': difficulty === opt.value }"
          @click="emit('update:difficulty', opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <div class="interview-filter-group">
      <div class="interview-filter-label">状态</div>
      <div class="interview-filter-chips">
        <button
          v-for="opt in STATUS_OPTIONS"
          :key="opt.value"
          type="button"
          class="interview-chip"
          :class="{ 'is-active': status === opt.value }"
          @click="emit('update:status', opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <div v-if="tagOptions.length > 0" class="interview-filter-group">
      <div class="interview-filter-label">知识点</div>
      <div class="interview-filter-chips">
        <button
          v-for="t in tagOptions"
          :key="t.tag"
          type="button"
          class="interview-chip"
          :class="{ 'is-active': selectedTags.includes(t.tag) }"
          @click="emit('toggle-tag', t.tag)"
        >
          <span>{{ t.tag }}</span>
          <span class="interview-chip-count">{{ t.count }}</span>
        </button>
      </div>
    </div>

    <div class="interview-filter-foot">
      <span class="interview-filter-summary">匹配 {{ matchedCount }}/{{ totalCount }} 题</span>
      <div class="interview-filter-foot-actions">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="activeCount === 0"
          @click="emit('reset')"
        >
          重置
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          @click="emit('close')"
        >
          完成
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  InterviewCategory,
  InterviewDifficulty,
  InterviewMasteryStatus
} from "@myvibe/core";

export interface InterviewTagOption {
  tag: string;
  count: number;
}

const CATEGORY_OPTIONS: Array<{ value: InterviewCategory | "all"; label: string }> = [
  { value: "all", label: "全部" },
  { value: "fullstack_core", label: "全栈底座" },
  { value: "system_design", label: "系统设计" },
  { value: "nestjs", label: "NestJS" },
  { value: "algo_handwrite", label: "算法手写" },
  { value: "engineering_boundary", label: "工程边界" },
  { value: "ai_engineering", label: "AI 工程" },
  { value: "observability_security", label: "排障安全" },
  { value: "data_collection", label: "数据采集" }
];

const DIFFICULTY_OPTIONS: Array<{ value: InterviewDifficulty | "all"; label: string }> = [
  { value: "all", label: "全部" },
  { value: "easy", label: "基础" },
  { value: "medium", label: "进阶" },
  { value: "hard", label: "高压" }
];

const STATUS_OPTIONS: Array<{ value: InterviewMasteryStatus | "all"; label: string }> = [
  { value: "all", label: "全部" },
  { value: "unseen", label: "未练" },
  { value: "drilling", label: "练习中" },
  { value: "needs_review", label: "待复盘" },
  { value: "mastered", label: "已拿捏" }
];

defineProps<{
  category: InterviewCategory | "all";
  difficulty: InterviewDifficulty | "all";
  status: InterviewMasteryStatus | "all";
  selectedTags: string[];
  tagOptions: InterviewTagOption[];
  matchedCount: number;
  totalCount: number;
  activeCount: number;
}>();

const emit = defineEmits<{
  (e: "update:category", val: InterviewCategory | "all"): void;
  (e: "update:difficulty", val: InterviewDifficulty | "all"): void;
  (e: "update:status", val: InterviewMasteryStatus | "all"): void;
  (e: "toggle-tag", tag: string): void;
  (e: "reset"): void;
  (e: "close"): void;
}>();
</script>
