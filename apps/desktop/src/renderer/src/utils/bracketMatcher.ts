/**
 * 零依赖词法级括号配对器（服务「古法编程」代码编辑器实时括号高亮与行号提示）：
 * - 复用词法扫描逻辑跳过单/多行注释、字符串、正则字面量与模板字符串纯文本
 * - 将 `${ ... }` 识别为真实的 `{` / `}` 配对，支持紧邻括号配对、当前作用域外围括号定位及未闭合孤儿括号标记
 */

export interface BracketMatchResult {
  sourceIndex: number;
  matchIndex: number | null;
  kind: "adjacent" | "enclosing";
}

interface BracketPair {
  open: number;
  close: number;
}

const REGEX_BEFORE_CHARS = new Set("=([{,;?:!&|^~+-*/%<>".split(""));
const REGEX_PREFIX_KEYWORDS = new Set([
  "return", "throw", "case", "in", "of", "typeof", "await", "yield", "new", "else", "do", "delete", "void"
]);
const OPEN_TO_CLOSE: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
const CLOSE_TO_OPEN: Record<string, string> = { ")": "(", "}": "{", "]": "[" };

const isDigit = (c: string): boolean => c >= "0" && c <= "9";
const isIdentStart = (c: string): boolean =>
  (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c === "_" || c === "$";
const isIdentPart = (c: string): boolean => isIdentStart(c) || isDigit(c);

function scanCodeBrackets(code: string): {
  bracketIndices: Set<number>;
  pairMap: Map<number, number>;
  pairs: BracketPair[];
} {
  const len = code.length;
  const bracketIndices = new Set<number>();
  const pairMap = new Map<number, number>();
  const pairs: BracketPair[] = [];
  const stack: Array<{ index: number; ch: string }> = [];
  const tplStack: number[] = [];

  let pos = 0;
  let canRegex = true;
  let afterDot = false;

  const pushOpener = (index: number, ch: string): void => {
    bracketIndices.add(index);
    stack.push({ index, ch });
  };
  const pushCloser = (index: number, ch: string): void => {
    bracketIndices.add(index);
    const needOpen = CLOSE_TO_OPEN[ch];
    const top = stack[stack.length - 1];
    if (top && top.ch === needOpen) {
      stack.pop();
      pairMap.set(top.index, index);
      pairMap.set(index, top.index);
      pairs.push({ open: top.index, close: index });
    }
  };

  const scanTpl = (startPos: number): number => {
    let i = startPos + 1;
    while (i < len) {
      if (code[i] === "\\" && i + 1 < len) { i += 2; continue; }
      if (code[i] === "`") { canRegex = false; afterDot = false; return i + 1; }
      if (code[i] === "$" && code[i + 1] === "{") {
        pushOpener(i + 1, "{");
        tplStack.push(1);
        canRegex = true; afterDot = false;
        return i + 2;
      }
      i += 1;
    }
    return len;
  };

  while (pos < len) {
    const ch = code[pos]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") { pos += 1; continue; }
    if (ch === "/" && code[pos + 1] === "/") {
      pos += 2;
      while (pos < len && code[pos] !== "\n" && code[pos] !== "\r") pos += 1;
      continue;
    }
    if (ch === "/" && code[pos + 1] === "*") {
      pos += 2;
      while (pos < len && !(code[pos] === "*" && code[pos + 1] === "/")) pos += 1;
      if (pos < len) pos += 2;
      continue;
    }
    if (ch === "}" && tplStack.length > 0) {
      pushCloser(pos, "}");
      const top = tplStack.length - 1;
      if (--tplStack[top] === 0) { tplStack.pop(); pos = scanTpl(pos); }
      else { pos += 1; canRegex = false; afterDot = false; }
      continue;
    }
    if (ch === "{") {
      if (tplStack.length > 0) tplStack[tplStack.length - 1] += 1;
      pushOpener(pos, "{");
      pos += 1; canRegex = true; afterDot = false; continue;
    }
    if (ch === "(" || ch === "[") {
      pushOpener(pos, ch);
      pos += 1; canRegex = true; afterDot = false; continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      pushCloser(pos, ch);
      pos += 1; canRegex = false; afterDot = false; continue;
    }
    if (ch === "'" || ch === "\"") {
      pos += 1;
      while (pos < len && code[pos] !== "\n" && code[pos] !== "\r") {
        if (code[pos] === "\\" && pos + 1 < len && code[pos + 1] !== "\n" && code[pos + 1] !== "\r") pos += 2;
        else if (code[pos++] === ch) break;
      }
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
        pos = j; canRegex = false; afterDot = false; continue;
      }
      pos += 1; canRegex = true; afterDot = false; continue;
    }
    if (isDigit(ch) || (ch === "." && !afterDot && pos + 1 < len && isDigit(code[pos + 1]!))) {
      pos += 1;
      while (pos < len && (isIdentPart(code[pos]!) || code[pos] === ".")) pos += 1;
      canRegex = false; afterDot = false; continue;
    }
    if (isIdentStart(ch)) {
      const s = pos; pos += 1;
      while (pos < len && isIdentPart(code[pos]!)) pos += 1;
      canRegex = !afterDot && REGEX_PREFIX_KEYWORDS.has(code.slice(s, pos));
      afterDot = false; continue;
    }
    if (ch === ".") { afterDot = true; canRegex = false; pos += 1; continue; }
    afterDot = false;
    canRegex = REGEX_BEFORE_CHARS.has(ch);
    pos += 1;
  }

  // 未闭合的括号保持不在 pairMap 中（将在 cursor 紧邻时标红提示），仅保留 bracketIndices 标识
  void OPEN_TO_CLOSE;
  return { bracketIndices, pairMap, pairs };
}

/** 计算当前光标应关联高亮的一对括号（紧邻括号优先，其次高亮包裹光标的最内层括号对） */
export function findMatchingBracket(code: string, cursorOffset: number): BracketMatchResult | null {
  if (!code) return null;
  const cursor = Math.max(0, Math.min(code.length, cursorOffset));
  const { bracketIndices, pairMap, pairs } = scanCodeBrackets(code);

  for (const idx of [cursor - 1, cursor]) {
    if (idx >= 0 && idx < code.length && bracketIndices.has(idx)) {
      return {
        sourceIndex: idx,
        matchIndex: pairMap.get(idx) ?? null,
        kind: "adjacent"
      };
    }
  }

  let best: BracketPair | null = null;
  for (const p of pairs) {
    if (p.open < cursor && p.close >= cursor) {
      if (!best || p.close - p.open < best.close - best.open) {
        best = p;
      }
    }
  }
  return best ? { sourceIndex: best.open, matchIndex: best.close, kind: "enclosing" } : null;
}
