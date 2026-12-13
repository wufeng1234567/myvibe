/**
 * 「古法编程」内置题库 —— 算法机试保底 Part 1 (`algorithm`, 3 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";

export const BUILTIN_ALGORITHM_PART1_PROBLEMS: PracticeProblem[] = [
  {
    id: "algo-two-sum",
    title: "两数之和 (HashMap 一次遍历)",
    category: "algorithm",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "在 O(n) 时间复杂度内找出和为 target 的两个不同下标，严格处理 noUncheckedIndexedAccess。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "做电商凑单满减或账单对账时，经常要在价格数组里找「两笔金额正好凑出目标值」的记录。数据量上万时双重 `for` 循环的 $O(n^2)$ 会明显卡顿，用哈希表一边扫描一边查补数（`target - num`）只需一次遍历 $O(n)$，同时避免同一位置元素自己配对自己的逻辑错误。",
      "",
      "### 你要做什么",
      "给定整数数组 `nums` 与目标值 `target`，找出数组中**两个不同下标** `i < j` 使得 `nums[i] + nums[j] === target`，返回 `[i, j]`；若不存在合法解则返回 `[]`。",
      "",
      "```ts",
      "export function twoSum(nums: number[], target: number): [number, number] | []",
      "```",
      "",
      "### 要求",
      "- 时间复杂度需优于 $O(n^2)$（一次遍历哈希表 $O(n)$）。",
      "- 不得重复使用同一元素下标（如 `nums = [3, 2, 4], target = 6` 应返回 `[1, 2]` 而非 `[0, 0]`）。",
      "- 若存在多组解，按左到右扫描首次命中返回最先配对成功的下标对。"
    ].join("\n"),
    hints: [
      "用 `Map<number, number>` 记录已扫描过的数值及其最早出现的下标。",
      "遍历到 `nums[i]` 时先检查 `map.get(target - nums[i]) !== undefined`，再把当前 `nums[i]` 写入 `Map`。"
    ],
    tags: ["algorithm", "hash-map", "array"],
    starterCode: [
      "/** 返回数组中两数之和等于 target 的下标对 [i, j]，无解时返回 []。 */",
      "export function twoSum(nums: number[], target: number): [number, number] | [] {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "twoSum",
    forbidAny: true,
    testCases: [
      {
        id: "basic-pair",
        name: "常规正数配对",
        args: [[2, 7, 11, 15], 9],
        expected: [0, 1]
      },
      {
        id: "duplicate-value-pair",
        name: "重复元素合法配对",
        args: [[3, 3], 6],
        expected: [0, 1]
      },
      {
        id: "avoid-self-reuse",
        name: "禁止同一位置重复匹配自己",
        args: [[3, 2, 4], 6],
        expected: [1, 2]
      },
      {
        id: "negative-and-zero",
        name: "负数与零混合输入",
        hidden: true,
        args: [[-5, 0, 5, 10], 0],
        expected: [0, 2]
      },
      {
        id: "no-solution-and-empty",
        name: "无解与空数组返回 []",
        hidden: true,
        evalCode: [
          "assert.deepStrictEqual(sol.twoSum([1, 2, 3], 10), []);",
          "assert.deepStrictEqual(sol.twoSum([], 0), []);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "export function twoSum(nums: number[], target: number): [number, number] | [] {",
      "  const seen = new Map<number, number>();",
      "  for (let i = 0; i < nums.length; i += 1) {",
      "    const num = nums[i];",
      "    if (num === undefined) continue;",
      "    const complementIdx = seen.get(target - num);",
      "    if (complementIdx !== undefined) {",
      "      return [complementIdx, i];",
      "    }",
      "    if (!seen.has(num)) {",
      "      seen.set(num, i);",
      "    }",
      "  }",
      "  return [];",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "一次遍历边查 `target - num` 边写 `Map`：天然保证不与自身下标匹配，同时避免 `noUncheckedIndexedAccess` 下直接使用未判空的 `nums[i]`。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "algo-longest-unique-substr",
    title: "无重复字符的最长子串 (滑动窗口)",
    category: "algorithm",
    difficulty: "medium",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "用滑动窗口与最近下标映射 O(n) 求解无重复字符最长子串长度，兼容 Unicode。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "日志指纹切分、密码复杂度检测或流式特征窗口统计，常需扫描连续无重复的最大片段。之所以要求滑动窗口 $O(n)$ 且建议按 `Array.from(s)` 遍历，是因为暴力枚举子串耗时过慢，且在 JS 里直接用 `s[i]` 会把 emoji 或生僻中文拆成半个 UTF-16 代理对导致乱码与长度统计失真。",
      "",
      "### 你要做什么",
      "给定字符串 `s`，请你找出其中**不含有重复字符**的**最长连续子串**的长度。",
      "",
      "```ts",
      "export function lengthOfLongestSubstring(s: string): number",
      "```",
      "",
      "### 要求",
      "- 空字符串返回 `0`。",
      "- 支持 ASCII、空白符以及中文等 Unicode 字符（建议按码点 `Array.from(s)` 迭代）。",
      "- 时间复杂度 $O(n)$。"
    ].join("\n"),
    hints: [
      "维护左指针 `left` 与 `Map<string, number>`（记录每个字符最后一次出现的下标）。",
      "遇到重复字符 `ch` 时，左边界仅向右单调收缩：`if (prevIdx !== undefined && prevIdx >= left) left = prevIdx + 1;`——切忌左指针回退。"
    ],
    tags: ["algorithm", "sliding-window", "string"],
    starterCode: [
      "/** 返回字符串中不含重复字符的最长连续子串长度。 */",
      "export function lengthOfLongestSubstring(s: string): number {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "lengthOfLongestSubstring",
    forbidAny: true,
    testCases: [
      {
        id: "abcabcbb",
        name: "常规交错重复字符串",
        args: ["abcabcbb"],
        expected: 3
      },
      {
        id: "empty-string",
        name: "空字符串返回 0",
        args: [""],
        expected: 0
      },
      {
        id: "pwwkew",
        name: "子串而非子序列",
        args: ["pwwkew"],
        expected: 3
      },
      {
        id: "abba-left-no-rewind",
        name: "全同字符与 abba 左指针不回退陷阱",
        hidden: true,
        evalCode: [
          "assert.equal(sol.lengthOfLongestSubstring('bbbbb'), 1);",
          "assert.equal(sol.lengthOfLongestSubstring('abba'), 2);",
          "assert.equal(sol.lengthOfLongestSubstring(' '), 1);"
        ].join("\n")
      },
      {
        id: "unicode-chinese",
        name: "中文 Unicode 字符滑动窗口",
        hidden: true,
        args: ["中文编程中文"],
        expected: 4
      }
    ],
    referenceSolution: [
      "export function lengthOfLongestSubstring(s: string): number {",
      "  const chars = Array.from(s);",
      "  const lastSeen = new Map<string, number>();",
      "  let left = 0;",
      "  let best = 0;",
      "  for (let right = 0; right < chars.length; right += 1) {",
      "    const ch = chars[right];",
      "    if (ch === undefined) continue;",
      "    const prevIdx = lastSeen.get(ch);",
      "    if (prevIdx !== undefined && prevIdx >= left) {",
      "      left = prevIdx + 1;",
      "    }",
      "    lastSeen.set(ch, right);",
      "    const len = right - left + 1;",
      "    if (len > best) best = len;",
      "  }",
      "  return best;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "经典边界是 `\"abba\"`：当右指针扫到第二个 `a` 时，`a` 上次出现在 `0` 但窗口左边界已在 `2`，必须用 `prevIdx >= left`（或 `Math.max(left, prevIdx + 1)`）防止 `left` 倒退。",
    createdAt: "",
    updatedAt: ""
  },
  {
    id: "algo-valid-parentheses",
    title: "有效括号匹配 (栈结构)",
    category: "algorithm",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "builtin",
    sourceRefs: [],
    summary: "用栈校验 (), [], {} 嵌套与闭合顺序是否合法。",
    promptMarkdown: [
      "### 使用场景与为什么这么做",
      "代码编辑器、公式输入框与配置校验器在语法检查时，第一步就是要确认成对的括号没有写错或交叉错位（如 `([)]` 即使数量相等也是语法错误）。因为最后打开的括号必须最先闭合（后进先出），所以需要用栈结构精准匹配嵌套层级。",
      "",
      "### 你要做什么",
      "给定只包含 `'('`、`')'`、`'{'`、`'}'`、`'['`、`']'` 的字符串 `s`，判断括号是否有效匹配：",
      "",
      "```ts",
      "export function isValidParentheses(s: string): boolean",
      "```",
      "- 左括号必须用相同类型的右括号闭合；",
      "- 左括号必须以正确的顺序闭合；",
      "- 空字符串 `\"\"` 视为合法，返回 `true`。"
    ].join("\n"),
    hints: [
      "遇到左括号入栈；遇到右括号时弹出栈顶，判断是否与期望的左括号配对。",
      "遍历结束后还必须检查 `stack.length === 0`，防止左括号多余未闭合。"
    ],
    tags: ["algorithm", "stack", "string"],
    starterCode: [
      "/** 判断括号字符串是否满足有效嵌套与闭合配对。 */",
      "export function isValidParentheses(s: string): boolean {",
      '  throw new Error("Not implemented");',
      "}",
      ""
    ].join("\n"),
    entryExport: "isValidParentheses",
    forbidAny: true,
    testCases: [
      {
        id: "sequential-pairs",
        name: "多种括号顺序并列",
        args: ["()[]{}"],
        expected: true
      },
      {
        id: "crossed-invalid",
        name: "交叉嵌套非法",
        args: ["([)]"],
        expected: false
      },
      {
        id: "nested-valid",
        name: "正确嵌套闭合",
        args: ["{[]}"],
        expected: true
      },
      {
        id: "empty-and-single-open",
        name: "空串合法、孤立左括号非法",
        hidden: true,
        evalCode: [
          "assert.equal(sol.isValidParentheses(''), true);",
          "assert.equal(sol.isValidParentheses('('), false);",
          "assert.equal(sol.isValidParentheses(']'), false);"
        ].join("\n")
      },
      {
        id: "reversed-and-deep-nested",
        name: "反向闭合与多层嵌套",
        hidden: true,
        evalCode: [
          "assert.equal(sol.isValidParentheses(')('), false);",
          "assert.equal(sol.isValidParentheses('((({[]})))'), true);",
          "assert.equal(sol.isValidParentheses('([{}]))'), false);"
        ].join("\n")
      }
    ],
    referenceSolution: [
      "const CLOSE_TO_OPEN: Record<string, string> = {",
      '  ")": "(",',
      '  "]": "[",',
      '  "}": "{"',
      "};",
      "",
      "export function isValidParentheses(s: string): boolean {",
      "  const stack: string[] = [];",
      "  for (const ch of s) {",
      '    if (ch === "(" || ch === "[" || ch === "{") {',
      "      stack.push(ch);",
      "      continue;",
      "    }",
      "    const expectedOpen = Object.hasOwn(CLOSE_TO_OPEN, ch) ? CLOSE_TO_OPEN[ch] : undefined;",
      "    if (expectedOpen === undefined || stack.pop() !== expectedOpen) {",
      "      return false;",
      "    }",
      "  }",
      "  return stack.length === 0;",
      "}",
      ""
    ].join("\n"),
    solutionNotes: "右括号映射到左括号并用栈做后进先出匹配，别忘了 `Object.hasOwn` 防异常键与结束时判断 `stack.length === 0`。",
    createdAt: "",
    updatedAt: ""
  }
];
