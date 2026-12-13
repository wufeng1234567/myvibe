/**
 * 「古法编程」内置题库 —— TypeScript 类型古法 Part 2 (`ts_basics`, 2 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_TS_BASICS_PART2_PROBLEMS: PracticeProblem[] = [
  {
    id: "ts-generic-groupby",
    title: "泛型安全分组 (防原型键冲突)",
    category: "ts_basics",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "在 noUncheckedIndexedAccess 严格约束下实现泛型分组，隔离原型链键名冲突。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "日常开发中常需要按部门、状态等键把数组分桶整理（类似 Java 的 `Collectors.groupingBy`）。由于普通 JS 对象自带原型链上的 `constructor`、`toString` 等方法，如果直接写 `if (!acc[key])` 去桶里取值，键名叫 `\"constructor\"` 时会错把原型函数当成已有数组并引发 `push is not a function` 崩溃。请实现防原型冲突的泛型分组函数 `groupByKey<T, K extends string | number>(items: readonly T[], getKey: (item: T) => K): Partial<Record<K, T[]>>`：",
      "1. 按 `getKey(item)` 将元素分组，每组内保留原数组相对顺序。",
      "2. 开启 `noUncheckedIndexedAccess: true` 时安全处理桶的读取与创建，禁止使用 `any` 或 `!` 盲猜非空。",
      "3. 禁止修改原数组 `items`。",
      "4. **关键边界**：当分组键出现 `\"constructor\"`、`\"toString\"`、`\"valueOf\"`、`\"hasOwnProperty\"`、`\"__proto__\"` 等 `Object.prototype` 同名键时，绝不能误判已有数组、污染对象原型或引发 `push is not a function`。"
    ].join("\n"),
    hints: [
      "不要直接写 `if (!acc[key])`——当 `key === \"constructor\"` 时，`acc[\"constructor\"]` 会命中 `Object.prototype.constructor`（函数）导致后续 `.push` 崩溃。",
      "推荐做法：用 `Object.hasOwn(acc, String(key))` 判断自有属性，并配合 `Object.defineProperty` 写入新桶（避免 `\"__proto__\"` 触发原型 setter）；若使用无原型对象 `Object.create(null)`，它在 TS 下返回 `any`，须显式标注 `const acc: Partial<Record<K, T[]>> = Object.create(null);` 避免触犯禁 `any` 规则。",
      "在 `noUncheckedIndexedAccess` 下，先取 `const bucket = Object.hasOwn(acc, prop) ? acc[key] : undefined;`，再判断 `if (bucket)`。"
    ],
    tags: ["typescript", "generics", "noUncheckedIndexedAccess", "prototype-safety"],
    starterCode: [
      "/** 按键提取函数对只读数组安全分组，避免原型键冲突并保持组内原有顺序。 */",
      "export function groupByKey<T, K extends string | number>(",
      "  items: readonly T[],",
      "  getKey: (item: T) => K",
      "): Partial<Record<K, T[]>> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "groupByKey",
    forbidAny: true,
    testCases: [
      {
        id: "string-keys-order",
        name: "字符串分组并保留组内顺序",
        evalCode: [
          "const list = [",
          "  { dept: 'eng', name: 'Alice' },",
          "  { dept: 'ops', name: 'Bob' },",
          "  { dept: 'eng', name: 'Carol' }",
          "];",
          "const res = sol.groupByKey(list, (x) => x.dept);",
          "assert.deepStrictEqual({ ...res }, {",
          "  eng: [{ dept: 'eng', name: 'Alice' }, { dept: 'eng', name: 'Carol' }],",
          "  ops: [{ dept: 'ops', name: 'Bob' }]",
          "});"
        ].join("\n")
      },
      {
        id: "number-and-empty",
        name: "数字键分组与空数组处理",
        evalCode: [
          "const res = sol.groupByKey([10, 21, 32, 43], (n) => n % 2);",
          "assert.deepStrictEqual({ ...res }, { 0: [10, 32], 1: [21, 43] });",
          "assert.deepStrictEqual({ ...sol.groupByKey([], (x) => String(x)) }, {});"
        ].join("\n")
      },
      {
        id: "immutable-input",
        name: "不修改只读冻结输入数组",
        evalCode: [
          "const input = Object.freeze([Object.freeze({ k: 'a', v: 1 }), Object.freeze({ k: 'a', v: 2 })]);",
          "const res = sol.groupByKey(input, (x) => x.k);",
          "assert.deepStrictEqual({ ...res }, { a: [{ k: 'a', v: 1 }, { k: 'a', v: 2 }] });",
          "assert.equal(input.length, 2);"
        ].join("\n")
      },
      {
        id: "prototype-key-constructor",
        name: "原型链同名键 constructor / toString / valueOf / __proto__",
        hidden: true,
        evalCode: [
          "const items = [",
          "  { type: 'constructor', id: 1 },",
          "  { type: 'toString', id: 2 },",
          "  { type: 'constructor', id: 3 },",
          "  { type: 'valueOf', id: 4 },",
          "  { type: 'hasOwnProperty', id: 5 },",
          "  { type: '__proto__', id: 6 },",
          "  { type: '__proto__', id: 7 }",
          "];",
          "const res = sol.groupByKey(items, (x) => x.type);",
          "assert.equal(Object.hasOwn(res, 'constructor'), true);",
          "assert.equal(Object.hasOwn(res, 'toString'), true);",
          "assert.equal(Object.hasOwn(res, '__proto__'), true);",
          "assert.deepStrictEqual(res['__proto__'], [{ type: '__proto__', id: 6 }, { type: '__proto__', id: 7 }]);",
          "assert.deepStrictEqual({ ...res }, {",
          "  constructor: [{ type: 'constructor', id: 1 }, { type: 'constructor', id: 3 }],",
          "  toString: [{ type: 'toString', id: 2 }],",
          "  valueOf: [{ type: 'valueOf', id: 4 }],",
          "  hasOwnProperty: [{ type: 'hasOwnProperty', id: 5 }],",
          "  ['__proto__']: [{ type: '__proto__', id: 6 }, { type: '__proto__', id: 7 }]",
          "});",
          "assert.strictEqual(({}).constructor, Object);",
          "assert.strictEqual(Object.getPrototypeOf({}), Object.prototype);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export function groupByKey<T, K extends string | number>(",
      "  items: readonly T[],",
      "  getKey: (item: T) => K",
      "): Partial<Record<K, T[]>> {",
      "  const grouped: Partial<Record<K, T[]>> = {};",
      "  for (const item of items) {",
      "    const key = getKey(item);",
      "    const propName = String(key);",
      "    const bucket = Object.hasOwn(grouped, propName) ? grouped[key] : undefined;",
      "    if (bucket) {",
      "      bucket.push(item);",
      "    } else {",
      "      Object.defineProperty(grouped, propName, {",
      "        value: [item],",
      "        enumerable: true,",
      "        writable: true,",
      "        configurable: true",
      "      });",
      "    }",
      "  }",
      "  return grouped;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "普通对象 `{}` 的原型链上存在 `constructor`、`toString` 等属性；若直接 `if (!grouped[key])` 会误命中原型函数。配合 `Object.hasOwn` 与 `Object.defineProperty`（或 `Object.create(null)`）即可同时防原型冲突与 `__proto__` 赋值陷阱。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "ts-utility-patch",
    title: "不可变实体受控 Patch (Utility Types)",
    category: "ts_basics",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "结合 Readonly / Partial / Pick 实现编译期与运行期双重防越权的部分更新。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "实现用户资料的「部分字段安全更新」接口：只允许更新姓名、邮箱和启用状态。TypeScript 的 `Readonly` / `Pick` 等类型检查只在编译期生效，运行后会被完全擦除——如果偷懒直接写 `{ ...current, ...patch }`，攻击者在运行期多传一个 `role: \"admin\"` 就能越权提权。因此必须在运行期手写白名单逐项校验并重组返回值：",
      "",
      "```ts",
      "export interface UserRecord {",
      "  readonly id: string;",
      '  readonly role: "admin" | "member";',
      "  name: string;",
      "  email: string;",
      "  active: boolean;",
      "}",
      "```",
      "",
      "### 要求",
      "1. `patch` 编译期类型为 `Partial<Pick<UserRecord, \"name\" | \"email\" | \"active\">>`。",
      "2. **不可变**：不得修改 `current` 或 `patch`，返回全新 `UserRecord` 对象（仅含 `id`, `role`, `name`, `email`, `active` 五个字段）。",
      "3. **运行期白名单防越权**：即使运行期通过 JS 向 `patch` 传入 `id`、`role` 或其他未知字段，也必须**忽略**并始终沿用 `current.id` 与 `current.role`，且不能把多余字段拷贝到返回值上。",
      "4. **字段校验与规范化**：`patch` 非普通对象抛 `Error`；若 `name`、`email` 或 `active` **未传或为 `undefined`**，沿用 `current` 中对应的原值；若提供 `name` 须为字符串且 `trim()` 后非空，并将 `trim()` 后的字符串写入返回对象的 `name`；若提供 `email` 须为字符串且 `trim()` 后满足 `/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/`，同样将 `trim()` 后的字符串写入返回对象的 `email`；若提供 `active` 须为 `boolean`，否则抛 `Error`。"
    ].join("\n"),
    hints: [
      "切勿直接 `{ ...current, ...patch }`——运行期多传的 `role` 或未知字段会直接覆盖并泄漏到返回值。",
      "使用显式字段白名单逐个校验并组装 `{ id: current.id, role: current.role, name, email, active }`。"
    ],
    tags: ["typescript", "utility-types", "immutability", "validation"],
    starterCode: [
      "export interface UserRecord {",
      "  readonly id: string;",
      '  readonly role: "admin" | "member";',
      "  name: string;",
      "  email: string;",
      "  active: boolean;",
      "}",
      "",
      "/** 不可变地校验并应用受控的用户更新补丁，运行期忽略只读与未知字段。 */",
      "export function applyUserPatch(",
      "  current: Readonly<UserRecord>,",
      '  patch: Partial<Pick<UserRecord, "name" | "email" | "active">>',
      "): UserRecord {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "applyUserPatch",
    forbidAny: true,
    testCases: [
      {
        id: "partial-update",
        name: "部分字段更新并裁剪空白",
        args: [
          { id: "u_1", role: "member", name: "Alice", email: "alice@example.com", active: true },
          { name: "  Alice Wang  ", active: false }
        ],
        expected: {
          id: "u_1",
          role: "member",
          name: "Alice Wang",
          email: "alice@example.com",
          active: false
        }
      },
      {
        id: "empty-patch-clone",
        name: "空补丁返回等效新对象",
        evalCode: [
          "const cur = Object.freeze({ id: 'u_2', role: 'admin', name: 'Root', email: 'root@x.dev', active: true });",
          "const next = sol.applyUserPatch(cur, {});",
          "assert.notStrictEqual(next, cur);",
          "assert.deepStrictEqual(next, cur);"
        ].join("\n")
      },
      {
        id: "ignore-runtime-readonly-extras",
        name: "运行期拦截 id / role 覆盖与未知字段透传",
        evalCode: [
          "const cur = Object.freeze({ id: 'u_3', role: 'member', name: 'Bob', email: 'bob@x.dev', active: true });",
          "const malicious = { id: 'hacked', role: 'admin', extraProp: 999, name: 'Bobby' };",
          "const next = sol.applyUserPatch(cur, malicious);",
          "assert.deepStrictEqual(next, { id: 'u_3', role: 'member', name: 'Bobby', email: 'bob@x.dev', active: true });",
          "assert.equal('extraProp' in next, false);"
        ].join("\n")
      },
      {
        id: "invalid-values-throw",
        name: "非法姓名/邮箱/状态或非对象补丁抛出 Error",
        hidden: true,
        evalCode: [
          "const cur = { id: 'u_4', role: 'member', name: 'Eve', email: 'eve@x.dev', active: true };",
          "for (const bad of [null, [], { name: '   ' }, { name: 123 }, { email: 'bad-mail' }, { active: 'true' }]) {",
          "  assert.throws(() => sol.applyUserPatch(cur, bad), Error);",
          "}"
        ].join("\n")
      },
      {
        id: "full-allowed-patch",
        name: "全量允许字段更新并校验邮箱",
        hidden: true,
        args: [
          { id: "u_5", role: "admin", name: "Old", email: "old@a.cn", active: false },
          { name: "Carol", email: "  carol@domain.io ", active: true }
        ],
        expected: {
          id: "u_5",
          role: "admin",
          name: "Carol",
          email: "carol@domain.io",
          active: true
        }
      }
    ],
    referenceSolution: [
      "export interface UserRecord {",
      "  readonly id: string;",
      '  readonly role: "admin" | "member";',
      "  name: string;",
      "  email: string;",
      "  active: boolean;",
      "}",
      "",
      "const EMAIL_RE = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;",
      "",
      "function isPlainObject(v: unknown): v is Record<string, unknown> {",
      '  return typeof v === "object" && v !== null && !Array.isArray(v);',
      "}",
      "",
      "export function applyUserPatch(",
      "  current: Readonly<UserRecord>,",
      '  patch: Partial<Pick<UserRecord, "name" | "email" | "active">>',
      "): UserRecord {",
      "  if (!isPlainObject(patch)) {",
      '    throw new Error("Patch must be a plain object.");',
      "  }",
      "  let nextName = current.name;",
      '  if (Object.hasOwn(patch, "name") && patch.name !== undefined) {',
      '    if (typeof patch.name !== "string" || patch.name.trim().length === 0) {',
      '      throw new Error("Invalid name: expected non-empty string.");',
      "    }",
      "    nextName = patch.name.trim();",
      "  }",
      "  let nextEmail = current.email;",
      '  if (Object.hasOwn(patch, "email") && patch.email !== undefined) {',
      '    const rawEmail: unknown = patch.email;',
      '    if (typeof rawEmail !== "string" || !EMAIL_RE.test(rawEmail.trim())) {',
      '      throw new Error("Invalid email format.");',
      "    }",
      "    nextEmail = rawEmail.trim();",
      "  }",
      "  let nextActive = current.active;",
      '  if (Object.hasOwn(patch, "active") && patch.active !== undefined) {',
      '    const rawActive: unknown = patch.active;',
      '    if (typeof rawActive !== "boolean") {',
      '      throw new Error("Invalid active: expected boolean.");',
      "    }",
      "    nextActive = rawActive;",
      "  }",
      "  return {",
      "    id: current.id,",
      "    role: current.role,",
      "    name: nextName,",
      "    email: nextEmail,",
      "    active: nextActive",
      "  };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "TS 的 `Readonly` 与 `Pick` 仅在编译期生效；运行期绝不能使用对象展开 `{ ...current, ...patch }`，必须手写白名单字段拼装与运行期类型校验，彻底杜绝提权覆盖与脏字段污染。",
    createdAt: "",
    updatedAt: ""
  }
];
