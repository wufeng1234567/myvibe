/**
 * 「古法编程」内置题库 —— TypeScript 零门槛入门热身 (`ts_basics`, 3 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_TS_BASICS_STARTER_PROBLEMS: PracticeProblem[] = [
  {
    id: "ts-price-format",
    title: "商品价格格式化 (基础类型与可选参数)",
    category: "ts_basics",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "掌握 number / string / 可选对象参数与默认值，格式化展示商品折扣价格。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "电商商品卡片要把后台传来的原价、可选折扣（例如 8 折 `0.8`）和币种格式化成展示文本。若直接拼接或不做边界校验，负数价格或异常折扣会导致页面展示错乱甚至算成倒贴钱，因此入口处必须用可选参数与简单防错守住口径。",
      "",
      "### 你要做什么",
      "实现 `formatPrice(price, options?)`：按可选折扣计算折后价，保留两位小数并加上货币符号前缀：",
      "",
      "```ts",
      'export type CurrencyCode = "CNY" | "USD";',
      "",
      "export interface PriceFormatOptions {",
      "  discount?: number;",
      "  currency?: CurrencyCode;",
      "}",
      "",
      "export function formatPrice(price: number, options?: PriceFormatOptions): string",
      "```",
      "",
      "### 规则",
      "1. `price` 必须是有限数字且 `>= 0`，否则抛出 `Error`。",
      "2. `options?.discount` 未传或为 `undefined` 时默认 `1`（不打折）；若传入，必须是有限数字且满足 `0 < discount <= 1`，否则抛出 `Error`。",
      '3. `options?.currency` 未传或为 `undefined` 时默认 `"CNY"`（符号 `"¥"`），`"USD"` 对应 `"$"`；若运行期传入其他值，抛出 `Error`。',
      '4. 返回 `符号 + (price * discount).toFixed(2)`，例如 `"¥79.20"`、`"\\$19.90"`。'
    ].join("\n"),
    hints: [
      "用 `options?.discount ?? 1` 和 `options?.currency ?? \"CNY\"` 即可优雅取到默认值（对照 Java 的重载默认参数）。",
      "注意判断 `Number.isFinite(price)`，避免 `NaN` 或 `Infinity` 混过数字大小比较。"
    ],
    tags: ["typescript", "primitives", "optional-params", "入门"],
    starterCode: [
      'export type CurrencyCode = "CNY" | "USD";',
      "",
      "export interface PriceFormatOptions {",
      "  discount?: number;",
      "  currency?: CurrencyCode;",
      "}",
      "",
      "/** 计算可选折扣并格式化为带货币符号的两位小数价格文本。 */",
      "export function formatPrice(price: number, options?: PriceFormatOptions): string {",
      "  // 提示：先校验 price 与 options?.discount，再按 currency 选择 ¥ 或 $ 前缀",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "formatPrice",
    forbidAny: true,
    testCases: [
      {
        id: "default-cny",
        name: "仅传原价默认人民币不打折",
        args: [100],
        expected: "¥100.00"
      },
      {
        id: "discount-and-usd",
        name: "应用折扣与美元币种前缀",
        evalCode: [
          "assert.equal(sol.formatPrice(99, { discount: 0.8, currency: 'CNY' }), '¥79.20');",
          "assert.equal(sol.formatPrice(19.9, { currency: 'USD' }), '$19.90');"
        ].join("\n")
      },
      {
        id: "zero-and-undefined-options",
        name: "零元价格与显式 undefined 可选字段",
        args: [80, { discount: undefined, currency: undefined }],
        expected: "¥80.00"
      },
      {
        id: "fraction-precision",
        name: "小数金额与零元格式化",
        hidden: true,
        evalCode: [
          "assert.equal(sol.formatPrice(0), '¥0.00');",
          "assert.equal(sol.formatPrice(25, { discount: 0.75, currency: 'USD' }), '$18.75');"
        ].join("\n")
      },
      {
        id: "invalid-inputs-throw",
        name: "非法价格、折扣越界或未知币种抛 Error",
        hidden: true,
        evalCode: [
          "for (const fn of [",
          "  () => sol.formatPrice(-1),",
          "  () => sol.formatPrice(Number.NaN),",
          "  () => sol.formatPrice(100, { discount: 0 }),",
          "  () => sol.formatPrice(100, { discount: 1.2 }),",
          "  () => sol.formatPrice(100, { currency: 'EUR' })",
          "]) {",
          "  assert.throws(fn, Error);",
          "}"
        ].join("\n")
      }
    ],
    referenceSolution: [
      'export type CurrencyCode = "CNY" | "USD";',
      "",
      "export interface PriceFormatOptions {",
      "  discount?: number;",
      "  currency?: CurrencyCode;",
      "}",
      "",
      "export function formatPrice(price: number, options?: PriceFormatOptions): string {",
      "  if (!Number.isFinite(price) || price < 0) {",
      '    throw new Error("Invalid price: expected non-negative finite number.");',
      "  }",
      "  const discount = options?.discount ?? 1;",
      "  if (!Number.isFinite(discount) || discount <= 0 || discount > 1) {",
      '    throw new Error("Invalid discount: expected finite number in (0, 1].");',
      "  }",
      '  const currency = options?.currency ?? "CNY";',
      '  let symbol = "";',
      '  if (currency === "CNY") {',
      '    symbol = "¥";',
      '  } else if (currency === "USD") {',
      '    symbol = "$";',
      "  } else {",
      '    throw new Error("Unsupported currency.");',
      "  }",
      "  return `${symbol}${(price * discount).toFixed(2)}`;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "在 TS 中可选字段建议用 `?.` 与空值合并 `??` 给出默认值，并显式校验数值是否有限且在合法区间内。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "ts-user-badge",
    title: "订单状态文案映射 (字面量联合与对象)",
    category: "ts_basics",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "用字符串字面量联合替代繁琐 enum，根据订单状态返回展示文案、色调与是否可取消标记。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "订单列表页需要把后端状态码翻译成中文文案、徽章颜色以及「能否取消」按钮状态。如果像传统做法把状态写死成松散 `string` 或到处 `if/else` 散落判断，以后加新状态时极易遗漏按钮权限；用字符串字面量联合 + `switch` 能在改代码的第一时间靠编译器检查有没有漏分支。",
      "",
      "### 你要做什么",
      "实现 `describeOrderStatus(status)`，返回对应的视图描述对象（每次调用返回新对象或互不串改）：",
      "",
      "```ts",
      'export type OrderStatus = "pending" | "paid" | "shipped" | "cancelled";',
      'export type BadgeTone = "warn" | "info" | "ok" | "muted";',
      "",
      "export interface OrderStatusView {",
      "  label: string;",
      "  tone: BadgeTone;",
      "  canCancel: boolean;",
      "}",
      "",
      "export function describeOrderStatus(status: OrderStatus): OrderStatusView",
      "```",
      "",
      "### 映射规则",
      '- `"pending"` -> `{ label: "待支付", tone: "warn", canCancel: true }`',
      '- `"paid"` -> `{ label: "已支付", tone: "info", canCancel: true }`',
      '- `"shipped"` -> `{ label: "已发货", tone: "ok", canCancel: false }`',
      '- `"cancelled"` -> `{ label: "已取消", tone: "muted", canCancel: false }`'
    ].join("\n"),
    hints: [
      "可用 `switch (status)` 分别返回四个对应对象字面量，TypeScript 会检查每个分支返回值是否满足 `OrderStatusView`。",
      "若用 `Record<OrderStatus, OrderStatusView>` 映射表，返回时 `{ ...entry }` 拷贝一份，避免调用方改动影响后续读取。"
    ],
    tags: ["typescript", "union-types", "interface", "入门"],
    starterCode: [
      'export type OrderStatus = "pending" | "paid" | "shipped" | "cancelled";',
      'export type BadgeTone = "warn" | "info" | "ok" | "muted";',
      "",
      "export interface OrderStatusView {",
      "  label: string;",
      "  tone: BadgeTone;",
      "  canCancel: boolean;",
      "}",
      "",
      "/** 将订单状态码映射为展示文案、徽章色调与是否允许取消标记。 */",
      "export function describeOrderStatus(status: OrderStatus): OrderStatusView {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "describeOrderStatus",
    forbidAny: true,
    testCases: [
      {
        id: "pending-view",
        name: "pending 状态文案与可取消标记",
        args: ["pending"],
        expected: { label: "待支付", tone: "warn", canCancel: true }
      },
      {
        id: "paid-view",
        name: "paid 状态文案与色调",
        args: ["paid"],
        expected: { label: "已支付", tone: "info", canCancel: true }
      },
      {
        id: "shipped-view",
        name: "shipped 状态不可取消",
        args: ["shipped"],
        expected: { label: "已发货", tone: "ok", canCancel: false }
      },
      {
        id: "cancelled-and-fresh-copy",
        name: "cancelled 状态与返回值独立互不串改",
        hidden: true,
        evalCode: [
          "const c1 = sol.describeOrderStatus('cancelled');",
          "assert.deepStrictEqual(c1, { label: '已取消', tone: 'muted', canCancel: false });",
          "c1.label = '被调用方篡改';",
          "assert.deepStrictEqual(sol.describeOrderStatus('cancelled'), { label: '已取消', tone: 'muted', canCancel: false });"
        ].join("\n")
      }
    ],
    referenceSolution: [
      'export type OrderStatus = "pending" | "paid" | "shipped" | "cancelled";',
      'export type BadgeTone = "warn" | "info" | "ok" | "muted";',
      "",
      "export interface OrderStatusView {",
      "  label: string;",
      "  tone: BadgeTone;",
      "  canCancel: boolean;",
      "}",
      "",
      "export function describeOrderStatus(status: OrderStatus): OrderStatusView {",
      "  switch (status) {",
      '    case "pending":',
      '      return { label: "待支付", tone: "warn", canCancel: true };',
      '    case "paid":',
      '      return { label: "已支付", tone: "info", canCancel: true };',
      '    case "shipped":',
      '      return { label: "已发货", tone: "ok", canCancel: false };',
      '    case "cancelled":',
      '      return { label: "已取消", tone: "muted", canCancel: false };',
      "  }",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "字符串字面量联合在 TS 中比 Java 式 `enum` 更轻量，配合 `switch` 可直接获得字段与返回类型全量校验。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "ts-readonly-filter",
    title: "在售商品筛选排序 (只读数组与不可变操作)",
    category: "ts_basics",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "理解 readonly 数组为什么不能直接调用 sort()，掌握 filter / sort / map 不可变链式处理。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "筛选状态管理（如缓存或前端 Store）里的在售商品并按价格排序展示。JavaScript 的 `Array.prototype.sort()` 会**原地修改**原数组，直接调用会把共享库存列表顺序弄乱甚至在只读冻结数据上崩溃；用 `readonly ProductItem[]` 能在编译期拦住 `.sort()` 误改，逼着我们先拷贝或先 `.filter()` 生成新数组再排序。",
      "",
      "### 你要做什么",
      "实现 `listAvailableNames(items, minStock = 1)`：",
      "1. 筛选出 `item.stock >= minStock` 的商品；",
      "2. 按 `price` **从低到高**排序（价格相同时保持原有顺序）；",
      "3. 返回商品名 `name` 组成的字符串数组；",
      "4. **不得修改**原数组 `items`。",
      "",
      "```ts",
      "export interface ProductItem {",
      "  readonly id: string;",
      "  name: string;",
      "  price: number;",
      "  stock: number;",
      "}",
      "",
      "export function listAvailableNames(items: readonly ProductItem[], minStock = 1): string[]",
      "```"
    ].join("\n"),
    hints: [
      "`items.filter((item) => item.stock >= minStock)` 会返回一个全新的普通数组，之后再链式调用 `.sort((a, b) => a.price - b.price)` 就不会改动原数组。",
      "最后用 `.map((item) => item.name)` 提取商品名即可。"
    ],
    tags: ["typescript", "readonly", "array", "immutability", "入门"],
    starterCode: [
      "export interface ProductItem {",
      "  readonly id: string;",
      "  name: string;",
      "  price: number;",
      "  stock: number;",
      "}",
      "",
      "/** 筛选库存达标的商品并按价格升序返回名称列表，不得修改原数组。 */",
      "export function listAvailableNames(items: readonly ProductItem[], minStock = 1): string[] {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "listAvailableNames",
    forbidAny: true,
    testCases: [
      {
        id: "filter-and-sort-default",
        name: "默认筛选有库存商品并按价格升序",
        args: [[
          { id: "p1", name: "机械键盘", price: 399, stock: 5 },
          { id: "p2", name: "断货鼠标", price: 99, stock: 0 },
          { id: "p3", name: "笔记本支架", price: 129, stock: 12 }
        ]],
        expected: ["笔记本支架", "机械键盘"]
      },
      {
        id: "custom-min-stock",
        name: "自定义 minStock 阈值筛选",
        args: [
          [
            { id: "p1", name: "A", price: 50, stock: 3 },
            { id: "p2", name: "B", price: 20, stock: 10 },
            { id: "p3", name: "C", price: 10, stock: 9 }
          ],
          5
        ],
        expected: ["C", "B"]
      },
      {
        id: "immutable-frozen-array",
        name: "传入冻结只读数组不得原地排序崩溃",
        evalCode: [
          "const items = Object.freeze([",
          "  Object.freeze({ id: '1', name: '贵商品', price: 200, stock: 2 }),",
          "  Object.freeze({ id: '2', name: '平价商品', price: 80, stock: 1 })",
          "]);",
          "assert.deepStrictEqual(sol.listAvailableNames(items), ['平价商品', '贵商品']);",
          "assert.equal(items[0].name, '贵商品');"
        ].join("\n")
      },
      {
        id: "empty-or-all-sold-out",
        name: "空数组与全员库存不足返回 []",
        hidden: true,
        evalCode: [
          "assert.deepStrictEqual(sol.listAvailableNames([]), []);",
          "assert.deepStrictEqual(sol.listAvailableNames([{ id: '1', name: 'X', price: 10, stock: 0 }]), []);"
        ].join("\n")
      },
      {
        id: "equal-price-stable-order",
        name: "同价格保持原相对顺序",
        hidden: true,
        args: [[
          { id: "1", name: "先上架", price: 50, stock: 2 },
          { id: "2", name: "后上架", price: 50, stock: 3 },
          { id: "3", name: "更便宜", price: 30, stock: 1 }
        ]],
        expected: ["更便宜", "先上架", "后上架"]
      }
    ],
    referenceSolution: [
      "export interface ProductItem {",
      "  readonly id: string;",
      "  name: string;",
      "  price: number;",
      "  stock: number;",
      "}",
      "",
      "export function listAvailableNames(items: readonly ProductItem[], minStock = 1): string[] {",
      "  return items",
      "    .filter((item) => item.stock >= minStock)",
      "    .sort((a, b) => a.price - b.price)",
      "    .map((item) => item.name);",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "`filter` 会生成新数组，`readonly` 约束则防止你在原数组上误用 `push`/`sort`/`splice` 污染调用方状态。",
    createdAt: "",
    updatedAt: ""
  }
];
