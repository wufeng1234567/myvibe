<template>
  <aside class="quiz-side">
    <div class="quiz-side-head">
      <h2 class="quiz-side-title">我的题库</h2>
      <button type="button" class="btn btn-sm" :disabled="loading" @click="emit('refresh')">刷新</button>
    </div>
    <div class="quiz-side-import-bar">
      <button type="button" class="btn btn-primary btn-sm quiz-full-btn" @click="emit('open-import')">导入 / 模板</button>
    </div>

    <div v-if="!loading && banks.length === 0" class="quiz-empty quiz-side-empty">
      <p>还没有题库。</p>
      <p>可导入本地 JSON 模板，或一键导入示例题库试刷。</p>
      <div class="quiz-empty-btns">
        <button type="button" class="btn btn-primary btn-sm" @click="emit('open-import')">导入 / 模板</button>
        <button type="button" class="btn btn-sm" @click="emit('import-sample')">导入示例题库</button>
      </div>
    </div>

    <ul v-else class="quiz-bank-list">
      <li v-for="b in banks" :key="b.id" class="quiz-bank-item">
        <button
          type="button"
          class="quiz-bank-card"
          :class="{ active: b.id === selectedBankId }"
          @click="emit('select', b.id)"
        >
          <span class="quiz-bank-name">{{ b.name }}</span>
          <span class="quiz-bank-meta">{{ b.questionCount }} 题 · 已答 {{ b.answered }} · 正确率 {{ b.accuracy }}%</span>
          <span v-if="b.sourceFile" class="quiz-bank-file" :title="b.sourceFile">{{ sourceBaseName(b.sourceFile) }}</span>
          <span class="quiz-bank-bar"><i :style="{ width: `${b.questionCount ? (b.answered / b.questionCount) * 100 : 0}%` }" /></span>
        </button>
        <button type="button" class="quiz-bank-del" title="删除题库" @click.stop="emit('remove', b)">×</button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import type { QuizBankSummary } from "@myvibe/core";

defineProps<{ banks: QuizBankSummary[]; selectedBankId: string | null; loading: boolean }>();
const emit = defineEmits<{
  (e: "select", bankId: string): void;
  (e: "remove", b: QuizBankSummary): void;
  (e: "refresh"): void;
  (e: "open-import"): void;
  (e: "import-sample"): void;
}>();

function sourceBaseName(raw: string): string {
  return raw.split(/[\\/]/).pop() || raw;
}
</script>
