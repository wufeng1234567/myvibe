<template>
  <Teleport to="body">
    <div v-if="question" class="quiz-modal-backdrop" @click.self="emit('close')">
      <div class="quiz-modal-card quiz-edit-card" role="dialog" aria-modal="true" aria-label="编辑题目">
        <div class="quiz-modal-head">
          <h3>编辑题目（修正题干 / 答案 / 解析）</h3>
          <button type="button" class="quiz-modal-close" aria-label="关闭" @click="emit('close')">×</button>
        </div>
        <div class="quiz-edit-body">
          <div class="quiz-edit-type">题型：{{ question.type }} · ID：{{ question.id }}</div>
          <label class="quiz-field">题干（支持公式 / Markdown 表格 / 代码块）<textarea v-model="stem" class="quiz-textarea" rows="4"></textarea></label>
          <div v-if="question.type === 'judge'" class="quiz-edit-type">选项固定为 T（对）/ F（错）</div>
          <label v-else-if="question.type !== 'short' && question.type !== 'fill'" class="quiz-field">
            选项（每行一个，格式 A. 文本）
            <textarea v-model="optionsText" class="quiz-textarea" rows="4"></textarea>
          </label>
          <label class="quiz-field">
            {{ answerHint }}
            <textarea v-model="answerText" class="quiz-textarea" rows="3"></textarea>
          </label>
          <label class="quiz-field">解析 / 主观题参考答案<textarea v-model="explanation" class="quiz-textarea" rows="4"></textarea></label>
          <div class="quiz-form-grid">
            <label class="quiz-field">标签（逗号分隔）<input v-model="tagsText" class="quiz-input" type="text" /></label>
            <label class="quiz-field">题目来源 source<input v-model="source" class="quiz-input" type="text" /></label>
          </div>
          <div v-if="localError" class="quiz-import-receipt is-error">{{ localError }}</div>
        </div>
        <div class="quiz-modal-foot quiz-modal-foot-split">
          <button type="button" class="btn btn-sm quiz-btn-danger" :disabled="busy" @click="onDelete">删除本题</button>
          <div class="quiz-modal-foot-right">
            <button type="button" class="btn btn-sm" @click="emit('close')">取消</button>
            <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="submitForm">{{ busy ? "保存中…" : "保存修改" }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { QuizQuestion } from "@myvibe/core";
import { fillBlankCount } from "./quizRoundHelpers.js";

const props = defineProps<{ question: QuizQuestion | null; busy: boolean }>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "save", patch: Record<string, unknown>): void;
  (e: "delete", question: QuizQuestion): void;
}>();

function onDelete() {
  if (props.question) emit("delete", props.question);
}

const stem = ref("");
const optionsText = ref("");
const answerText = ref("");
const explanation = ref("");
const tagsText = ref("");
const source = ref("");
const localError = ref("");

watch(() => props.question, (q) => {
  localError.value = "";
  if (!q) return;
  stem.value = q.stem;
  optionsText.value = q.options.map((o) => `${o.key}. ${o.text}`).join("\n");
  answerText.value = q.type === "fill" && fillBlankCount(q) > 1 ? q.answer.join("\n") : q.type === "fill" || q.type === "short" ? q.answer.join("\n") : q.answer.join(",");
  explanation.value = q.explanation || "";
  tagsText.value = q.tags.join(", ");
  source.value = q.source || "";
}, { immediate: true });

const answerHint = computed(() => {
  const q = props.question;
  if (!q) return "答案";
  if (q.type === "short") return "参考答案要点（每行一条或一段）";
  if (q.type === "fill" && fillBlankCount(q) > 1) return "各空答案（按空序每行一项，同空等价答案用 | 分隔）";
  if (q.type === "fill") return "可接受答案（多个等价答案用 | 分隔）";
  if (q.type === "judge") return "正确答案（判断题填 T 或 F）";
  return "正确答案选项字母（单选填 A，多选填 A,C 或 AC）";
});

function submitForm() {
  const q = props.question;
  if (!q) return;
  if (!stem.value.trim()) { localError.value = "题干不能为空"; return; }
  const ansLines = answerText.value.split("\n").map((s) => s.trim()).filter(Boolean);
  let answer: unknown;
  if (q.type === "fill" && fillBlankCount(q) > 1) answer = ansLines;
  else if (q.type === "short") answer = ansLines;
  else answer = answerText.value.trim();
  if ((Array.isArray(answer) && answer.length === 0) || answer === "") { localError.value = "答案不能为空"; return; }
  const tags = tagsText.value.split(/[,，、]+/).map((t) => t.trim()).filter(Boolean);
  const patch: Record<string, unknown> = {
    stem: stem.value.trim(), answer, explanation: explanation.value, tags, source: source.value.trim()
  };
  if (q.type === "single" || q.type === "multiple") {
    const initialOptionsText = q.options.map((o) => `${o.key}. ${o.text}`).join("\n").trim();
    if (optionsText.value.replace(/\r\n/g, "\n").trim() !== initialOptionsText) {
      const lines = optionsText.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const existingByKey = new Map(q.options.map((o) => [o.key.toUpperCase(), o]));
      const parsedOptions = lines
        .map((line, idx) => {
          const match = line.match(/^([A-Za-z])[.．、:：)）]\s*(.*)$/);
          const fallbackKey = q.options[idx]?.key ?? String.fromCharCode(65 + idx);
          const key = (match ? match[1] : fallbackKey).toUpperCase();
          const rawText = (match ? match[2] : line).trim();
          const prev = existingByKey.get(key) as (typeof q.options[number] & { explain?: string }) | undefined;
          const text = rawText || (prev?.image ? (prev.text?.trim() || `[图片 ${key}]`) : "");
          return {
            key,
            text,
            ...(prev?.image ? { image: prev.image } : {}),
            ...(prev?.explain ? { explain: prev.explain } : {})
          };
        })
        .filter((o) => o.text.length > 0 || Boolean(o.image));
      if (parsedOptions.length < 2) { localError.value = "选择题至少需要 2 个选项"; return; }
      patch.options = parsedOptions;
    }
  }
  emit("save", patch);
}
</script>
