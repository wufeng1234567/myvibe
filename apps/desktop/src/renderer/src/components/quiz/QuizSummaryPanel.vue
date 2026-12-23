<template>
  <div class="quiz-summary quiz-summary-inline">
    <div class="quiz-summary-main">
      <h2>{{ isExam ? "本次考试成绩单" : "本轮完成" }}</h2>
      <p>
        共 {{ total }} 题 · 答对 <strong class="is-ok">{{ correct }}</strong> 题 · 答错 <strong class="is-bad">{{ wrong }}</strong> 题 ·
        正确率 <strong class="quiz-accuracy">{{ accuracy }}%</strong>
      </p>
      <p v-if="isExam" class="quiz-summary-sub">
        用时 {{ elapsedText }}<template v-if="pendingShort > 0"> · 还有 {{ pendingShort }} 道主观题待自评（未计入判错）</template><template v-if="(missingCount ?? 0) > 0"> · 跳过 {{ missingCount }} 道待补答案题</template>
      </p>
      <p v-else-if="pendingShort > 0 || (missingCount ?? 0) > 0" class="quiz-summary-sub">
        <template v-if="pendingShort > 0">还有 {{ pendingShort }} 道主观题待自评</template>
        <template v-if="pendingShort > 0 && (missingCount ?? 0) > 0"> · </template>
        <template v-if="(missingCount ?? 0) > 0">另有 {{ missingCount }} 道题待补答案</template>
      </p>
    </div>
    <div class="quiz-summary-actions">
      <button type="button" class="btn btn-primary btn-sm" @click="emit('retry')">再来一轮</button>
      <button type="button" class="btn btn-sm" :disabled="wrong === 0" @click="emit('wrong-only')">只刷本轮错题 ({{ wrong }})</button>
      <button type="button" class="btn btn-sm" :disabled="wrong === 0 || exporting" @click="emit('export-wrong')">导出本轮错题</button>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  total: number;
  correct: number;
  wrong: number;
  accuracy: number;
  pendingShort: number;
  missingCount?: number;
  isExam: boolean;
  elapsedText: string;
  exporting: boolean;
}>();

const emit = defineEmits<{
  (e: "retry"): void;
  (e: "wrong-only"): void;
  (e: "export-wrong"): void;
}>();
</script>
