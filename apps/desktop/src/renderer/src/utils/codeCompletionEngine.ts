/**
 * 零 AI 零延迟本地 JS/TS 代码补全与快捷片段引擎（服务「古法编程」练手台与刷题编辑器）：
 * - 单遍词法掩码跳过注释、字符串与模板文本，避免注释/引号内误弹窗
 * - 实时提取当前代码声明的变量、函数、形参、接口/类型及对象/接口属性参与补全排序
 * - 支持 `log`→`console.log(|)`、`for`、`if`、`fn`、`intf` 等光标定位片段及 `.` 成员提示
 */

export type CompletionKind =
  | "snippet"
  | "variable"
  | "function"
  | "param"
  | "type"
  | "property"
  | "method"
  | "keyword";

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

interface SnippetDef {
  label: string;
  detail: string;
  insertText: string;
}

interface MemberDef {
  label: string;
  kind: "method" | "property";
  detail: string;
  insertText: string;
}

const REGEX_BEFORE_CHARS = new Set("=([{,;?:!&|^~+-*/%<>".split(""));
const REGEX_PREFIX_KEYWORDS = new Set([
  "return", "throw", "case", "in", "of", "typeof", "await", "yield", "new", "else", "do", "delete", "void"
]);
const JS_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "do",
  "switch", "case", "default", "break", "continue", "try", "catch", "finally", "throw",
  "new", "class", "extends", "implements", "interface", "type", "enum", "import", "export",
  "from", "as", "satisfies", "async", "await", "typeof", "instanceof", "in", "of", "void",
  "true", "false", "null", "undefined", "NaN", "Infinity", "this", "super", "string",
  "number", "boolean", "unknown", "never", "object", "readonly", "delete", "yield"
]);
const SILENT_FINISHED_WORDS = new Set([
  "const", "let", "var", "return", "else", "break", "continue", "true", "false", "null",
  "undefined", "typeof", "instanceof", "async", "await", "export", "import", "from", "as",
  "new", "case", "default", "string", "number", "boolean", "unknown", "never", "void",
  "extends", "implements", "readonly", "this", "super"
]);

const SNIPPETS: readonly SnippetDef[] = [
  { label: "log", detail: "console.log()", insertText: "console.log($0)" },
  { label: "err", detail: "console.error()", insertText: "console.error($0)" },
  { label: "warn", detail: "console.warn()", insertText: "console.warn($0)" },
  { label: "fn", detail: "function () {}", insertText: "function $0() {\n  \n}" },
  { label: "afn", detail: "const = () => {}", insertText: "const $0 = () => {\n  \n};" },
  { label: "for", detail: "for (let i = 0; ...)", insertText: "for (let i = 0; i < $0.length; i++) {\n  \n}" },
  { label: "forof", detail: "for (const item of ...)", insertText: "for (const item of $0) {\n  \n}" },
  { label: "if", detail: "if (...) {}", insertText: "if ($0) {\n  \n}" },
  { label: "ife", detail: "if (...) {} else {}", insertText: "if ($0) {\n  \n} else {\n  \n}" },
  { label: "try", detail: "try {} catch (e) {}", insertText: "try {\n  $0\n} catch (e) {\n  \n}" },
  { label: "intf", detail: "interface Name {}", insertText: "interface $0 {\n  \n}" },
  {
    label: "switch",
    detail: "switch (...) {}",
    insertText: "switch ($0) {\n  case :\n    break;\n  default:\n    break;\n}"
  },
  { label: "sto", detail: "setTimeout(() => {}, 0)", insertText: "setTimeout(() => {\n  $0\n}, 0);" },
  { label: "prom", detail: "new Promise((resolve) => ...)", insertText: "new Promise((resolve, reject) => {\n  $0\n})" },
  { label: "throw", detail: 'throw new Error("")', insertText: 'throw new Error("$0");' }
];

const STATIC_RECEIVERS: Record<string, readonly MemberDef[]> = {
  console: [
    { label: "log", kind: "method", detail: "console.log()", insertText: "log($0)" },
    { label: "error", kind: "method", detail: "console.error()", insertText: "error($0)" },
    { label: "warn", kind: "method", detail: "console.warn()", insertText: "warn($0)" },
    { label: "table", kind: "method", detail: "console.table()", insertText: "table($0)" }
  ],
  Number: [
    { label: "isInteger", kind: "method", detail: "判断是否为整数", insertText: "isInteger($0)" },
    { label: "isFinite", kind: "method", detail: "判断是否为有限数字", insertText: "isFinite($0)" },
    { label: "isNaN", kind: "method", detail: "判断是否为 NaN", insertText: "isNaN($0)" },
    { label: "parseInt", kind: "method", detail: "解析整数", insertText: "parseInt($0)" },
    { label: "parseFloat", kind: "method", detail: "解析浮点数", insertText: "parseFloat($0)" }
  ],
  Array: [
    { label: "isArray", kind: "method", detail: "判断是否为数组", insertText: "isArray($0)" },
    { label: "from", kind: "method", detail: "从可迭代对象创建数组", insertText: "from($0)" }
  ],
  Object: [
    { label: "keys", kind: "method", detail: "获取所有键名数组", insertText: "keys($0)" },
    { label: "values", kind: "method", detail: "获取所有值数组", insertText: "values($0)" },
    { label: "entries", kind: "method", detail: "获取键值对数组", insertText: "entries($0)" },
    { label: "hasOwn", kind: "method", detail: "判断是否自有属性", insertText: "hasOwn($0)" },
    { label: "assign", kind: "method", detail: "浅拷贝合并对象", insertText: "assign($0)" }
  ],
  Math: [
    { label: "max", kind: "method", detail: "最大值", insertText: "max($0)" },
    { label: "min", kind: "method", detail: "最小值", insertText: "min($0)" },
    { label: "floor", kind: "method", detail: "向下取整", insertText: "floor($0)" },
    { label: "ceil", kind: "method", detail: "向上取整", insertText: "ceil($0)" },
    { label: "round", kind: "method", detail: "四舍五入", insertText: "round($0)" },
    { label: "abs", kind: "method", detail: "绝对值", insertText: "abs($0)" },
    { label: "random", kind: "method", detail: "[0, 1) 随机数", insertText: "random()" }
  ],
  JSON: [
    { label: "stringify", kind: "method", detail: "转为 JSON 字符串", insertText: "stringify($0)" },
    { label: "parse", kind: "method", detail: "解析 JSON 字符串", insertText: "parse($0)" }
  ],
  Promise: [
    { label: "resolve", kind: "method", detail: "立即成功 Promise", insertText: "resolve($0)" },
    { label: "reject", kind: "method", detail: "立即失败 Promise", insertText: "reject($0)" },
    { label: "all", kind: "method", detail: "并发等待全部完成", insertText: "all($0)" },
    { label: "race", kind: "method", detail: "竞速首个返回", insertText: "race($0)" }
  ]
};

const GENERAL_MEMBERS: readonly MemberDef[] = [
  { label: "length", kind: "property", detail: "数组或字符串长度", insertText: "length" },
  { label: "push", kind: "method", detail: "向数组末尾追加元素", insertText: "push($0)" },
  { label: "pop", kind: "method", detail: "弹出数组末尾元素", insertText: "pop()" },
  { label: "filter", kind: "method", detail: "按条件过滤元素", insertText: "filter($0)" },
  { label: "map", kind: "method", detail: "逐项映射生成新数组", insertText: "map($0)" },
  { label: "forEach", kind: "method", detail: "遍历每一项", insertText: "forEach($0)" },
  { label: "find", kind: "method", detail: "查找首个匹配项", insertText: "find($0)" },
  { label: "some", kind: "method", detail: "是否存在满足项", insertText: "some($0)" },
  { label: "every", kind: "method", detail: "是否全部满足条件", insertText: "every($0)" },
  { label: "reduce", kind: "method", detail: "归约累积计算", insertText: "reduce($0)" },
  { label: "includes", kind: "method", detail: "是否包含指定值", insertText: "includes($0)" },
  { label: "indexOf", kind: "method", detail: "查找索引位置", insertText: "indexOf($0)" },
  { label: "slice", kind: "method", detail: "截取片段", insertText: "slice($0)" },
  { label: "join", kind: "method", detail: "拼接为字符串", insertText: "join($0)" },
  { label: "sort", kind: "method", detail: "排序", insertText: "sort($0)" },
  { label: "trim", kind: "method", detail: "去除首尾空白", insertText: "trim()" },
  { label: "split", kind: "method", detail: "按分隔符拆分成数组", insertText: "split($0)" },
  { label: "startsWith", kind: "method", detail: "是否以指定前缀开头", insertText: "startsWith($0)" },
  { label: "endsWith", kind: "method", detail: "是否以指定后缀结尾", insertText: "endsWith($0)" },
  { label: "replace", kind: "method", detail: "替换文本", insertText: "replace($0)" },
  { label: "toLowerCase", kind: "method", detail: "转为小写", insertText: "toLowerCase()" },
  { label: "toUpperCase", kind: "method", detail: "转为大写", insertText: "toUpperCase()" },
  { label: "toString", kind: "method", detail: "转为字符串", insertText: "toString()" }
];

const BUILTIN_GLOBALS: ReadonlyArray<{ label: string; kind: CompletionKind; detail: string; insertText: string }> = [
  { label: "Record", kind: "type", detail: "键值对对象 Record<K, V>", insertText: "Record<$0>" },
  { label: "Partial", kind: "type", detail: "属性全可选 Partial<T>", insertText: "Partial<$0>" },
  { label: "Required", kind: "type", detail: "属性全必填 Required<T>", insertText: "Required<$0>" },
  { label: "Readonly", kind: "type", detail: "只读类型 Readonly<T>", insertText: "Readonly<$0>" },
  { label: "Pick", kind: "type", detail: "挑选属性 Pick<T, K>", insertText: "Pick<$0>" },
  { label: "Omit", kind: "type", detail: "排除属性 Omit<T, K>", insertText: "Omit<$0>" },
  { label: "string", kind: "type", detail: "TS 字符串类型", insertText: "string" },
  { label: "number", kind: "type", detail: "TS 数字类型", insertText: "number" },
  { label: "boolean", kind: "type", detail: "TS 布尔类型", insertText: "boolean" },
  { label: "undefined", kind: "type", detail: "未定义值 / TS 类型", insertText: "undefined" },
  { label: "null", kind: "type", detail: "空值 / TS 类型", insertText: "null" },
  { label: "unknown", kind: "type", detail: "TS 安全未知类型", insertText: "unknown" },
  { label: "void", kind: "type", detail: "TS 无返回值类型", insertText: "void" },
  { label: "never", kind: "type", detail: "TS 永不返回类型", insertText: "never" },
  { label: "console", kind: "keyword", detail: "控制台对象", insertText: "console" },
  { label: "Number", kind: "keyword", detail: "数字构造与静态方法", insertText: "Number" },
  { label: "String", kind: "keyword", detail: "字符串构造与转换", insertText: "String" },
  { label: "Boolean", kind: "keyword", detail: "布尔转换", insertText: "Boolean" },
  { label: "Array", kind: "keyword", detail: "数组工具与泛型", insertText: "Array" },
  { label: "Object", kind: "keyword", detail: "对象静态方法", insertText: "Object" },
  { label: "Math", kind: "keyword", detail: "数学运算工具", insertText: "Math" },
  { label: "JSON", kind: "keyword", detail: "JSON 序列化工具", insertText: "JSON" },
  { label: "Promise", kind: "keyword", detail: "异步 Promise", insertText: "Promise" },
  { label: "Error", kind: "keyword", detail: "错误对象", insertText: "Error" },
  { label: "Map", kind: "keyword", detail: "键值映射集合", insertText: "Map" },
  { label: "Set", kind: "keyword", detail: "去重集合", insertText: "Set" },
  { label: "Date", kind: "keyword", detail: "日期时间对象", insertText: "Date" },
  { label: "RegExp", kind: "keyword", detail: "正则表达式", insertText: "RegExp" },
  { label: "setTimeout", kind: "keyword", detail: "延时定时器", insertText: "setTimeout" },
  { label: "true", kind: "keyword", detail: "布尔真值", insertText: "true" },
  { label: "false", kind: "keyword", detail: "布尔假值", insertText: "false" },
  { label: "interface", kind: "keyword", detail: "TS 接口定义", insertText: "interface " },
  { label: "const", kind: "keyword", detail: "声明常量", insertText: "const " },
  { label: "let", kind: "keyword", detail: "声明可变变量", insertText: "let " },
  { label: "return", kind: "keyword", detail: "返回函数结果", insertText: "return " },
  { label: "function", kind: "keyword", detail: "声明函数", insertText: "function " },
  { label: "typeof", kind: "keyword", detail: "运行期类型检测", insertText: "typeof " },
  { label: "export", kind: "keyword", detail: "导出声明", insertText: "export " },
  { label: "async", kind: "keyword", detail: "异步函数修饰符", insertText: "async " },
  { label: "await", kind: "keyword", detail: "等待 Promise 结果", insertText: "await " }
];

const SYMBOL_LABELS: Record<CompletionKind, string> = {
  snippet: "快捷片段",
  variable: "变量",
  function: "函数",
  param: "参数",
  type: "类型",
  property: "属性",
  method: "方法",
  keyword: "内置"
};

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
      for (const prop of properties) {
        candidates.push({ label: prop, kind: "property", detail: "已声明属性", insertText: prop });
      }
      for (const member of GENERAL_MEMBERS) {
        if (!properties.has(member.label)) candidates.push(member);
      }
    }

    const out: CompletionItem[] = [];
    for (const item of candidates) {
      if (prefixLower && !item.label.toLowerCase().startsWith(prefixLower)) continue;
      if (!manual && prefix === item.label && !item.insertText.includes("$0")) continue;
      out.push({
        id: `m:${item.label}`,
        label: item.label,
        kind: item.kind,
        detail: item.detail,
        insertText: item.insertText,
        replaceStart,
        replaceEnd
      });
      if (out.length >= 8) break;
    }
    return out;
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
    .sort((a, b) => a[0].length - b[0].length || a[0].localeCompare(b[0]));

  if (isTypeContext) {
    for (const [name, kind] of localMatched) {
      if (kind !== "type") continue;
      pushUnique({
        id: `l:${name}`, label: name, kind, detail: SYMBOL_LABELS[kind],
        insertText: name, replaceStart, replaceEnd
      });
    }
    for (const g of BUILTIN_GLOBALS) {
      if (g.kind !== "type") continue;
      if (!prefixLower || g.label.toLowerCase().startsWith(prefixLower)) {
        pushUnique({
          id: `g:${g.label}`, label: g.label, kind: g.kind, detail: g.detail,
          insertText: g.insertText, replaceStart, replaceEnd
        });
      }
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

  for (const s of SNIPPETS) {
    if (!prefixLower || s.label.toLowerCase().startsWith(prefixLower)) {
      pushUnique({
        id: `s:${s.label}`, label: s.label, kind: "snippet", detail: s.detail,
        insertText: s.insertText, replaceStart, replaceEnd
      });
    }
  }

  for (const g of BUILTIN_GLOBALS) {
    if (!prefixLower || g.label.toLowerCase().startsWith(prefixLower)) {
      pushUnique({
        id: `g:${g.label}`, label: g.label, kind: g.kind, detail: g.detail,
        insertText: g.insertText, replaceStart, replaceEnd
      });
    }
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
