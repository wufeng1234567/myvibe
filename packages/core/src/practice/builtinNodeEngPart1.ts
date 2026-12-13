/**
 * 「古法编程」内置题库 —— JS/Node 工程古法 Part 1 (`node_engineering`, 3 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_NODE_ENG_PART1_PROBLEMS: PracticeProblem[] = [
  {
    id: "node-concurrency-pool",
    title: "手写异步并发限流池 (Concurrency Pool)",
    category: "node_engineering",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "不依赖 p-limit 手写泛型并发控制池，保证最大在途并发数、原下标保序与单条失败隔离。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "批量调用外部 API 或读写文件时，直接 `Promise.all(items.map(...))` 会瞬间打爆连接池或系统文件句柄；同时调用方往往依赖返回结果与入参的逐项对应，如果单条超时或报错就整批崩掉、或者完成快的结果抢先排在前面，整条下游流水线都会错位。因此需要手写并发限流池来守住并发上限、下标保序与错误隔离。",
      "",
      "### 你要做什么",
      "请实现 `runWithConcurrency`：",
      "",
      "```ts",
      "export type ConcurrencyItemResult<R> =",
      "  | { ok: true; value: R }",
      "  | { ok: false; error: string };",
      "",
      "export async function runWithConcurrency<T, R>(",
      "  items: readonly T[],",
      "  limit: number,",
      "  worker: (item: T, index: number) => Promise<R>",
      "): Promise<Array<ConcurrencyItemResult<R>>>",
      "```",
      "",
      "### 行为要求",
      "1. 当 `!Number.isFinite(limit) || limit < 1` 时抛出/拒绝 `Error`；否则并发上限取 `Math.floor(limit)`。",
      "2. 空数组 `[]` 配合法 `limit` 直接返回 `[]`，不得调用 `worker`。",
      "3. 任意时刻正在执行中的 `worker` 数量不得超过 `limit`，且能主动补位跑满窗口。",
      "4. 返回数组长度与元素下标必须与 `items` **严格一一对应**（先完成慢后完成的任务顺序不能错乱）。",
      "5. 单条任务抛出或拒绝时，不得中断其余兄弟任务；将该位置记为 `{ ok: false, error }`（`Error` 取 `err.message`，否则 `String(err)`）。"
    ].join("\n"),
    hints: [
      "利用 JS 单线程事件循环特性，用 `items.entries()` 迭代器或共享游标 `cursor` 启动最多 `Math.min(limit, items.length)` 个并发 worker 协程。",
      "每个 worker 内部 `while` 循环不断取下一个 `[index, item]`，并用 `try / catch` 捕获单个任务的异常写入 `results[index]`。"
    ],
    tags: ["nodejs", "promise", "concurrency", "async"],
    starterCode: [
      "export type ConcurrencyItemResult<R> =",
      "  | { ok: true; value: R }",
      "  | { ok: false; error: string };",
      "",
      "/** 按最大并发上限执行异步任务列表，原下标保序返回并隔离单条失败。 */",
      "export async function runWithConcurrency<T, R>(",
      "  items: readonly T[],",
      "  limit: number,",
      "  worker: (item: T, index: number) => Promise<R>",
      "): Promise<Array<ConcurrencyItemResult<R>>> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "runWithConcurrency",
    forbidAny: true,
    testCases: [
      {
        id: "peak-limit-and-order",
        name: "并发上限 <= limit 且按原下标保序",
        evalCode: [
          "let active = 0;",
          "let peak = 0;",
          "const delays = [35, 10, 30, 5, 25, 15];",
          "const out = await sol.runWithConcurrency(delays, 2, async (ms, idx) => {",
          "  active += 1;",
          "  if (active > peak) peak = active;",
          "  await new Promise((r) => setTimeout(r, ms));",
          "  active -= 1;",
          "  return `${idx}:${ms}`;",
          "});",
          "assert.equal(peak, 2);",
          "assert.deepStrictEqual(out, [",
          "  { ok: true, value: '0:35' }, { ok: true, value: '1:10' },",
          "  { ok: true, value: '2:30' }, { ok: true, value: '3:5' },",
          "  { ok: true, value: '4:25' }, { ok: true, value: '5:15' }",
          "]);"
        ].join("\n")
      },
      {
        id: "empty-items",
        name: "空数组直接返回空列表",
        evalCode: [
          "let called = 0;",
          "const out = await sol.runWithConcurrency([], 3, async () => { called += 1; return 1; });",
          "assert.deepStrictEqual(out, []);",
          "assert.equal(called, 0);"
        ].join("\n")
      },
      {
        id: "isolate-rejections",
        name: "单条失败隔离且不中断兄弟任务",
        evalCode: [
          "const out = await sol.runWithConcurrency(['a', 'b', 'c', 'd'], 2, async (item) => {",
          "  await new Promise((r) => setTimeout(r, 8));",
          "  if (item === 'b') throw new Error('boom-b');",
          "  if (item === 'c') return Promise.reject('raw-c');",
          "  return item.toUpperCase();",
          "});",
          "assert.deepStrictEqual(out, [",
          "  { ok: true, value: 'A' }, { ok: false, error: 'boom-b' },",
          "  { ok: false, error: 'raw-c' }, { ok: true, value: 'D' }",
          "]);"
        ].join("\n")
      },
      {
        id: "invalid-limit-rejects",
        name: "limit <= 0 或 NaN 拒绝并抛出 Error",
        hidden: true,
        evalCode: [
          "for (const bad of [0, -2, Number.NaN, Infinity]) {",
          "  await assert.rejects(() => sol.runWithConcurrency([1, 2], bad, async (x) => x), Error);",
          "}"
        ].join("\n")
      },
      {
        id: "limit-exceeds-length",
        name: "limit 大于任务数时正常收敛",
        hidden: true,
        evalCode: [
          "let peak = 0;",
          "let active = 0;",
          "const out = await sol.runWithConcurrency([10, 20], 10, async (x) => {",
          "  active += 1;",
          "  if (active > peak) peak = active;",
          "  await new Promise((r) => setTimeout(r, 12));",
          "  active -= 1;",
          "  return x * 2;",
          "});",
          "assert.equal(peak, 2);",
          "assert.deepStrictEqual(out, [{ ok: true, value: 20 }, { ok: true, value: 40 }]);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export type ConcurrencyItemResult<R> = { ok: true; value: R } | { ok: false; error: string };",
      "",
      "export async function runWithConcurrency<T, R>(",
      "  items: readonly T[],",
      "  limit: number,",
      "  worker: (item: T, index: number) => Promise<R>",
      "): Promise<Array<ConcurrencyItemResult<R>>> {",
      '  if (!Number.isFinite(limit) || limit < 1) throw new Error("Concurrency limit must be a finite number >= 1.");',
      "  const workerCount = Math.min(Math.floor(limit), items.length);",
      "  if (workerCount === 0) return [];",
      "  const results: Array<ConcurrencyItemResult<R> | undefined> = new Array<ConcurrencyItemResult<R> | undefined>(items.length);",
      "  const iter = items.entries();",
      "  const runLoop = async (): Promise<void> => {",
      "    while (true) {",
      "      const step = iter.next();",
      "      if (step.done) break;",
      "      const [index, item] = step.value;",
      "      try {",
      "        results[index] = { ok: true, value: await worker(item, index) };",
      "      } catch (err: unknown) {",
      "        results[index] = { ok: false, error: err instanceof Error ? err.message : String(err) };",
      "      }",
      "    }",
      "  };",
      "  await Promise.all(Array.from({ length: workerCount }, () => runLoop()));",
      "  return results.map((entry) => entry ?? { ok: false, error: \"Missing task result\" });",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "使用 `items.entries()` 配合固定数量的并发消费循环：既避免了把 `undefined` 误判为空槽，又能零锁竞争地把结果回填到原 `index` 位置。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "node-onion-compose",
    title: "Koa 风格洋葱模型中间件调度器 (compose)",
    category: "node_engineering",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "实现支持短路、异步错误冒泡与重复调用 next() 防护的 Koa 洋葱模型 compose。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "HTTP 网关或后端框架的洋葱模型中间件（类比 Java 的 Filter / Interceptor 链），用来统一拦截鉴权、记录耗时、捕获异常。如果同一个中间件误调两次 `next()`，整条请求生命周期会被反复执行并串乱响应流；如果请求状态放在外部共享变量里，并发多请求互相踩踏。因此每条请求必须各自维护独立指针状态。",
      "",
      "### 你要做什么",
      "请手写 Koa 风格的泛型中间件调度器 `compose<C>(middlewares)`：",
      "",
      "```ts",
      "export type Middleware<C> = (ctx: C, next: () => Promise<void>) => Promise<void> | void;",
      "",
      "export function compose<C>(middlewares: ReadonlyArray<Middleware<C>>): (ctx: C) => Promise<void>",
      "```",
      "",
      "### 核心约束",
      "1. 按洋葱模型顺序依次执行：`m1` 前置 -> `m2` 前置 -> ... -> `m2` 后置 -> `m1` 后置。",
      "2. 支持在任意中间件中不调用 `next()` 以实现**短路**（如鉴权失败提前返回）。",
      "3. 支持同步或异步中间件，外层可通过 `try { await next(); } catch (err) { ... }` 捕获内层抛出的同步或异步错误。",
      "4. 同一次请求执行期间，若同一个中间件调用 `next()` 超过一次，返回的 Promise 必须以 `Error` 拒绝（如 `next() called multiple times`）。",
      "5. 组合后的函数可被多次复用执行，单次执行的指针状态不得污染后续调用。"
    ].join("\n"),
    hints: [
      "在返回的 `(ctx) => Promise<void>` 函数内部维护局部变量 `let lastIndex = -1;` 与递归 `dispatch(i)`，保证每次请求独立隔离。",
      "在 `dispatch(i)` 开头检查 `if (i <= lastIndex) return Promise.reject(new Error(\"next() called multiple times\"));`，然后更新 `lastIndex = i`。"
    ],
    tags: ["nodejs", "middleware", "koa", "compose"],
    starterCode: [
      "export type Middleware<C> = (ctx: C, next: () => Promise<void>) => Promise<void> | void;",
      "",
      "/** 将中间件数组组合为遵循 Koa 洋葱模型的异步执行器。 */",
      "export function compose<C>(middlewares: ReadonlyArray<Middleware<C>>): (ctx: C) => Promise<void> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "compose",
    forbidAny: true,
    testCases: [
      {
        id: "onion-trace",
        name: "三层中间件严格遵循洋葱出入栈轨迹",
        evalCode: [
          "const fn = sol.compose([",
          "  async (ctx, next) => { ctx.log.push('m1:in'); await next(); ctx.log.push('m1:out'); },",
          "  async (ctx, next) => { ctx.log.push('m2:in'); await new Promise((r) => setTimeout(r, 5)); await next(); ctx.log.push('m2:out'); },",
          "  (ctx) => { ctx.log.push('m3'); }",
          "]);",
          "const ctx = { log: [] };",
          "await fn(ctx);",
          "assert.deepStrictEqual(ctx.log, ['m1:in', 'm2:in', 'm3', 'm2:out', 'm1:out']);"
        ].join("\n")
      },
      {
        id: "short-circuit",
        name: "未调用 next() 时正确短路后续中间件",
        evalCode: [
          "const fn = sol.compose([",
          "  async (ctx, next) => {",
          "    ctx.log.push('auth-deny');",
          "    if (ctx.allow) await next();",
          "  },",
          "  async (ctx) => { ctx.log.push('handler'); }",
          "]);",
          "const ctx = { allow: false, log: [] };",
          "await fn(ctx);",
          "assert.deepStrictEqual(ctx.log, ['auth-deny']);"
        ].join("\n")
      },
      {
        id: "double-next-throws",
        name: "同一中间件重复调用 next() 拒绝报错",
        evalCode: [
          "const fn = sol.compose([",
          "  async (_ctx, next) => { await next(); await next(); },",
          "  async () => {}",
          "]);",
          "await assert.rejects(() => fn({}), Error);"
        ].join("\n")
      },
      {
        id: "error-bubble-and-catch",
        name: "内层异常冒泡并被外层 try/catch 捕获",
        hidden: true,
        evalCode: [
          "const fn = sol.compose([",
          "  async (ctx, next) => {",
          "    try { await next(); } catch (err) { ctx.caught = err.message; }",
          "  },",
          "  async () => { throw new Error('inner-fail'); }",
          "]);",
          "const ctx = { caught: '' };",
          "await fn(ctx);",
          "assert.equal(ctx.caught, 'inner-fail');"
        ].join("\n")
      },
      {
        id: "empty-and-reusable",
        name: "空队列收敛且组合函数可并发多次复用",
        hidden: true,
        evalCode: [
          "await sol.compose([])({});",
          "const fn = sol.compose([",
          "  async (ctx, next) => { ctx.trace.push('a'); await next(); ctx.trace.push('b'); },",
          "  async (ctx) => { await new Promise((r) => setTimeout(r, 8)); ctx.trace.push('end'); }",
          "]);",
          "const c1 = { trace: [] };",
          "const c2 = { trace: [] };",
          "await Promise.all([fn(c1), fn(c2)]);",
          "assert.deepStrictEqual(c1.trace, ['a', 'end', 'b']);",
          "assert.deepStrictEqual(c2.trace, ['a', 'end', 'b']);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export type Middleware<C> = (ctx: C, next: () => Promise<void>) => Promise<void> | void;",
      "",
      "export function compose<C>(middlewares: ReadonlyArray<Middleware<C>>): (ctx: C) => Promise<void> {",
      "  const stack = [...middlewares];",
      "  for (const fn of stack) {",
      '    if (typeof fn !== "function") throw new TypeError("Middleware must be composed of functions.");',
      "  }",
      "  return (ctx: C): Promise<void> => {",
      "    let lastIndex = -1;",
      "    const dispatch = (index: number): Promise<void> => {",
      '      if (index <= lastIndex) return Promise.reject(new Error("next() called multiple times"));',
      "      lastIndex = index;",
      "      const fn = stack[index];",
      "      if (!fn) return Promise.resolve();",
      "      try {",
      "        return Promise.resolve(fn(ctx, () => dispatch(index + 1)));",
      "      } catch (err: unknown) {",
      "        return Promise.reject(err);",
      "      }",
      "    };",
      "    return dispatch(0);",
      "  };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "每次请求都在闭包内部初始化独立的 `lastIndex = -1`，确保多请求并发不串状态；用 `Promise.resolve(fn(...))` 统一同步/异步返回并把同步 `throw` 转为 `Promise.reject`。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "node-retry-timeout",
    title: "可控异步重试封装 (retryAsync)",
    category: "node_engineering",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "实现带精确次数控制、条件短路（如 4xx 不重试）与延迟等待的异步重试函数。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "调用外部网络接口遇到短暂抖动（如 502 / 超时）时需要自动重试，但如果遇到 400 参数错、401/403 权限不足还傻等重试，不仅白白浪费配额、把用户请求拖死，还可能触发上游风控；并且耗尽重试后若丢失最后一次原始错误对象，排查根因会失去关键上下文（如状态码）。",
      "",
      "### 你要做什么",
      "请实现可控异步重试函数 `retryAsync`：",
      "",
      "```ts",
      "export interface RetryOptions {",
      "  retries: number;",
      "  delayMs?: number;",
      "  shouldRetry?: (err: unknown, attempt: number) => boolean;",
      "}",
      "",
      "export async function retryAsync<T>(",
      "  task: () => Promise<T>,",
      "  opts: RetryOptions",
      "): Promise<T>",
      "```",
      "",
      "### 行为规范",
      "1. `retries` 表示**首次失败后的最大额外重试次数**（总尝试次数上限为 `1 + retries`，例如 `retries: 2` 最多执行 3 次）。`delayMs` 为可选参数，**缺省或 `undefined` 时默认 `0`（不等待）**。若 `retries` 不是 `>= 0` 的整数，或 `delayMs` 为负数/`NaN`/`Infinity`，抛出/拒绝 `Error`。",
      "2. `attempt` 从 `1` 开始计数（首次执行为 `1`，第一次重试前判断传入 `attempt = 1`）。",
      "3. 当 `task()` 失败时：",
      "   - 若已耗尽所有重试次数（`attempt > retries`），立即拒绝并抛出**最后一次**原始错误。",
      "   - 若传入了 `shouldRetry` 且 `shouldRetry(err, attempt)` 返回 `false`，**立即**拒绝抛出 `err`，不再等待或重试。",
      "   - 否则若 `delayMs` 大于 `0`（未传时默认 `0`），等待 `delayMs` 毫秒后进入下一次尝试。"
    ].join("\n"),
    hints: [
      "总尝试次数为 `1 + opts.retries`，用 `for (let attempt = 1; attempt <= 1 + opts.retries; attempt += 1)` 控制最清晰。",
      "在 `catch (err: unknown)` 中先判断 `attempt > opts.retries`（已无重试机会），再判断 `opts.shouldRetry && !opts.shouldRetry(err, attempt)`。"
    ],
    tags: ["nodejs", "retry", "async", "error-handling"],
    starterCode: [
      "export interface RetryOptions {",
      "  retries: number;",
      "  delayMs?: number;",
      "  shouldRetry?: (err: unknown, attempt: number) => boolean;",
      "}",
      "",
      "/** 执行异步任务并在满足条件时按策略进行重试。 */",
      "export async function retryAsync<T>(",
      "  task: () => Promise<T>,",
      "  opts: RetryOptions",
      "): Promise<T> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "retryAsync",
    forbidAny: true,
    testCases: [
      {
        id: "succeed-on-third-attempt",
        name: "前两次失败、第三次成功返回结果",
        evalCode: [
          "let count = 0;",
          "const val = await sol.retryAsync(async () => {",
          "  count += 1;",
          "  if (count < 3) throw new Error(`transient-${count}`);",
          "  return 'ok-3';",
          "}, { retries: 2, delayMs: 5 });",
          "assert.equal(count, 3);",
          "assert.equal(val, 'ok-3');"
        ].join("\n")
      },
      {
        id: "fast-fail-4xx",
        name: "4xx 不可重试错误立即快速失败",
        evalCode: [
          "let count = 0;",
          "const err404 = Object.assign(new Error('not found'), { status: 404 });",
          "await assert.rejects(",
          "  () => sol.retryAsync(async () => { count += 1; throw err404; }, {",
          "    retries: 3,",
          "    delayMs: 30,",
          "    shouldRetry: (err) => typeof err === 'object' && err !== null && err.status >= 500",
          "  }),",
          "  (e) => e === err404",
          ");",
          "assert.equal(count, 1);"
        ].join("\n")
      },
      {
        id: "exhaust-throws-last-and-waits",
        name: "耗尽重试抛出最后一次错误并等待间隔",
        evalCode: [
          "let count = 0;",
          "const t0 = Date.now();",
          "await assert.rejects(",
          "  () => sol.retryAsync(async () => { count += 1; throw new Error(`err-${count}`); }, { retries: 2, delayMs: 20 }),",
          "  (e) => e instanceof Error && e.message === 'err-3'",
          ");",
          "assert.equal(count, 3);",
          "assert.ok(Date.now() - t0 >= 25);"
        ].join("\n")
      },
      {
        id: "zero-retries",
        name: "retries 为 0 时仅执行 1 次且不调用 shouldRetry",
        hidden: true,
        evalCode: [
          "let calls = 0;",
          "let predicateCalls = 0;",
          "await assert.rejects(",
          "  () => sol.retryAsync(async () => { calls += 1; throw new Error('once'); }, {",
          "    retries: 0,",
          "    shouldRetry: () => { predicateCalls += 1; return true; }",
          "  }),",
          "  (e) => e.message === 'once'",
          ");",
          "assert.equal(calls, 1);",
          "assert.equal(predicateCalls, 0);"
        ].join("\n")
      },
      {
        id: "attempt-numbers-and-invalid-opts",
        name: "验证 1-based attempt 序号与非法参数校验",
        hidden: true,
        evalCode: [
          "const seen = [];",
          "await assert.rejects(() => sol.retryAsync(async () => { throw new Error('fail'); }, {",
          "  retries: 2,",
          "  shouldRetry: (_e, attempt) => { seen.push(attempt); return true; }",
          "}));",
          "assert.deepStrictEqual(seen, [1, 2]);",
          "await assert.rejects(() => sol.retryAsync(async () => 1, { retries: -1 }), Error);",
          "await assert.rejects(() => sol.retryAsync(async () => 1, { retries: 1, delayMs: -5 }), Error);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export interface RetryOptions {",
      "  retries: number;",
      "  delayMs?: number;",
      "  shouldRetry?: (err: unknown, attempt: number) => boolean;",
      "}",
      "",
      "export async function retryAsync<T>(task: () => Promise<T>, opts: RetryOptions): Promise<T> {",
      '  if (!Number.isInteger(opts.retries) || opts.retries < 0) throw new Error("retries must be an integer >= 0.");',
      "  const delayMs = opts.delayMs ?? 0;",
      '  if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error("delayMs must be a finite number >= 0.");',
      "  const maxAttempts = 1 + opts.retries;",
      "  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {",
      "    try {",
      "      return await task();",
      "    } catch (err: unknown) {",
      "      if (attempt >= maxAttempts) throw err;",
      "      if (opts.shouldRetry && !opts.shouldRetry(err, attempt)) throw err;",
      "      if (delayMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, delayMs));",
      "    }",
      "  }",
      '  throw new Error("Unreachable retry state.");',
      "}",
      ""
    ].join("\n"),
    solutionNotes: "务必区分“最大额外重试次数 `retries`”与“总执行次数 `1 + retries`”；末次失败直接重抛原始 `err` 保留堆栈与业务错误码，`shouldRetry` 返回 `false` 时不要再白等 `delayMs`。",
    createdAt: "",
    updatedAt: ""
  }
];
