/**
 * 本地 JS/TS 代码补全词库定义（按语境与接收者类型分类，供 codeCompletionEngine.ts 检索排序）。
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

export interface SnippetDef {
  label: string;
  detail: string;
  insertText: string;
}

export interface MemberDef {
  label: string;
  kind: "method" | "property";
  detail: string;
  insertText: string;
}

export interface BuiltinGlobalDef {
  label: string;
  kind: CompletionKind;
  detail: string;
  insertText: string;
  inTypeContext?: boolean;
}

export type MemberReceiverGroup =
  | "number"
  | "string"
  | "array"
  | "mapSet"
  | "promise"
  | "error"
  | "regexp";

const fn = (label: string, detail: string, insertText = `${label}($0)`): MemberDef => ({
  label,
  kind: "method",
  detail,
  insertText
});

const prop = (label: string, detail: string): MemberDef => ({
  label,
  kind: "property",
  detail,
  insertText: label
});

export const JS_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "do",
  "switch", "case", "default", "break", "continue", "try", "catch", "finally", "throw",
  "new", "class", "extends", "implements", "interface", "type", "enum", "import", "export",
  "from", "as", "satisfies", "async", "await", "typeof", "instanceof", "in", "of", "void",
  "true", "false", "null", "undefined", "NaN", "Infinity", "this", "super", "string",
  "number", "boolean", "unknown", "never", "object", "readonly", "delete", "yield",
  "bigint", "symbol", "private", "public", "protected", "static", "abstract", "keyof"
]);

export const SILENT_FINISHED_WORDS = new Set([
  "const", "let", "var", "return", "else", "break", "continue", "true", "false", "null",
  "undefined", "typeof", "instanceof", "async", "await", "export", "import", "from", "as",
  "new", "case", "default", "string", "number", "boolean", "unknown", "never", "void",
  "extends", "implements", "readonly", "this", "super",
  "keyof", "satisfies", "delete", "enum", "class", "private", "public", "protected",
  "static", "bigint", "symbol", "object"
]);

export const SNIPPETS: readonly SnippetDef[] = [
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
  { label: "throw", detail: 'throw new Error("")', insertText: 'throw new Error("$0");' },
  { label: "while", detail: "while (...) {}", insertText: "while ($0) {\n  \n}" },
  { label: "forin", detail: "for (const key in ...)", insertText: "for (const key in $0) {\n  \n}" },
  { label: "efn", detail: "export function () {}", insertText: "export function $0() {\n  \n}" },
  { label: "eintf", detail: "export interface Name {}", insertText: "export interface $0 {\n  \n}" },
  { label: "etype", detail: "export type Name = ...", insertText: "export type $0 = ;" }
];

export const STATIC_RECEIVERS: Record<string, readonly MemberDef[]> = {
  console: [
    fn("log", "console.log()"),
    fn("error", "console.error()"),
    fn("warn", "console.warn()"),
    fn("table", "console.table()"),
    fn("info", "console.info()"),
    fn("dir", "console.dir()"),
    fn("time", "开始计时"),
    fn("timeEnd", "结束计时并输出")
  ],
  Number: [
    fn("isInteger", "判断是否为整数"),
    fn("isFinite", "判断是否为有限数字"),
    fn("isNaN", "判断是否为 NaN"),
    fn("parseInt", "解析整数"),
    fn("parseFloat", "解析浮点数"),
    prop("NaN", "非数字常量"),
    prop("MAX_SAFE_INTEGER", "最大安全整数"),
    prop("MIN_SAFE_INTEGER", "最小安全整数"),
    prop("EPSILON", "最小浮点精度差")
  ],
  Array: [
    fn("isArray", "判断是否为数组"),
    fn("from", "从可迭代对象创建数组"),
    fn("of", "按参数列表创建数组")
  ],
  Object: [
    fn("keys", "获取所有键名数组"),
    fn("values", "获取所有值数组"),
    fn("entries", "获取键值对数组"),
    fn("hasOwn", "判断是否自有属性"),
    fn("assign", "浅拷贝合并对象"),
    fn("freeze", "冻结对象或数组使其只读"),
    fn("fromEntries", "键值对数组转为对象"),
    fn("defineProperty", "定义或修改对象属性"),
    fn("is", "判断两值是否严格同值")
  ],
  Math: [
    fn("max", "最大值"),
    fn("min", "最小值"),
    fn("floor", "向下取整"),
    fn("ceil", "向上取整"),
    fn("round", "四舍五入"),
    fn("abs", "绝对值"),
    fn("random", "[0, 1) 随机数", "random()"),
    fn("trunc", "截断小数部分"),
    fn("pow", "幂运算"),
    fn("sqrt", "平方根"),
    fn("sign", "数值正负符号"),
    prop("PI", "圆周率常量")
  ],
  JSON: [
    fn("stringify", "转为 JSON 字符串"),
    fn("parse", "解析 JSON 字符串")
  ],
  Promise: [
    fn("resolve", "立即成功 Promise"),
    fn("reject", "立即失败 Promise"),
    fn("all", "并发等待全部完成"),
    fn("race", "竞速首个返回"),
    fn("allSettled", "等待全部敲定并收集结果"),
    fn("any", "返回首个成功的 Promise")
  ],
  Date: [
    fn("now", "当前毫秒时间戳", "now()"),
    fn("parse", "解析日期字符串为时间戳"),
    fn("UTC", "构造 UTC 时间戳")
  ],
  String: [
    fn("fromCharCode", "按 UTF-16 码元生成字符串"),
    fn("fromCodePoint", "按 Unicode 码点生成字符串")
  ]
};

export const TYPED_MEMBER_GROUPS: Record<MemberReceiverGroup, readonly MemberDef[]> = {
  number: [
    fn("toFixed", "保留指定小数位并返回字符串"),
    fn("toPrecision", "按有效数字格式化"),
    fn("toString", "转为字符串", "toString()"),
    fn("toLocaleString", "本地化数字格式")
  ],
  string: [
    prop("length", "字符串长度"),
    fn("trim", "去除首尾空白", "trim()"),
    fn("trimStart", "去除开头空白", "trimStart()"),
    fn("trimEnd", "去除末尾空白", "trimEnd()"),
    fn("split", "按分隔符拆分成数组"),
    fn("slice", "截取子串片段"),
    fn("substring", "按起止索引截取子串"),
    fn("includes", "是否包含子串"),
    fn("startsWith", "是否以指定前缀开头"),
    fn("endsWith", "是否以指定后缀结尾"),
    fn("indexOf", "查找首次出现索引"),
    fn("lastIndexOf", "从后查找索引位置"),
    fn("replace", "替换首个或匹配文本"),
    fn("replaceAll", "替换全部匹配文本"),
    fn("toLowerCase", "转为小写", "toLowerCase()"),
    fn("toUpperCase", "转为大写", "toUpperCase()"),
    fn("padStart", "左侧补齐到指定长度"),
    fn("padEnd", "右侧补齐到指定长度"),
    fn("repeat", "重复拼接指定次数"),
    fn("match", "正则匹配提取"),
    fn("charAt", "获取指定索引字符"),
    fn("charCodeAt", "获取指定索引字符编码")
  ],
  array: [
    prop("length", "数组长度"),
    fn("push", "向数组末尾追加元素"),
    fn("pop", "弹出数组末尾元素", "pop()"),
    fn("filter", "按条件过滤元素"),
    fn("map", "逐项映射生成新数组"),
    fn("forEach", "遍历每一项"),
    fn("find", "查找首个匹配项"),
    fn("findIndex", "查找首个匹配项索引"),
    fn("findLast", "从后查找首个匹配项"),
    fn("some", "是否存在满足项"),
    fn("every", "是否全部满足条件"),
    fn("reduce", "归约累积计算"),
    fn("includes", "是否包含指定值"),
    fn("indexOf", "查找索引位置"),
    fn("slice", "截取新数组切片"),
    fn("splice", "原地增删或替换元素"),
    fn("concat", "合并生成新数组"),
    fn("join", "拼接为字符串"),
    fn("sort", "原地排序"),
    fn("toSorted", "返回排序后的新数组"),
    fn("reverse", "原地反转顺序", "reverse()"),
    fn("toReversed", "返回反转后的新数组", "toReversed()"),
    fn("shift", "弹出数组首元素", "shift()"),
    fn("unshift", "向数组开头插入元素"),
    fn("flat", "拍平嵌套数组"),
    fn("flatMap", "映射并拍平一层"),
    fn("fill", "用固定值填充数组"),
    fn("at", "按正负索引读取元素"),
    fn("entries", "返回索引与值迭代器", "entries()"),
    fn("keys", "返回索引迭代器", "keys()"),
    fn("values", "返回元素值迭代器", "values()")
  ],
  mapSet: [
    fn("get", "按键读取 Map 中的值"),
    fn("set", "向 Map 写入键值"),
    fn("has", "判断是否包含指定键或值"),
    fn("delete", "删除指定键或元素"),
    fn("add", "向 Set 添加元素"),
    fn("clear", "清空集合内全部元素", "clear()"),
    prop("size", "集合元素数量"),
    fn("keys", "返回键迭代器", "keys()"),
    fn("values", "返回值迭代器", "values()"),
    fn("entries", "返回键值对迭代器", "entries()"),
    fn("forEach", "遍历集合元素")
  ],
  promise: [
    fn("then", "注册成功回调"),
    fn("catch", "捕获异步拒绝异常"),
    fn("finally", "无论成败都会执行")
  ],
  error: [
    prop("message", "错误提示信息"),
    prop("stack", "错误调用栈文本")
  ],
  regexp: [
    fn("test", "测试字符串是否匹配正则"),
    fn("exec", "执行正则匹配并返回捕获详情")
  ]
};

const CORE_GENERAL_MEMBERS: readonly MemberDef[] = [
  prop("length", "数组或字符串长度"),
  fn("push", "向数组末尾追加元素"),
  fn("pop", "弹出数组末尾元素", "pop()"),
  fn("filter", "按条件过滤元素"),
  fn("map", "逐项映射生成新数组"),
  fn("forEach", "遍历每一项"),
  fn("find", "查找首个匹配项"),
  fn("some", "是否存在满足项"),
  fn("every", "是否全部满足条件"),
  fn("reduce", "归约累积计算"),
  fn("includes", "是否包含指定值"),
  fn("indexOf", "查找索引位置"),
  fn("slice", "截取片段"),
  fn("join", "拼接为字符串"),
  fn("sort", "排序"),
  fn("trim", "去除首尾空白", "trim()"),
  fn("split", "按分隔符拆分成数组"),
  fn("startsWith", "是否以指定前缀开头"),
  fn("endsWith", "是否以指定后缀结尾"),
  fn("replace", "替换文本"),
  fn("toLowerCase", "转为小写", "toLowerCase()"),
  fn("toUpperCase", "转为大写", "toUpperCase()"),
  fn("toFixed", "保留指定小数位并返回字符串"),
  fn("toString", "转为字符串", "toString()")
];

export const GENERAL_MEMBERS: readonly MemberDef[] = (() => {
  const seen = new Set(CORE_GENERAL_MEMBERS.map((m) => m.label));
  const out: MemberDef[] = [...CORE_GENERAL_MEMBERS];
  for (const group of Object.values(TYPED_MEMBER_GROUPS)) {
    for (const member of group) {
      if (seen.has(member.label)) continue;
      seen.add(member.label);
      out.push(member);
    }
  }
  return out;
})();

export const BUILTIN_GLOBALS: readonly BuiltinGlobalDef[] = [
  { label: "Record", kind: "type", detail: "键值对对象 Record<K, V>", insertText: "Record<$0>" },
  { label: "Partial", kind: "type", detail: "属性全可选 Partial<T>", insertText: "Partial<$0>" },
  { label: "Required", kind: "type", detail: "属性全必填 Required<T>", insertText: "Required<$0>" },
  { label: "Readonly", kind: "type", detail: "只读类型 Readonly<T>", insertText: "Readonly<$0>" },
  { label: "ReadonlyArray", kind: "type", detail: "只读数组 ReadonlyArray<T>", insertText: "ReadonlyArray<$0>" },
  { label: "Pick", kind: "type", detail: "挑选属性 Pick<T, K>", insertText: "Pick<$0>" },
  { label: "Omit", kind: "type", detail: "排除属性 Omit<T, K>", insertText: "Omit<$0>" },
  { label: "Exclude", kind: "type", detail: "从联合中排除 Exclude<T, U>", insertText: "Exclude<$0>" },
  { label: "Extract", kind: "type", detail: "从联合中提取 Extract<T, U>", insertText: "Extract<$0>" },
  { label: "NonNullable", kind: "type", detail: "剔除 null/undefined", insertText: "NonNullable<$0>" },
  { label: "ReturnType", kind: "type", detail: "提取函数返回类型", insertText: "ReturnType<$0>" },
  { label: "Parameters", kind: "type", detail: "提取函数参数元组", insertText: "Parameters<$0>" },
  { label: "Awaited", kind: "type", detail: "解包 Promise 结果类型", insertText: "Awaited<$0>" },
  { label: "string", kind: "type", detail: "TS 字符串类型", insertText: "string" },
  { label: "number", kind: "type", detail: "TS 数字类型", insertText: "number" },
  { label: "boolean", kind: "type", detail: "TS 布尔类型", insertText: "boolean" },
  { label: "bigint", kind: "type", detail: "TS 大整数类型", insertText: "bigint" },
  { label: "symbol", kind: "type", detail: "TS 符号类型", insertText: "symbol" },
  { label: "object", kind: "type", detail: "TS 非原始对象类型", insertText: "object" },
  { label: "undefined", kind: "type", detail: "未定义值 / TS 类型", insertText: "undefined" },
  { label: "null", kind: "type", detail: "空值 / TS 类型", insertText: "null" },
  { label: "unknown", kind: "type", detail: "TS 安全未知类型", insertText: "unknown" },
  { label: "void", kind: "type", detail: "TS 无返回值类型", insertText: "void" },
  { label: "never", kind: "type", detail: "TS 永不返回类型", insertText: "never" },
  { label: "console", kind: "keyword", detail: "控制台对象", insertText: "console" },
  { label: "Number", kind: "keyword", detail: "数字构造与静态方法", insertText: "Number" },
  { label: "String", kind: "keyword", detail: "字符串构造与转换", insertText: "String" },
  { label: "Boolean", kind: "keyword", detail: "布尔转换", insertText: "Boolean" },
  { label: "Array", kind: "keyword", detail: "数组工具与泛型", insertText: "Array", inTypeContext: true },
  { label: "Object", kind: "keyword", detail: "对象静态方法", insertText: "Object" },
  { label: "Math", kind: "keyword", detail: "数学运算工具", insertText: "Math" },
  { label: "JSON", kind: "keyword", detail: "JSON 序列化工具", insertText: "JSON" },
  { label: "Promise", kind: "keyword", detail: "异步 Promise", insertText: "Promise", inTypeContext: true },
  { label: "Error", kind: "keyword", detail: "错误对象", insertText: "Error", inTypeContext: true },
  { label: "TypeError", kind: "keyword", detail: "类型错误对象", insertText: "TypeError", inTypeContext: true },
  { label: "RangeError", kind: "keyword", detail: "越界错误对象", insertText: "RangeError", inTypeContext: true },
  { label: "Map", kind: "keyword", detail: "键值映射集合", insertText: "Map", inTypeContext: true },
  { label: "Set", kind: "keyword", detail: "去重集合", insertText: "Set", inTypeContext: true },
  { label: "Date", kind: "keyword", detail: "日期时间对象", insertText: "Date", inTypeContext: true },
  { label: "RegExp", kind: "keyword", detail: "正则表达式", insertText: "RegExp", inTypeContext: true },
  { label: "setTimeout", kind: "keyword", detail: "延时定时器", insertText: "setTimeout" },
  { label: "clearTimeout", kind: "keyword", detail: "取消延时定时器", insertText: "clearTimeout($0)" },
  { label: "setInterval", kind: "keyword", detail: "周期定时器", insertText: "setInterval($0)" },
  { label: "clearInterval", kind: "keyword", detail: "取消周期定时器", insertText: "clearInterval($0)" },
  { label: "parseInt", kind: "keyword", detail: "解析整数", insertText: "parseInt($0)" },
  { label: "parseFloat", kind: "keyword", detail: "解析浮点数", insertText: "parseFloat($0)" },
  { label: "isNaN", kind: "keyword", detail: "检查是否非数字", insertText: "isNaN($0)" },
  { label: "isFinite", kind: "keyword", detail: "检查是否有限数字", insertText: "isFinite($0)" },
  { label: "structuredClone", kind: "keyword", detail: "原生深拷贝对象/数组", insertText: "structuredClone($0)" },
  { label: "NaN", kind: "keyword", detail: "非数字值", insertText: "NaN" },
  { label: "Infinity", kind: "keyword", detail: "正无穷大", insertText: "Infinity" },
  { label: "true", kind: "keyword", detail: "布尔真值", insertText: "true" },
  { label: "false", kind: "keyword", detail: "布尔假值", insertText: "false" },
  { label: "readonly", kind: "keyword", detail: "只读修饰符（属性或数组）", insertText: "readonly ", inTypeContext: true },
  { label: "keyof", kind: "keyword", detail: "提取对象键名联合类型", insertText: "keyof ", inTypeContext: true },
  { label: "extends", kind: "keyword", detail: "类型继承或泛型约束", insertText: "extends ", inTypeContext: true },
  { label: "interface", kind: "keyword", detail: "TS 接口定义", insertText: "interface " },
  { label: "type", kind: "keyword", detail: "TS 类型别名", insertText: "type " },
  { label: "const", kind: "keyword", detail: "声明常量", insertText: "const " },
  { label: "let", kind: "keyword", detail: "声明可变变量", insertText: "let " },
  { label: "return", kind: "keyword", detail: "返回函数结果", insertText: "return " },
  { label: "function", kind: "keyword", detail: "声明函数", insertText: "function " },
  { label: "typeof", kind: "keyword", detail: "运行期/类型级检测", insertText: "typeof ", inTypeContext: true },
  { label: "export", kind: "keyword", detail: "导出声明", insertText: "export " },
  { label: "import", kind: "keyword", detail: "导入模块", insertText: "import " },
  { label: "from", kind: "keyword", detail: "导入来源路径", insertText: "from " },
  { label: "new", kind: "keyword", detail: "实例化对象", insertText: "new " },
  { label: "else", kind: "keyword", detail: "条件否则分支", insertText: "else " },
  { label: "case", kind: "keyword", detail: "switch 匹配分支", insertText: "case " },
  { label: "default", kind: "keyword", detail: "默认分支或默认导出", insertText: "default" },
  { label: "break", kind: "keyword", detail: "跳出循环或 switch", insertText: "break;" },
  { label: "continue", kind: "keyword", detail: "跳过本轮进入下轮循环", insertText: "continue;" },
  { label: "catch", kind: "keyword", detail: "捕获异常分支", insertText: "catch ($0)" },
  { label: "finally", kind: "keyword", detail: "无论异常都执行的收尾块", insertText: "finally " },
  { label: "instanceof", kind: "keyword", detail: "判断实例原型链类型", insertText: "instanceof " },
  { label: "implements", kind: "keyword", detail: "类实现指定接口", insertText: "implements " },
  { label: "class", kind: "keyword", detail: "声明类", insertText: "class " },
  { label: "enum", kind: "keyword", detail: "声明枚举类型", insertText: "enum " },
  { label: "private", kind: "keyword", detail: "类私有成员修饰符", insertText: "private " },
  { label: "public", kind: "keyword", detail: "类公开成员修饰符", insertText: "public " },
  { label: "protected", kind: "keyword", detail: "类受保护成员修饰符", insertText: "protected " },
  { label: "static", kind: "keyword", detail: "类静态成员修饰符", insertText: "static " },
  { label: "satisfies", kind: "keyword", detail: "TS 校验表达式是否满足类型", insertText: "satisfies " },
  { label: "delete", kind: "keyword", detail: "删除对象属性", insertText: "delete " },
  { label: "async", kind: "keyword", detail: "异步函数修饰符", insertText: "async " },
  { label: "await", kind: "keyword", detail: "等待 Promise 结果", insertText: "await " }
];

export const SYMBOL_LABELS: Record<CompletionKind, string> = {
  snippet: "快捷片段",
  variable: "变量",
  function: "函数",
  param: "参数",
  type: "类型",
  property: "属性",
  method: "方法",
  keyword: "内置"
};
