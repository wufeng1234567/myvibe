/**
 * 零依赖单遍扫描 TypeScript 语法高亮器（用于古法编程手写编辑器叠加层与参考题解展示）：
 * - 严格保持 1:1 字符位置与换行映射（剥离标签并反转义后与输入源码逐字符恒等）
 * - 对所有纯文本与 token 片段转义 `&`、`<`、`>`，彻底防范 HTML/XSS 注入
 * - 通过模板大括号栈精确还原 `` `...${expr}...` `` 嵌套表达式内部语法高亮
 */

const TS_KEYWORDS = new Set([
  "import", "export", "from", "as", "type", "interface", "enum", "implements", "extends",
  "abstract", "readonly", "keyof", "typeof", "infer", "is", "in", "of", "const", "let",
  "var", "function", "async", "await", "return", "if", "else", "switch", "case", "default",
  "for", "while", "do", "break", "continue", "try", "catch", "finally", "throw", "new",
  "class", "public", "private", "protected", "declare", "namespace", "satisfies", "void",
  "never", "unknown", "this", "super", "static", "instanceof", "delete", "yield", "override"
]);
const REGEX_PREFIX_KEYWORDS = new Set([
  "return", "throw", "case", "in", "of", "typeof", "await", "yield", "new", "else", "do", "delete", "void"
]);
const TS_LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);
const TS_BUILTIN_TYPES = new Set([
  "string", "number", "boolean", "bigint", "symbol", "object", "Record", "Partial",
  "Required", "Pick", "Omit", "Readonly", "ReturnType", "Parameters", "Promise", "Array",
  "Map", "Set", "Error", "Buffer"
]);
const REGEX_BEFORE_CHARS = new Set("=([{,;?:!&|^~+-*/%<>".split(""));
const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9_]*$/;

const escapeSeg = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const isDigit = (c: string): boolean => c >= "0" && c <= "9";
const isHex = (c: string): boolean => isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
const isIdentStart = (c: string): boolean => (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c === "_" || c === "$";
const isIdentPart = (c: string): boolean => isIdentStart(c) || isDigit(c);
const isWs = (c: string): boolean => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v";

function isFollowedByParen(code: string, idx: number): boolean {
  let j = idx;
  while (j < code.length && (code[j] === " " || code[j] === "\t")) j += 1;
  return code[j] === "(";
}

function scanNumberEnd(code: string, start: number): number {
  let i = start;
  const len = code.length;
  const p = code[i] === "0" && i + 1 < len ? code[i + 1] : "";
  if (p === "x" || p === "X" || p === "b" || p === "B" || p === "o" || p === "O") {
    const ok = p === "x" || p === "X" ? isHex : p === "b" || p === "B" ? (c: string) => c === "0" || c === "1" : (c: string) => c >= "0" && c <= "7";
    i += 2;
    while (i < len && (ok(code[i]!) || code[i] === "_")) i += 1;
    return i < len && code[i] === "n" ? i + 1 : i;
  }
  while (i < len && (isDigit(code[i]!) || code[i] === "_")) i += 1;
  if (i + 1 < len && code[i] === "." && isDigit(code[i + 1]!)) {
    i += 1;
    while (i < len && (isDigit(code[i]!) || code[i] === "_")) i += 1;
  }
  if (i < len && (code[i] === "e" || code[i] === "E")) {
    let e = i + 1 + (i + 1 < len && (code[i + 1] === "+" || code[i + 1] === "-") ? 1 : 0);
    if (e < len && isDigit(code[e]!)) {
      i = e;
      while (i < len && (isDigit(code[i]!) || code[i] === "_")) i += 1;
    }
  }
  return i < len && code[i] === "n" ? i + 1 : i;
}

export function highlightTypeScriptCode(
  code: string,
  opts?: { highlightAny?: boolean; bracketHighlights?: ReadonlyMap<number, "match" | "unmatched"> }
): string {
  if (!code) return "";
  const highlightAny = opts?.highlightAny !== false;
  const bracketHighlights = opts?.bracketHighlights;
  const len = code.length;
  const out: string[] = [];
  const tplStack: number[] = [];
  let pos = 0;
  let canRegex = true;
  let afterDot = false;

  const emitPlain = (s: number, e: number): void => { if (e > s) out.push(escapeSeg(code.slice(s, e))); };
  const emitTok = (cls: string, s: number, e: number): void => {
    if (e > s) out.push(`<span class="${cls}">${escapeSeg(code.slice(s, e))}</span>`);
  };
  const emitCodeChar = (idx: number): void => {
    const hl = bracketHighlights?.get(idx);
    if (hl) {
      const cls = hl === "unmatched" ? "ts-bracket-unmatched" : "ts-bracket-match";
      out.push(`<span class="${cls}">${escapeSeg(code[idx]!)}</span>`);
    } else {
      emitPlain(idx, idx + 1);
    }
  };
  const scanTpl = (startPos: number): number => {
    let textStart = startPos;
    if (code[startPos] === "}" && bracketHighlights?.has(startPos)) {
      emitCodeChar(startPos);
      textStart = startPos + 1;
    }
    let i = startPos + 1;
    while (i < len) {
      if (code[i] === "\\" && i + 1 < len) { i += 2; continue; }
      if (code[i] === "`") {
        i += 1; emitTok("ts-tok-str", textStart, i); canRegex = false; afterDot = false; return i;
      }
      if (code[i] === "$" && code[i + 1] === "{") {
        if (bracketHighlights?.has(i + 1)) {
          emitTok("ts-tok-str", textStart, i + 1);
          emitCodeChar(i + 1);
        } else {
          emitTok("ts-tok-str", textStart, i + 2);
        }
        i += 2; tplStack.push(1); canRegex = true; afterDot = false; return i;
      }
      i += 1;
    }
    emitTok("ts-tok-str", textStart, len);
    return len;
  };

  while (pos < len) {
    const ch = code[pos]!;
    if (isWs(ch)) {
      const s = pos;
      while (pos < len && isWs(code[pos]!)) pos += 1;
      emitPlain(s, pos);
    } else if (ch === "/" && code[pos + 1] === "/") {
      const s = pos; pos += 2;
      while (pos < len && code[pos] !== "\n" && code[pos] !== "\r") pos += 1;
      emitTok("ts-tok-cmt", s, pos);
    } else if (ch === "/" && code[pos + 1] === "*") {
      const s = pos; pos += 2;
      while (pos < len && !(code[pos] === "*" && code[pos + 1] === "/")) pos += 1;
      if (pos < len) pos += 2;
      emitTok("ts-tok-cmt", s, pos);
    } else if (ch === "}" && tplStack.length > 0) {
      const top = tplStack.length - 1;
      if (--tplStack[top] === 0) { tplStack.pop(); pos = scanTpl(pos); }
      else { emitCodeChar(pos); pos += 1; canRegex = false; afterDot = false; }
    } else if (ch === "{") {
      if (tplStack.length > 0) tplStack[tplStack.length - 1] += 1;
      emitCodeChar(pos); pos += 1; canRegex = true; afterDot = false;
    } else if (ch === "'" || ch === "\"") {
      const s = pos; pos += 1;
      while (pos < len && code[pos] !== "\n" && code[pos] !== "\r") {
        if (code[pos] === "\\" && pos + 1 < len && code[pos + 1] !== "\n" && code[pos + 1] !== "\r") pos += 2;
        else if (code[pos++] === ch) break;
      }
      emitTok("ts-tok-str", s, pos); canRegex = false; afterDot = false;
    } else if (ch === "`") {
      pos = scanTpl(pos);
    } else if (ch === "/" && canRegex) {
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
        emitTok("ts-tok-str", pos, j); pos = j; canRegex = false; afterDot = false;
      } else {
        emitPlain(pos, pos + 1); pos += 1; canRegex = true; afterDot = false;
      }
    } else if (isDigit(ch) || (ch === "." && !afterDot && pos + 1 < len && isDigit(code[pos + 1]!))) {
      const s = pos; pos = scanNumberEnd(code, pos);
      emitTok("ts-tok-num", s, pos); canRegex = false; afterDot = false;
    } else if (isIdentStart(ch)) {
      const s = pos; pos += 1;
      while (pos < len && isIdentPart(code[pos]!)) pos += 1;
      const w = code.slice(s, pos);
      if (afterDot) {
        if (isFollowedByParen(code, pos)) emitTok("ts-tok-fn", s, pos); else emitPlain(s, pos);
        canRegex = false;
      } else if (w === "any") {
        emitTok(highlightAny ? "ts-tok-any" : "ts-tok-type", s, pos); canRegex = false;
      } else if (TS_KEYWORDS.has(w)) {
        emitTok("ts-tok-kw", s, pos); canRegex = REGEX_PREFIX_KEYWORDS.has(w);
      } else if (TS_LITERALS.has(w)) {
        emitTok("ts-tok-lit", s, pos); canRegex = false;
      } else if (TS_BUILTIN_TYPES.has(w) || PASCAL_CASE_RE.test(w)) {
        emitTok("ts-tok-type", s, pos); canRegex = false;
      } else if (isFollowedByParen(code, pos)) {
        emitTok("ts-tok-fn", s, pos); canRegex = false;
      } else {
        emitPlain(s, pos); canRegex = false;
      }
      afterDot = false;
    } else if (ch === ".") {
      const s = pos;
      if (code[pos + 1] === ".") {
        while (pos < len && code[pos] === ".") pos += 1;
        emitPlain(s, pos); afterDot = false; canRegex = true;
      } else {
        pos += 1; emitPlain(s, pos); afterDot = true; canRegex = false;
      }
    } else if ((ch === "+" && code[pos + 1] === "+") || (ch === "-" && code[pos + 1] === "-")) {
      emitPlain(pos, pos + 2); pos += 2; afterDot = false; canRegex = false;
    } else {
      emitCodeChar(pos); pos += 1; afterDot = false; canRegex = REGEX_BEFORE_CHARS.has(ch);
    }
  }
  return out.join("");
}
