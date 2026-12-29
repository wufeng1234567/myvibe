<template>
  <div v-if="visible" class="interview-modal-backdrop" @click.self="!generating && emit('close')">
    <div class="interview-modal" role="dialog" aria-modal="true" aria-label="AI 自定义出题">
      <div class="interview-modal-head">
        <h3 class="interview-modal-title">AI 自定义出题</h3>
        <button
          type="button"
          class="interview-report-close"
          aria-label="关闭"
          :disabled="generating"
          @click="emit('close')"
        >
          <LineIcon name="x" :size="15" />
        </button>
      </div>

      <div class="interview-modal-body">
        <div class="interview-modal-field">
          <label class="interview-modal-label">考察主题或薄弱点</label>
          <textarea
            v-model="topic"
            class="interview-modal-textarea"
            :disabled="generating"
            placeholder="例如：SSE 断线重连防重复计费、PostgreSQL 复合索引失效排查、多 Agent 死循环熔断..."
          />
        </div>

        <div style="display: flex; gap: 10px;">
          <div class="interview-modal-field" style="flex: 1;">
            <label class="interview-modal-label">所属板块</label>
            <select v-model="category" class="interview-modal-input" :disabled="generating">
              <option value="engineering_boundary">工程边界</option>
              <option value="ai_engineering">AI 工程</option>
              <option value="fullstack_core">全栈底座</option>
              <option value="system_design">系统设计</option>
              <option value="observability_security">排障安全</option>
              <option value="data_collection">数据采集</option>
              <option value="nestjs">NestJS</option>
              <option value="algo_handwrite">算法手写</option>
            </select>
          </div>
          <div class="interview-modal-field" style="flex: 1;">
            <label class="interview-modal-label">压力难度</label>
            <select v-model="difficulty" class="interview-modal-input" :disabled="generating">
              <option value="medium">进阶</option>
              <option value="hard">高压</option>
              <option value="easy">基础</option>
            </select>
          </div>
        </div>

        <div v-if="generating" class="interview-reasoning-box">
          <div class="interview-reasoning-toggle">
            <span>{{ progressText || "正在生成面试题..." }}</span>
            <span class="interview-stream-dots">
              <span class="interview-stream-dot" />
              <span class="interview-stream-dot" />
              <span class="interview-stream-dot" />
            </span>
          </div>
        </div>
      </div>

      <div class="interview-modal-foot">
        <button type="button" class="btn btn-sm" :disabled="generating" @click="emit('close')">
          取消
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="generating || !topic.trim()"
          @click="submit"
        >
          {{ generating ? "生成中..." : "生成面试题" }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { InterviewCategory, InterviewDifficulty } from "@myvibe/core";
import { ref } from "vue";
import LineIcon from "../icons/LineIcon.vue";

defineProps<{
  visible: boolean;
  generating: boolean;
  progressText: string;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "submit", payload: { topic: string; category: InterviewCategory; difficulty: InterviewDifficulty }): void;
}>();

const topic = ref("");
const category = ref<InterviewCategory>("ai_engineering");
const difficulty = ref<InterviewDifficulty>("medium");

function submit(): void {
  const clean = topic.value.trim();
  if (!clean) return;
  emit("submit", { topic: clean, category: category.value, difficulty: difficulty.value });
}
</script>
