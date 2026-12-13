/**
 * 「古法编程」内置题库 —— JS/Node 工程古法 Part 2 (`node_engineering`, 3 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_NODE_ENG_PART2_PROBLEMS: PracticeProblem[] = [
  {
    id: "node-csv-line-parser",
    title: "容错 CSV 单行解析器 (BOM / 引号 / 转义)",
    category: "node_engineering",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "实现符合 RFC 4180 核心规范的 CSV 单行解析器，处理 UTF-8 BOM、引号内逗号、双引号转义与未闭合引号报错。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "后台导入客户或财务导出的 CSV 表格时，禁止直接用脆弱的 `line.split(\",\")`。因为地址/名称引号内常含逗号、字段内部用 `\"\"` 转义双引号，Excel 导出的 UTF-8 文件还经常自带 BOM（`\\uFEFF`）导致首列表头匹配失败；对未闭合或损坏的引号若不及时报错，错列数据会静默入库污染账目。",
      "",
      "### 你要做什么",
      "请实现单行 CSV 解析器 `parseCsvLine`：",
      "",
      "```ts",
      "export interface ParseCsvLineOptions {",
      "  stripBom?: boolean;",
      "}",
      "",
      "export function parseCsvLine(line: string, opts?: ParseCsvLineOptions): string[]",
      "```",
      "",
      "### 解析规则",
      "1. **UTF-8 BOM 处理**：`opts?.stripBom` 默认为 `true`。开启时若行首包含 `\\uFEFF` 则先剥离；若显式传入 `{ stripBom: false }` 则保留。",
      "2. **空行与 CRLF**：剥离行尾可选 `\\r`；空字符串 `\"\"`（或仅含 BOM 且开启剥离）返回 `[]`。",
      "3. **引号与逗号**：双引号 `\"...\"` 包裹的字段内逗号视作普通文本而非分隔符。",
      "4. **双引号转义**：引号字段内连续两个双引号 `\"\"` 解析为单个 `\"`（如 `'\"say \"\"hi\"\"\"'` => `'say \"hi\"'`）。",
      "5. **末尾空单元格**：`'a,b,'` 必须返回 `['a', 'b', '']`；`','` 返回 `['', '']`；`'\"\"'` 返回 `['']`。",
      "6. **非法引号报错**：存在未闭合引号、非引号字段中间出现 `\"` 或闭合引号后紧跟非逗号字符（如 `'a,\"b\"c'`）时抛出 `Error`。"
    ].join("\n"),
    hints: [
      "用有限状态机逐字符扫描：`inQuotes`、`atFieldStart`、`justClosedQuote` 三个布尔状态即可覆盖全部合法与非法分支。",
      "在 `inQuotes` 状态下遇到 `\"` 时，预读下一位 `raw[i + 1]`：若是 `\"` 则写入一个 `\"` 并跳过一位；否则闭合引号。"
    ],
    tags: ["nodejs", "csv", "parser", "utf8-bom"],
    starterCode: [
      "export interface ParseCsvLineOptions {",
      "  stripBom?: boolean;",
      "}",
      "",
      "/** 解析单行 CSV 文本，支持 BOM 剥离、引号内逗号、双引号转义及异常引号校验。 */",
      "export function parseCsvLine(line: string, opts?: ParseCsvLineOptions): string[] {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "parseCsvLine",
    forbidAny: true,
    testCases: [
      {
        id: "bom-chinese-quoted-comma",
        name: "UTF-8 BOM + 中文 + 引号内逗号",
        args: ['\uFEFF"张,三",22,"上海,浦东"'],
        expected: ["张,三", "22", "上海,浦东"]
      },
      {
        id: "escaped-quotes-and-empty-quoted",
        name: "双引号转义与引号空字段",
        args: ['"say ""hi""","","a,b"'],
        expected: ['say "hi"', "", "a,b"]
      },
      {
        id: "trailing-empty-and-empty-line",
        name: "末尾逗号空单元格与空行",
        evalCode: [
          "assert.deepStrictEqual(sol.parseCsvLine('a,b,'), ['a', 'b', '']);",
          "assert.deepStrictEqual(sol.parseCsvLine(','), ['', '']);",
          "assert.deepStrictEqual(sol.parseCsvLine('\"\"'), ['']);",
          "assert.deepStrictEqual(sol.parseCsvLine(''), []);",
          "assert.deepStrictEqual(sol.parseCsvLine('\\uFEFF'), []);"
        ].join("\n")
      },
      {
        id: "preserve-bom-and-crlf",
        name: "关闭 stripBom 保留 BOM 与 CRLF 行尾剥离",
        hidden: true,
        evalCode: [
          "assert.deepStrictEqual(sol.parseCsvLine('\\uFEFFa,b\\r', { stripBom: false }), ['\\uFEFFa', 'b']);",
          "assert.deepStrictEqual(sol.parseCsvLine('\"\"\"\"'), ['\"']);"
        ].join("\n")
      },
      {
        id: "malformed-quotes-throw",
        name: "未闭合引号与闭合后脏字符抛出 Error",
        hidden: true,
        evalCode: [
          "for (const bad of ['\"unclosed', 'a,\"b\"\"', 'a,\"b\"c', 'a,x\"y']) {",
          "  assert.throws(() => sol.parseCsvLine(bad), Error);",
          "}"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export interface ParseCsvLineOptions {",
      "  stripBom?: boolean;",
      "}",
      "",
      "export function parseCsvLine(line: string, opts?: ParseCsvLineOptions): string[] {",
      "  const stripBom = opts?.stripBom !== false;",
      '  let raw = stripBom && line.startsWith("\\uFEFF") ? line.slice(1) : line;',
      '  if (raw.endsWith("\\r")) raw = raw.slice(0, -1);',
      "  if (raw.length === 0) return [];",
      "  const cells: string[] = [];",
      '  let current = "";',
      "  let inQuotes = false;",
      "  let atFieldStart = true;",
      "  let justClosedQuote = false;",
      "  for (let i = 0; i < raw.length; i += 1) {",
      "    const ch = raw[i];",
      "    if (ch === undefined) break;",
      "    if (inQuotes) {",
      "      if (ch === '\"') {",
      "        if (raw[i + 1] === '\"') { current += '\"'; i += 1; }",
      "        else { inQuotes = false; justClosedQuote = true; }",
      "      } else { current += ch; }",
      "      continue;",
      "    }",
      "    if (justClosedQuote) {",
      '      if (ch === ",") { cells.push(current); current = ""; atFieldStart = true; justClosedQuote = false; continue; }',
      "      throw new Error(`Unexpected character after closing quote: ${ch}`);",
      "    }",
      "    if (ch === '\"') {",
      '      if (!atFieldStart) throw new Error("Unexpected quote inside unquoted field.");',
      "      inQuotes = true; atFieldStart = false; continue;",
      "    }",
      '    if (ch === ",") { cells.push(current); current = ""; atFieldStart = true; continue; }',
      "    current += ch; atFieldStart = false;",
      "  }",
      '  if (inQuotes) throw new Error("Unclosed quote in CSV line.");',
      "  cells.push(current);",
      "  return cells;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "单行状态机只需追踪是否在引号内与字段边界，注意循环结束后哪怕 `current` 为空也要 `cells.push(current)`，这样 `'a,b,'` 才能保留末尾空列。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "node-singleflight-refresh",
    title: "并发单飞防击穿合并 (Singleflight)",
    category: "node_engineering",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "实现并发未命中单飞合并器：同一窗口期并发调用共享同一次 fetcher，落地后自动重置以便下批刷新。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "高并发场景下，缓存过期或登录 Token 失效的瞬间若同时涌入几百个请求，每个都去查库或刷新凭证会瞬间打垮下游（俗称“惊群击穿”）。单飞（Singleflight）让同一时刻只放行一次真实请求、其余请求共享同一个 Promise；一旦请求结束（无论成功还是失败），必须把在途槽位清空，否则下批请求会永远卡在旧的失败结果里无法恢复。",
      "",
      "### 你要做什么",
      "请实现防击穿单飞封装 `createSingleflightRefresh`：",
      "",
      "```ts",
      "export function createSingleflightRefresh<T>(",
      "  fetcher: () => Promise<T>",
      "): () => Promise<T>",
      "```",
      "",
      "### 行为要求",
      "1. 当已有一次 `fetcher()` 处于进行中（pending）状态时，后续并发调用必须**直接复用同一个在途 Promise**，绝不重复触发 `fetcher()`。",
      "2. 无论该次 `fetcher()` 最终 `resolve` 还是 `reject`，在它 settle 之后必须清理在途槽位；下一批请求到来时重新触发新的 `fetcher()`。",
      "3. 若 `fetcher()` 同步抛出异常，需以 Rejected Promise 形式返回并保持单飞状态干净，不影响下次恢复调用。",
      "4. 多次调用 `createSingleflightRefresh(...)` 创建的实例相互隔离、互不串台。"
    ].join("\n"),
    hints: [
      "闭包保存 `let inflight: Promise<T> | null = null;`。",
      "务必注意：`inflight` 应指向带有 `.finally(() => { if (inflight === pending) inflight = null; })` 的那个 Promise 变量 `pending`，不要把 `.finally` 之前的原始 Promise 与 `inflight` 错位比较。"
    ],
    tags: ["nodejs", "singleflight", "cache-stampede", "promise"],
    starterCode: [
      "/** 创建并发单飞执行器：在途期间共享同一次 fetcher() 调用，settle 后自动释放。 */",
      "export function createSingleflightRefresh<T>(fetcher: () => Promise<T>): () => Promise<T> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "createSingleflightRefresh",
    forbidAny: true,
    testCases: [
      {
        id: "concurrent-calls-share-one-fetch",
        name: "10 个并发调用仅触发 1 次 fetcher",
        evalCode: [
          "let calls = 0;",
          "const refresh = sol.createSingleflightRefresh(async () => {",
          "  calls += 1;",
          "  await new Promise((r) => setTimeout(r, 20));",
          "  return { token: `t-${calls}` };",
          "});",
          "const results = await Promise.all(Array.from({ length: 10 }, () => refresh()));",
          "assert.equal(calls, 1);",
          "for (const r of results) {",
          "  assert.deepStrictEqual(r, { token: 't-1' });",
          "}"
        ].join("\n")
      },
      {
        id: "next-batch-after-resolve",
        name: "首轮成功后下轮调用触发新一轮 fetcher",
        evalCode: [
          "let seq = 0;",
          "const refresh = sol.createSingleflightRefresh(async () => {",
          "  seq += 1;",
          "  await new Promise((r) => setTimeout(r, 10));",
          "  return seq;",
          "});",
          "const r1 = await Promise.all([refresh(), refresh()]);",
          "const r2 = await Promise.all([refresh(), refresh(), refresh()]);",
          "assert.deepStrictEqual(r1, [1, 1]);",
          "assert.deepStrictEqual(r2, [2, 2, 2]);",
          "assert.equal(seq, 2);"
        ].join("\n")
      },
      {
        id: "rejection-and-recovery",
        name: "失败后释放锁并支持下轮重试恢复",
        evalCode: [
          "let calls = 0;",
          "const refresh = sol.createSingleflightRefresh(async () => {",
          "  calls += 1;",
          "  await new Promise((r) => setTimeout(r, 10));",
          "  if (calls === 1) throw new Error('upstream-down');",
          "  return 'recovered';",
          "});",
          "const settled = await Promise.allSettled([refresh(), refresh(), refresh(), refresh(), refresh()]);",
          "assert.equal(calls, 1);",
          "assert.ok(settled.every((s) => s.status === 'rejected' && s.reason.message === 'upstream-down'));",
          "const nextVal = await refresh();",
          "assert.equal(calls, 2);",
          "assert.equal(nextVal, 'recovered');"
        ].join("\n")
      },
      {
        id: "sync-throw-recovery",
        name: "fetcher 同步抛出异常后仍可恢复",
        hidden: true,
        evalCode: [
          "let count = 0;",
          "const refresh = sol.createSingleflightRefresh(() => {",
          "  count += 1;",
          "  if (count === 1) throw new Error('sync-boom');",
          "  return Promise.resolve('ok');",
          "});",
          "await assert.rejects(() => refresh(), /sync-boom/);",
          "assert.equal(await refresh(), 'ok');",
          "assert.equal(count, 2);"
        ].join("\n")
      },
      {
        id: "independent-instances",
        name: "多实例之间单飞状态完全隔离",
        hidden: true,
        evalCode: [
          "let a = 0;",
          "let b = 0;",
          "const fa = sol.createSingleflightRefresh(async () => { a += 1; await new Promise((r) => setTimeout(r, 15)); return `a:${a}`; });",
          "const fb = sol.createSingleflightRefresh(async () => { b += 1; await new Promise((r) => setTimeout(r, 15)); return `b:${b}`; });",
          "const [ra1, ra2, rb1, rb2] = await Promise.all([fa(), fa(), fb(), fb()]);",
          "assert.equal(a, 1);",
          "assert.equal(b, 1);",
          "assert.deepStrictEqual([ra1, ra2, rb1, rb2], ['a:1', 'a:1', 'b:1', 'b:1']);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export function createSingleflightRefresh<T>(fetcher: () => Promise<T>): () => Promise<T> {",
      "  let inflight: Promise<T> | null = null;",
      "  return (): Promise<T> => {",
      "    if (inflight) return inflight;",
      "    let pending: Promise<T>;",
      "    try {",
      "      pending = Promise.resolve(fetcher()).finally(() => {",
      "        if (inflight === pending) {",
      "          inflight = null;",
      "        }",
      "      });",
      "    } catch (err: unknown) {",
      "      return Promise.reject(err);",
      "    }",
      "    inflight = pending;",
      "    return pending;",
      "  };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "最常见的手写坑是把 `inflight = rawPromise.finally(...)` 后在回调里判断 `inflight === rawPromise`（两者不是同一个 Promise 实例导致永远清不掉）。应保存 `pending` 引用再赋给 `inflight`。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "node-sliding-window-limiter",
    title: "精确滑动窗口限流器 (Sliding Window Rate Limiter)",
    category: "node_engineering",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "基于时间戳队列实现精确滑动窗口限流器，支持过期清理、多键隔离与 retryAfterMs 计算。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "开放 API 网关与登录接口必须按用户或 IP 限流防刷。如果用简单的整分钟固定计数器，攻击者在 `00:59` 和 `01:01` 跨分钟边界可瞬间打出 2 倍突发流量击穿阈值；此外，已被限流拒绝的请求绝不能再占用窗口配额，否则合法用户也会被连带锁死。",
      "",
      "### 你要做什么",
      "实现一个支持外部传入单调时间戳 `nowMs` 的精确滑动窗口限流器 `createSlidingWindowLimiter`：",
      "",
      "```ts",
      "export interface SlidingWindowOptions {",
      "  limit: number;",
      "  windowMs: number;",
      "}",
      "",
      "export interface RateLimitDecision {",
      "  allowed: boolean;",
      "  remaining: number;",
      "  retryAfterMs: number;",
      "}",
      "",
      "export interface SlidingWindowLimiter {",
      "  check(key: string, nowMs: number): RateLimitDecision;",
      "}",
      "```",
      "",
      "### 窗口语义",
      "1. 校验参数：`limit` 必须为 `>= 1` 的整数，`windowMs` 必须为 `> 0` 的有限数字；调用 `check` 时 `nowMs` 必须为有限数字，否则抛出 `Error`。",
      "2. **过期边界**：历史记录时间戳 `ts` 若满足 `nowMs - ts >= windowMs`（即刚好达到或超过整窗间隔），视为**已过期**并从窗口中清理。",
      "3. 清理过期记录后，若当前窗口内请求数 `< limit`：",
      "   - 记入本次 `nowMs`，返回 `{ allowed: true, remaining: limit - activeCountAfterInsert, retryAfterMs: 0 }`。",
      "4. 若当前窗口内请求数已达 `limit`：",
      "   - **不记入**本次请求，返回 `{ allowed: false, remaining: 0, retryAfterMs: oldestTs + windowMs - nowMs }`（即距离最早那条记录跨过过期边界还需等待的毫秒数）。",
      "5. 不同 `key` 之间互不干扰，且须安全支持 `\"constructor\"` 等特殊字符串键名。"
    ].join("\n"),
    hints: [
      "使用 `Map<string, number[]>` 存储每个 `key` 的活跃时间戳队列，天然隔离 `\"constructor\"` / `\"__proto__\"` 等键名。",
      "先剔除 `ts <= nowMs - windowMs` 的记录；在 `noUncheckedIndexedAccess` 下访问队头 `active[0]` 需判空。"
    ],
    tags: ["nodejs", "rate-limiter", "sliding-window", "map"],
    starterCode: [
      "export interface SlidingWindowOptions {",
      "  limit: number;",
      "  windowMs: number;",
      "}",
      "",
      "export interface RateLimitDecision {",
      "  allowed: boolean;",
      "  remaining: number;",
      "  retryAfterMs: number;",
      "}",
      "",
      "export interface SlidingWindowLimiter {",
      "  check(key: string, nowMs: number): RateLimitDecision;",
      "}",
      "",
      "/** 创建精确滑动窗口限流器实例。 */",
      "export function createSlidingWindowLimiter(opts: SlidingWindowOptions): SlidingWindowLimiter {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "createSlidingWindowLimiter",
    forbidAny: true,
    testCases: [
      {
        id: "allow-and-deny-retry-after",
        name: "窗口内放行递减 remaining，超限拒绝并给出 retryAfterMs",
        evalCode: [
          "const limiter = sol.createSlidingWindowLimiter({ limit: 3, windowMs: 1000 });",
          "assert.deepStrictEqual(limiter.check('ip:1', 100), { allowed: true, remaining: 2, retryAfterMs: 0 });",
          "assert.deepStrictEqual(limiter.check('ip:1', 200), { allowed: true, remaining: 1, retryAfterMs: 0 });",
          "assert.deepStrictEqual(limiter.check('ip:1', 300), { allowed: true, remaining: 0, retryAfterMs: 0 });",
          "assert.deepStrictEqual(limiter.check('ip:1', 400), { allowed: false, remaining: 0, retryAfterMs: 700 });"
        ].join("\n")
      },
      {
        id: "exact-boundary-eviction",
        name: "边界 nowMs - ts === windowMs 准确过期淘汰",
        evalCode: [
          "const limiter = sol.createSlidingWindowLimiter({ limit: 2, windowMs: 1000 });",
          "assert.equal(limiter.check('k', 100).allowed, true);",
          "assert.equal(limiter.check('k', 500).allowed, true);",
          "assert.deepStrictEqual(limiter.check('k', 1099), { allowed: false, remaining: 0, retryAfterMs: 1 });",
          "assert.deepStrictEqual(limiter.check('k', 1100), { allowed: true, remaining: 0, retryAfterMs: 0 });"
        ].join("\n")
      },
      {
        id: "key-isolation-and-constructor-key",
        name: "多键隔离与 constructor 键名安全",
        evalCode: [
          "const limiter = sol.createSlidingWindowLimiter({ limit: 1, windowMs: 500 });",
          "assert.equal(limiter.check('user:a', 10).allowed, true);",
          "assert.equal(limiter.check('user:a', 20).allowed, false);",
          "assert.deepStrictEqual(limiter.check('user:b', 20), { allowed: true, remaining: 0, retryAfterMs: 0 });",
          "assert.deepStrictEqual(limiter.check('constructor', 20), { allowed: true, remaining: 0, retryAfterMs: 0 });"
        ].join("\n")
      },
      {
        id: "full-window-reset",
        name: "长时间空闲后全窗口过期恢复满额配额",
        hidden: true,
        evalCode: [
          "const limiter = sol.createSlidingWindowLimiter({ limit: 3, windowMs: 1000 });",
          "limiter.check('u', 0);",
          "limiter.check('u', 10);",
          "limiter.check('u', 20);",
          "assert.equal(limiter.check('u', 50).allowed, false);",
          "assert.deepStrictEqual(limiter.check('u', 5000), { allowed: true, remaining: 2, retryAfterMs: 0 });"
        ].join("\n")
      },
      {
        id: "invalid-options-throw",
        name: "非法 limit / windowMs / nowMs 抛出 Error",
        hidden: true,
        evalCode: [
          "assert.throws(() => sol.createSlidingWindowLimiter({ limit: 0, windowMs: 1000 }), Error);",
          "assert.throws(() => sol.createSlidingWindowLimiter({ limit: 1.5, windowMs: 1000 }), Error);",
          "assert.throws(() => sol.createSlidingWindowLimiter({ limit: 2, windowMs: 0 }), Error);",
          "const okLimiter = sol.createSlidingWindowLimiter({ limit: 2, windowMs: 1000 });",
          "assert.throws(() => okLimiter.check('k', Number.NaN), Error);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export interface SlidingWindowOptions { limit: number; windowMs: number; }",
      "export interface RateLimitDecision { allowed: boolean; remaining: number; retryAfterMs: number; }",
      "export interface SlidingWindowLimiter { check(key: string, nowMs: number): RateLimitDecision; }",
      "",
      "export function createSlidingWindowLimiter(opts: SlidingWindowOptions): SlidingWindowLimiter {",
      '  if (!Number.isInteger(opts.limit) || opts.limit < 1) throw new Error("limit must be an integer >= 1.");',
      '  if (!Number.isFinite(opts.windowMs) || opts.windowMs <= 0) throw new Error("windowMs must be > 0.");',
      "  const { limit, windowMs } = opts;",
      "  const buckets = new Map<string, number[]>();",
      "  return {",
      "    check(key: string, nowMs: number): RateLimitDecision {",
      '      if (!Number.isFinite(nowMs)) throw new Error("nowMs must be a finite timestamp.");',
      "      const cutoff = nowMs - windowMs;",
      "      const active = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);",
      "      if (active.length < limit) {",
      "        active.push(nowMs);",
      "        buckets.set(key, active);",
      "        return { allowed: true, remaining: limit - active.length, retryAfterMs: 0 };",
      "      }",
      "      buckets.set(key, active);",
      "      const oldest = active[0];",
      "      const retryAfterMs = oldest === undefined ? 0 : Math.max(0, oldest + windowMs - nowMs);",
      "      return { allowed: false, remaining: 0, retryAfterMs };",
      "    }",
      "  };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "滑动窗口（对照固定窗口和 Redis `ZSET` 方案）的难点在于严格定义半开区间 `ts > nowMs - windowMs`：这样恰好经过 `windowMs` 时旧请求即刻释放，且被拒绝的请求绝不能写入桶中占用未来配额。",
    createdAt: "",
    updatedAt: ""
  }
];
