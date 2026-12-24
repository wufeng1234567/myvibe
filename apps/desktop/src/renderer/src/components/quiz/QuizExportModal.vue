<template>
  <Teleport to="body">
    <div v-if="visible" class="quiz-modal-backdrop" @click.self="!busy && emit('close')">
      <div class="quiz-modal-card quiz-export-card" role="dialog" aria-modal="true" aria-label="导出 Word / PDF">
        <div class="quiz-modal-head">
          <h3>导出 Word / PDF</h3>
          <button type="button" class="quiz-modal-close" aria-label="关闭" :disabled="busy" @click="emit('close')">×</button>
        </div>

        <div class="quiz-export-section">
          <div class="quiz-export-label">导出范围</div>
          <label class="quiz-export-option">
            <input v-model="scope" type="radio" value="round" :disabled="roundCount === 0" />
            <span>当前轮次（{{ roundCount }} 题）<em class="quiz-export-meta">{{ roundDesc }}</em></span>
          </label>
          <label class="quiz-export-option">
            <input v-model="scope" type="radio" value="bank" />
            <span>整个题库（{{ bankCount }} 题）<em class="quiz-export-meta">按题库原序</em></span>
          </label>
        </div>

        <div class="quiz-export-section">
          <div class="quiz-export-label">导出格式</div>
          <div class="quiz-export-row">
            <label class="quiz-check"><input v-model="formats" type="checkbox" value="docx" />Word (.docx)</label>
            <label class="quiz-check"><input v-model="formats" type="checkbox" value="pdf" />PDF (.pdf)</label>
          </div>
        </div>

        <div class="quiz-export-section">
          <div class="quiz-export-label">导出版本</div>
          <div class="quiz-export-col">
            <label class="quiz-check"><input v-model="variants" type="checkbox" value="blank" />不带答案（试卷版）</label>
            <label class="quiz-check"><input v-model="variants" type="checkbox" value="with-answers" />带答案与解析</label>
            <label class="quiz-check"><input v-model="variants" type="checkbox" value="answer-only" />仅文末附答案</label>
          </div>
        </div>

        <div class="quiz-export-preview">
          将生成 <strong>{{ fileCount }}</strong> 个文件<template v-if="fileCount > 1">（选择一次文件夹批量保存）</template>
        </div>

        <div class="quiz-modal-foot">
          <button type="button" class="btn btn-sm" :disabled="busy" @click="emit('close')">取消</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy || fileCount === 0" @click="submit">
            {{ busy ? "导出中…" : "选择位置并导出" }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { QuizExportFormat, QuizExportVariant } from "@myvibe/core";

const props = defineProps<{
  visible: boolean;
  roundCount: number;
  bankCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  wrongOnlyActive: boolean;
  busy: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "export", payload: { scope: "round" | "bank"; formats: QuizExportFormat[]; variants: QuizExportVariant[] }): void;
}>();

const scope = ref<"round" | "bank">("round");
const formats = ref<QuizExportFormat[]>(["docx", "pdf"]);
const variants = ref<QuizExportVariant[]>(["blank", "with-answers"]);

watch(() => props.visible, (open) => {
  if (open) scope.value = props.roundCount > 0 ? "round" : "bank";
});

const roundDesc = computed(() => {
  const parts: string[] = [];
  if (props.wrongOnlyActive) parts.push("错题专练");
  parts.push(props.shuffleQuestions ? "打乱题序" : "原序");
  if (props.shuffleOptions) parts.push("选项乱序");
  return parts.join(" · ");
});

const fileCount = computed(() => formats.value.length * variants.value.length);

function submit(): void {
  if (fileCount.value === 0) return;
  emit("export", {
    scope: scope.value,
    formats: [...formats.value],
    variants: [...variants.value]
  });
}
</script>
