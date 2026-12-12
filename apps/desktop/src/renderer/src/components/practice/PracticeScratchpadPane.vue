<template>
  <section class="practice-scratchpad-pane">
    <div class="practice-editor-toolbar">
      <div class="practice-editor-tools-left">
        <div class="practice-seg-group practice-mode-switch" role="tablist" aria-label="练习模式">
          <button
            type="button"
            role="tab"
            class="practice-seg-btn active"
            aria-selected="true"
            data-testid="practice-mode-scratchpad"
            data-tip="自由编写 JS/TS 并即时查看控制台输出"
            @click="emit('switch-mode', 'scratchpad')"
          >
            练手台
          </button>
          <button
            type="button"
            role="tab"
            class="practice-seg-btn"
            aria-selected="false"
            data-testid="practice-mode-problems"
            data-tip="进入古法题库做结构化编程题"
            @click="emit('switch-mode', 'problems')"
          >
            刷题
          </button>
        </div>
      </div>

      <div class="practice-editor-tools-right">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="running"
          data-tip="自动整理代码缩进 (Ctrl+L)"
          @click="formatCode"
        >
          整理缩进
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="running"
          data-tip="清空当前代码与输出"
          @click="clearAll"
        >
          清空
        </button>
        <button
          type="button"
          class="btn btn-sm"
          data-tip="展开或收起右侧输出台"
          @click="outputCollapsed = !outputCollapsed"
        >
          {{ outputCollapsed ? "显示输出" : "收起输出" }}
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="scratchpad-run-btn"
          :disabled="running"
          data-tip="在隔离沙箱运行代码 (Ctrl+Enter)"
          @click="runCode"
        >
          {{ running ? "运行中..." : "运行" }}
        </button>
      </div>
    </div>

    <div class="practice-scratchpad-body">
      <div class="practice-scratchpad-editor">
        <PracticeCodeEditor
          ref="codeEditorRef"
          :code="code"
          :readonly="running"
          :diag-lines="diagLineSet"
          :editor-font-size="editorFontSize"
          placeholder="直接写 JS 或 TS 代码，按 Ctrl+Enter 运行看输出（Ctrl+L 整理缩进）..."
          @update:code="onCodeChange"
        />
      </div>

      <aside v-if="!outputCollapsed" class="practice-scratchpad-output">
        <div class="practice-scratchpad-out-head">
          <div class="practice-judge-head-left">
            <span class="practice-scratchpad-out-title">运行输出</span>
            <span
              v-if="result"
              class="practice-verdict-pill"
              :class="`is-${verdictCssClass}`"
            >
              {{ STATUS_LABELS[result.status] }}
            </span>
            <span v-if="result" class="practice-judge-meta">{{ result.durationMs }}ms</span>
          </div>
          <button
            v-if="result"
            type="button"
            class="btn btn-sm"
            @click="result = null"
          >
            清空输出
          </button>
        </div>

        <div
          class="practice-scratchpad-out-body"
          :data-testid="result ? 'scratchpad-output-ready' : undefined"
        >
          <div v-if="running && !result" class="practice-scratchpad-empty">沙箱运行中...</div>
          <div v-else-if="!result" class="practice-scratchpad-empty">
            按 Ctrl+Enter 或点右上角「运行」查看输出结果
          </div>
          <template v-else>
            <div v-if="result.diagnostics.length > 0" class="practice-diag-list">
              <button
                v-for="(diag, idx) in result.diagnostics"
                :key="`${diag.line}:${diag.column}:${diag.code}:${idx}`"
                type="button"
                class="practice-diag-row"
                data-tip="点击定位到对应代码行"
                @click="focusLine(diag.line, diag.column)"
              >
                <span class="practice-diag-loc">[L{{ diag.line }}:{{ diag.column }}]</span>
                <span class="practice-diag-src">[{{ diagSourceLabel(diag) }}]</span>
                <span class="practice-diag-msg">{{ diag.message }}</span>
              </button>
            </div>

            <pre v-if="result.stdout" class="practice-scratchpad-pre">{{ result.stdout }}</pre>

            <pre
              v-if="result.stderr || (result.errorMessage && result.diagnostics.length === 0)"
              class="practice-scratchpad-err"
            >{{ result.stderr || result.errorMessage }}</pre>

            <div
              v-if="result.ok && !result.stdout && !result.stderr"
              class="practice-scratchpad-empty"
            >
              已运行完成（本次无 console.log 输出）
            </div>
          </template>
        </div>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 「古法编程」JS/TS 融合自由练手台 (`scratchpad`)：
 * - 零模式心智负担：纯 JS 与 TypeScript 语法可混写直跑，零 AI 补全并直接展示 `console.log` 与行号级报错
 * - 持久化草稿至 localStorage，支持 Ctrl+Enter 运行与 Ctrl+L 一键整理缩进
 */
import type {
  PracticeDiagnostic,
  PracticeScratchpadResult,
  PracticeScratchpadStatus
} from "@myvibe/core";
import { computed, onBeforeUnmount, onDeactivated, ref } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import PracticeCodeEditor from "./PracticeCodeEditor.vue";

const SCRATCHPAD_CODE_KEY = "myvibe:practice:scratchpad:v1:code";
const LEGACY_STORAGE_KEYS = ["myvibe:practice:scratchpad:v1:js", "myvibe:practice:scratchpad:v1:ts"];
const DEFAULT_STARTER =
  'const nums = [1, 2, 3];\nconsole.log("总和:", nums.reduce((a, b) => a + b, 0));\n';

const STATUS_LABELS: Record<PracticeScratchpadStatus, string> = {
  ok: "运行成功",
  compile_error: "语法或类型错误",
  runtime_error: "运行报错",
  timeout: "运行超时"
};

const props = defineProps<{
  editorFontSize?: number;
  strictTypeCheck?: boolean;
}>();

const emit = defineEmits<{
  (e: "switch-mode", mode: "problems" | "scratchpad"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const codeEditorRef = ref<InstanceType<typeof PracticeCodeEditor> | null>(null);
const code = ref("");
const running = ref(false);
const result = ref<PracticeScratchpadResult | null>(null);
const outputCollapsed = ref(false);

let runSeq = 0;
let saveTimer: number | undefined;
let dirtyDraft = false;

function readInitialDraft(): string {
  try {
    const unified = window.localStorage.getItem(SCRATCHPAD_CODE_KEY);
    if (unified !== null) return unified;
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      const legacyVal = window.localStorage.getItem(legacyKey);
      if (legacyVal && legacyVal.trim().length > 0) return legacyVal;
    }
    return DEFAULT_STARTER;
  } catch {
    return DEFAULT_STARTER;
  }
}

function writeDraftNow(value: string): void {
  dirtyDraft = false;
  if (saveTimer !== undefined) { window.clearTimeout(saveTimer); saveTimer = undefined; }
  try { window.localStorage.setItem(SCRATCHPAD_CODE_KEY, value); } catch { /* ignore */ }
}

function scheduleDraftSave(value: string): void {
  dirtyDraft = true;
  if (saveTimer !== undefined) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => writeDraftNow(value), 300);
}

code.value = readInitialDraft();

const diagLineSet = computed(
  () => new Set((result.value?.diagnostics ?? []).filter((d) => d.line > 0).map((d) => d.line))
);

const verdictCssClass = computed(() => {
  if (!result.value) return "passed";
  return result.value.status === "ok" ? "passed" : result.value.status;
});

function onCodeChange(nextCode: string): void {
  code.value = nextCode;
  scheduleDraftSave(nextCode);
}

function formatCode(): void {
  codeEditorRef.value?.formatIndentation();
}

function focusLine(line: number, column = 1): void {
  codeEditorRef.value?.focusLine(line, column);
}

function clearAll(): void {
  runSeq += 1;
  running.value = false;
  code.value = "";
  result.value = null;
  writeDraftNow("");
}

function diagSourceLabel(diag: PracticeDiagnostic): string {
  if (diag.code === -9003 || diag.source === "sandbox") return "沙箱";
  return diag.code > 0 ? `TS${diag.code}` : "语法";
}

async function runCode(): Promise<void> {
  if (running.value) return;
  const seq = ++runSeq;
  writeDraftNow(code.value);
  outputCollapsed.value = false;
  running.value = true;
  try {
    const res = await runWithErrorToast(
      (msg, isError) => emit("notify", msg, isError),
      () =>
        window.myvibe.runPracticeScratchpad(
          toIpcPlain({
            language: "auto",
            code: code.value,
            strictTypeCheck: props.strictTypeCheck
          })
        )
    );
    if (seq !== runSeq) return;
    if (res) result.value = res;
  } finally {
    if (seq === runSeq) running.value = false;
  }
}

function onScratchpadKeyDown(e: KeyboardEvent): void {
  if (e.isComposing || Boolean(document.querySelector(".modal-mask, .mv-lightbox-backdrop"))) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "Enter") {
    e.preventDefault();
    void runCode();
  }
}

useActiveDomListeners(() => {
  window.addEventListener("keydown", onScratchpadKeyDown);
  return () => window.removeEventListener("keydown", onScratchpadKeyDown);
});

onDeactivated(() => { if (dirtyDraft) writeDraftNow(code.value); });
onBeforeUnmount(() => { if (dirtyDraft) writeDraftNow(code.value); });
</script>
