<template>
  <Teleport to="body">
    <div v-if="visible && viewActive" class="quiz-modal-backdrop" @click.self="emit('close')">
      <div class="quiz-modal-card" role="dialog" aria-modal="true" aria-label="导入题库与刷题模板">
        <div class="quiz-modal-head">
          <h3>导入题库 / 刷题模板</h3>
          <button type="button" class="quiz-modal-close" aria-label="关闭" @click="emit('close')">×</button>
        </div>

        <div v-if="tab !== 'manual'" class="quiz-template-tools">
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
          <button type="button" class="quiz-tab-btn" :class="{ active: tab === 'manual' }" @click="tab = 'manual'">手动添加</button>
        </div>

        <template v-if="tab === 'manual'">
          <div class="quiz-manual-form">
            <div v-if="currentBankId" class="quiz-manual-target">
              目标题库：<strong>{{ currentBankName }}</strong>（直接追加，保留原进度）
            </div>
            <label v-else class="quiz-field">
              新建题库名称
              <input v-model="manualBankName" class="quiz-input" type="text" placeholder="输入题库名称" />
            </label>
            <div class="quiz-form-grid">
              <label class="quiz-field">
                题型
                <select v-model="manualType" class="quiz-select">
                  <option value="single">单选题</option>
                  <option value="multiple">多选题</option>
                  <option value="judge">判断题</option>
                  <option value="fill">填空题</option>
                  <option value="short">主观题</option>
                </select>
              </label>
              <label class="quiz-field">
                标签（可选）
                <input v-model="manualTags" class="quiz-input" type="text" placeholder="逗号分隔" />
              </label>
            </div>
            <label class="quiz-field">
              题干
              <textarea v-model="manualStem" class="quiz-textarea" rows="3" placeholder="输入题目内容"></textarea>
            </label>
            <label v-if="manualType === 'single' || manualType === 'multiple'" class="quiz-field">
              选项（每行一个，如 A. 文本）
              <textarea v-model="manualOptions" class="quiz-textarea" rows="4"></textarea>
            </label>
            <div v-else-if="manualType === 'judge'" class="quiz-manual-hint">选项固定为 T（对）/ F（错）</div>
            <label v-if="manualType === 'judge'" class="quiz-field">
              答案
              <select v-model="manualJudgeAnswer" class="quiz-select">
                <option value="T">T（对）</option>
                <option value="F">F（错）</option>
              </select>
            </label>
            <label v-else-if="manualType === 'single' || manualType === 'multiple'" class="quiz-field">
              答案
              <input
                v-model="manualAnswer"
                class="quiz-input"
                type="text"
                :placeholder="manualType === 'single' ? '单选填 A' : '多选填 AC 或 A,C'"
              />
            </label>
            <label v-else class="quiz-field">
              {{ manualType === 'fill' ? '答案（多空每行一空，同空等价用 | 分隔）' : '参考答案' }}
              <textarea v-model="manualAnswer" class="quiz-textarea" rows="2"></textarea>
            </label>
            <label class="quiz-field">
              解析（可选）
              <textarea v-model="manualExplanation" class="quiz-textarea" rows="2"></textarea>
            </label>
            <div v-if="localError" class="quiz-import-receipt is-error">{{ localError }}</div>
          </div>
        </template>

        <template v-else>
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
        </template>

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
          <button
            v-if="tab === 'manual'"
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="busy || !manualStem.trim()"
            @click="submitManual"
          >
            {{ busy ? "处理中…" : "确认添加题目" }}
          </button>
          <button
            v-else
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="busy || !rawText.trim() || (tab === 'append' && !currentBankId)"
            @click="submitJson"
          >
            {{ busy ? "处理中…" : tab === "append" ? "确认追加题目" : "确认导入题库" }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import type { QuizImportResult, QuizQuestionType } from "@myvibe/core";
import { QUIZ_TEMPLATE_DATA, copyQuizText, downloadQuizJson, parseQuizImportText } from "./quizTemplates.js";
import type { ImportModalRequest } from "./quizIOActions.js";

const DEFAULT_MANUAL_OPTIONS = "A. \nB. \nC. \nD. ";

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

const viewActive = ref(true);
onActivated(() => { viewActive.value = true; });
onDeactivated(() => { viewActive.value = false; });

const tab = ref<"import" | "append" | "manual">("import");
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

const manualBankName = ref("我的题库");
const manualType = ref<QuizQuestionType>("single");
const manualStem = ref("");
const manualOptions = ref(DEFAULT_MANUAL_OPTIONS);
const manualAnswer = ref("");
const manualJudgeAnswer = ref<"T" | "F">("T");
const manualExplanation = ref("");
const manualTags = ref("");

function resetManualFields(): void {
  manualStem.value = "";
  manualOptions.value = DEFAULT_MANUAL_OPTIONS;
  manualAnswer.value = "";
  manualJudgeAnswer.value = "T";
  manualExplanation.value = "";
  manualTags.value = "";
}

watch(() => props.visible, (v) => {
  if (v) {
    copied.value = false; localError.value = ""; dragOver.value = false; dragDepth.value = 0;
    if (!rawText.value.trim()) fileName.value = "";
    emit("clear-feedback");
  }
});
watch(tab, () => { localError.value = ""; emit("clear-feedback"); });
watch(() => props.receipt, (rec) => {
  if (tab.value === "manual" && rec && rec.imported > 0) resetManualFields();
});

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
const previewText = computed(() => rawText.value.trim() ? `已识别 ${parsedInfo.value.count} 道题${fileName.value ? ` · 文件：${fileName.value}` : ""}` : "支持 single / multiple / judge / fill / short（主观题在 tags 标 1 个细分词：简答题/编程题/计算题/设计题/论述题/案例分析/作图题/翻译题/写作题；组合题扁平拆分并共用 groupId / groupContext；勿将基础题型词或全库来源写入单题 tags）。");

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

function submitManual() {
  localError.value = "";
  const stem = manualStem.value.trim();
  if (!stem) { localError.value = "题干不能为空"; return; }
  const type = manualType.value;
  const tags = manualTags.value.split(/[,，、]+/).map((t) => t.trim()).filter(Boolean);
  const question: Record<string, unknown> = {
    type,
    stem,
    ...(manualExplanation.value.trim() ? { explanation: manualExplanation.value.trim() } : {}),
    ...(tags.length > 0 ? { tags } : {})
  };
  if (type === "single" || type === "multiple") {
    const options = manualOptions.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const match = line.match(/^([A-Za-z])[.．、:：)）]\s*(.*)$/);
        const key = (match ? match[1] : String.fromCharCode(65 + idx)).toUpperCase();
        const text = (match ? match[2] : line).trim();
        return { key, text };
      })
      .filter((o) => o.text.length > 0);
    if (options.length < 2) { localError.value = "选择题至少需要 2 个有效选项"; return; }
    const ans = manualAnswer.value.trim();
    if (!ans) { localError.value = "答案不能为空"; return; }
    question.options = options;
    question.answer = ans;
  } else if (type === "judge") {
    question.options = [{ key: "T", text: "对" }, { key: "F", text: "错" }];
    question.answer = manualJudgeAnswer.value;
  } else {
    const trimmed = manualAnswer.value.trim();
    if (!trimmed) { localError.value = "答案不能为空"; return; }
    if (type === "short") {
      // 主观题完整保留多行原文作为单条参考答案，避免被按行去重或截断
      question.answer = [trimmed];
    } else {
      const lines = trimmed.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (lines.length > 1) {
        question.fillBlanks = lines.length;
        question.answer = lines;
      } else {
        question.answer = lines[0];
      }
    }
  }
  if (props.currentBankId) {
    emit("submit", { kind: "append", bankId: props.currentBankId, allowMissingAnswer: false, questions: [question] });
    return;
  }
  emit("submit", {
    kind: "import",
    name: manualBankName.value.trim() || "我的题库",
    questions: [question]
  });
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
