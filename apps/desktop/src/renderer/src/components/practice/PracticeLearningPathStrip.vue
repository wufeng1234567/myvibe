<template>
  <div v-if="hasContent" class="practice-path-box" :class="`is-${section}`">
    <template v-if="section === 'prereqs'">
      <div v-if="path.pathHint" class="practice-path-hint">{{ path.pathHint }}</div>

      <div v-if="path.prerequisiteLessons.length > 0" class="practice-path-row">
        <span class="practice-path-label">前置语法</span>
        <button
          v-for="lesson in path.prerequisiteLessons"
          :key="lesson.id"
          type="button"
          class="practice-path-chip is-lesson"
          :data-testid="`path-lesson-${lesson.id}`"
          data-tip="点击跳转到入门对应章节"
          @click="emit('open-lesson', lesson.id)"
        >
          <span>入门 · {{ lesson.title }}</span>
        </button>
      </div>

      <div v-if="path.prerequisiteProblems.length > 0" class="practice-path-row">
        <span class="practice-path-label">前置题目</span>
        <button
          v-for="item in path.prerequisiteProblems"
          :key="item.id"
          type="button"
          class="practice-path-chip"
          :class="{ 'is-solved': item.solved }"
          :data-testid="`path-prereq-${item.id}`"
          data-tip="建议先做完前置热身再做本题"
          @click="emit('open-problem', item.id)"
        >
          <span v-if="item.solved" class="practice-path-check">✓</span>
          <span>{{ item.title }}</span>
        </button>
      </div>
    </template>

    <div v-else-if="path.nextProblems.length > 0" class="practice-path-row">
      <span class="practice-path-label">进阶下一题</span>
      <button
        v-for="item in path.nextProblems"
        :key="item.id"
        type="button"
        class="practice-path-chip"
        :class="{ 'is-solved': item.solved }"
        :data-testid="`path-next-${item.id}`"
        data-tip="打开关联的下一道进阶题目"
        @click="emit('open-problem', item.id)"
      >
        <span v-if="item.solved" class="practice-path-check">✓</span>
        <span>{{ item.title }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 题目与入门知识库关联条：
 * - 在题面顶部展示当前题目的前置语法与建议热身题，点击直接跳转对应学习页或题目
 * - 在题面与题解底部展示进阶下一题，形成“先学 -> 练热身 -> 进阶刷题”的连贯路径
 */
import type { PracticeProblem, PracticeProblemListItem } from "@myvibe/core";
import { resolveProblemLearningPath } from "@myvibe/core/browser";
import { computed } from "vue";
import "./practiceToolbarMenu.css";

const props = defineProps<{
  problem: Pick<PracticeProblem, "id" | "category" | "tags">;
  problems: PracticeProblemListItem[];
  section: "prereqs" | "next";
}>();

const emit = defineEmits<{
  (e: "open-lesson", lessonId: string): void;
  (e: "open-problem", problemId: string): void;
}>();

const path = computed(() => resolveProblemLearningPath(props.problem, props.problems));

const hasContent = computed(() => {
  if (props.section === "prereqs") {
    return (
      Boolean(path.value.pathHint) ||
      path.value.prerequisiteLessons.length > 0 ||
      path.value.prerequisiteProblems.length > 0
    );
  }
  return path.value.nextProblems.length > 0;
});
</script>
