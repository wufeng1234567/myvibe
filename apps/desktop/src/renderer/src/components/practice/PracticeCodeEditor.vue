<template>
  <div class="practice-code-shell" :style="editorCssVars">
    <div ref="gutterRef" class="practice-code-gutter" aria-hidden="true">
      <div
        v-for="n in lineCount"
        :key="n"
        class="practice-gutter-line"
        :class="{
          'is-diag': diagLines?.has(n),
          'is-active-line': n === cursorLine,
          'is-bracket-line': bracketLines.has(n) && n !== cursorLine
        }"
      >
        {{ n }}
      </div>
    </div>

    <div class="practice-code-viewport">
      <pre
        ref="preRef"
        class="practice-code-highlight"
        aria-hidden="true"
      ><code v-html="highlightedHtml" /></pre>
      <textarea
        ref="textareaRef"
        class="practice-code-textarea"
        :value="code"
        :disabled="disabled"
        :readonly="readonly"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        wrap="off"
        :placeholder="placeholder"
        @input="onTextareaInput"
        @beforeinput="onTextareaBeforeInput"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onTextareaKeydown"
        @click="onTextareaClick"
        @select="updateCursorLine"
        @keyup="updateCursorLine"
        @focus="updateCursorLine"
        @blur="onTextareaBlur"
        @wheel="closeCompletion"
        @scroll="syncOverlayScroll"
      />
      <PracticeCompletionPopup
        :visible="completionOpen"
        :items="completionItems"
        :active-index="completionActiveIdx"
        :top="completionPos.top"
        :left="completionPos.left"
        @select="acceptCompletion"
        @hover="completionActiveIdx = $event"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 零 AI 补全 TypeScript 语法高亮手写编辑器组件：
 * - 基于像素级对齐的透明 `<textarea>` + `<pre><code>` 同步叠加层，兼顾原生光标/IME/剪贴板与 crisp 语法高亮
 * - 实时高亮当前光标行号与报错诊断行，支持 Tab/Shift+Tab 缩进、Enter 续行缩进、只读防护及诊断行定位
 */
import { computed, nextTick, ref, watch } from "vue";
import { findMatchingBracket } from "../../utils/bracketMatcher.js";
import { toggleLineComment as toggleCodeLineComment } from "../../utils/codeCommentToggle.js";
import { CodeEditHistory } from "../../utils/codeEditHistory.js";
import { applyCompletionItem, getCodeCompletions, type CompletionItem } from "../../utils/codeCompletionEngine.js";
import { formatCodeIndentation } from "../../utils/codeIndentFormatter.js";
import { highlightTypeScriptCode } from "../../utils/tsSyntaxHighlight.js";
import PracticeCompletionPopup from "./PracticeCompletionPopup.vue";

const props = withDefaults(
  defineProps<{
    code: string;
    historyKey?: string;
    disabled?: boolean;
    readonly?: boolean;
    diagLines?: ReadonlySet<number>;
    editorFontSize?: number;
    placeholder?: string;
    enableCompletion?: boolean;
  }>(),
  {
    historyKey: "",
    disabled: false,
    readonly: false,
    editorFontSize: 14,
    placeholder: "在此手写 TypeScript 代码（已关闭 AI 自动补全）...",
    enableCompletion: true
  }
);

const emit = defineEmits<{
  (e: "update:code", code: string): void;
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const gutterRef = ref<HTMLDivElement | null>(null);
const preRef = ref<HTMLPreElement | null>(null);
const cursorLine = ref(1);
const cursorOffset = ref<number | null>(null);
const history = new CodeEditHistory({ code: props.code, selectionStart: 0, selectionEnd: 0 });
let lastSelection = { start: 0, end: 0 };
let preComposeSelection: { start: number; end: number } | null = null;
const completionItems = ref<CompletionItem[]>([]);
const completionActiveIdx = ref(0);
const completionPos = ref({ top: 0, left: 0 });
const completionOpen = computed(
  () => props.enableCompletion && !props.disabled && !props.readonly && completionItems.value.length > 0
);

let measureCtx: CanvasRenderingContext2D | null | undefined;

const lineCount = computed(() => Math.max(1, props.code.split("\n").length));
const fontSizePx = computed(() => {
  const raw = props.editorFontSize ?? 14;
  return Number.isFinite(raw) ? Math.min(22, Math.max(12, Math.round(raw))) : 14;
});
const lineHeightPx = computed(() => Math.round(fontSizePx.value * 1.58));
const editorCssVars = computed(() => ({
  "--practice-editor-font": `${fontSizePx.value}px`,
  "--practice-editor-lh": `${lineHeightPx.value}px`
}));
const bracketMatch = computed(() =>
  cursorOffset.value === null ? null : findMatchingBracket(props.code, cursorOffset.value)
);
const bracketHighlights = computed<ReadonlyMap<number, "match" | "unmatched"> | undefined>(() => {
  const m = bracketMatch.value;
  if (!m) return undefined;
  const map = new Map<number, "match" | "unmatched">();
  if (m.matchIndex === null) {
    map.set(m.sourceIndex, "unmatched");
  } else {
    map.set(m.sourceIndex, "match");
    map.set(m.matchIndex, "match");
  }
  return map;
});
const bracketLines = computed<ReadonlySet<number>>(() => {
  const m = bracketMatch.value;
  if (!m || m.matchIndex === null) return new Set<number>();
  return new Set<number>([
    offsetToLine(props.code, m.sourceIndex),
    offsetToLine(props.code, m.matchIndex)
  ]);
});
const highlightedHtml = computed(() => {
  const html = highlightTypeScriptCode(props.code, { bracketHighlights: bracketHighlights.value });
  return props.code.endsWith("\n") ? `${html} ` : html;
});

function offsetToLine(code: string, offset: number): number {
  const bound = Math.max(0, Math.min(code.length, offset));
  let line = 1;
  for (let i = 0; i < bound; i += 1) {
    if (code.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function measureMonoPx(text: string, fontPx: number): number {
  const expanded = text.replace(/\t/g, "  ");
  if (!expanded) return 0;
  if (measureCtx === undefined && typeof document !== "undefined") {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (measureCtx) {
    measureCtx.font = `${fontPx}px Consolas, "Cascadia Code", "JetBrains Mono", ui-monospace, monospace`;
    return measureCtx.measureText(expanded).width;
  }
  return expanded.length * fontPx * 0.6;
}

function syncOverlayScroll(): void {
  const el = textareaRef.value;
  if (!el) return;
  if (gutterRef.value) gutterRef.value.scrollTop = el.scrollTop;
  if (preRef.value) {
    preRef.value.scrollTop = el.scrollTop;
    preRef.value.scrollLeft = el.scrollLeft;
  }
}

function updateCursorLine(): void {
  const el = textareaRef.value;
  if (!el) return;
  const selStart = Math.max(0, Math.min(el.value.length, el.selectionStart ?? 0));
  const selEnd = Math.max(selStart, Math.min(el.value.length, el.selectionEnd ?? selStart));
  lastSelection = { start: selStart, end: selEnd };
  cursorLine.value = offsetToLine(el.value, selStart);
  const focused = typeof document === "undefined" || document.activeElement === el;
  cursorOffset.value = focused && selStart === selEnd ? selStart : null;
}

function onTextareaBlur(): void {
  closeCompletion();
  cursorOffset.value = null;
}

function ensureCaretVisible(el: HTMLTextAreaElement, line: number, linePrefix: string): void {
  const padY = 12;
  const padX = 14;
  const lh = lineHeightPx.value;
  const caretTop = padY + (line - 1) * lh;
  const caretBottom = caretTop + lh;
  if (caretTop < el.scrollTop + padY) {
    el.scrollTop = Math.max(0, caretTop - padY);
  } else if (caretBottom > el.scrollTop + el.clientHeight - padY) {
    el.scrollTop = Math.max(0, caretBottom - el.clientHeight + padY);
  }
  const caretX = padX + measureMonoPx(linePrefix, fontSizePx.value);
  if (caretX < el.scrollLeft + padX) {
    el.scrollLeft = Math.max(0, caretX - padX - 24);
  } else if (caretX > el.scrollLeft + el.clientWidth - padX - 12) {
    el.scrollLeft = Math.max(0, caretX - el.clientWidth + padX + 32);
  }
}

watch(
  [() => props.historyKey, () => props.code],
  ([nextKey, nextCode], [prevKey]) => {
    if (nextKey !== prevKey) {
      history.reset({ code: nextCode, selectionStart: 0, selectionEnd: 0 });
      lastSelection = { start: 0, end: 0 };
    } else if (nextCode !== history.current().code) {
      history.record({ code: nextCode, selectionStart: 0, selectionEnd: 0 }, { coalesce: false });
    }
    void nextTick(() => {
      updateCursorLine();
      syncOverlayScroll();
    });
  }
);

watch(
  () => [props.disabled, props.readonly, props.enableCompletion],
  () => {
    if (!props.enableCompletion || props.disabled || props.readonly) closeCompletion();
  }
);

function closeCompletion(): void {
  if (completionItems.value.length > 0) completionItems.value = [];
  completionActiveIdx.value = 0;
}

function updateCompletion(manual = false): void {
  const el = textareaRef.value;
  if (!el || !props.enableCompletion || props.disabled || props.readonly) {
    closeCompletion();
    return;
  }
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  if (start !== end) {
    closeCompletion();
    return;
  }
  const items = getCodeCompletions(el.value, start, { manual });
  if (items.length === 0) {
    closeCompletion();
    return;
  }
  let line = 1;
  for (let i = 0; i < start; i += 1) {
    if (el.value.charCodeAt(i) === 10) line += 1;
  }
  const lineStart = start === 0 ? 0 : el.value.lastIndexOf("\n", start - 1) + 1;
  const linePrefix = el.value.slice(lineStart, start);
  const caretTop = 12 + (line - 1) * lineHeightPx.value - el.scrollTop;
  const caretBottom = caretTop + lineHeightPx.value;
  const caretLeft = 14 + measureMonoPx(linePrefix, fontSizePx.value) - el.scrollLeft;
  const popupWidth = 272;
  const popupEstHeight = Math.min(236, items.length * 29 + 10);
  const top =
    caretBottom + 4 + popupEstHeight <= el.clientHeight
      ? caretBottom + 4
      : Math.max(4, caretTop - popupEstHeight - 4);
  const maxLeft = Math.max(6, el.clientWidth - popupWidth - 6);
  const left = Math.max(6, Math.min(maxLeft, caretLeft));

  completionItems.value = items;
  completionActiveIdx.value = 0;
  completionPos.value = { top, left };
}

function acceptCompletion(index = completionActiveIdx.value): void {
  const el = textareaRef.value;
  const item = completionItems.value[index];
  if (!el || !item) return;
  const applied = applyCompletionItem(el.value, item);
  closeCompletion();
  el.focus();
  applyTextReplacement(el, applied.code, applied.cursorOffset, applied.cursorOffset, true);
}

function onTextareaClick(): void {
  updateCursorLine();
  closeCompletion();
}

function onCompositionStart(): void {
  const el = textareaRef.value;
  if (!el) return;
  preComposeSelection = {
    start: el.selectionStart ?? lastSelection.start,
    end: el.selectionEnd ?? lastSelection.end
  };
}

function onCompositionEnd(): void {
  const el = textareaRef.value;
  if (el && el.value !== history.current().code) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    history.record(
      { code: el.value, selectionStart: start, selectionEnd: end },
      {
        coalesce: false,
        beforeSelectionStart: preComposeSelection?.start,
        beforeSelectionEnd: preComposeSelection?.end
      }
    );
  }
  preComposeSelection = null;
  updateCursorLine();
  updateCompletion(false);
}

function onTextareaBeforeInput(e: Event): void {
  const inputType = (e as InputEvent).inputType;
  if (inputType === "historyUndo") {
    e.preventDefault();
    if (!props.disabled && !props.readonly) undo();
    return;
  }
  if (inputType === "historyRedo") {
    e.preventDefault();
    if (!props.disabled && !props.readonly) redo();
  }
}

function onTextareaInput(e: Event): void {
  const el = e.target as HTMLTextAreaElement;
  const ie = e as InputEvent;
  if (!ie.isComposing) {
    const inputType = ie.inputType || "";
    const canCoalesce =
      inputType === "insertText" ||
      inputType === "deleteContentBackward" ||
      inputType === "deleteContentForward";
    const selStart = el.selectionStart ?? el.value.length;
    const selEnd = el.selectionEnd ?? selStart;
    history.record(
      { code: el.value, selectionStart: selStart, selectionEnd: selEnd },
      {
        coalesce: canCoalesce,
        beforeSelectionStart: lastSelection.start,
        beforeSelectionEnd: lastSelection.end
      }
    );
  }
  emit("update:code", el.value);
  updateCursorLine();
  syncOverlayScroll();
  if (!ie.isComposing) updateCompletion(false);
}

function applyTextReplacement(
  el: HTMLTextAreaElement,
  nextValue: string,
  selStart: number,
  selEnd: number,
  scrollIntoView = false,
  recordHistory = true
): void {
  if (recordHistory) {
    const beforeStart = el.selectionStart ?? lastSelection.start;
    const beforeEnd = el.selectionEnd ?? lastSelection.end;
    history.record(
      { code: nextValue, selectionStart: selStart, selectionEnd: selEnd },
      { coalesce: false, beforeSelectionStart: beforeStart, beforeSelectionEnd: beforeEnd }
    );
  }
  lastSelection = { start: selStart, end: selEnd };
  emit("update:code", nextValue);
  void nextTick(() => {
    el.setSelectionRange(selStart, selEnd);
    updateCursorLine();
    if (scrollIntoView) {
      const lineStart = selStart === 0 ? 0 : el.value.lastIndexOf("\n", selStart - 1) + 1;
      ensureCaretVisible(el, cursorLine.value, el.value.slice(lineStart, selStart));
    }
    syncOverlayScroll();
  });
}

function undo(): boolean {
  closeCompletion();
  const el = textareaRef.value;
  if (!el || props.disabled || props.readonly) return false;
  const snap = history.undo();
  if (!snap) return false;
  el.focus();
  applyTextReplacement(el, snap.code, snap.selectionStart, snap.selectionEnd, true, false);
  return true;
}

function redo(): boolean {
  closeCompletion();
  const el = textareaRef.value;
  if (!el || props.disabled || props.readonly) return false;
  const snap = history.redo();
  if (!snap) return false;
  el.focus();
  applyTextReplacement(el, snap.code, snap.selectionStart, snap.selectionEnd, true, false);
  return true;
}

function formatIndentation(): boolean {
  closeCompletion();
  const el = textareaRef.value;
  if (!el) return false;
  el.focus();
  if (props.disabled || props.readonly) return false;
  const res = formatCodeIndentation(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0, 2);
  if (res.changed) {
    applyTextReplacement(el, res.code, res.selectionStart, res.selectionEnd, true);
  }
  return res.changed;
}

function toggleLineComment(): boolean {
  closeCompletion();
  const el = textareaRef.value;
  if (!el) return false;
  el.focus();
  if (props.disabled || props.readonly) return false;
  const res = toggleCodeLineComment(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0);
  if (res.changed) {
    applyTextReplacement(el, res.code, res.selectionStart, res.selectionEnd, true);
  }
  return res.changed;
}

function onTextareaKeydown(e: KeyboardEvent): void {
  const el = textareaRef.value;
  if (!el) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (!e.shiftKey && (k === "z" || e.code === "KeyZ")) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isComposing && !props.disabled && !props.readonly) undo();
      return;
    }
    if ((e.shiftKey && (k === "z" || e.code === "KeyZ")) || (!e.shiftKey && (k === "y" || e.code === "KeyY"))) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isComposing && !props.disabled && !props.readonly) redo();
      return;
    }
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    (e.key === "/" || e.code === "Slash" || e.code === "NumpadDivide")
  ) {
    e.preventDefault();
    e.stopPropagation();
    if (!props.disabled && !props.readonly) toggleLineComment();
    return;
  }
  if (e.isComposing) return;
  if ((e.ctrlKey || e.metaKey) && e.code === "Space" && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    e.stopPropagation();
    updateCompletion(true);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
    e.preventDefault();
    e.stopPropagation();
    if (!props.disabled && !props.readonly) formatIndentation();
    return;
  }
  if (completionOpen.value && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      completionActiveIdx.value = (completionActiveIdx.value + 1) % completionItems.value.length;
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      const len = completionItems.value.length;
      completionActiveIdx.value = (completionActiveIdx.value - 1 + len) % len;
      return;
    }
    if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      acceptCompletion();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeCompletion();
      return;
    }
  }
  if (
    e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" ||
    e.key === "ArrowDown" || e.key === "Home" || e.key === "End" ||
    e.key === "PageUp" || e.key === "PageDown"
  ) {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") closeCompletion();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => updateCursorLine());
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    closeCompletion();
    return;
  }
  if (props.disabled || props.readonly) return;

  if ((e.key === "}" || e.key === "]" || e.key === ")") && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) {
      const val = el.value;
      const lineStart = start === 0 ? 0 : val.lastIndexOf("\n", start - 1) + 1;
      const before = val.slice(lineStart, start);
      if (/^[ \t]*  $/.test(before)) {
        e.preventDefault();
        const replaced = `${val.slice(0, start - 2)}${e.key}${val.slice(end)}`;
        applyTextReplacement(el, replaced, start - 1, start - 1, true);
        return;
      }
    }
  }

  if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = el.value;
    const isMultiline = start !== end && val.slice(start, end).includes("\n");

    if (e.shiftKey || isMultiline) {
      const blockStart = start === 0 ? 0 : val.lastIndexOf("\n", start - 1) + 1;
      const endAnchor = end > start && val[end - 1] === "\n" ? end - 1 : end;
      const nextNl = val.indexOf("\n", endAnchor);
      const blockEnd = nextNl === -1 ? val.length : nextNl;
      const lines = val.slice(blockStart, blockEnd).split("\n");

      if (e.shiftKey) {
        let firstRemoved = 0;
        let totalRemoved = 0;
        const nextLines = lines.map((line, idx) => {
          const removed = line.startsWith("  ") ? 2 : line.startsWith(" ") || line.startsWith("\t") ? 1 : 0;
          if (idx === 0) firstRemoved = removed;
          totalRemoved += removed;
          return line.slice(removed);
        });
        const replaced = val.slice(0, blockStart) + nextLines.join("\n") + val.slice(blockEnd);
        const newStart = Math.max(blockStart, start - firstRemoved);
        const newEnd = Math.max(newStart, end - totalRemoved);
        applyTextReplacement(el, replaced, newStart, newEnd, true);
      } else {
        const nextLines = lines.map((line) => `  ${line}`);
        const replaced = val.slice(0, blockStart) + nextLines.join("\n") + val.slice(blockEnd);
        applyTextReplacement(el, replaced, start + 2, end + lines.length * 2, true);
      }
      return;
    }

    const replaced = `${val.slice(0, start)}  ${val.slice(end)}`;
    applyTextReplacement(el, replaced, start + 2, start + 2, true);
    return;
  }

  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = el.value;
    const lineStart = start === 0 ? 0 : val.lastIndexOf("\n", start - 1) + 1;
    const lineBefore = val.slice(lineStart, start);
    const indent = lineBefore.match(/^[ \t]*/)?.[0] ?? "";
    const lastChar = lineBefore.trimEnd().slice(-1);
    const nextChar = val[end] ?? "";
    const pairs: Record<string, string> = { "{": "}", "[": "]", "(": ")" };
    const closingMatch = pairs[lastChar];

    if (closingMatch && nextChar === closingMatch) {
      const inserted = `\n${indent}  \n${indent}`;
      const caret = start + 1 + indent.length + 2;
      const replaced = `${val.slice(0, start)}${inserted}${val.slice(end)}`;
      applyTextReplacement(el, replaced, caret, caret, true);
      return;
    }
    const extraIndent = closingMatch ? "  " : "";
    const inserted = `\n${indent}${extraIndent}`;
    const replaced = `${val.slice(0, start)}${inserted}${val.slice(end)}`;
    applyTextReplacement(el, replaced, start + inserted.length, start + inserted.length, true);
  }
}

function focusLine(line: number, column = 1): void {
  closeCompletion();
  const el = textareaRef.value;
  if (!el) return;
  const lines = el.value.split("\n");
  const safeLine = Number.isFinite(line) ? line : 1;
  const safeCol = Number.isFinite(column) ? column : 1;
  const targetLine = Math.max(1, Math.min(lines.length, Math.round(safeLine)));
  let offset = 0;
  for (let i = 0; i < targetLine - 1; i += 1) {
    offset += (lines[i]?.length ?? 0) + 1;
  }
  const lineText = lines[targetLine - 1] ?? "";
  const targetCol = Math.max(1, Math.min(lineText.length + 1, Math.round(safeCol)));
  const finalOffset = offset + targetCol - 1;

  el.focus();
  el.setSelectionRange(finalOffset, finalOffset);
  cursorLine.value = targetLine;
  el.scrollTop = Math.max(0, (targetLine - 1) * lineHeightPx.value - el.clientHeight * 0.35);
  ensureCaretVisible(el, targetLine, lineText.slice(0, targetCol - 1));
  syncOverlayScroll();
}

defineExpose({ focusLine, formatIndentation, toggleLineComment, undo, redo });
</script>
