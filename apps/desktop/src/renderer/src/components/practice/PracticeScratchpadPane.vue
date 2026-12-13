<template>
  <section class="practice-scratchpad-pane">
    <div class="practice-editor-toolbar">
      <div class="practice-editor-tools-left">
        <PracticeModeSwitch model-value="scratchpad" @select="emit('switch-mode', $event)" />

        <button
          type="button"
          class="btn btn-sm"
          :class="{ active: strictTsMode }"
          :aria-pressed="strictTsMode"
          data-testid="scratchpad-strict-ts-toggle"
          :data-tip="strictTsMode ? '严格 TS 校验（与刷题区一致，点击切回混合模式）' : '混合模式（兼容 JS/TS 混写，点击开启严格 TS）'"
          @click="toggleStrictTsMode"
        >
          严格 TS
        </button>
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

    <div ref="scratchpadBodyRef" class="practice-scratchpad-body">
      <div class="practice-scratchpad-editor">
        <PracticeCodeEditor
          ref="codeEditorRef"
          :code="code"
          history-key="scratchpad"
          :readonly="running"
          :diag-lines="diagLineSet"
          :editor-font-size="editorFontSize"
          placeholder="直接写 JS 或 TS 代码，按 Ctrl+Enter 运行看输出（Ctrl+L 整理缩进）..."
          @update:code="onCodeChange"
        />
      </div>

      <div
        v-if="!outputCollapsed"
        class="practice-scratchpad-resizer"
        :class="{ 'is-active': resizingOutput }"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整运行输出框宽度"
        data-tip="拖拽左右拉伸输出框（双击恢复默认）"
        @pointerdown="onOutputResizeStart"
        @dblclick="resetOutputWidth"
      />

      <aside
        v-if="!outputCollapsed"
        ref="outputPaneRef"
        class="practice-scratchpad-output"
        :class="{ 'has-custom-width': outputWidth !== null }"
        :style="outputPaneStyle"
      >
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
          <div v-if="result" class="practice-scratchpad-out-actions">
            <button
              v-if="allScratchpadErrors"
              type="button"
              class="btn btn-sm"
              :class="{ 'is-copied': copiedKey === 'all' }"
              data-tip="一键复制全部报错"
              @click="copyErrorText('all', allScratchpadErrors, '已复制全部报错')"
            >
              <LineIcon :name="copiedKey === 'all' ? 'check' : 'clipboard'" :size="12" />
              <span>{{ copiedKey === "all" ? "已复制" : "复制全部报错" }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              @click="result = null"
            >
              清空输出
            </button>
          </div>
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
              <div
                v-for="(diag, idx) in result.diagnostics"
                :key="`${diag.line}:${diag.column}:${diag.code}:${idx}`"
                class="practice-diag-row"
              >
                <button
                  type="button"
                  class="practice-diag-jump"
                  data-tip="点击定位到对应代码行"
                  @click="focusLine(diag.line, diag.column)"
                >
                  <span class="practice-diag-loc">[L{{ diag.line }}:{{ diag.column }}]</span>
                  <span class="practice-diag-src">[{{ diagSourceLabel(diag) }}]</span>
                  <span class="practice-diag-msg">{{ diag.message }}</span>
                </button>
                <button
                  type="button"
                  class="practice-diag-copy-btn"
                  :class="{ 'is-copied': copiedKey === `diag:${idx}` }"
                  data-tip="复制此条报错"
                  @click.stop="copyErrorText(`diag:${idx}`, formatDiagnosticLine(diag, diagSourceLabel(diag)), '已复制该条报错')"
                >
                  <LineIcon :name="copiedKey === `diag:${idx}` ? 'check' : 'clipboard'" :size="11" />
                  <span>{{ copiedKey === `diag:${idx}` ? "已复制" : "复制" }}</span>
                </button>
              </div>
            </div>

            <pre v-if="result.stdout" class="practice-scratchpad-pre">{{ result.stdout }}</pre>

            <div
              v-if="result.stderr || (result.errorMessage && result.diagnostics.length === 0)"
              class="practice-err-block-wrap"
            >
              <pre class="practice-scratchpad-err">{{ result.stderr || result.errorMessage }}</pre>
              <button
                type="button"
                class="practice-diag-copy-btn practice-err-block-copy"
                :class="{ 'is-copied': copiedKey === 'errBlock' }"
                @click="copyErrorText('errBlock', result.stderr || result.errorMessage || '', '已复制报错输出')"
              >
                <LineIcon :name="copiedKey === 'errBlock' ? 'check' : 'clipboard'" :size="11" />
                <span>{{ copiedKey === "errBlock" ? "已复制" : "复制" }}</span>
              </button>
            </div>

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
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import LineIcon from "../icons/LineIcon.vue";
import PracticeCodeEditor from "./PracticeCodeEditor.vue";
import PracticeModeSwitch, { type PracticeWorkspaceMode } from "./PracticeModeSwitch.vue";
import {
  clampScratchpadOutputWidth,
  copyTextToClipboard,
  formatAllScratchpadErrors,
  formatDiagnosticLine
} from "./practiceErrorHelpers.js";
import "./practiceErrorPanel.css";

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
  pendingSnippet?: { seq: number; code: string; strictTs: boolean; autoRun: boolean } | null;
}>();

const emit = defineEmits<{
  (e: "switch-mode", mode: PracticeWorkspaceMode): void;
  (e: "snippet-consumed", seq: number): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const codeEditorRef = ref<InstanceType<typeof PracticeCodeEditor> | null>(null);
const scratchpadBodyRef = ref<HTMLElement | null>(null);
const outputPaneRef = ref<HTMLElement | null>(null);
const code = ref("");
const running = ref(false);
const result = ref<PracticeScratchpadResult | null>(null);
const outputCollapsed = ref(false);

const SCRATCHPAD_OUT_WIDTH_KEY = "myvibe:pane-width:practice-scratchpad-out";
const SCRATCHPAD_STRICT_TS_KEY = "myvibe:practice:scratchpad-strict-ts";

function loadSavedStrictTs(fallbackStrict: boolean): { hasOverride: boolean; value: boolean } {
  try {
    const raw = window.localStorage.getItem(SCRATCHPAD_STRICT_TS_KEY);
    if (raw === "1") return { hasOverride: true, value: true };
    if (raw === "0") return { hasOverride: true, value: false };
    return { hasOverride: false, value: fallbackStrict };
  } catch {
    return { hasOverride: false, value: fallbackStrict };
  }
}

const initialStrictTs = loadSavedStrictTs(props.strictTypeCheck !== false);
let hasStrictTsOverride = initialStrictTs.hasOverride;
const strictTsMode = ref<boolean>(initialStrictTs.value);

watch(
  () => props.strictTypeCheck,
  (nextVal) => {
    if (!hasStrictTsOverride) strictTsMode.value = nextVal !== false;
  }
);

function toggleStrictTsMode(): void {
  strictTsMode.value = !strictTsMode.value;
  hasStrictTsOverride = true;
  try {
    window.localStorage.setItem(SCRATCHPAD_STRICT_TS_KEY, strictTsMode.value ? "1" : "0");
  } catch {
    // 忽略受限存储异常
  }
}
function loadSavedOutputWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(SCRATCHPAD_OUT_WIDTH_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 220 ? Math.round(n) : null;
  } catch {
    return null;
  }
}

const outputWidth = ref<number | null>(loadSavedOutputWidth());
const resizingOutput = ref(false);
const copiedKey = ref("");
let copyResetTimer: number | undefined;
let outputCleanupDrag: (() => void) | undefined;

const outputPaneStyle = computed(() =>
  outputWidth.value !== null
    ? { flex: `0 0 ${outputWidth.value}px`, width: `${outputWidth.value}px` }
    : undefined
);

const allScratchpadErrors = computed(() =>
  result.value ? formatAllScratchpadErrors(result.value, diagSourceLabel) : ""
);

async function copyErrorText(key: string, text: string, okMsg: string): Promise<void> {
  if (!text) return;
  const ok = await copyTextToClipboard(text);
  if (!ok) {
    emit("notify", "剪贴板写入失败", true);
    return;
  }
  copiedKey.value = key;
  if (copyResetTimer !== undefined) window.clearTimeout(copyResetTimer);
  copyResetTimer = window.setTimeout(() => {
    copiedKey.value = "";
  }, 1500);
  emit("notify", okMsg);
}

function resetOutputWidth(): void {
  outputWidth.value = null;
  try {
    window.localStorage.removeItem(SCRATCHPAD_OUT_WIDTH_KEY);
  } catch {
    // 忽略受限存储异常
  }
}

function onOutputResizeStart(e: PointerEvent): void {
  if (e.button !== 0 || outputCollapsed.value) return;
  const outEl = outputPaneRef.value;
  const bodyEl = scratchpadBodyRef.value;
  if (!outEl || !bodyEl) return;

  e.preventDefault();
  outputCleanupDrag?.();

  const handle = e.currentTarget as HTMLElement | null;
  if (handle && typeof handle.setPointerCapture === "function") {
    try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }

  const startX = e.clientX;
  const startWidth = outputWidth.value ?? Math.round(outEl.getBoundingClientRect().width);
  const containerWidth = Math.round(bodyEl.getBoundingClientRect().width);
  let latestWidth = startWidth;
  let rafId = 0;

  resizingOutput.value = true;
  document.body.classList.add("mv-global-col-resizing");

  const commit = () => {
    rafId = 0;
    outputWidth.value = latestWidth;
  };
  const onMove = (ev: PointerEvent) => {
    latestWidth = clampScratchpadOutputWidth(startWidth, ev.clientX - startX, containerWidth);
    if (!rafId) rafId = window.requestAnimationFrame(commit);
  };
  const cleanup = () => {
    if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
    resizingOutput.value = false;
    document.body.classList.remove("mv-global-col-resizing");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    if (handle && typeof handle.releasePointerCapture === "function") {
      try { if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    outputCleanupDrag = undefined;
  };
  const onUp = () => {
    cleanup();
    outputWidth.value = latestWidth;
    try {
      window.localStorage.setItem(SCRATCHPAD_OUT_WIDTH_KEY, String(latestWidth));
    } catch {
      // 忽略受限存储异常
    }
  };

  outputCleanupDrag = cleanup;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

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

let lastAppliedSnippetSeq = 0;
watch(
  () => props.pendingSnippet?.seq,
  async (seq) => {
    const snippet = props.pendingSnippet;
    if (!seq || !snippet || seq === lastAppliedSnippetSeq) return;
    lastAppliedSnippetSeq = seq;
    await nextTick();
    hasStrictTsOverride = true;
    strictTsMode.value = snippet.strictTs;
    try {
      window.localStorage.setItem(SCRATCHPAD_STRICT_TS_KEY, snippet.strictTs ? "1" : "0");
    } catch {
      // 忽略受限存储异常
    }
    if (snippet.code !== code.value) {
      code.value = snippet.code;
      writeDraftNow(snippet.code);
    }
    result.value = null;
    emit("snippet-consumed", seq);
    emit("notify", "已载入范例并试跑（Ctrl+Z 可回退原代码）");
    if (snippet.autoRun) {
      await nextTick();
      await runCode();
    }
  },
  { immediate: true }
);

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
            language: strictTsMode.value ? "ts" : "auto",
            code: code.value,
            strictTypeCheck: strictTsMode.value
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

onDeactivated(() => {
  outputCleanupDrag?.();
  if (dirtyDraft) writeDraftNow(code.value);
});
onBeforeUnmount(() => {
  outputCleanupDrag?.();
  if (copyResetTimer !== undefined) window.clearTimeout(copyResetTimer);
  if (dirtyDraft) writeDraftNow(code.value);
});
</script>
