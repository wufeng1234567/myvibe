/**
 * 「古法编程」内置题库 —— TypeScript 类型古法 Part 1 (`ts_basics`, 2 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_TS_BASICS_PART1_PROBLEMS: PracticeProblem[] = [
  {
    id: "ts-type-narrowing",
    title: "运行时配置收窄解析 (unknown + Type Guard)",
    category: "ts_basics",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "使用自定义类型守卫与 unknown 收窄解析运行时配置，禁止使用 any。",
    promptMarkdown: [
      "### 题目描述",
      "外部传入的 JSON / 环境变量在运行时没有任何类型保障。请实现 `parseRuntimeConfig(input: unknown): RuntimeConfig`，不使用 `any`（`forbidAny: true`），通过自定义类型守卫（如 `isRecord`）逐步收窄并校验配置：",
      "",
      "```ts",
      "export interface RuntimeConfig {",
      "  port: number;",
      "  timeoutMs: number;",
      '  env: "dev" | "test" | "prod";',
      "  debug: boolean;",
      "}",
      "```",
      "",
      "### 校验与默认值规则",
      "1. `input` 必须是非 `null` 的普通对象（排除数组、原始值与 `null`），否则抛出 `Error`。",
      "2. `port`（必填）：必须为 `[1, 65535]` 区间内的整数，否则抛出 `Error`。",
      "3. `timeoutMs`（可选，缺省或 `undefined` 时默认 `5000`）：若提供，必须为 `[100, 60000]` 内的有限数字（`Number.isFinite`），否则抛出 `Error`。",
      '4. `env`（可选，缺省或 `undefined` 时默认 `"dev"`）：若提供，仅允许 `"dev" | "test" | "prod"`，否则抛出 `Error`。',
      "5. `debug`（可选，缺省或 `undefined` 时默认 `false`）：若提供，必须为 `boolean`，否则抛出 `Error`。"
    ].join("\n"),
    hints: [
      "先编写 `function isRecord(v: unknown): v is Record<string, unknown>`，注意同时排除 `null` 与 `Array.isArray(v)`。",
      "使用 `Object.hasOwn(input, key)` 读取自有属性，避免误读原型链上的属性。",
      "用联合字面量守卫 `value === \"dev\" || value === \"test\" || value === \"prod\"` 收窄 `env`，全程无需 `as` 强转。"
    ],
    tags: ["typescript", "type-guard", "unknown", "narrowing"],
    starterCode: [
      "export interface RuntimeConfig {",
      "  port: number;",
      "  timeoutMs: number;",
      '  env: "dev" | "test" | "prod";',
      "  debug: boolean;",
      "}",
      "",
      "/** 校验并收窄未知运行时配置对象，填充默认值并在字段非法时抛出 Error。 */",
      "export function parseRuntimeConfig(input: unknown): RuntimeConfig {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "parseRuntimeConfig",
    forbidAny: true,
    testCases: [
      {
        id: "full-valid",
        name: "完整合法配置透传",
        args: [{ port: 3000, timeoutMs: 2500, env: "prod", debug: true }],
        expected: { port: 3000, timeoutMs: 2500, env: "prod", debug: true }
      },
      {
        id: "defaults-applied",
        name: "仅传 port 时填充默认值",
        args: [{ port: 8080 }],
        expected: { port: 8080, timeoutMs: 5000, env: "dev", debug: false }
      },
      {
        id: "non-object-throws",
        name: "非普通对象输入抛出 Error",
        evalCode: [
          "for (const bad of [null, undefined, 3000, '3000', [3000], true]) {",
          "  assert.throws(() => sol.parseRuntimeConfig(bad), Error);",
          "}"
        ].join("\n")
      },
      {
        id: "boundary-valid",
        name: "端口与超时边界值合法通过",
        hidden: true,
        args: [{ port: 65535, timeoutMs: 100, env: "test", debug: undefined }],
        expected: { port: 65535, timeoutMs: 100, env: "test", debug: false }
      },
      {
        id: "invalid-fields-throw",
        name: "非法字段取值抛出 Error",
        hidden: true,
        evalCode: [
          "const badConfigs = [",
          "  {}, { port: 0 }, { port: 65536 }, { port: 3000.5 }, { port: '3000' },",
          "  { port: 3000, timeoutMs: 99 }, { port: 3000, timeoutMs: Number.NaN },",
          "  { port: 3000, env: 'staging' }, { port: 3000, debug: 'true' }",
          "];",
          "for (const cfg of badConfigs) {",
          "  assert.throws(() => sol.parseRuntimeConfig(cfg), Error);",
          "}"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export interface RuntimeConfig {",
      "  port: number;",
      "  timeoutMs: number;",
      '  env: "dev" | "test" | "prod";',
      "  debug: boolean;",
      "}",
      "",
      "function isRecord(value: unknown): value is Record<string, unknown> {",
      '  return typeof value === "object" && value !== null && !Array.isArray(value);',
      "}",
      "",
      'function isRuntimeEnv(value: unknown): value is RuntimeConfig["env"] {',
      '  return value === "dev" || value === "test" || value === "prod";',
      "}",
      "",
      "function readOwn(obj: Record<string, unknown>, key: string): unknown {",
      "  return Object.hasOwn(obj, key) ? obj[key] : undefined;",
      "}",
      "",
      "export function parseRuntimeConfig(input: unknown): RuntimeConfig {",
      "  if (!isRecord(input)) {",
      '    throw new Error("Config input must be a plain object.");',
      "  }",
      '  const rawPort = readOwn(input, "port");',
      '  if (typeof rawPort !== "number" || !Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {',
      '    throw new Error("Invalid port: expected integer in [1, 65535].");',
      "  }",
      '  const rawTimeout = readOwn(input, "timeoutMs");',
      "  let timeoutMs = 5000;",
      "  if (rawTimeout !== undefined) {",
      '    if (typeof rawTimeout !== "number" || !Number.isFinite(rawTimeout) || rawTimeout < 100 || rawTimeout > 60_000) {',
      '      throw new Error("Invalid timeoutMs: expected finite number in [100, 60000].");',
      "    }",
      "    timeoutMs = rawTimeout;",
      "  }",
      '  const rawEnv = readOwn(input, "env");',
      '  let env: RuntimeConfig["env"] = "dev";',
      "  if (rawEnv !== undefined) {",
      "    if (!isRuntimeEnv(rawEnv)) {",
      '      throw new Error("Invalid env: expected dev | test | prod.");',
      "    }",
      "    env = rawEnv;",
      "  }",
      '  const rawDebug = readOwn(input, "debug");',
      "  let debug = false;",
      "  if (rawDebug !== undefined) {",
      '    if (typeof rawDebug !== "boolean") {',
      '      throw new Error("Invalid debug: expected boolean.");',
      "    }",
      "    debug = rawDebug;",
      "  }",
      "  return { port: rawPort, timeoutMs, env, debug };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "核心在于把 `unknown` 视为零信任输入：先通过 `isRecord` 排除 `null`/数组，再用 `Object.hasOwn` 安全取键并逐项收窄原始类型与边界值，全程不借助 `any` 或类型断言。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "ts-discriminated-result",
    title: "判别联合汇总与 never 穷尽检查",
    category: "ts_basics",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "利用 Discriminated Union 与 assertNever 穷尽统计成功汇总与失败原因分布。",
    promptMarkdown: [
      "### 题目描述",
      "批量任务执行后返回判别联合数组。请实现 `summarizeOutcomes(items)`，在严格模式（`strict: true`, `noUncheckedIndexedAccess: true`）下完成汇总：",
      "- 统计成功条数 `okCount` 与成功项 `data` 之和 `totalSum`",
      "- 按输入原顺序收集所有失败项 `id` 至 `failedIds`",
      "- 统计三种失败原因次数 `byReason: { timeout: number; forbidden: number; invalid: number }`",
      "- 要求使用 `assertNever(x: never): never` 对失败分支做编译期穷尽检查，且不得修改原数组。"
    ].join("\n"),
    hints: [
      "判断 `if (item.ok)` 后，TypeScript 会自动将分支内收窄为 `{ ok: true; data: number }`。",
      "在 `else` 分支中使用 `switch (item.reason)` 并在 `default` 调用 `assertNever(item.reason)`，若漏掉任意 reason 编译即报错。"
    ],
    tags: ["typescript", "discriminated-union", "never", "exhaustiveness"],
    starterCode: [
      "export interface OutcomeSummary {",
      "  okCount: number;",
      "  totalSum: number;",
      "  failedIds: string[];",
      "  byReason: {",
      "    timeout: number;",
      "    forbidden: number;",
      "    invalid: number;",
      "  };",
      "}",
      "",
      "/** 汇总判别联合任务结果列表，返回成功统计、失败 ID 列表及失败原因计数。 */",
      "export function summarizeOutcomes(",
      '  items: Array<{ id: string } & ({ ok: true; data: number } | { ok: false; reason: "timeout" | "forbidden" | "invalid" })>',
      "): OutcomeSummary {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "summarizeOutcomes",
    forbidAny: true,
    testCases: [
      {
        id: "mixed-outcomes",
        name: "混合成功与三类失败原因",
        args: [[
          { id: "a", ok: true, data: 10 },
          { id: "b", ok: false, reason: "timeout" },
          { id: "c", ok: true, data: 25 },
          { id: "d", ok: false, reason: "forbidden" },
          { id: "e", ok: false, reason: "invalid" }
        ]],
        expected: {
          okCount: 2,
          totalSum: 35,
          failedIds: ["b", "d", "e"],
          byReason: { timeout: 1, forbidden: 1, invalid: 1 }
        }
      },
      {
        id: "empty-list",
        name: "空数组返回零值结构",
        args: [[]],
        expected: {
          okCount: 0,
          totalSum: 0,
          failedIds: [],
          byReason: { timeout: 0, forbidden: 0, invalid: 0 }
        }
      },
      {
        id: "immutable-frozen-input",
        name: "不修改冻结输入数组与元素",
        evalCode: [
          "const items = Object.freeze([",
          "  Object.freeze({ id: 'f1', ok: true, data: 4 }),",
          "  Object.freeze({ id: 'f2', ok: false, reason: 'forbidden' }),",
          "  Object.freeze({ id: 'f3', ok: true, data: 6 })",
          "]);",
          "const summary = sol.summarizeOutcomes(items);",
          "assert.deepStrictEqual(summary, {",
          "  okCount: 2,",
          "  totalSum: 10,",
          "  failedIds: ['f2'],",
          "  byReason: { timeout: 0, forbidden: 1, invalid: 0 }",
          "});",
          "assert.equal(items.length, 3);"
        ].join("\n")
      },
      {
        id: "all-success-signed",
        name: "全成功含负数与小数",
        hidden: true,
        args: [[
          { id: "n1", ok: true, data: -5 },
          { id: "n2", ok: true, data: 12.5 },
          { id: "n3", ok: true, data: 2.5 }
        ]],
        expected: {
          okCount: 3,
          totalSum: 10,
          failedIds: [],
          byReason: { timeout: 0, forbidden: 0, invalid: 0 }
        }
      },
      {
        id: "all-failed-order",
        name: "全失败保序与重复原因累加",
        hidden: true,
        args: [[
          { id: "x3", ok: false, reason: "invalid" },
          { id: "x1", ok: false, reason: "timeout" },
          { id: "x2", ok: false, reason: "timeout" }
        ]],
        expected: {
          okCount: 0,
          totalSum: 0,
          failedIds: ["x3", "x1", "x2"],
          byReason: { timeout: 2, forbidden: 0, invalid: 1 }
        }
      }
    ],
    referenceSolution: [
      "export interface OutcomeSummary {",
      "  okCount: number;",
      "  totalSum: number;",
      "  failedIds: string[];",
      "  byReason: {",
      "    timeout: number;",
      "    forbidden: number;",
      "    invalid: number;",
      "  };",
      "}",
      "",
      "function assertNever(value: never): never {",
      "  throw new Error(`Unhandled outcome reason: ${String(value)}`);",
      "}",
      "",
      "export function summarizeOutcomes(",
      '  items: Array<{ id: string } & ({ ok: true; data: number } | { ok: false; reason: "timeout" | "forbidden" | "invalid" })>',
      "): OutcomeSummary {",
      "  let okCount = 0;",
      "  let totalSum = 0;",
      "  const failedIds: string[] = [];",
      "  const byReason = { timeout: 0, forbidden: 0, invalid: 0 };",
      "",
      "  for (const item of items) {",
      "    if (item.ok) {",
      "      okCount += 1;",
      "      totalSum += item.data;",
      "      continue;",
      "    }",
      "    failedIds.push(item.id);",
      "    switch (item.reason) {",
      '      case "timeout":',
      "        byReason.timeout += 1;",
      "        break;",
      '      case "forbidden":',
      "        byReason.forbidden += 1;",
      "        break;",
      '      case "invalid":',
      "        byReason.invalid += 1;",
      "        break;",
      "      default:",
      "        assertNever(item.reason);",
      "    }",
      "  }",
      "  return { okCount, totalSum, failedIds, byReason };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "判别字段 `ok` 与 `reason` 配合 `switch` + `assertNever` 能在后续新增枚举值时第一时间触发编译报错，杜绝静默漏分支。",
    createdAt: "",
    updatedAt: ""
  }
];
