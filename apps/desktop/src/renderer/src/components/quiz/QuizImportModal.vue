<template>
  <Teleport to="body">
    <div v-if="visible" class="quiz-modal-backdrop" @click.self="emit('close')">
      <div class="quiz-modal-card" role="dialog" aria-modal="true" aria-label="导入题库与刷题模板">
        <div class="quiz-modal-head">
          <h3>导入题库 / 刷题模板</h3>
          <button type="button" class="quiz-modal-close" aria-label="关闭" @click="emit('close')">×</button>
        </div>

        <div class="quiz-template-tools">
          <button type="button" class="btn btn-sm" @click="onCopyTemplate">{{ copied ? "已复制 ✓" : "复制模板 JSON" }}</button>
          <button type="button" class="btn btn-sm" @click="downloadQuizJson('myvibe-quiz-template.json', QUIZ_TEMPLATE_DATA)">下载模板</button>
          <button type="button" class="btn btn-sm" @click="fillTemplate">填入模板到下方</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="emit('submit', { kind: 'sample' })">一键导入示例题库</button>
        </div>

        <div class="quiz-import-tabs">
          <button type="button" class="quiz-tab-btn" :class="{ active: tab === 'import' }" @click="tab = 'import'">新建题库导入</button>
          <button
            type="button"
            class="quiz-tab-btn"
            :class="{ active: tab === 'append' }"
            :disabled="!currentBankId"
            :title="currentBankId ? `追加到「${currentBankName}」，保留已有进度` : '请先选择一个题库'"
            @click="tab = 'append'"
          >
            追加到当前题库{{ currentBankName ? `（${currentBankName}）` : '' }}
          </button>
        </div>

        <template v-if="tab === 'import'">
          <div class="quiz-form-grid">
            <label class="quiz-field">题库名称<input v-model="name" class="quiz-input" type="text" placeholder="输入题库名称" /></label>
            <label class="quiz-field">题库 ID（可选，小写字母数字连字符）<input v-model="bankIdInput" class="quiz-input" type="text" placeholder="留空自动生成" /></label>
          </div>
          <div class="quiz-form-grid">
            <label class="quiz-field">描述（可选）<input v-model="description" class="quiz-input" type="text" /></label>
            <label class="quiz-field">标签（逗号分隔，可选）<input v-model="tagsText" class="quiz-input" type="text" /></label>
          </div>
          <label class="quiz-check quiz-replace-check">
            <input v-model="replace" type="checkbox" /> 同名 ID 已存在时覆盖原题库（replace）
          </label>
        </template>

        <div
          class="quiz-json-box"
          :class="{ 'is-dragover': dragOver }"
          @dragenter.prevent="onDragEnter"
          @dragover.prevent="dragOver = true"
          @dragleave.prevent="onDragLeave"
          @drop.prevent="onDropFile"
        >
          <div class="quiz-json-toolbar">
            <span class="quiz-field-label">题目 JSON（支持粘贴或拖拽 .json 文件到此处）</span>
            <input ref="fileInputRef" type="file" accept=".json,application/json" class="quiz-hidden-input" @change="onFileChange" />
            <button type="button" class="btn btn-sm" @click="fileInputRef?.click()">选择本地 .json 文件</button>
          </div>
          <textarea v-model="rawText" class="quiz-textarea" rows="9" placeholder='粘贴 JSON，例如 [{"type":"single","stem":"...","options":["A. ...","B. ..."],"answer":"A"}]'></textarea>
          <label class="quiz-check quiz-replace-check">
            <input v-model="allowMissingAnswer" type="checkbox" /> 允许无答案题目入库（标记为待补答案）
          </label>
          <div class="quiz-json-hint" :class="{ 'is-err': previewError }">{{ previewError || previewText }}</div>
        </div>

        <div v-if="error" class="quiz-import-receipt is-error">{{ error }}</div>
        <div v-if="receipt" class="quiz-import-receipt">
          <div class="quiz-receipt-title">
            导入回执 · 题库「{{ receipt.bank.name }}」 · 成功 {{ receipt.imported }} · 丢弃 {{ receipt.dropped }} · 重复 {{ receipt.duplicates }}
          </div>
          <ul v-if="receipt.issues.length > 0" class="quiz-issue-list">
            <li v-for="(it, i) in receipt.issues" :key="i">第 {{ it.index + 1 }} 条：{{ it.message }}</li>
          </ul>
          <p v-else class="quiz-receipt-ok">全部题目通过清洗，无异常明细。</p>
        </div>

        <div class="quiz-modal-foot">
          <button type="button" class="btn btn-sm" @click="emit('close')">关闭</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy || !rawText.trim() || (tab === 'append' && !currentBankId)" @click="submitJson">
            {{ busy ? "处理中…" : tab === "append" ? "确认追加题目" : "确认导入题库" }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { QuizImportResult } from "@myvibe/core";
import { QUIZ_TEMPLATE_DATA, copyQuizText, downloadQuizJson, parseQuizImportText } from "./quizTemplates.js";
import type { ImportModalRequest } from "./quizIOActions.js";

const props = defineProps<{
  visible: boolean;
  currentBankId: string | null;
  currentBankName: string;
  busy: boolean;
  receipt: QuizImportResult | null;
  error: string;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "clear-feedback"): void;
  (e: "submit", req: ImportModalRequest): void;
}>();

const tab = ref<"import" | "append">("import");
const name = ref("我的题库");
const bankIdInput = ref("");
const description = ref("");
const tagsText = ref("");
const replace = ref(false);
const allowMissingAnswer = ref(false);
const rawText = ref("");
const fileName = ref("");
const copied = ref(false);
const dragOver = ref(false);
const dragDepth = ref(0);
const localError = ref("");
const fileInputRef = ref<HTMLInputElement | null>(null);

watch(() => props.visible, (v) => {
  if (v) {
    copied.value = false; localError.value = ""; dragOver.value = false; dragDepth.value = 0;
    if (!rawText.value.trim()) fileName.value = "";
    emit("clear-feedback");
  }
});
watch(tab, () => { localError.value = ""; emit("clear-feedback"); });

const parsedInfo = computed(() => {
  if (!rawText.value.trim()) return { count: 0, err: "" };
  try {
    const data = parseQuizImportText(rawText.value, name.value);
    return { count: data.questions.length, err: "" };
  } catch (err) {
    return { count: 0, err: err instanceof Error ? err.message : String(err) };
  }
});
const previewError = computed(() => localError.value || (rawText.value.trim() && parsedInfo.value.err ? parsedInfo.value.err : ""));
const previewText = computed(() => rawText.value.trim() ? `已识别 ${parsedInfo.value.count} 道题${fileName.value ? ` · 文件：${fileName.value}` : ""}` : "支持包含 single / multiple / judge / fill / short（主观题 tags 标简答/计算/设计）的 JSON。");

async function onCopyTemplate() {
  try {
    await copyQuizText(JSON.stringify(QUIZ_TEMPLATE_DATA, null, 2));
    copied.value = true;
  } catch {
    fillTemplate();
  }
}

function fillTemplate() {
  rawText.value = JSON.stringify(QUIZ_TEMPLATE_DATA, null, 2);
  fileName.value = "";
  localError.value = "";
}

function onDragEnter() {
  dragDepth.value += 1;
  dragOver.value = true;
}

function onDragLeave() {
  dragDepth.value = Math.max(0, dragDepth.value - 1);
  if (dragDepth.value === 0) dragOver.value = false;
}

async function loadJsonFile(file: File) {
  rawText.value = await file.text();
  fileName.value = file.name;
  localError.value = "";
  if (tab.value === "import" && (!name.value || name.value === "我的题库")) name.value = file.name.replace(/\.json$/i, "");
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  await loadJsonFile(file);
}

async function onDropFile(e: DragEvent) {
  dragDepth.value = 0;
  dragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!/\.json$/i.test(file.name) && file.type && !file.type.includes("json") && !file.type.startsWith("text/")) {
    localError.value = "请拖入 .json 题库文件";
    return;
  }
  await loadJsonFile(file);
}

function submitJson() {
  localError.value = "";
  try {
    const data = parseQuizImportText(rawText.value, name.value);
    if (tab.value === "append") {
      if (!props.currentBankId) throw new Error("请先选择题库");
      emit("submit", { kind: "append", bankId: props.currentBankId, allowMissingAnswer: allowMissingAnswer.value, questions: data.questions });
      return;
    }
    const tags = tagsText.value.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean);
    emit("submit", {
      kind: "import",
      name: name.value.trim() || data.name || "导入的题库",
      bankId: bankIdInput.value.trim() || undefined,
      description: description.value.trim(),
      sourceFile: fileName.value || data.sourceFile,
      tags: tags.length ? tags : data.tags,
      replace: replace.value,
      allowMissingAnswer: allowMissingAnswer.value,
      questions: data.questions
    });
  } catch (err) {
    localError.value = err instanceof Error ? err.message : String(err);
  }
}
</script>
