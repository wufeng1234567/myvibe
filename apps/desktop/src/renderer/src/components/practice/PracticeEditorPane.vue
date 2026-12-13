<template>
  <section ref="editorPaneRef" class="practice-editor-pane">
    <div class="practice-editor-toolbar">
      <div class="practice-editor-tools-left">
        <button
          v-if="listCollapsed && !editorFullscreen"
          type="button"
          class="btn btn-sm btn-icon-only"
          data-tip="展开题库栏"
          aria-label="展开题库栏"
          @click="emit('expand-list')"
        >
          <LineIcon name="chevron-right" :size="14" />
        </button>

        <div class="practice-seg-group practice-mode-switch" role="tablist" aria-label="练习模式">
          <button
            type="button"
            role="tab"
            class="practice-seg-btn"
            aria-selected="false"
            data-testid="practice-mode-scratchpad"
            data-tip="自由编写 JS/TS 并即时查看控制台输出"
            @click="emit('switch-mode', 'scratchpad')"
          >
            练手台
          </button>
          <button
            type="button"
            role="tab"
            class="practice-seg-btn active"
            aria-selected="true"
            data-testid="practice-mode-problems"
            data-tip="进入古法题库做结构化编程题"
            @click="emit('switch-mode', 'problems')"
          >
            刷题
          </button>
        </div>

        <button
          type="button"
          class="btn btn-sm practice-problem-toggle-pill"
          :class="{ active: problemDrawerOpen }"
          data-testid="practice-toggle-problem"
          :data-tip="problemDrawerOpen ? '收起题面抽屉 (Alt+Q)' : '展开题面 / 题解 / 记录 (Alt+Q)'"
          @click="emit('toggle-problem')"
        >
          <LineIcon name="book" :size="13" />
          <span v-if="detail" class="practice-toggle-title">{{ detail.problem.title }}</span>
          <span class="practice-toggle-verb">{{ problemDrawerOpen ? "收起题面" : "展开题面" }}</span>
        </button>

        <span v-if="detail?.progress.blindRetryActive" class="practice-tag-mini practice-blind-pill" data-tip="盲打重挑战中，提交全过即可达成盲打通关">盲打中</span>
        <span class="practice-tag-mini" data-tip="隔离沙箱启用 TypeScript 类型校验与静态安全拦截">{{ strictBadgeText }}</span>
      </div>

      <div class="practice-editor-tools-right">
        <div class="practice-timer-group">
          <select class="practice-timer-select" aria-label="倒计时预设" data-tip="练习倒计时预设" :value="timerDurationMin" @change="emit('set-timer-duration', Number(($event.target as HTMLSelectElement).value))">
            <option :value="30">30m</option>
            <option :value="45">45m</option>
            <option :value="0">不限时</option>
            <option v-if="timerDurationMin !== 30 && timerDurationMin !== 45 && timerDurationMin !== 0" :value="timerDurationMin">{{ timerDurationMin }}m</option>
          </select>
          <span class="practice-timer-readout" :class="{ 'is-overtime': isOvertime }" :data-tip="`累计用时 ${formattedElapsed}`">{{ formattedTimer }}</span>
          <button type="button" class="practice-timer-btn" data-tip="开始或暂停计时" @click="emit('toggle-timer')">{{ timerRunning ? "暂停" : "开始" }}</button>
          <button type="button" class="practice-timer-btn" data-tip="计时清零" aria-label="计时清零" @click="emit('reset-timer')"><LineIcon name="refresh" :size="11" /></button>
        </div>

        <button type="button" class="btn btn-sm" :class="{ active: editorFullscreen }" data-testid="practice-toggle-fullscreen" :data-tip="editorFullscreen ? '退出全屏 (Esc)' : '隐藏侧栏全屏写代码'" @click="emit('toggle-fullscreen')">
          <LineIcon :name="editorFullscreen ? 'minimize' : 'maximize'" :size="13" />
          <span>{{ editorFullscreen ? "退出全屏" : "全屏写代码" }}</span>
        </button>
        <button type="button" class="btn btn-sm" :disabled="!detail || judging || detailLoading" data-tip="自动整理代码缩进 (Ctrl+L)" @click="formatCode">整理缩进</button>
        <button type="button" class="btn btn-sm" :disabled="!detail || judging || detailLoading" data-tip="恢复到题目初始代码模板" @click="emit('reset-draft')">重置模板</button>
        <button type="button" class="btn btn-sm" data-testid="practice-run-btn" :disabled="!detail || judging || detailLoading" data-tip="仅运行可见用例（不记入提交历史） · Ctrl+Enter" @click="emit('run-dry')">运行</button>
        <button type="button" class="btn btn-primary btn-sm" data-testid="practice-submit-btn" :disabled="!detail || judging || detailLoading" data-tip="运行全量用例并落盘记录 · Ctrl+Shift+Enter" @click="emit('submit')">{{ judging ? "判题中..." : "提交判题" }}</button>
      </div>
    </div>

    <PracticeCodeEditor ref="codeEditorRef" :code="code" :history-key="detail?.problem.id || ''" :disabled="!detail" :readonly="judging || detailLoading" :diag-lines="diagLineSet" :editor-font-size="editorFontSize" @update:code="emit('update:code', $event)" />

    <div
      v-if="judgeResult"
      ref="judgeDrawerRef"
      class="practice-judge-drawer"
      :class="{
        'is-collapsed': !judgeDrawerOpen,
        'has-custom-height': judgeDrawerOpen && judgeDrawerHeight !== null
      }"
      :style="judgeDrawerStyle"
      data-testid="practice-judge-result"
    >
      <div
        v-if="judgeDrawerOpen"
        class="practice-judge-resizer"
        :class="{ 'is-active': resizingJudge }"
        role="separator"
        aria-orientation="horizontal"
        aria-label="拖拽调整报错框高度"
        data-tip="拖拽上下拉伸报错框（双击恢复默认）"
        @pointerdown="onJudgeResizeStart"
        @dblclick="resetJudgeDrawerHeight"
      />
      <div class="practice-judge-head">
        <div class="practice-judge-head-left">
          <span class="practice-verdict-pill" :class="`is-${judgeResult.status}`">{{ PRACTICE_JUDGE_STATUS_LABELS[judgeResult.status] }}</span>
          <span class="practice-judge-meta">{{ judgeResult.passedCount }}/{{ judgeResult.totalCount }} 通过 · {{ judgeResult.durationMs }}ms</span>
          <span class="practice-tag-mini">{{ judgeModeTag === "dryRun" ? "试跑可见用例" : "正式提交" }}</span>
        </div>
        <div class="practice-judge-head-right">
          <button
            v-if="allErrorCopyText"
            type="button"
            class="btn btn-sm"
            :class="{ 'is-copied': copiedKey === 'all' }"
            data-tip="一键复制当前全部报错"
            @click="copyErrorText('all', allErrorCopyText, '已复制全部报错')"
          >
            <LineIcon :name="copiedKey === 'all' ? 'check' : 'clipboard'" :size="13" />
            <span>{{ copiedKey === "all" ? "已复制" : "复制全部报错" }}</span>
          </button>
          <button v-if="lastExportedNoteId" type="button" class="practice-pitfall-link" data-tip="跳转到经验笔记查看与补充复盘" @click="emit('jump-note', lastExportedNoteId)">
            <LineIcon name="check" :size="12" /><span>已记错题 · 查看笔记</span>
          </button>
          <button v-if="detail" type="button" class="btn btn-sm" :class="{ active: pitfallInputOpen }" :disabled="exportingPitfall" data-tip="将当前报错与代码沉淀到经验笔记 pitfalls" @click="togglePitfallBar">
            <LineIcon name="book" :size="13" /><span>{{ exportingPitfall ? "写入中..." : "记入错题本" }}</span>
          </button>
          <button type="button" class="btn btn-sm btn-icon-only" :data-tip="judgeDrawerOpen ? '收起判题面板' : '展开判题面板'" :aria-label="judgeDrawerOpen ? '收起判题面板' : '展开判题面板'" @click="emit('update:judgeDrawerOpen', !judgeDrawerOpen)">
            <LineIcon :name="judgeDrawerOpen ? 'chevron-down' : 'chevron-up'" :size="14" />
          </button>
        </div>
      </div>

      <div v-if="pitfallInputOpen && detail" class="practice-pitfall-bar">
        <input ref="pitfallInputRef" v-model="pitfallReflection" class="input" :disabled="exportingPitfall" placeholder="卡点/反思（可选）" @compositionstart="pitfallComposing = true" @compositionend="pitfallComposing = false" @keydown.enter.prevent.stop="onPitfallEnter" @keydown.escape.prevent.stop="pitfallInputOpen = false" />
        <button type="button" class="btn btn-primary btn-sm" :disabled="exportingPitfall" @click="submitPitfall">{{ exportingPitfall ? "写入中..." : "确认写入" }}</button>
        <button type="button" class="btn btn-sm" :disabled="exportingPitfall" @click="pitfallInputOpen = false">取消</button>
      </div>

      <div v-if="judgeDrawerOpen" class="practice-judge-body">
        <div v-if="judgeResult.diagnostics.length > 0" class="practice-diag-list">
          <div v-for="(diag, idx) in judgeResult.diagnostics" :key="`${diag.line}:${diag.column}:${diag.code}:${idx}`" class="practice-diag-row">
            <button type="button" class="practice-diag-jump" data-tip="点击定位到对应代码行" @click="focusLine(diag.line, diag.column)">
              <span class="practice-diag-loc">[L{{ diag.line }}:{{ diag.column }}]</span>
              <span class="practice-diag-src">[{{ diagnosticSourceLabel(diag) }}]</span>
              <span class="practice-diag-msg">{{ diag.message }}</span>
            </button>
            <button
              type="button"
              class="practice-diag-copy-btn"
              :class="{ 'is-copied': copiedKey === `diag:${idx}` }"
              data-tip="复制此条报错"
              @click.stop="copyErrorText(`diag:${idx}`, formatDiagnosticLine(diag, diagnosticSourceLabel(diag)), '已复制该条报错')"
            >
              <LineIcon :name="copiedKey === `diag:${idx}` ? 'check' : 'clipboard'" :size="11" />
              <span>{{ copiedKey === `diag:${idx}` ? "已复制" : "复制" }}</span>
            </button>
          </div>
        </div>

        <div v-if="judgeResult.errorMessage && judgeResult.diagnostics.length === 0 && !hasMatchingCaseError" class="alert-box danger practice-err-inline-row" style="margin-bottom: 0">
          <span style="flex: 1; min-width: 0; word-break: break-word">{{ judgeResult.errorMessage }}</span>
          <button
            type="button"
            class="practice-diag-copy-btn"
            :class="{ 'is-copied': copiedKey === 'topErr' }"
            @click="copyErrorText('topErr', judgeResult.errorMessage, '已复制该条报错')"
          >
            <LineIcon :name="copiedKey === 'topErr' ? 'check' : 'clipboard'" :size="11" />
            <span>{{ copiedKey === "topErr" ? "已复制" : "复制" }}</span>
          </button>
        </div>

        <div v-if="judgeResult.caseResults.length > 0" class="practice-case-grid">
          <div v-for="c in judgeResult.caseResults" :key="c.caseId" class="practice-case-card" :class="c.passed ? 'is-pass' : 'is-fail'">
            <template v-if="c.hidden">
              <div class="practice-case-card-top">
                <span>隐藏边界用例</span>
                <span class="practice-case-tag" :class="c.passed ? 'is-ac' : 'is-fail'">{{ c.passed ? "AC · 通过" : `${caseFailTag(c)} · 未通过` }}</span>
              </div>
              <div v-if="!c.passed && c.errorMessage" class="practice-err-inline-row">
                <div class="practice-case-err">{{ c.errorMessage }}</div>
                <button
                  type="button"
                  class="practice-diag-copy-btn"
                  :class="{ 'is-copied': copiedKey === `case:${c.caseId}` }"
                  @click="copyErrorText(`case:${c.caseId}`, `[隐藏边界用例] ${c.errorMessage}`, '已复制该条报错')"
                >
                  <LineIcon :name="copiedKey === `case:${c.caseId}` ? 'check' : 'clipboard'" :size="11" />
                  <span>{{ copiedKey === `case:${c.caseId}` ? "已复制" : "复制" }}</span>
                </button>
              </div>
            </template>
            <template v-else>
              <div class="practice-case-card-top">
                <span>{{ c.name }}</span>
                <div style="display: flex; align-items: center; gap: 6px">
                  <span class="practice-judge-meta">{{ c.durationMs }}ms</span>
                  <span class="practice-case-tag" :class="c.passed ? 'is-ac' : 'is-fail'">{{ c.passed ? "AC" : caseFailTag(c) }}</span>
                </div>
              </div>
              <div v-if="!c.passed && c.expected !== undefined" class="practice-case-io">期望: {{ formatCaseVal(c.expected) }}</div>
              <div v-if="!c.passed && c.actual !== undefined" class="practice-case-io">实际: {{ formatCaseVal(c.actual) }}</div>
              <div v-if="!c.passed && c.errorMessage" class="practice-err-inline-row">
                <div class="practice-case-err">{{ c.errorMessage }}</div>
                <button
                  type="button"
                  class="practice-diag-copy-btn"
                  :class="{ 'is-copied': copiedKey === `case:${c.caseId}` }"
                  @click="copyErrorText(`case:${c.caseId}`, `[${c.name}] ${c.errorMessage}`, '已复制该条报错')"
                >
                  <LineIcon :name="copiedKey === `case:${c.caseId}` ? 'check' : 'clipboard'" :size="11" />
                  <span>{{ copiedKey === `case:${c.caseId}` ? "已复制" : "复制" }}</span>
                </button>
              </div>
              <div v-if="c.explanation && !c.passed" class="practice-case-io">说明: {{ c.explanation }}</div>
            </template>
          </div>
        </div>

        <details v-if="judgeResult.stdout" class="practice-stdio-details">
          <summary>标准输出 (stdout)</summary>
          <pre class="practice-stdio-pre">{{ judgeResult.stdout }}</pre>
        </details>

        <details v-if="judgeResult.stderr" class="practice-stdio-details">
          <summary class="practice-stdio-summary-row">
            <span>错误输出 (stderr)</span>
            <button
              type="button"
              class="practice-diag-copy-btn"
              :class="{ 'is-copied': copiedKey === 'stderr' }"
              @click.stop.prevent="copyErrorText('stderr', judgeResult.stderr, '已复制 stderr')"
            >
              <LineIcon :name="copiedKey === 'stderr' ? 'check' : 'clipboard'" :size="11" />
              <span>{{ copiedKey === "stderr" ? "已复制" : "复制" }}</span>
            </button>
          </summary>
          <pre class="practice-stdio-pre">{{ judgeResult.stderr }}</pre>
        </details>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 「古法编程」代码编辑区与可折叠判题台：
 * - 集成语法高亮零补全手写编辑器、题面抽屉快速切换与全屏专注模式控制
 * - 严格脱敏隐藏测试用例（仅展示通过/未通过，不泄露输入与断言）
 */
import type { PracticeCaseResult, PracticeDiagnostic, PracticeJudgeResult, PracticeProblemDetail } from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import PracticeCodeEditor from "./PracticeCodeEditor.vue";
import { formatMmSs } from "./practiceAsyncGuard.js";
import {
  clampJudgeDrawerHeight,
  copyTextToClipboard,
  formatAllJudgeErrors,
  formatDiagnosticLine
} from "./practiceErrorHelpers.js";
import { PRACTICE_JUDGE_STATUS_LABELS } from "./usePracticeController.js";
import "./practiceErrorPanel.css";

const props = defineProps<{
  detail: PracticeProblemDetail | null;
  detailLoading: boolean;
  code: string;
  judging: boolean;
  judgeResult: PracticeJudgeResult | null;
  judgeModeTag: "dryRun" | "submit";
  judgeDrawerOpen: boolean;
  listCollapsed: boolean;
  editorFullscreen: boolean;
  problemDrawerOpen: boolean;
  timerDurationMin: number;
  timerRunning: boolean;
  elapsedSeconds: number;
  formattedTimer: string;
  isOvertime: boolean;
  editorFontSize?: number;
  strictTypeCheck?: boolean;
  exportingPitfall?: boolean;
  lastExportedNoteId?: string | null;
}>();

const emit = defineEmits<{
  (e: "update:code", code: string): void;
  (e: "update:judgeDrawerOpen", open: boolean): void;
  (e: "expand-list"): void;
  (e: "toggle-problem"): void;
  (e: "toggle-fullscreen"): void;
  (e: "set-timer-duration", min: number): void;
  (e: "toggle-timer"): void;
  (e: "reset-timer"): void;
  (e: "reset-draft"): void;
  (e: "run-dry"): void;
  (e: "submit"): void;
  (e: "export-pitfall", reflection?: string): void;
  (e: "jump-note", id: string): void;
  (e: "switch-mode", mode: "problems" | "scratchpad"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const JUDGE_HEIGHT_KEY = "myvibe:pane-height:practice-judge";
function loadSavedJudgeHeight(): number | null {
  try {
    const raw = window.localStorage.getItem(JUDGE_HEIGHT_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 110 ? Math.round(n) : null;
  } catch {
    return null;
  }
}

const editorPaneRef = ref<HTMLElement | null>(null);
const judgeDrawerRef = ref<HTMLElement | null>(null);
const codeEditorRef = ref<InstanceType<typeof PracticeCodeEditor> | null>(null);
const pitfallInputRef = ref<HTMLInputElement | null>(null);
const pitfallInputOpen = ref(false);
const pitfallReflection = ref("");
const pitfallComposing = ref(false);

const judgeDrawerHeight = ref<number | null>(loadSavedJudgeHeight());
const resizingJudge = ref(false);
const copiedKey = ref("");
let copyResetTimer: number | undefined;
let judgeCleanupDrag: (() => void) | undefined;

const judgeDrawerStyle = computed(() =>
  props.judgeDrawerOpen && judgeDrawerHeight.value !== null
    ? { height: `${judgeDrawerHeight.value}px` }
    : undefined
);

const allErrorCopyText = computed(() =>
  props.judgeResult ? formatAllJudgeErrors(props.judgeResult, diagnosticSourceLabel) : ""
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

function resetJudgeDrawerHeight(): void {
  judgeDrawerHeight.value = null;
  try {
    window.localStorage.removeItem(JUDGE_HEIGHT_KEY);
  } catch {
    // 忽略受限存储异常
  }
}

function onJudgeResizeStart(e: PointerEvent): void {
  if (e.button !== 0 || !props.judgeDrawerOpen) return;
  const drawerEl = judgeDrawerRef.value;
  const containerEl = editorPaneRef.value;
  if (!drawerEl || !containerEl) return;

  e.preventDefault();
  judgeCleanupDrag?.();

  const handle = e.currentTarget as HTMLElement | null;
  if (handle && typeof handle.setPointerCapture === "function") {
    try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }

  const startY = e.clientY;
  const startHeight = judgeDrawerHeight.value ?? Math.round(drawerEl.getBoundingClientRect().height);
  const containerHeight = Math.round(containerEl.getBoundingClientRect().height);
  let latestHeight = startHeight;
  let rafId = 0;

  resizingJudge.value = true;
  document.body.classList.add("mv-global-row-resizing");

  const commit = () => {
    rafId = 0;
    judgeDrawerHeight.value = latestHeight;
  };
  const onMove = (ev: PointerEvent) => {
    latestHeight = clampJudgeDrawerHeight(startHeight, ev.clientY - startY, containerHeight);
    if (!rafId) rafId = window.requestAnimationFrame(commit);
  };
  const cleanup = () => {
    if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
    resizingJudge.value = false;
    document.body.classList.remove("mv-global-row-resizing");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    if (handle && typeof handle.releasePointerCapture === "function") {
      try { if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    judgeCleanupDrag = undefined;
  };
  const onUp = () => {
    cleanup();
    judgeDrawerHeight.value = latestHeight;
    try {
      window.localStorage.setItem(JUDGE_HEIGHT_KEY, String(latestHeight));
    } catch {
      // 忽略受限存储异常
    }
  };

  judgeCleanupDrag = cleanup;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

onDeactivated(() => judgeCleanupDrag?.());
onBeforeUnmount(() => {
  judgeCleanupDrag?.();
  if (copyResetTimer !== undefined) window.clearTimeout(copyResetTimer);
});

watch([() => props.detail?.problem.id, () => props.judgeResult], () => {
  pitfallInputOpen.value = false; pitfallReflection.value = "";
});
watch(() => props.lastExportedNoteId, (id) => {
  if (id) { pitfallInputOpen.value = false; pitfallReflection.value = ""; }
});

const diagLineSet = computed(() => new Set((props.judgeResult?.diagnostics ?? []).filter((d) => d.line > 0).map((d) => d.line)));

const strictBadgeText = computed(() => {
  const tsPart = props.strictTypeCheck !== false ? "严格 TS" : "TS 校验";
  return props.detail?.problem.forbidAny !== false ? `${tsPart} · 禁 any` : tsPart;
});

const formattedElapsed = computed(() => formatMmSs(props.elapsedSeconds));

const hasMatchingCaseError = computed(() => {
  const err = props.judgeResult?.errorMessage;
  if (!err) return false;
  return Boolean(props.judgeResult?.caseResults.some((c) => c.errorMessage === err));
});

function focusLine(line: number, column = 1): void {
  codeEditorRef.value?.focusLine(line, column);
}

function formatCode(): void {
  codeEditorRef.value?.formatIndentation();
}

async function togglePitfallBar(): Promise<void> {
  pitfallInputOpen.value = !pitfallInputOpen.value;
  if (pitfallInputOpen.value) {
    if (!props.judgeDrawerOpen) emit("update:judgeDrawerOpen", true);
    await nextTick();
    pitfallInputRef.value?.focus();
  }
}

function submitPitfall(): void {
  if (props.exportingPitfall) return;
  const text = pitfallReflection.value.trim();
  emit("export-pitfall", text || undefined);
}

function onPitfallEnter(e: KeyboardEvent): void {
  if (e.isComposing || pitfallComposing.value || props.exportingPitfall) return;
  if (!pitfallReflection.value.trim()) return;
  submitPitfall();
}

function diagnosticSourceLabel(diag: PracticeDiagnostic): string {
  if (diag.source === "sandbox" || diag.code === -9003) return "沙箱";
  if (diag.source === "forbid_any") return "禁 any";
  return diag.code > 0 ? `TS${diag.code}` : "TS";
}

function caseFailTag(c: PracticeCaseResult): string {
  const msg = c.errorMessage || "";
  if (msg.includes("超时")) return "TLE";
  if (c.actual !== undefined) return "WA";
  if (msg.includes("异常") || msg.includes("未找到导出函数") || msg.includes("退出")) return "RE";
  if (c.hidden && msg.includes("不符")) return "WA";
  if (props.judgeResult?.status === "runtime_error" && Boolean(msg)) return "RE";
  return "WA";
}

function formatCaseVal(val: unknown): string {
  if (typeof val === "string") return val;
  try { return JSON.stringify(val); } catch { return String(val); }
}

defineExpose({ focusLine });
</script>
