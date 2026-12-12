/**
 * 零依赖 JS/TS 代码缩进自动整理工具（服务「古法编程」练手台与刷题编辑器 `Ctrl+L` / 一键整理）：
 * - 基于词法级扫描识别字符串、单/多行注释、正则字面量与模板字符串，避免字面量内部的 `{}` 误触发缩进
 * - 支持 `switch / case / default` 分支对齐与 `} else {` / `});` 等行首闭合符提前回退
 * - 保留多行选区局部格式化与光标相对字符偏移，重复执行完全幂等
 */

export interface FormatIndentResult {
  code: string;
  selectionStart: number;
  selectionEnd: number;
  changed: boolean;
}

type BraceKind = "normal" | "switch" | "switch_case" | "tpl";
interface BraceEntry {
  kind: BraceKind;
  delta: number;
}

const REGEX_BEFORE_CHARS = new Set("=([{,;?:!&|^~+-*/%<>".split(""));
const REGEX_PREFIX_KEYWORDS = new Set([
  "return", "throw", "case", "in", "of", "typeof", "await", "yield", "new", "else", "do", "delete", "void"
]);
const CASE_HEADER_RE = /^(?:case\b|default\s*:)/;

const isIdentStart = (c: string): boolean =>
  (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c === "_" || c === "$";
const isIdentPart = (c: string): boolean => isIdentStart(c) || (c >= "0" && c <= "9");

function computeStackDepth(stack: readonly BraceEntry[]): number {
  let depth = 0;
  for (const entry of stack) {
    depth += entry.kind === "switch_case" ? entry.delta + 1 : entry.delta;
  }
  return depth;
}

function normalizeOffsetFromCrLf(raw: string, rawOffset: number): number {
  const clamped = Math.max(0, Math.min(raw.length, rawOffset));
  let crCount = 0;
  for (let i = 0; i < clamped; i += 1) {
    if (raw.charCodeAt(i) === 13 && raw.charCodeAt(i + 1) === 10) crCount += 1;
  }
  return clamped - crCount;
}

function buildLineStarts(lines: readonly string[]): number[] {
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
}

function locateCursor(
  lines: readonly string[], lineStarts: readonly number[], offset: number
): { lineIdx: number; nonWsCol: number } {
  const clamped = Math.max(0, offset);
  let lineIdx = lines.length - 1;
  for (let i = 0; i < lineStarts.length; i += 1) {
    const end = lineStarts[i]! + (lines[i]?.length ?? 0);
    if (clamped <= end || i === lineStarts.length - 1) {
      lineIdx = i;
      break;
    }
  }
  const col = Math.max(0, clamped - (lineStarts[lineIdx] ?? 0));
  const line = lines[lineIdx] ?? "";
  const leadingWs = line.length - line.trimStart().length;
  return { lineIdx, nonWsCol: Math.max(0, col - leadingWs) };
}

function restoreCursorOffset(
  lines: readonly string[], lineStarts: readonly number[], pos: { lineIdx: number; nonWsCol: number }
): number {
  const idx = Math.max(0, Math.min(lines.length - 1, pos.lineIdx));
  const line = lines[idx] ?? "";
  const leadingWs = line.length - line.trimStart().length;
  const col = Math.min(line.length, leadingWs + pos.nonWsCol);
  return (lineStarts[idx] ?? 0) + col;
}

/** 自动整理 JS/TS 代码缩进，保留选区或全文的光标相对位置 */
export function formatCodeIndentation(
  rawCode: string,
  rawSelStart = 0,
  rawSelEnd = rawSelStart,
  indentSize = 2
): FormatIndentResult {
  const code = rawCode.replace(/\r\n/g, "\n");
  const selStart = normalizeOffsetFromCrLf(rawCode, rawSelStart);
  const selEnd = Math.max(selStart, normalizeOffsetFromCrLf(rawCode, rawSelEnd));
  const lines = code.split("\n");
  const oldStarts = buildLineStarts(lines);
  const startPos = locateCursor(lines, oldStarts, selStart);
  const endPos = locateCursor(lines, oldStarts, selEnd);

  const hasMultilineSel = selEnd > selStart && code.slice(selStart, selEnd).includes("\n");
  const scopeStart = hasMultilineSel ? startPos.lineIdx : 0;
  const endLineAtColZero = hasMultilineSel && selEnd === (oldStarts[endPos.lineIdx] ?? 0);
  const scopeEnd = hasMultilineSel
    ? Math.max(scopeStart, endLineAtColZero ? endPos.lineIdx - 1 : endPos.lineIdx)
    : lines.length - 1;

  const braceStack: BraceEntry[] = [];
  const tplStack: number[] = [];
  let inBlockComment = false;
  let blockCommentIndent = 0;
  let inTplText = false;
  let canRegex = true;
  let afterDot = false;
  let switchPendingParen = false;
  let switchParenDepth = 0;
  let switchAwaitBrace = false;
  const formattedLines = [...lines];
  let linePushedEntries: BraceEntry[] = [];

  const pushBrace = (kind: BraceKind): void => {
    const entry: BraceEntry = { kind, delta: 0 };
    braceStack.push(entry);
    linePushedEntries.push(entry);
  };

  const finalizeLineOpeners = (): void => {
    for (let k = linePushedEntries.length - 1; k >= 0; k -= 1) {
      const entry = linePushedEntries[k]!;
      if (braceStack.includes(entry)) {
        entry.delta = 1;
        break;
      }
    }
    linePushedEntries = [];
  };

  const scanTemplateTextFrom = (line: string, fromIdx: number): { resumeAt: number | null; closedLine: boolean } => {
    let i = fromIdx;
    while (i < line.length) {
      const ch = line[i]!;
      if (ch === "\\" && i + 1 < line.length) { i += 2; continue; }
      if (ch === "`") {
        inTplText = false; canRegex = false; afterDot = false;
        return { resumeAt: i + 1, closedLine: false };
      }
      if (ch === "$" && line[i + 1] === "{") {
        inTplText = false;
        tplStack.push(1);
        pushBrace("tpl");
        canRegex = true; afterDot = false;
        return { resumeAt: i + 2, closedLine: false };
      }
      i += 1;
    }
    return { resumeAt: null, closedLine: true };
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx]!;
    const trimmed = line.trim();
    const inScope = lineIdx >= scopeStart && lineIdx <= scopeEnd;
    linePushedEntries = [];
    let pos = 0;

    if (inBlockComment) {
      if (inScope) {
        if (trimmed === "") formattedLines[lineIdx] = "";
        else if (trimmed.startsWith("*")) formattedLines[lineIdx] = `${" ".repeat(blockCommentIndent)} ${trimmed}`;
        else formattedLines[lineIdx] = `${" ".repeat(blockCommentIndent + 2)}${trimmed}`;
      }
      while (pos < line.length) {
        if (line[pos] === "*" && line[pos + 1] === "/") {
          inBlockComment = false;
          pos += 2;
          break;
        }
        pos += 1;
      }
      if (inBlockComment) { finalizeLineOpeners(); continue; }
    } else if (inTplText) {
      // 多行模板字符串文本内容原样保留，不修改缩进以免破坏字符串实际值
      const res = scanTemplateTextFrom(line, 0);
      if (res.closedLine || res.resumeAt === null) { finalizeLineOpeners(); continue; }
      pos = res.resumeAt;
    } else {
      if (trimmed === "") {
        if (inScope) formattedLines[lineIdx] = "";
        continue;
      }
      const displayStack = braceStack.map((e) => ({ ...e }));
      let j = 0;
      while (j < trimmed.length) {
        const c = trimmed[j]!;
        if (c === "}" || c === "]" || c === ")") {
          if (displayStack.length > 0) displayStack.pop();
          j += 1;
        } else if (c === " " || c === "\t") {
          j += 1;
        } else {
          break;
        }
      }
      const rest = trimmed.slice(j);
      if (CASE_HEADER_RE.test(rest)) {
        const dispTop = displayStack[displayStack.length - 1];
        if (dispTop?.kind === "switch_case") dispTop.kind = "switch";
        // 在扫描本行后续 `{` 前先把真实栈顶 switch_case 降回 switch，避免 `case 'b': {` 双重加缩进
        const realTop = braceStack[braceStack.length - 1];
        if (realTop?.kind === "switch_case") realTop.kind = "switch";
      }
      const depth = computeStackDepth(displayStack);
      if (inScope) {
        formattedLines[lineIdx] = `${" ".repeat(depth * indentSize)}${trimmed}`;
      }
      pos = line.length - line.trimStart().length;
    }

    while (pos < line.length) {
      if (inTplText) {
        const res = scanTemplateTextFrom(line, pos);
        if (res.closedLine || res.resumeAt === null) { pos = line.length; break; }
        pos = res.resumeAt;
        continue;
      }
      const ch = line[pos]!;
      if (ch === " " || ch === "\t") { pos += 1; continue; }
      if (ch === "/" && line[pos + 1] === "/") break;
      if (ch === "/" && line[pos + 1] === "*") {
        inBlockComment = true;
        blockCommentIndent = computeStackDepth(braceStack) * indentSize;
        pos += 2;
        while (pos < line.length && !(line[pos] === "*" && line[pos + 1] === "/")) pos += 1;
        if (pos < line.length) { inBlockComment = false; pos += 2; }
        continue;
      }
      if (ch === "'" || ch === "\"") {
        pos += 1;
        while (pos < line.length) {
          if (line[pos] === "\\" && pos + 1 < line.length) pos += 2;
          else if (line[pos++] === ch) break;
        }
        canRegex = false; afterDot = false;
        if (switchParenDepth === 0) { switchPendingParen = false; switchAwaitBrace = false; }
        continue;
      }
      if (ch === "`") {
        inTplText = true;
        const res = scanTemplateTextFrom(line, pos + 1);
        if (res.closedLine || res.resumeAt === null) { pos = line.length; break; }
        pos = res.resumeAt;
        continue;
      }
      if (ch === "/" && canRegex) {
        let j = pos + 1; let inCls = false; let closed = false;
        while (j < line.length) {
          if (line[j] === "\\" && j + 1 < line.length) { j += 2; continue; }
          if (line[j] === "[") inCls = true;
          else if (line[j] === "]") inCls = false;
          else if (line[j] === "/" && !inCls) { j += 1; closed = true; break; }
          j += 1;
        }
        if (closed) {
          while (j < line.length && ((line[j]! >= "a" && line[j]! <= "z") || (line[j]! >= "A" && line[j]! <= "Z"))) j += 1;
          pos = j; canRegex = false; afterDot = false;
          if (switchParenDepth === 0) { switchPendingParen = false; switchAwaitBrace = false; }
          continue;
        }
      }
      if (ch === "{") {
        if (tplStack.length > 0) tplStack[tplStack.length - 1] += 1;
        pushBrace(switchAwaitBrace && switchParenDepth === 0 ? "switch" : "normal");
        if (switchParenDepth === 0) { switchAwaitBrace = false; switchPendingParen = false; }
        canRegex = true; afterDot = false; pos += 1;
        continue;
      }
      if (ch === "(") {
        pushBrace("normal");
        if (switchPendingParen) { switchParenDepth += 1; }
        switchAwaitBrace = false;
        canRegex = true; afterDot = false; pos += 1;
        continue;
      }
      if (ch === "[") {
        pushBrace("normal");
        if (switchParenDepth === 0) { switchAwaitBrace = false; switchPendingParen = false; }
        canRegex = true; afterDot = false; pos += 1;
        continue;
      }
      if (ch === "}") {
        if (tplStack.length > 0) {
          tplStack[tplStack.length - 1] -= 1;
          if (tplStack[tplStack.length - 1] === 0) { tplStack.pop(); inTplText = true; }
        }
        if (braceStack.length > 0) braceStack.pop();
        if (switchParenDepth === 0) { switchAwaitBrace = false; switchPendingParen = false; }
        canRegex = false; afterDot = false; pos += 1;
        continue;
      }
      if (ch === ")" || ch === "]") {
        if (braceStack.length > 0) braceStack.pop();
        if (ch === ")" && switchPendingParen && switchParenDepth > 0) {
          switchParenDepth -= 1;
          if (switchParenDepth === 0) { switchPendingParen = false; switchAwaitBrace = true; }
        } else if (switchParenDepth === 0) {
          switchAwaitBrace = false;
        }
        canRegex = false; afterDot = false; pos += 1;
        continue;
      }
      if (isIdentStart(ch)) {
        const s = pos;
        pos += 1;
        while (pos < line.length && isIdentPart(line[pos]!)) pos += 1;
        const word = line.slice(s, pos);
        if (switchParenDepth === 0) {
          const isSwitch = word === "switch" && !afterDot;
          switchPendingParen = isSwitch;
          switchAwaitBrace = false;
        }
        canRegex = !afterDot && REGEX_PREFIX_KEYWORDS.has(word);
        afterDot = false;
        continue;
      }
      if (ch === ".") {
        afterDot = true; canRegex = false; pos += 1; continue;
      }
      afterDot = false;
      canRegex = REGEX_BEFORE_CHARS.has(ch);
      if (switchParenDepth === 0) { switchPendingParen = false; switchAwaitBrace = false; }
      pos += 1;
    }

    finalizeLineOpeners();

    if (!inBlockComment && !inTplText && CASE_HEADER_RE.test(trimmed)) {
      const top = braceStack[braceStack.length - 1];
      if (top && (top.kind === "switch" || top.kind === "switch_case") && !trimmed.endsWith("{")) {
        top.kind = trimmed.endsWith(";") ? "switch" : "switch_case";
      }
    }
  }

  const nextCode = formattedLines.join("\n");
  const nextStarts = buildLineStarts(formattedLines);
  return {
    code: nextCode,
    selectionStart: restoreCursorOffset(formattedLines, nextStarts, startPos),
    selectionEnd: restoreCursorOffset(formattedLines, nextStarts, endPos),
    changed: nextCode !== rawCode
  };
}
