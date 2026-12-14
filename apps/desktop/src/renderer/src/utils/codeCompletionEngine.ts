/**
 * 零 AI 零延迟本地 JS/TS 代码补全与快捷片段引擎（服务「古法编程」练手台与刷题编辑器）：
 * - 单遍词法掩码跳过注释、字符串与模板文本，避免注释/引号内误弹窗
 * - 实时提取当前代码声明的变量、函数、形参、接口/类型及对象/接口属性参与补全排序
 * - 支持 `log`→`console.log(|)`、`for`、`if`、`fn`、`intf` 等光标定位片段及 `.` 成员提示
 */

import {
  BUILTIN_GLOBALS,
  GENERAL_MEMBERS,
  JS_KEYWORDS,
  SILENT_FINISHED_WORDS,
  SNIPPETS,
  STATIC_RECEIVERS,
  SYMBOL_LABELS,
  TYPED_MEMBER_GROUPS,
  type CompletionKind,
  type MemberDef,
  type MemberReceiverGroup
} from "./codeCompletionCatalog.js";

export type { CompletionKind } from "./codeCompletionCatalog.js";

export interface CompletionItem {
  id: string;
  label: string;
  kind: CompletionKind;
  detail: string;
  insertText: string;
  replaceStart: number;
  replaceEnd: number;
}

export interface CompletionApplyResult {
  code: string;
  cursorOffset: number;
}

const REGEX_BEFORE_CHARS = new Set("=([{,;?:!&|^~+-*/%<>".split(""));
const REGEX_PREFIX_KEYWORDS = new Set([
  "return", "throw", "case", "in", "of", "typeof", "await", "yield", "new", "else", "do", "delete", "void"
]);

const isIdentStart = (c: string): boolean =>
  (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c === "_" || c === "$";
const isIdentPart = (c: string): boolean => isIdentStart(c) || (c >= "0" && c <= "9");

/** 单遍词法掩码：将注释、字符串、正则与模板文本替换为空格并判定光标是否处于非代码区 */
export function maskNonCodeWithSpaces(
  code: string, cursorOffset: number
): { masked: string; cursorInNonCode: boolean } {
  const len = code.length;
  const out = code.split("");
  const tplStack: number[] = [];
  let pos = 0;
  let canRegex = true;
  let afterDot = false;
  let cursorInNonCode = false;

  const maskRange = (s: number, e: number): void => {
    for (let i = s; i < e; i += 1) {
      if (out[i] !== "\n" && out[i] !== "\r") out[i] = " ";
    }
  };
  const checkCursorInside = (s: number, e: number): void => {
    if (cursorOffset > s && cursorOffset <= e) cursorInNonCode = true;
  };
  const scanTpl = (startPos: number): number => {
    let i = startPos + 1;
    while (i < len) {
      if (code[i] === "\\" && i + 1 < len) { i += 2; continue; }
      if (code[i] === "`") {
        maskRange(startPos, i + 1);
        if (cursorOffset > startPos && cursorOffset < i + 1) cursorInNonCode = true;
        canRegex = false; afterDot = false;
        return i + 1;
      }
      if (code[i] === "$" && code[i + 1] === "{") {
        maskRange(startPos, i + 2);
        if (cursorOffset > startPos && cursorOffset <= i + 1) cursorInNonCode = true;
        tplStack.push(1);
        canRegex = true; afterDot = false;
        return i + 2;
      }
      i += 1;
    }
    maskRange(startPos, len);
    checkCursorInside(startPos, len);
    return len;
  };

  while (pos < len) {
    const ch = code[pos]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") { pos += 1; continue; }
    if (ch === "/" && code[pos + 1] === "/") {
      const s = pos; pos += 2;
      while (pos < len && code[pos] !== "\n" && code[pos] !== "\r") pos += 1;
      maskRange(s, pos);
      checkCursorInside(s + 1, pos);
      continue;
    }
    if (ch === "/" && code[pos + 1] === "*") {
      const s = pos; pos += 2;
      let closed = false;
      while (pos < len && !(code[pos] === "*" && code[pos + 1] === "/")) pos += 1;
      if (pos < len) { pos += 2; closed = true; }
      maskRange(s, pos);
      if (cursorOffset > s + 1 && cursorOffset < (closed ? pos : len + 1)) cursorInNonCode = true;
      continue;
    }
    if (ch === "}" && tplStack.length > 0) {
      const top = tplStack.length - 1;
      if (--tplStack[top] === 0) { tplStack.pop(); pos = scanTpl(pos); continue; }
      pos += 1; canRegex = false; afterDot = false; continue;
    }
    if (ch === "{") {
      if (tplStack.length > 0) tplStack[tplStack.length - 1] += 1;
      pos += 1; canRegex = true; afterDot = false; continue;
    }
    if (ch === "'" || ch === "\"") {
      const s = pos; pos += 1;
      let closed = false;
      while (pos < len && code[pos] !== "\n" && code[pos] !== "\r") {
        if (code[pos] === "\\" && pos + 1 < len && code[pos + 1] !== "\n" && code[pos + 1] !== "\r") pos += 2;
        else if (code[pos++] === ch) { closed = true; break; }
      }
      maskRange(s, pos);
      if (cursorOffset > s && cursorOffset < (closed ? pos : pos + 1)) cursorInNonCode = true;
      canRegex = false; afterDot = false; continue;
    }
    if (ch === "`") { pos = scanTpl(pos); continue; }
    if (ch === "/" && canRegex) {
      let j = pos + 1; let inCls = false; let closed = false;
      while (j < len && code[j] !== "\n" && code[j] !== "\r") {
        if (code[j] === "\\" && j + 1 < len && code[j + 1] !== "\n" && code[j + 1] !== "\r") { j += 2; continue; }
        if (code[j] === "[") inCls = true;
        else if (code[j] === "]") inCls = false;
        else if (code[j] === "/" && !inCls) { j += 1; closed = true; break; }
        j += 1;
      }
      if (closed) {
        while (j < len && ((code[j]! >= "a" && code[j]! <= "z") || (code[j]! >= "A" && code[j]! <= "Z"))) j += 1;
        maskRange(pos, j);
        if (cursorOffset > pos && cursorOffset < j) cursorInNonCode = true;
        pos = j; canRegex = false; afterDot = false; continue;
      }
      pos += 1; canRegex = true; afterDot = false; continue;
    }
    if (isIdentStart(ch)) {
      const s = pos; pos += 1;
      while (pos < len && isIdentPart(code[pos]!)) pos += 1;
      const word = code.slice(s, pos);
      canRegex = !afterDot && REGEX_PREFIX_KEYWORDS.has(word);
      afterDot = false; continue;
    }
    if (ch === ".") { afterDot = true; canRegex = false; pos += 1; continue; }
    afterDot = false;
    canRegex = REGEX_BEFORE_CHARS.has(ch);
    pos += 1;
  }

  return { masked: out.join(""), cursorInNonCode };
}

function addSymbol(map: Map<string, CompletionKind>, name: string | undefined, kind: CompletionKind): void {
  if (!name || JS_KEYWORDS.has(name) || map.has(name)) return;
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) map.set(name, kind);
}

function parseParamNames(rawParams: string, out: Map<string, CompletionKind>): void {
  let depth = 0;
  let cur = "";
  const chunks: string[] = [];
  for (let i = 0; i < rawParams.length; i += 1) {
    const c = rawParams[i]!;
    if (c === "(" || c === "[" || c === "{" || c === "<") depth += 1;
    else if ((c === ")" || c === "]" || c === "}" || c === ">") && depth > 0) depth -= 1;
    if (c === "," && depth === 0) { chunks.push(cur); cur = ""; }
    else cur += c;
  }
  if (cur.trim()) chunks.push(cur);
  for (const raw of chunks) {
    const cleaned = raw.trim().replace(/^\.\.\./, "");
    const m = cleaned.match(/^([A-Za-z_$][A-Za-z0-9_$]*)/);
    if (m && m[1] !== "this") addSymbol(out, m[1], "param");
  }
}

/** 从掩码代码中提取当前文件的变量、函数、参数、类型与对象/接口属性 */
export function extractLocalSymbols(
  masked: string, excludeStart: number, excludeEnd: number
): { symbols: Map<string, CompletionKind>; properties: Set<string> } {
  const safe =
    masked.slice(0, excludeStart) +
    " ".repeat(Math.max(0, excludeEnd - excludeStart)) +
    masked.slice(excludeEnd);
  const symbols = new Map<string, CompletionKind>();
  const properties = new Set<string>();

  for (const m of safe.matchAll(/\b(?:interface|type|class|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    addSymbol(symbols, m[1], "type");
  }
  for (const m of safe.matchAll(/\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{}()]*>)?\s*\(([^)]*)\)/g)) {
    addSymbol(symbols, m[1], "function");
    if (m[2]) parseParamNames(m[2], symbols);
  }
  for (const m of safe.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    addSymbol(symbols, m[1], "variable");
  }
  for (const m of safe.matchAll(/\b(?:const|let|var)\s*(?:\{([^}]+)\}|\[([^\]]+)\])/g)) {
    const body = m[1] ?? m[2] ?? "";
    for (const part of body.split(",")) {
      const noDefault = (part.split("=")[0] ?? "").trim().replace(/^\.\.\./, "");
      const colonParts = noDefault.split(":");
      const target = (colonParts.length > 1 ? colonParts[1] : colonParts[0])?.trim();
      addSymbol(symbols, target, "variable");
    }
  }
  for (const m of safe.matchAll(/\(([^()\n{}]{1,120})\)\s*(?::\s*[^=>{}\n]+)?=>/g)) {
    if (m[1]) parseParamNames(m[1], symbols);
  }
  for (const m of safe.matchAll(/(?:^|[=(,\s])([A-Za-z_$][A-Za-z0-9_$]*)\s*=>/gm)) {
    addSymbol(symbols, m[1], "param");
  }
  for (const m of safe.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    addSymbol(symbols, m[1], "param");
  }
  for (const m of safe.matchAll(/(?:^|[{,;]\s*)(?:readonly\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\??\s*:/gm)) {
    const prop = m[1];
    if (prop && !JS_KEYWORDS.has(prop)) properties.add(prop);
  }

  return { symbols, properties };
}

function prioritizeByCase<T>(
  items: readonly T[], prefix: string, getLabel: (item: T) => string
): T[] {
  if (!prefix) return [...items];
  const exact: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (getLabel(item).startsWith(prefix)) exact.push(item);
    else rest.push(item);
  }
  return [...exact, ...rest];
}

/** 轻量推断 `.` 左侧接收者的高频方法分组（用于将 `toFixed`、`get/set` 等排到前列） */
function inferReceiverGroup(
  recvSlice: string, recvName: string, masked: string
): MemberReceiverGroup | null {
  if (recvName) {
    const escaped = recvName.replace(/\$/g, "\\$");
    if (new RegExp(`\\b${escaped}\\??\\s*:\\s*number\\b`).test(masked)) return "number";
    if (new RegExp(`\\b${escaped}\\??\\s*:\\s*string\\b`).test(masked)) return "string";
    if (
      new RegExp(`\\b${escaped}\\??\\s*:\\s*(?:readonly\\s+)?(?:[^\\n,;)=]+\\[\\]|(?:Readonly)?Array\\s*<)`).test(masked)
      || new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*\\[`).test(masked)
    ) {
      return "array";
    }
    if (
      new RegExp(`\\b${escaped}\\??\\s*:\\s*(?:Map|Set)\\b`).test(masked)
      || new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*new\\s+(?:Map|Set)\\b`).test(masked)
    ) {
      return "mapSet";
    }
    if (
      new RegExp(`\\b${escaped}\\??\\s*:\\s*Promise\\b`).test(masked)
      || new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*new\\s+Promise\\b`).test(masked)
    ) {
      return "promise";
    }
    if (
      new RegExp(`\\b${escaped}\\??\\s*:\\s*(?:Type|Range)?Error\\b`).test(masked)
      || new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*new\\s+(?:Type|Range)?Error\\b`).test(masked)
    ) {
      return "error";
    }
    if (
      new RegExp(`\\b${escaped}\\??\\s*:\\s*RegExp\\b`).test(masked)
      || new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*new\\s+RegExp\\b`).test(masked)
    ) {
      return "regexp";
    }
    return null;
  }

  const trimmed = recvSlice.trimEnd();
  if (!trimmed.endsWith(")")) return null;
  let depth = 0;
  let openIdx = -1;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const ch = trimmed[i]!;
    if (ch === ")") depth += 1;
    else if (ch === "(") {
      depth -= 1;
      if (depth === 0) { openIdx = i; break; }
    }
  }
  if (openIdx < 0) return null;
  const beforeOpen = trimmed.slice(0, openIdx).trimEnd();
  const prevWord = beforeOpen.match(/([A-Za-z_$][A-Za-z0-9_$]*)$/)?.[1] ?? "";
  const isDirectCall =
    beforeOpen.length > 0 && isIdentPart(beforeOpen[beforeOpen.length - 1]!)
    && !REGEX_PREFIX_KEYWORDS.has(prevWord);
  const inner = trimmed.slice(openIdx + 1, trimmed.length - 1);
  if (!isDirectCall && /[*\/%\-]/.test(inner) && !/['"`]/.test(inner)) {
    return "number";
  }
  return null;
}

/** 计算当前光标位置下的本地代码补全与片段候选项（最多返回 8 项） */
export function getCodeCompletions(
  code: string, cursorOffset: number, opts?: { manual?: boolean }
): CompletionItem[] {
  const manual = opts?.manual === true;
  const cursor = Math.max(0, Math.min(code.length, cursorOffset));
  if (!manual && /[A-Za-z0-9_$]/.test(code[cursor] ?? "")) return [];

  const { masked, cursorInNonCode } = maskNonCodeWithSpaces(code, cursor);
  if (cursorInNonCode) return [];

  const prefixMatch = code.slice(0, cursor).match(/([A-Za-z_$][A-Za-z0-9_$]*)$/);
  const prefix = prefixMatch ? prefixMatch[1]! : "";
  const prefixLower = prefix.toLowerCase();
  const replaceStart = cursor - prefix.length;
  const replaceEnd = cursor;
  const beforePrefix = masked.slice(0, replaceStart);

  // 成员补全（形如 `obj.` / `obj?.`，排除展开符 `...` 与小数 `1.`）
  const dotMatch = beforePrefix.match(/(\??\.)\s*$/);
  if (dotMatch && !beforePrefix.endsWith("..") && !/\d\.$/.test(beforePrefix)) {
    const recvSlice = beforePrefix.slice(0, beforePrefix.length - dotMatch[0].length);
    const recvName = recvSlice.match(/([A-Za-z_$][A-Za-z0-9_$]*)$/)?.[1] ?? "";
    const { properties } = extractLocalSymbols(masked, replaceStart, replaceEnd);
    const candidates: MemberDef[] = [];

    if (recvName && STATIC_RECEIVERS[recvName]) {
      candidates.push(...STATIC_RECEIVERS[recvName]!);
    } else {
      const seenLabels = new Set<string>();
      const pushMember = (member: MemberDef): void => {
        if (seenLabels.has(member.label)) return;
        seenLabels.add(member.label);
        candidates.push(member);
      };
      const receiverGroup = inferReceiverGroup(recvSlice, recvName, masked);
      if (receiverGroup) {
        for (const member of TYPED_MEMBER_GROUPS[receiverGroup]) pushMember(member);
      }
      for (const prop of properties) {
        pushMember({ label: prop, kind: "property", detail: "已声明属性", insertText: prop });
      }
      for (const member of GENERAL_MEMBERS) pushMember(member);
    }

    const matched = candidates.filter((item) => {
      if (prefixLower && !item.label.toLowerCase().startsWith(prefixLower)) return false;
      if (!manual && prefix === item.label && !item.insertText.includes("$0")) return false;
      return true;
    });
    return prioritizeByCase(matched, prefix, (item) => item.label)
      .slice(0, 8)
      .map((item) => ({
        id: `m:${item.label}`,
        label: item.label,
        kind: item.kind,
        detail: item.detail,
        insertText: item.insertText,
        replaceStart,
        replaceEnd
      }));
  }

  if (!manual && (prefix.length === 0 || /^\d+$/.test(prefix) || SILENT_FINISHED_WORDS.has(prefix))) {
    return [];
  }
  if (!manual && /\b(?:const|let|var|function|interface|type|class|enum)\s+$/.test(beforePrefix)) {
    return [];
  }

  const { symbols } = extractLocalSymbols(masked, replaceStart, replaceEnd);
  const out: CompletionItem[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: CompletionItem): void => {
    if (seen.has(item.label) || out.length >= 8) return;
    if (!manual && item.kind !== "snippet" && item.insertText.trimEnd() === prefix) return;
    seen.add(item.label);
    out.push(item);
  };

  const isTypeContext = /(?:[:<|&]|\bis)\s*$/.test(beforePrefix);
  const localMatched = [...symbols.entries()]
    .filter(([name]) => !prefixLower || name.toLowerCase().startsWith(prefixLower))
    .sort((a, b) => {
      if (prefix) {
        const aExact = a[0].startsWith(prefix) ? 0 : 1;
        const bExact = b[0].startsWith(prefix) ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
      }
      return a[0].length - b[0].length || a[0].localeCompare(b[0]);
    });

  if (isTypeContext) {
    for (const [name, kind] of localMatched) {
      if (kind !== "type") continue;
      pushUnique({
        id: `l:${name}`, label: name, kind, detail: SYMBOL_LABELS[kind],
        insertText: name, replaceStart, replaceEnd
      });
    }
    const matchedTypeGlobals = prioritizeByCase(
      BUILTIN_GLOBALS.filter(
        (g) => (g.kind === "type" || g.inTypeContext === true)
          && (!prefixLower || g.label.toLowerCase().startsWith(prefixLower))
      ),
      prefix,
      (g) => g.label
    );
    for (const g of matchedTypeGlobals) {
      pushUnique({
        id: `g:${g.label}`, label: g.label, kind: g.kind, detail: g.detail,
        insertText: g.insertText, replaceStart, replaceEnd
      });
    }
  } else {
    for (const s of SNIPPETS) {
      if (s.label === prefix) {
        pushUnique({
          id: `s:${s.label}`, label: s.label, kind: "snippet", detail: s.detail,
          insertText: s.insertText, replaceStart, replaceEnd
        });
      }
    }
  }

  for (const [name, kind] of localMatched) {
    pushUnique({
      id: `l:${name}`, label: name, kind, detail: SYMBOL_LABELS[kind],
      insertText: name, replaceStart, replaceEnd
    });
  }

  const matchedSnippets = SNIPPETS.filter(
    (s) => !prefixLower || s.label.toLowerCase().startsWith(prefixLower)
  );
  const matchedGlobals = BUILTIN_GLOBALS.filter(
    (g) => !prefixLower || g.label.toLowerCase().startsWith(prefixLower)
  );
  if (prefix) {
    for (const s of matchedSnippets) {
      if (s.label.startsWith(prefix)) {
        pushUnique({
          id: `s:${s.label}`, label: s.label, kind: "snippet", detail: s.detail,
          insertText: s.insertText, replaceStart, replaceEnd
        });
      }
    }
    for (const g of matchedGlobals) {
      if (g.label.startsWith(prefix)) {
        pushUnique({
          id: `g:${g.label}`, label: g.label, kind: g.kind, detail: g.detail,
          insertText: g.insertText, replaceStart, replaceEnd
        });
      }
    }
  }

  for (const s of matchedSnippets) {
    pushUnique({
      id: `s:${s.label}`, label: s.label, kind: "snippet", detail: s.detail,
      insertText: s.insertText, replaceStart, replaceEnd
    });
  }
  for (const g of matchedGlobals) {
    pushUnique({
      id: `g:${g.label}`, label: g.label, kind: g.kind, detail: g.detail,
      insertText: g.insertText, replaceStart, replaceEnd
    });
  }

  return out;
}

/** 将选中补全项按当前行缩进展开并计算 `$0` 光标落点 */
export function applyCompletionItem(code: string, item: CompletionItem): CompletionApplyResult {
  const lineStart = item.replaceStart === 0 ? 0 : code.lastIndexOf("\n", item.replaceStart - 1) + 1;
  const lineIndent = code.slice(lineStart, item.replaceStart).match(/^[ \t]*/)?.[0] ?? "";
  const indented = item.insertText
    .split("\n")
    .map((line, idx) => (idx === 0 ? line : `${lineIndent}${line}`))
    .join("\n");
  const markerIdx = indented.indexOf("$0");
  const cleanInsert = markerIdx >= 0 ? `${indented.slice(0, markerIdx)}${indented.slice(markerIdx + 2)}` : indented;
  return {
    code: `${code.slice(0, item.replaceStart)}${cleanInsert}${code.slice(item.replaceEnd)}`,
    cursorOffset: item.replaceStart + (markerIdx >= 0 ? markerIdx : cleanInsert.length)
  };
}
