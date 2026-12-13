<template>
  <section
    ref="paneRef"
    class="practice-problem-pane"
    :class="[
      drawerMode === 'floating' ? 'is-floating' : 'is-docked',
      { 'has-custom-height': hasCustomHeight, 'is-resizing': activeAxis !== null }
    ]"
    :style="paneStyle"
  >
    <div class="practice-problem-inner">
      <template v-if="!detail">
        <div class="practice-problem-empty-head">
          <span>题目详情</span>
          <button
            type="button"
            class="btn btn-sm btn-icon-only"
            data-testid="practice-close-problem"
            data-tip="收起题面 (Esc)"
            aria-label="收起题面"
            @click="emit('close')"
          >
            <LineIcon name="x" :size="14" />
          </button>
        </div>
        <div class="empty-state">
          <div class="empty-icon-well"><LineIcon name="code" :size="20" /></div>
          <div>{{ loading ? "正在加载题目详情..." : "从左侧题库选择一道题目开始练习" }}</div>
        </div>
      </template>

      <template v-else>
      <header class="practice-problem-head">
        <div class="practice-problem-top-row">
          <h3 class="practice-problem-title">{{ detail.problem.title }}</h3>
          <div class="practice-problem-head-actions">
            <button
              type="button"
              class="btn btn-sm practice-problem-mode-btn"
              data-testid="practice-drawer-mode-btn"
              :data-tip="drawerMode === 'floating' ? '固定为左侧分栏' : '切换为悬浮抽屉'"
              @click="emit('toggle-mode')"
            >
              <LineIcon :name="drawerMode === 'floating' ? 'columns' : 'pin'" :size="12" />
              <span>{{ drawerMode === 'floating' ? '固定侧栏' : '转为悬浮' }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-icon-only"
              data-testid="practice-close-problem"
              data-tip="收起题面 (Esc)"
              aria-label="收起题面"
              @click="emit('close')"
            >
              <LineIcon name="x" :size="14" />
            </button>
          </div>
        </div>

        <div class="practice-problem-meta">
          <span class="practice-tag-mini">{{ PRACTICE_CATEGORY_LABELS[detail.problem.category] }}</span>
          <span class="practice-tag-mini practice-diff-pill" :class="`is-${detail.problem.difficulty}`">
            {{ PRACTICE_DIFFICULTY_LABELS[detail.problem.difficulty] }}
          </span>
          <span class="practice-tag-mini">
            {{ detail.problem.judgeMode === "function_cases" ? "函数用例" : "Node 脚本" }}
          </span>
          <span v-if="detail.problem.forbidAny" class="practice-tag-mini">禁 any</span>
          <span
            v-if="detail.progress.blindRetryActive"
            class="practice-tag-mini practice-blind-pill"
          >
            盲打中
          </span>
          <span
            v-else-if="detail.progress.status === 'blind_mastered'"
            class="practice-tag-mini practice-status-pill is-blind_mastered"
          >
            盲打已通关
          </span>
          <span
            v-else-if="detail.progress.status !== 'unsolved'"
            class="practice-tag-mini practice-status-pill"
            :class="`is-${detail.progress.status}`"
          >
            {{ PRACTICE_STATUS_LABELS[detail.progress.status] }}
          </span>
        </div>

        <div v-if="detail.problem.sourceRefs.length > 0" class="practice-source-refs">
          <button
            v-for="refItem in detail.problem.sourceRefs"
            :key="`${refItem.kind}:${refItem.id}`"
            type="button"
            class="practice-source-ref-btn"
            data-tip="点击跳转到关联知识源"
            @click="onSourceRefClick(refItem)"
          >
            <LineIcon :name="refItem.kind === 'vault' ? 'file-text' : 'book'" :size="11" />
            <span>{{ refItem.title }}</span>
          </button>
        </div>

        <div class="seg-group" role="tablist" aria-label="题目面板标签">
          <button
            v-for="tab in TAB_OPTIONS"
            :key="tab.id"
            type="button"
            role="tab"
            class="seg-btn"
            :class="{ active: detailTab === tab.id }"
            :aria-selected="detailTab === tab.id"
            @click="emit('update:detailTab', tab.id)"
          >
            {{ tab.id === "submissions" ? `提交记录 (${detail.submissions.length})` : tab.label }}
          </button>
        </div>
      </header>

      <!-- 题面 -->
      <div v-if="detailTab === 'prompt'" class="practice-problem-scroll">
        <div v-if="detail.problem.judgeMode === 'function_cases' && detail.problem.entryExport" class="practice-export-pill">
          <span>导出函数</span>
          <code>{{ detail.problem.entryExport }}</code>
        </div>
        <div v-else-if="detail.problem.judgeMode === 'node_script'" class="practice-export-pill">
          <span>执行方式</span>
          <code>stdin / stdout 脚本</code>
        </div>

        <div class="md-body" v-html="promptHtml" />

        <PracticeLearningPathStrip
          :problem="detail.problem"
          :problems="problems"
          section="prereqs"
          @open-lesson="emit('open-lesson', $event)"
          @open-problem="emit('open-problem', $event)"
        />

        <div v-if="detail.problem.hints.length > 0" class="practice-hints-section">
          <div class="practice-section-label">渐进提示</div>
          <div v-for="(hint, idx) in detail.problem.hints" :key="idx" class="practice-hint-item">
            <button type="button" class="practice-hint-toggle" @click="toggleHint(idx)">
              <span>提示 {{ idx + 1 }}</span>
              <LineIcon :name="revealedHints.has(idx) ? 'chevron-up' : 'chevron-down'" :size="13" />
            </button>
            <div v-if="revealedHints.has(idx)" class="practice-hint-body md-body" v-html="renderMarkdown(hint)" />
          </div>
        </div>

        <div v-if="visibleCases.length > 0 || hiddenCaseCount > 0" class="practice-cases-section">
          <div class="practice-section-label">
            示例用例<span v-if="hiddenCaseCount > 0">（另有 {{ hiddenCaseCount }} 个隐藏边界用例）</span>
          </div>
          <div v-for="tc in visibleCases" :key="tc.id" class="practice-case-preview">
            <div class="practice-case-preview-head">{{ tc.name }}</div>
            <div v-if="tc.args !== undefined" class="practice-case-kv">
              输入参数: {{ formatPreviewValue(tc.args) }}
            </div>
            <div v-if="tc.stdin !== undefined" class="practice-case-kv">
              标准输入: {{ formatPreviewValue(tc.stdin) }}
            </div>
            <div v-if="tc.expected !== undefined" class="practice-case-kv">
              期望返回: {{ formatPreviewValue(tc.expected) }}
            </div>
            <div v-if="tc.expectedStdout !== undefined" class="practice-case-kv">
              期望输出: {{ formatPreviewValue(tc.expectedStdout) }}
            </div>
            <div v-if="tc.evalCode && tc.args === undefined && tc.stdin === undefined" class="practice-case-kv">
              校验片段: {{ compactSnippet(tc.evalCode) }}
            </div>
          </div>
        </div>

        <PracticeLearningPathStrip
          :problem="detail.problem"
          :problems="problems"
          section="next"
          @open-lesson="emit('open-lesson', $event)"
          @open-problem="emit('open-problem', $event)"
        />
      </div>

      <!-- 题解 -->
      <div v-else-if="detailTab === 'solution'" class="practice-problem-scroll">
        <div v-if="detail.solutionLocked" class="practice-solution-lock">
          <div class="practice-lock-card">
            <div v-if="detail.progress.blindRetryActive" class="practice-blind-banner">
              盲打挑战进行中 — 答案已锁定，提交全部通过即达成盲打通关
            </div>
            <div class="empty-icon-well"><LineIcon name="eye" :size="20" /></div>
            <p v-if="detail.progress.blindRetryActive">
              当前处于盲打重挑战模式，请独立完成编码并提交判题；若再次查看答案，将中止本次盲打状态。
            </p>
            <p v-else>
              查看参考答案会将本题标记为「已看答案（待盲打）」，之后必须清空编辑器代码并独立通过判题，才算盲打通关。
            </p>
            <button
              v-if="!confirmingUnlock"
              type="button"
              class="btn btn-sm"
              @click="confirmingUnlock = true"
            >
              {{ detail.progress.blindRetryActive ? "中止盲打并查看答案" : "查看参考答案" }}
            </button>
            <div v-else class="practice-lock-confirm">
              <div class="practice-lock-confirm-btns">
                <button type="button" class="btn btn-sm" @click="confirmingUnlock = false">取消</button>
                <button type="button" class="btn btn-warn btn-sm" @click="onConfirmUnlock">
                  确认解锁并记录
                </button>
              </div>
            </div>
          </div>
        </div>

        <template v-else>
          <div class="practice-solution-bar">
            <span class="practice-tag-mini practice-status-pill" :class="`is-${detail.progress.status}`">
              {{ detail.progress.status === "blind_mastered" ? "盲打已通关" : PRACTICE_STATUS_LABELS[detail.progress.status] }}
            </span>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-tip="清空编辑器代码并重新计时独立完成"
              @click="emit('start-blind-retry')"
            >
              <LineIcon name="refresh" :size="13" />
              <span>{{ detail.progress.status === "blind_mastered" ? "再练一次盲打" : "清空代码并开启盲打" }}</span>
            </button>
          </div>

          <div v-if="detail.problem.referenceSolution">
            <div class="practice-solution-head">
              <span>参考实现 (TypeScript)</span>
              <button type="button" class="btn btn-sm" @click="copySolution">
                <LineIcon :name="copiedSolution ? 'check' : 'clipboard'" :size="13" />
                <span>{{ copiedSolution ? "已复制" : "复制" }}</span>
              </button>
            </div>
            <pre class="practice-code-block"><code v-html="highlightedSolutionHtml" /></pre>
          </div>

          <div v-if="solutionNotesHtml" class="md-body" v-html="solutionNotesHtml" />

          <PracticeLearningPathStrip
            :problem="detail.problem"
            :problems="problems"
            section="next"
            @open-lesson="emit('open-lesson', $event)"
            @open-problem="emit('open-problem', $event)"
          />
        </template>
      </div>

      <!-- 提交记录 -->
        <div v-else class="practice-problem-scroll">
          <PracticeSubmissionsTab
            :detail="detail"
            :current-code="currentCode"
            :editing-disabled="editingDisabled"
            @load-code="emit('load-submission-code', $event)"
          />
        </div>
      </template>
    </div>

    <div
      class="practice-float-resize-handle is-edge-e"
      :class="{ 'is-active': activeAxis === 'e' }"
      data-testid="practice-problem-resize-e"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整题面宽度"
      tabindex="0"
      title="拖拽调整宽度（双击恢复默认）"
      @pointerdown="onResizeStart('e', $event)"
      @dblclick="resetSize"
      @keydown.left.prevent="onStep('e', -24, 0)"
      @keydown.right.prevent="onStep('e', 24, 0)"
      @keydown.home.prevent="resetSize"
    />
    <div
      class="practice-float-resize-handle is-edge-s"
      :class="{ 'is-active': activeAxis === 's' }"
      data-testid="practice-problem-resize-s"
      role="separator"
      aria-orientation="horizontal"
      aria-label="调整题面高度"
      tabindex="0"
      title="拖拽调整高度（双击恢复默认）"
      @pointerdown="onResizeStart('s', $event)"
      @dblclick="resetSize"
      @keydown.up.prevent="onStep('s', 0, -24)"
      @keydown.down.prevent="onStep('s', 0, 24)"
      @keydown.home.prevent="resetSize"
    />
    <div
      class="practice-float-resize-handle is-corner-se"
      :class="{ 'is-active': activeAxis === 'se' }"
      data-testid="practice-problem-resize-se"
      role="separator"
      aria-label="调整题面宽高"
      tabindex="0"
      title="拖拽调整宽高（双击恢复默认）"
      @pointerdown="onResizeStart('se', $event)"
      @dblclick="resetSize"
      @keydown.left.prevent="onStep('se', -24, 0)"
      @keydown.right.prevent="onStep('se', 24, 0)"
      @keydown.up.prevent="onStep('se', 0, -24)"
      @keydown.down.prevent="onStep('se', 0, 24)"
      @keydown.home.prevent="resetSize"
    />
  </section>
</template>

<script setup lang="ts">
/**
 * 「古法编程」可收起/停靠的题目详情面板（支持悬浮抽屉与左侧固定栏双态，并支持拖拽调尺寸）：
 * 展示题面（安全 Markdown + 渐进式防剧透 Hints + 可见示例）、防剧透两段解锁语法高亮题解、盲打入口及提交历史。
 */
import type { PracticeProblemDetail, PracticeProblemListItem, PracticeSourceRef } from "@myvibe/core";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { renderMarkdown } from "../../utils/markdown.js";
import { highlightTypeScriptCode } from "../../utils/tsSyntaxHighlight.js";
import { useFloatingResizable } from "../common/useFloatingResizable.js";
import LineIcon from "../icons/LineIcon.vue";
import PracticeLearningPathStrip from "./PracticeLearningPathStrip.vue";
import PracticeSubmissionsTab from "./PracticeSubmissionsTab.vue";
import {
  PRACTICE_CATEGORY_LABELS,
  PRACTICE_DIFFICULTY_LABELS,
  PRACTICE_STATUS_LABELS,
  type PracticeDetailTab
} from "./usePracticeController.js";

const TAB_OPTIONS: Array<{ id: PracticeDetailTab; label: string }> = [
  { id: "prompt", label: "题面" },
  { id: "solution", label: "题解" },
  { id: "submissions", label: "提交记录" }
];

const props = defineProps<{
  detail: PracticeProblemDetail | null;
  problems: PracticeProblemListItem[];
  loading: boolean;
  detailTab: PracticeDetailTab;
  drawerMode: "floating" | "docked";
  currentCode: string;
  editingDisabled?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:detailTab", tab: PracticeDetailTab): void;
  (e: "toggle-mode"): void;
  (e: "close"): void;
  (e: "unlock-solution"): void;
  (e: "start-blind-retry"): void;
  (e: "load-submission-code", code: string): void;
  (e: "jump-vault", payload: { id: string; query?: string; locator?: string }): void;
  (e: "jump-note", id: string): void;
  (e: "open-lesson", lessonId: string): void;
  (e: "open-problem", problemId: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const paneRef = ref<HTMLElement | null>(null);
const revealedHints = ref<Set<number>>(new Set());
const confirmingUnlock = ref(false);
const copiedSolution = ref(false);
let copyTimer: number | undefined;

const { activeAxis, hasCustomHeight, paneStyle, onResizeStart, onStep, resetSize } = useFloatingResizable({
  widthStorageKey: "myvibe:pane-width:practice-problem-float-w",
  heightStorageKey: "myvibe:pane-width:practice-problem-float-h",
  widthCssVar: "--practice-problem-float-width",
  heightCssVar: "--practice-problem-float-height",
  defaultWidth: 440,
  minWidth: 300,
  minHeight: 220,
  margin: 12,
  paneEl: paneRef
});

watch(() => props.detail?.problem.id, () => {
  revealedHints.value = new Set(); confirmingUnlock.value = false; copiedSolution.value = false;
});
watch(() => props.detailTab, () => { confirmingUnlock.value = false; });

const promptHtml = computed(() => renderMarkdown(props.detail?.problem.promptMarkdown || ""));
const solutionNotesHtml = computed(() => renderMarkdown(props.detail?.problem.solutionNotes || ""));
const highlightedSolutionHtml = computed(() =>
  highlightTypeScriptCode(props.detail?.problem.referenceSolution || "", { highlightAny: false })
);
const visibleCases = computed(() => (props.detail?.problem.testCases || []).filter((c) => !c.hidden));
const hiddenCaseCount = computed(() => (props.detail?.problem.testCases || []).filter((c) => c.hidden).length);

function toggleHint(idx: number): void {
  const next = new Set(revealedHints.value);
  if (next.has(idx)) next.delete(idx); else next.add(idx);
  revealedHints.value = next;
}

function onSourceRefClick(refItem: PracticeSourceRef): void {
  if (refItem.kind === "vault") emit("jump-vault", { id: refItem.id });
  else emit("jump-note", refItem.id);
}

function onConfirmUnlock(): void { confirmingUnlock.value = false; emit("unlock-solution"); }

async function copySolution(): Promise<void> {
  const text = props.detail?.problem.referenceSolution || "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    copiedSolution.value = true;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => { copiedSolution.value = false; }, 1800);
    emit("notify", "已复制参考实现");
  } catch { emit("notify", "复制失败，请手动选中复制", true); }
}

function formatPreviewValue(val: unknown): string {
  try {
    const str = typeof val === "string" ? val : JSON.stringify(val);
    return str.length > 160 ? `${str.slice(0, 157)}...` : str;
  } catch { return String(val); }
}

function compactSnippet(code: string): string {
  const clean = code.replace(/\s+/g, " ").trim();
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
}

onBeforeUnmount(() => { if (copyTimer) window.clearTimeout(copyTimer); });
</script>

<style>
.practice-problem-inner {
  flex: 1 1 0%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: inherit;
  background: var(--bg-canvas);
}

.practice-float-resize-handle {
  position: absolute;
  touch-action: none;
  outline: none;
  z-index: 4;
}

.practice-problem-pane.is-docked > .practice-float-resize-handle {
  display: none;
}

@media (max-width: 1120px) {
  .practice-problem-pane.is-docked > .practice-float-resize-handle {
    display: block;
  }
}

.practice-float-resize-handle.is-edge-e {
  top: 10px;
  bottom: 14px;
  right: -6px;
  width: 9px;
  cursor: ew-resize;
}

.practice-float-resize-handle.is-edge-s {
  left: 10px;
  right: 14px;
  bottom: -6px;
  height: 9px;
  cursor: ns-resize;
}

.practice-float-resize-handle.is-corner-se {
  right: -6px;
  bottom: -6px;
  width: 16px;
  height: 16px;
  z-index: 5;
  cursor: nwse-resize;
}

.practice-float-resize-handle.is-edge-e::after,
.practice-float-resize-handle.is-edge-s::after {
  content: "";
  position: absolute;
  border-radius: 999px;
  background: transparent;
  transition: background 0.14s ease;
}

.practice-float-resize-handle.is-edge-e::after {
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
}

.practice-float-resize-handle.is-edge-s::after {
  left: 0;
  right: 0;
  top: 50%;
  height: 2px;
  transform: translateY(-50%);
}

.practice-float-resize-handle.is-edge-e:hover::after,
.practice-float-resize-handle.is-edge-e:focus-visible::after,
.practice-float-resize-handle.is-edge-s:hover::after,
.practice-float-resize-handle.is-edge-s:focus-visible::after {
  background: rgba(22, 29, 41, 0.28);
}

.practice-float-resize-handle.is-edge-e.is-active::after,
.practice-float-resize-handle.is-edge-s.is-active::after {
  background: var(--btn-ink, #161d29);
}

.practice-float-resize-handle.is-corner-se::after {
  content: "";
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 8px;
  height: 8px;
  border-right: 2px solid rgba(22, 29, 41, 0.24);
  border-bottom: 2px solid rgba(22, 29, 41, 0.24);
  border-bottom-right-radius: 5px;
  transition: border-color 0.14s ease;
}

.practice-float-resize-handle.is-corner-se:hover::after,
.practice-float-resize-handle.is-corner-se:focus-visible::after,
.practice-float-resize-handle.is-corner-se.is-active::after {
  border-color: var(--btn-ink, #161d29);
}

/* 悬浮框三向拖拽期间全局锁定光标并屏蔽内嵌框架吞噬指针事件 */
body.mv-global-resizing-e {
  cursor: ew-resize !important;
  user-select: none !important;
}

body.mv-global-resizing-s {
  cursor: ns-resize !important;
  user-select: none !important;
}

body.mv-global-resizing-se {
  cursor: nwse-resize !important;
  user-select: none !important;
}

body.mv-global-resizing-e iframe,
body.mv-global-resizing-e embed,
body.mv-global-resizing-e object,
body.mv-global-resizing-e webview,
body.mv-global-resizing-s iframe,
body.mv-global-resizing-s embed,
body.mv-global-resizing-s object,
body.mv-global-resizing-s webview,
body.mv-global-resizing-se iframe,
body.mv-global-resizing-se embed,
body.mv-global-resizing-se object,
body.mv-global-resizing-se webview {
  pointer-events: none !important;
}
</style>
