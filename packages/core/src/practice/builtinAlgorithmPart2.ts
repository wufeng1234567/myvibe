/**
 * 「古法编程」内置题库 —— 算法机试保底 Part 2 (`algorithm`, 3 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_ALGORITHM_PART2_PROBLEMS: PracticeProblem[] = [
  {
    id: "algo-merge-intervals",
    title: "合并重叠区间 (排序 + 区间扫描)",
    category: "algorithm",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "对无序闭区间数组按起点排序并合并所有重叠或首尾相接区间，禁止修改入参。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "会议室日程排期、数据库分片范围统计或前端高亮选区去重时，多个时间段往往乱序且存在交叠。按起点排序后再合并重叠区间能把碎片并成最简区间；由于上游数据常作为共享只读状态传入（甚至已 `Object.freeze`），原地排序或直接修改元素会污染共享状态或直接报错。",
      "",
      "### 你要做什么",
      "给定只读区间数组 `intervals`（每个元素为闭区间 `[start, end]`，`start <= end`），合并所有重叠或端点相接的区间（如 `[1, 4]` 与 `[4, 5]` 应合并为 `[1, 5]`），按区间起点升序返回新数组。",
      "",
      "```ts",
      "export function mergeIntervals(",
      "  intervals: ReadonlyArray<readonly [number, number]>",
      "): Array<[number, number]>",
      "```",
      "",
      "### 要求",
      "- 输入可能**未排序**，也可能包含嵌套区间或空数组 `[]`。",
      "- **不可变**：严禁原地排序或修改入参 `intervals` 及其内部元组。"
    ].join("\n"),
    hints: [
      "先通过 `intervals.map(([s, e]) => [s, e])` 创建浅拷贝新元组再按 `a[0] - b[0] || a[1] - b[1]` 排序，避免修改原数组。",
      "遍历排序后区间：若 `cur[0] <= last[1]`，更新 `last[1] = Math.max(last[1], cur[1])`；否则追加新区间。"
    ],
    tags: ["algorithm", "sorting", "intervals"],
    starterCode: [
      "/** 合并所有重叠或首尾相连的闭区间，不得修改输入数组。 */",
      "export function mergeIntervals(",
      "  intervals: ReadonlyArray<readonly [number, number]>",
      "): Array<[number, number]> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "mergeIntervals",
    forbidAny: true,
    testCases: [
      {
        id: "standard-overlap",
        name: "常规部分重叠区间",
        args: [[[1, 3], [2, 6], [8, 10], [15, 18]]],
        expected: [[1, 6], [8, 10], [15, 18]]
      },
      {
        id: "touching-endpoints",
        name: "端点恰好相接合并",
        args: [[[1, 4], [4, 5]]],
        expected: [[1, 5]]
      },
      {
        id: "unsorted-and-non-mutating",
        name: "无序嵌套/扩展区间且不修改冻结入参",
        evalCode: [
          "const input = Object.freeze([[6, 8], [1, 9], [2, 4], [4, 7]].map((p) => Object.freeze(p)));",
          "const merged = sol.mergeIntervals(input);",
          "assert.deepStrictEqual(merged, [[1, 9]]);",
          "assert.deepStrictEqual(input, [[6, 8], [1, 9], [2, 4], [4, 7]]);",
          "const extending = Object.freeze([[4, 6], [1, 5]].map((p) => Object.freeze(p)));",
          "assert.deepStrictEqual(sol.mergeIntervals(extending), [[1, 6]]);",
          "assert.deepStrictEqual(extending, [[4, 6], [1, 5]]);"
        ].join("\n")
      },
      {
        id: "empty-and-single",
        name: "空数组与单点区间",
        hidden: true,
        evalCode: [
          "assert.deepStrictEqual(sol.mergeIntervals([]), []);",
          "assert.deepStrictEqual(sol.mergeIntervals([[5, 5]]), [[5, 5]]);"
        ].join("\n")
      },
      {
        id: "negative-chain-merge",
        name: "负数与多段连续连锁合并",
        hidden: true,
        args: [[[-10, -3], [-5, 0], [2, 3], [0, 2]]],
        expected: [[-10, 3]]
      }
    ],
    referenceSolution: [
      "export function mergeIntervals(",
      "  intervals: ReadonlyArray<readonly [number, number]>",
      "): Array<[number, number]> {",
      "  if (intervals.length === 0) return [];",
      "  const sorted: Array<[number, number]> = intervals",
      "    .map(([start, end]): [number, number] => [start, end])",
      "    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);",
      "  const first = sorted[0];",
      "  if (!first) return [];",
      "  const merged: Array<[number, number]> = [first];",
      "  for (let i = 1; i < sorted.length; i += 1) {",
      "    const cur = sorted[i];",
      "    const last = merged[merged.length - 1];",
      "    if (!cur || !last) continue;",
      "    if (cur[0] <= last[1]) {",
      "      if (cur[1] > last[1]) {",
      "        last[1] = cur[1];",
      "      }",
      "    } else {",
      "      merged.push(cur);",
      "    }",
      "  }",
      "  return merged;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "在 TS 工程中传入 `ReadonlyArray<readonly [number, number]>` 后，必须深一层克隆元组再排序与修改右端点，防止意外改脏调用方冻结数据。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "algo-lru-cache",
    title: "手写 LRU 缓存 (Map 保序淘汰)",
    category: "algorithm",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "利用 JS Map 插入保序特性实现 O(1) get/put/size 的 LRU 缓存淘汰器。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "本地文件元数据缓存或接口热点结果缓存都有内存上限，如果直接用普通对象或 `Map` 无限制写入，进程早晚内存溢出；使用最近最少使用（LRU）策略能把刚读/写过的热点数据续命到队尾、优先淘汰长期没人碰的冷数据，在有限内存下保持最高命中率。",
      "",
      "### 你要做什么",
      "请实现 LRU 缓存工厂函数 `createLRUCache<K, V>(capacity: number)`：",
      "",
      "```ts",
      "export interface LRUCache<K, V> {",
      "  get(key: K): V | undefined;",
      "  put(key: K, value: V): void;",
      "  size(): number;",
      "}",
      "```",
      "",
      "### 行为规范",
      "1. `capacity` 必须为 `>= 1` 的整数，否则抛出 `Error`。",
      "2. `get(key)`：命中时将该键提升为**最近使用**并返回对应值；未命中返回 `undefined`。注意正确保留 `0`、`\"\"`、`false`、`null` 等假值。",
      "3. `put(key, value)`：",
      "   - 若 `key` 已存在：更新其值并将其提升为**最近使用**，**不得**触发淘汰或改变 `size()`。",
      "   - 若 `key` 不存在且当前已满（`size() >= capacity`）：先淘汰**最久未使用**的键，再插入新键值对。",
      "4. `size()`：返回当前缓存内有效键数量。"
    ].join("\n"),
    hints: [
      "ES6 `Map` 严格按插入顺序迭代键：`map.keys().next().value` 即为最久未使用的队头键。",
      "刷新热度只需先 `map.delete(key)` 再 `map.set(key, value)`，切勿只调用 `set`（原地覆盖不会更新顺序）。"
    ],
    tags: ["algorithm", "lru-cache", "map", "design"],
    starterCode: [
      "export interface LRUCache<K, V> {",
      "  get(key: K): V | undefined;",
      "  put(key: K, value: V): void;",
      "  size(): number;",
      "}",
      "",
      "/** 创建容量为 capacity 的 O(1) LRU 缓存实例。 */",
      "export function createLRUCache<K, V>(capacity: number): LRUCache<K, V> {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "createLRUCache",
    forbidAny: true,
    testCases: [
      {
        id: "standard-eviction-sequence",
        name: "经典容量 2 淘汰序列与 get 刷新热度",
        evalCode: [
          "const cache = sol.createLRUCache(2);",
          "cache.put(1, 1);",
          "cache.put(2, 2);",
          "assert.equal(cache.get(1), 1);",
          "cache.put(3, 3);",
          "assert.equal(cache.get(2), undefined);",
          "cache.put(4, 4);",
          "assert.equal(cache.get(1), undefined);",
          "assert.equal(cache.get(3), 3);",
          "assert.equal(cache.get(4), 4);",
          "assert.equal(cache.size(), 2);"
        ].join("\n")
      },
      {
        id: "capacity-one",
        name: "容量为 1 的边界淘汰与原地覆盖",
        evalCode: [
          "const cache = sol.createLRUCache(1);",
          "cache.put('a', 10);",
          "cache.put('a', 20);",
          "assert.equal(cache.size(), 1);",
          "assert.equal(cache.get('a'), 20);",
          "cache.put('b', 30);",
          "assert.equal(cache.get('a'), undefined);",
          "assert.equal(cache.get('b'), 30);"
        ].join("\n")
      },
      {
        id: "put-update-promotes-recency",
        name: "put 更新已有键同步刷新热度且不误淘汰邻居",
        evalCode: [
          "const cache = sol.createLRUCache(2);",
          "cache.put('k1', 'v1');",
          "cache.put('k2', 'v2');",
          "cache.put('k1', 'v1-new');",
          "assert.equal(cache.size(), 2);",
          "cache.put('k3', 'v3');",
          "assert.equal(cache.get('k2'), undefined);",
          "assert.equal(cache.get('k1'), 'v1-new');",
          "assert.equal(cache.get('k3'), 'v3');"
        ].join("\n")
      },
      {
        id: "falsy-values-preserved",
        name: "正确存取 0 / 空串 / false / null 等假值",
        hidden: true,
        evalCode: [
          "const cache = sol.createLRUCache(4);",
          "cache.put('zero', 0);",
          "cache.put('empty', '');",
          "cache.put('bool', false);",
          "cache.put('nil', null);",
          "assert.strictEqual(cache.get('zero'), 0);",
          "assert.strictEqual(cache.get('empty'), '');",
          "assert.strictEqual(cache.get('bool'), false);",
          "assert.strictEqual(cache.get('nil'), null);",
          "assert.equal(cache.size(), 4);"
        ].join("\n")
      },
      {
        id: "invalid-capacity-throws",
        name: "非法 capacity <= 0 或小数抛出 Error",
        hidden: true,
        evalCode: [
          "for (const bad of [0, -1, 1.5, Number.NaN, Infinity]) {",
          "  assert.throws(() => sol.createLRUCache(bad), Error);",
          "}"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export interface LRUCache<K, V> {",
      "  get(key: K): V | undefined;",
      "  put(key: K, value: V): void;",
      "  size(): number;",
      "}",
      "",
      "export function createLRUCache<K, V>(capacity: number): LRUCache<K, V> {",
      "  if (!Number.isInteger(capacity) || capacity < 1) {",
      '    throw new Error("capacity must be an integer >= 1.");',
      "  }",
      "  const store = new Map<K, V>();",
      "  return {",
      "    get(key: K): V | undefined {",
      "      if (!store.has(key)) return undefined;",
      "      const value = store.get(key) as V;",
      "      store.delete(key);",
      "      store.set(key, value);",
      "      return value;",
      "    },",
      "    put(key: K, value: V): void {",
      "      if (store.has(key)) {",
      "        store.delete(key);",
      "        store.set(key, value);",
      "        return;",
      "      }",
      "      if (store.size >= capacity) {",
      "        const oldest = store.keys().next();",
      "        if (!oldest.done) {",
      "          store.delete(oldest.value);",
      "        }",
      "      }",
      "      store.set(key, value);",
      "    },",
      "    size(): number {",
      "      return store.size;",
      "    }",
      "  };",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "JS 内置 `Map` 本质上就是有序哈希链表：用 `has` 判断存在性可避免把假值 `0`/`false` 误判为缺失；先删后插即可 $O(1)$ 移动至队尾。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "algo-level-order-traversal",
    title: "二叉树层序遍历 (BFS 队列)",
    category: "algorithm",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "使用广度优先队列按层遍历二叉树，处理空树与单边倾斜树。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "组织架构树、文件目录树或审批流程图按「一级 -> 二级 -> 三级」逐层展开渲染时，无法靠深度优先一条路走到底，必须按每一层的从左到右顺序批量取出节点。使用广度优先队列（BFS）可以保证先访问的同层节点逐层归组，方便前端直接按层遍历输出。",
      "",
      "### 你要做什么",
      "给定二叉树的根节点 `root`（`TreeNode | null`），返回其节点值的**层序遍历**结果（即逐层从左到右按二维数组 `number[][]` 输出）。",
      "",
      "```ts",
      "export interface TreeNode {",
      "  val: number;",
      "  left: TreeNode | null;",
      "  right: TreeNode | null;",
      "}",
      "",
      "export function levelOrder(root: TreeNode | null): number[][]",
      "```",
      "",
      "### 要求",
      "- `root === null` 时返回 `[]`。",
      "- 严格按每层一个子数组输出。"
    ].join("\n"),
    hints: [
      "可按“当前层节点数组 `queue` + 收集下一层 `nextQueue`”逐层推进，既避免 `array.shift()` 的 $O(n)$ 开销，又能在 `noUncheckedIndexedAccess` 下零下标判断遍历。"
    ],
    tags: ["algorithm", "binary-tree", "bfs", "queue"],
    starterCode: [
      "export interface TreeNode {",
      "  val: number;",
      "  left: TreeNode | null;",
      "  right: TreeNode | null;",
      "}",
      "",
      "/** 按层从左到右广度优先遍历二叉树并返回每层节点值数组。 */",
      "export function levelOrder(root: TreeNode | null): number[][] {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "levelOrder",
    forbidAny: true,
    testCases: [
      {
        id: "balanced-tree",
        name: "常规三层二叉树",
        args: [{
          val: 3,
          left: { val: 9, left: null, right: null },
          right: {
            val: 20,
            left: { val: 15, left: null, right: null },
            right: { val: 7, left: null, right: null }
          }
        }],
        expected: [[3], [9, 20], [15, 7]]
      },
      {
        id: "null-root",
        name: "空树返回 []",
        args: [null],
        expected: []
      },
      {
        id: "single-node",
        name: "单节点树",
        args: [{ val: 1, left: null, right: null }],
        expected: [[1]]
      },
      {
        id: "left-skewed-tree",
        name: "左斜退化链表式二叉树",
        hidden: true,
        args: [{
          val: 1,
          left: {
            val: 2,
            left: {
              val: 3,
              left: { val: 4, left: null, right: null },
              right: null
            },
            right: null
          },
          right: null
        }],
        expected: [[1], [2], [3], [4]]
      },
      {
        id: "sparse-negative-values",
        name: "含零与负数的不对称稀疏树",
        hidden: true,
        args: [{
          val: 0,
          left: { val: -5, left: null, right: { val: -1, left: null, right: null } },
          right: { val: 8, left: { val: 2, left: null, right: null }, right: null }
        }],
        expected: [[0], [-5, 8], [-1, 2]]
      }
    ],
    referenceSolution: [
      "export interface TreeNode {",
      "  val: number;",
      "  left: TreeNode | null;",
      "  right: TreeNode | null;",
      "}",
      "",
      "export function levelOrder(root: TreeNode | null): number[][] {",
      "  if (!root) return [];",
      "  const levels: number[][] = [];",
      "  let queue: TreeNode[] = [root];",
      "  while (queue.length > 0) {",
      "    const values: number[] = [];",
      "    const nextQueue: TreeNode[] = [];",
      "    for (const node of queue) {",
      "      values.push(node.val);",
      "      if (node.left) nextQueue.push(node.left);",
      "      if (node.right) nextQueue.push(node.right);",
      "    }",
      "    levels.push(values);",
      "    queue = nextQueue;",
      "  }",
      "  return levels;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "按层双队列替换比反复 `shift()` 更高效（稳定 $O(n)$），且 `for (const node of queue)` 在开启 `noUncheckedIndexedAccess` 时无需额外判空。",
    createdAt: "",
    updatedAt: ""
  }
];
