<template>
  <div class="practice-seg-group practice-mode-switch" role="tablist" aria-label="练习模式">
    <button
      type="button"
      role="tab"
      class="practice-seg-btn"
      :class="{ active: modelValue === 'guide' }"
      :aria-selected="modelValue === 'guide'"
      data-testid="practice-mode-guide"
      data-tip="按赛道逐步入门语法与核心思路，含可试跑范例"
      @click="emit('select', 'guide')"
    >
      入门
    </button>
    <button
      type="button"
      role="tab"
      class="practice-seg-btn"
      :class="{ active: modelValue === 'scratchpad' }"
      :aria-selected="modelValue === 'scratchpad'"
      data-testid="practice-mode-scratchpad"
      data-tip="自由编写 JS/TS 并即时查看控制台输出"
      @click="emit('select', 'scratchpad')"
    >
      练手台
    </button>
    <button
      type="button"
      role="tab"
      class="practice-seg-btn"
      :class="{ active: modelValue === 'problems' }"
      :aria-selected="modelValue === 'problems'"
      data-testid="practice-mode-problems"
      data-tip="进入古法题库做结构化编程题"
      @click="emit('select', 'problems')"
    >
      刷题
    </button>
  </div>
</template>

<script setup lang="ts">
/** 练习台三段模式切换栏：入门 / 练手台 / 刷题 */
export type PracticeWorkspaceMode = "guide" | "scratchpad" | "problems";

defineProps<{
  modelValue: PracticeWorkspaceMode;
}>();

const emit = defineEmits<{
  (e: "select", mode: PracticeWorkspaceMode): void;
}>();
</script>
