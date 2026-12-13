/**
 * 「古法编程」(`practice`) 多赛道入门知识库（零 `node:*` 依赖，可安全复用至浏览器/渲染进程）：
 * - 按可拓展赛道组织（当前内置 TypeScript 赛道：对照 Java 思维 8 步入门）
 * - 每章含学习原因、新旧栈语法对照、严格 TS 下可直接试跑的范例与对应练手题目推荐
 */

/** 入门赛道定义（支持后续横向扩展新语言或工程专题） */
export interface PracticeGuideTrack {
  id: string;
  label: string;
  subtitle: string;
  familiarLabel: string;
  targetLabel: string;
}

/** 新旧技术栈语法与思维对照条目 */
export interface PracticeGuideAnalogy {
  syntax: string;
  familiar: string;
  note: string;
}

/** 可一键送入「练手台」运行的短代码范例 */
export interface PracticeGuideSnippet {
  id: string;
  title: string;
  code: string;
  strictTs: boolean;
  expectedNote: string;
}

/** 入门单章结构 */
export interface PracticeGuideLesson {
  id: string;
  trackId: string;
  order: number;
  title: string;
  tagline: string;
  whyLearn: string;
  analogies: PracticeGuideAnalogy[];
  snippets: PracticeGuideSnippet[];
  pitfalls: string[];
  practiceProblemIds: string[];
}

export const PRACTICE_GUIDE_TRACKS: PracticeGuideTrack[] = [
  {
    id: "ts",
    label: "TypeScript",
    subtitle: "对照熟悉的 Java 思维，8 步上手日常 TS 写法",
    familiarLabel: "熟悉的 Java 思维",
    targetLabel: "TS 写法"
  }
];

export const PRACTICE_GUIDE_LESSONS: PracticeGuideLesson[] = [
  {
    id: "ts-01-basics",
    trackId: "ts",
    order: 1,
    title: "变量、基础类型与空值",
    tagline: "把 Java 的 int / String / null 对应到 TS 的 number / string / undefined",
    whyLearn:
      "JS/TS 没有区分整数和小数，还多了一个 `undefined`（缺省未传）与 `null`（明确为空）。先搞清这几个基本砖块，后面看任何接口签名都不会发怵。",
    analogies: [
      {
        syntax: "const price: number = 99.5; let count = 1;",
        familiar: "final double price = 99.5; var count = 1;",
        note: "TS 类型写在变量名后面；有明确初值时常可省略标注由编译器自动推断。"
      },
      {
        syntax: "string / number / boolean",
        familiar: "String / int, double / boolean",
        note: "整数、浮点数统一叫 number，数值精度边界通常配合 Number.isFinite / Number.isInteger 校验。"
      },
      {
        syntax: "undefined vs null",
        familiar: "方法参数未传 vs 显式传 null",
        note: "对象缺省属性、数组越界、函数未返回值都是 undefined；null 一般表示业务上刻意置空。"
      }
    ],
    snippets: [
      {
        id: "ts-01-primitives",
        title: "基础类型推断与空值兜底 (??)",
        strictTs: true,
        expectedNote: "输出商品名称、实付金额与默认折扣（?? 只在 null/undefined 时生效，0 不会被覆盖）",
        code: [
          'const itemName: string = "机械键盘";',
          "const basePrice = 200;",
          "const rawDiscount: number | undefined = 0;",
          "// ?? 仅在左侧为 null 或 undefined 时取右侧默认值，不同于 || 会把 0 误吞",
          "const safeRatio = rawDiscount ?? 1;",
          'console.log(itemName, "折扣率:", safeRatio, "试算:", basePrice * safeRatio);'
        ].join("\n")
      }
    ],
    pitfalls: [
      "切忌用 `val || fallback` 给数字或布尔值赋默认值：当 `val` 是 `0` 或 `false` 时会被错误覆盖，应该用 `??`。",
      "`NaN` 和 `Infinity` 在类型上也属于 `number`，校验用户输入金额时要顺手检查 `Number.isFinite(n)`。"
    ],
    practiceProblemIds: ["ts-price-format"]
  },
  {
    id: "ts-02-functions",
    trackId: "ts",
    order: 2,
    title: "函数、可选与默认参数",
    tagline: "为什么 TS 很少写一堆同名方法重载",
    whyLearn:
      "在 Java 里想要「可传可不传某个参数」往往要写好几个重载方法；TS 直接支持可选参数 `opt?: T` 和默认值 `limit = 1`，一个函数就能干完。",
    analogies: [
      {
        syntax: "function add(a: number, b: number): number",
        familiar: "int add(int a, int b)",
        note: "函数返回值标在参数列表右括号后，若函数不返回任何值用 `: void`。"
      },
      {
        syntax: "function greet(name: string, prefix?: string)",
        familiar: "greet(String name) + greet(String name, String prefix)",
        note: "带 `?` 表示可省略或传 `undefined`；可选参数只能放在必填参数后面。"
      },
      {
        syntax: "(x: number) => x * 2",
        familiar: "Lambda 表达式 x -> x * 2",
        note: "箭头函数作为回调传入数组 `.map` / `.filter` 时通常能自动推出 `x` 的类型。"
      }
    ],
    snippets: [
      {
        id: "ts-02-fn-defaults",
        title: "可选参数与默认参数对比",
        strictTs: true,
        expectedNote: "分别输出默认人民币价格与 8 折美元价格",
        code: [
          "function formatTag(price: number, currency = \"CNY\", discount?: number): string {",
          "  const finalPrice = price * (discount ?? 1);",
          "  return `${currency} ${finalPrice.toFixed(2)}`;",
          "}",
          "",
          'console.log("默认:", formatTag(100));',
          'console.log("打折:", formatTag(100, "USD", 0.8));'
        ].join("\n")
      }
    ],
    pitfalls: [
      "带默认值的参数 `b = 1` 在调用时本身就是可选的，不需要也不能再写成 `b?: number = 1`。",
      "显式写上导出函数的返回值类型（如 `: string`），能在 `return` 漏写或返错类型时第一时间报错。"
    ],
    practiceProblemIds: ["ts-price-format", "algo-two-sum"]
  },
  {
    id: "ts-03-objects",
    trackId: "ts",
    order: 3,
    title: "对象结构：interface 与 type",
    tagline: "鸭子类型：字段形状对得上就算同一类",
    whyLearn:
      "Java 必须 `class UserDto implements Serializable` 才能传参，而 TS 看重「结构形状」（Structural Typing）：只要对象长着函数需要的字段就能直接传，配合 `readonly` 和 `?` 能写得既短又严。",
    analogies: [
      {
        syntax: "interface User { readonly id: string; name: string; bio?: string; }",
        familiar: "record / DTO 类（final id、可空 bio 字段）",
        note: "`readonly` 禁止赋值改写字段；`bio?: string` 表示该属性可能不存在。"
      },
      {
        syntax: "const u: User = { id: \"u1\", name: \"Ada\" };",
        familiar: "new User(\"u1\", \"Ada\", null)",
        note: "TS 传数据常用轻量字面量对象 `{ ... }`，不一定每次都要 `new` 一个 class。"
      },
      {
        syntax: "type Alias = ...",
        familiar: "类型别名",
        note: "描述对象常用 `interface`，组合联合类型（如 `\"ok\" | \"fail\"`）必须用 `type`。"
      }
    ],
    snippets: [
      {
        id: "ts-03-structural",
        title: "interface 约束与字面量对象展开",
        strictTs: true,
        expectedNote: "输出不可变对象更新后的新用户名，而不改动原对象",
        code: [
          "interface UserCard {",
          "  readonly id: string;",
          "  name: string;",
          "  nickname?: string;",
          "}",
          "",
          "function displayName(user: UserCard): string {",
          "  return user.nickname ?? user.name;",
          "}",
          "",
          'const raw = { id: "u_10", name: "小王", role: "member" };',
          "// 只要包含 UserCard 所需字段就能传入（鸭子类型）",
          'const updated: UserCard = { ...raw, nickname: "老王" };',
          'console.log("展示名:", displayName(raw), "->", displayName(updated));'
        ].join("\n")
      }
    ],
    pitfalls: [
      "对象的 `readonly` 同样只管编译期：如果只是浅拷贝 `{ ...obj }`，里面嵌套的子对象仍可能被连带修改。",
      "直接写对象字面量赋值时（如 `const u: UserCard = { id: '1', name: 'A', extra: 1 }`）会触发多余属性报错，先把复杂结构拆开定义更易读。"
    ],
    practiceProblemIds: ["ts-user-badge", "ts-readonly-filter"]
  },
  {
    id: "ts-04-arrays-readonly",
    trackId: "ts",
    order: 4,
    title: "数组、元组与 readonly",
    tagline: "为什么 sort() 会改原数组，以及 Object.freeze 为什么要配 readonly",
    whyLearn:
      "练手题与工程代码里频繁要求「不得修改原数组」。JS 的 `.sort()`、`.push()`、`.reverse()` 都会原地篡改原数组；参数写 `readonly T[]` 就能让编译器把这些危险操作直接拦下。",
    analogies: [
      {
        syntax: "const list: number[] = [1, 2, 3];",
        familiar: "List<Integer> list = new ArrayList<>(...);",
        note: "`number[]` 与 `Array<number>` 等价；复杂元素推荐先命名再写 `Item[]`。"
      },
      {
        syntax: "items: readonly Product[]",
        familiar: "Collections.unmodifiableList(...) 的编译期视图",
        note: "`readonly` 数组只保留 `map` / `filter` / `slice` 等不改原数组的方法，直接调 `.sort()` 会报错。"
      },
      {
        syntax: "const pair: [number, number] = [0, 1];",
        familiar: "固定长度与位置的 Pair<Integer, Integer>",
        note: "元组（Tuple）用来表示定长且每位类型明确的数组，例如区间 `[start, end]`。"
      }
    ],
    snippets: [
      {
        id: "ts-04-readonly-sort",
        title: "先拷贝或 filter 再 sort，保护冻结只读数组",
        strictTs: true,
        expectedNote: "冻结原数组保持原顺序，返回的新数组完成按价格升序排列",
        code: [
          "interface Item { readonly name: string; price: number; stock: number; }",
          "",
          "function pickCheapest(items: readonly Item[]): string[] {",
          "  // items.sort(...) 在 readonly 下直接编译报错；先 filter 生成新数组再 sort 就安全了",
          "  return items",
          "    .filter((it) => it.stock > 0)",
          "    .sort((a, b) => a.price - b.price)",
          "    .map((it) => `${it.name}(${it.price})`);",
          "}",
          "",
          "const frozen = Object.freeze([",
          '  Object.freeze({ name: "耳机", price: 299, stock: 3 }),',
          '  Object.freeze({ name: "数据线", price: 29, stock: 10 }),',
          '  Object.freeze({ name: "停售底座", price: 99, stock: 0 })',
          "]);",
          'console.log("排序结果:", pickCheapest(frozen));',
          'console.log("原数组首位仍为:", frozen[0]?.name);'
        ].join("\n")
      }
    ],
    pitfalls: [
      "`Object.freeze([...])` 在 TS 里推导为 `readonly` 类型；如果函数参数写成可变 `T[]`，传入冻结数组会在严格 TS 下报错。",
      "开启 `noUncheckedIndexedAccess` 后，用 `arr[0]` 下标取值得到的是 `T | undefined`，需要先判空或改用 `for (const x of arr)`。"
    ],
    practiceProblemIds: ["ts-readonly-filter", "algo-merge-intervals"]
  },
  {
    id: "ts-05-unions-narrowing",
    trackId: "ts",
    order: 5,
    title: "联合类型、字面量与类型收窄",
    tagline: "用 | 字面量替代冗长 enum，靠 if 自动缩窄类型",
    whyLearn:
      "TS 最核心的超能力之一就是「越往分支里走类型越具体」。一旦在 `if (typeof x === \"string\")` 里通过检查，里面不用任何强转就能直接调字符串方法。",
    analogies: [
      {
        syntax: 'type Env = "dev" | "test" | "prod";',
        familiar: "enum Env { DEV, TEST, PROD }",
        note: "字符串字面量联合零运行时开销、JSON 序列化直接可读，TS 工程优先选它替代 enum。"
      },
      {
        syntax: 'if (typeof v === "string") { return v.trim(); }',
        familiar: "if (v instanceof String s) { return s.trim(); }",
        note: "TS 用控制流分析（Type Narrowing）自动记住刚判断过的分支类型，不用强转。"
      }
    ],
    snippets: [
      {
        id: "ts-05-union-narrow",
        title: "字面量联合与 typeof 分支自动收窄",
        strictTs: true,
        expectedNote: "根据字符串与数字联合参数分别规范化输出端口",
        code: [
          'type EnvName = "dev" | "test" | "prod";',
          "type PortInput = number | string;",
          "",
          "function normalizePort(input: PortInput, env: EnvName): string {",
          '  const portNum = typeof input === "string" ? Number.parseInt(input.trim(), 10) : input;',
          "  return `[${env}] port=${portNum}`;",
          "}",
          "",
          'console.log(normalizePort(" 8080 ", "dev"));',
          'console.log(normalizePort(443, "prod"));'
        ].join("\n")
      }
    ],
    pitfalls: [
      "千万注意 JS 历史坑：`typeof null` 返回的是 `\"object\"` 而不是 `\"null\"`，判断普通对象必须同时写 `v !== null && !Array.isArray(v)`。",
      "复杂联合类型先用 `type` 起名再放进函数参数，不要把一长串 `A & (B | C)` 硬塞在函数括号里。"
    ],
    practiceProblemIds: ["ts-user-badge", "ts-type-narrowing"]
  },
  {
    id: "ts-06-discriminated-never",
    trackId: "ts",
    order: 6,
    title: "判别联合与 never 穷尽检查",
    tagline: "用公共标签字段区分多态结果，靠 assertNever 防止漏分支",
    whyLearn:
      "把成功 `{ ok: true, data }` 和失败 `{ ok: false, reason }` 放进同一个数组处理时，靠公共判别字段（Discriminant）就能安全读各自专属字段；`assertNever` 则是给未来改需求留下的防漏安全网。",
    analogies: [
      {
        syntax: "{ ok: true; data: number } | { ok: false; reason: string }",
        familiar: "Java 17+ sealed interface Result permits Ok, Err",
        note: "看共同字段 `ok` 的值就能自动分辨是哪一种结构，无需 `instanceof` 类继承。"
      },
      {
        syntax: "default: assertNever(item.reason);",
        familiar: "switch expression 编译器穷尽检查",
        note: "`never` 代表「绝对不该走到的情况」；一旦漏了某个枚举值，编译立刻报红提醒。"
      }
    ],
    snippets: [
      {
        id: "ts-06-discriminated",
        title: "判别联合 + assertNever 完整套路",
        strictTs: true,
        expectedNote: "依次打印任务成功金额与每种失败原因的中文提示",
        code: [
          'type FailReason = "timeout" | "forbidden";',
          "type Outcome =",
          "  | { id: string; ok: true; data: number }",
          "  | { id: string; ok: false; reason: FailReason };",
          "",
          "function assertNever(x: never): never {",
          "  throw new Error(`未处理分支: ${String(x)}`);",
          "}",
          "",
          "function formatOutcome(item: Outcome): string {",
          "  if (item.ok) return `${item.id}: 成功(${item.data})`;",
          "  switch (item.reason) {",
          '    case "timeout": return `${item.id}: 超时`;',
          '    case "forbidden": return `${item.id}: 无权限`;',
          "    default: return assertNever(item.reason);",
          "  }",
          "}",
          "",
          "const list: readonly Outcome[] = [",
          '  { id: "t1", ok: true, data: 42 },',
          '  { id: "t2", ok: false, reason: "timeout" }',
          "];",
          "console.log(list.map(formatOutcome));"
        ].join("\n")
      }
    ],
    pitfalls: [
      "`assertNever(x: never): never` 不是 TS 内置关键字函数，自己项目里写一次或者沿用题目脚手架提供的即可。",
      "写 `switch` 分支前确认每个分支都明确 `return` 或 `break`，否则会贯通掉进 `default`。"
    ],
    practiceProblemIds: ["ts-discriminated-result"]
  },
  {
    id: "ts-07-unknown-guards",
    trackId: "ts",
    order: 7,
    title: "unknown 与自定义类型守卫",
    tagline: "把 unknown 看成“用前必验”的 Java Object，彻底告别 any",
    whyLearn:
      "接口收到的 `JSON.parse` 或外部参数来源不可信，写 `any` 等同于闭眼关掉全部类型检查；用 `unknown` 则强迫你先通过 `isRecord` 等类型守卫验明结构，再安全读取属性。",
    analogies: [
      {
        syntax: "input: unknown",
        familiar: "Object input（但必须强检查后才能调任何方法）",
        note: "`any` 可以随便 `.foo()` 导致线上炸锅；`unknown` 不验明正身不让点属性。"
      },
      {
        syntax: "function isRecord(v: unknown): v is Record<string, unknown>",
        familiar: "封装一个返回 boolean 的 instanceof 校验工具",
        note: "返回类型里的 `v is ...` 叫做类型谓词，一旦函数返回 `true`，外面就能把它当对象读键。"
      }
    ],
    snippets: [
      {
        id: "ts-07-unknown-guard",
        title: "用 isRecord + Object.hasOwn 安全解析外部 JSON",
        strictTs: true,
        expectedNote: "合法对象提取 port；数字或 null 返回默认值 3000",
        code: [
          "function isRecord(v: unknown): v is Record<string, unknown> {",
          '  return typeof v === "object" && v !== null && !Array.isArray(v);',
          "}",
          "",
          "function readPort(raw: unknown): number {",
          "  if (!isRecord(raw)) return 3000;",
          '  const port = Object.hasOwn(raw, "port") ? raw["port"] : undefined;',
          '  return typeof port === "number" && Number.isInteger(port) ? port : 3000;',
          "}",
          "",
          'console.log("合法:", readPort({ port: 8080 }), "数组兜底:", readPort([8080]));'
        ].join("\n")
      }
    ],
    pitfalls: [
      "读取外部对象的动态键名尽量用 `Object.hasOwn(obj, key)`，避免意外读到原型链上的 `toString` / `constructor`。",
      "尽量不要偷懒写 `input as MyType` 强转，编译器信了你的 `as`，但运行时数据少了字段照样崩溃。"
    ],
    practiceProblemIds: ["ts-type-narrowing", "ts-utility-patch"]
  },
  {
    id: "ts-08-generics-utils",
    trackId: "ts",
    order: 8,
    title: "泛型与高频工具类型",
    tagline: "用 Partial / Pick / Readonly / Record 复用类型而不重复抄写",
    whyLearn:
      "业务模型写了一遍 `User`，更新接口难道要再抄一遍字段全加 `?` 的 `UpdateUser`？TS 内置的泛型工具能把已有接口按需裁剪或变成只读，但别忘了这些限制运行后会被擦除。",
    analogies: [
      {
        syntax: "function firstItem<T>(list: readonly T[]): T | undefined",
        familiar: "<T> T firstItem(List<T> list)",
        note: "泛型语法和 Java 几乎一致，用 `extends` 做上界约束（如 `K extends string | number`）。"
      },
      {
        syntax: 'Partial<Pick<User, "name" | "email">>',
        familiar: "从 User 提取指定字段并全设为可空的 Patch DTO",
        note: "5 大高频工具：`Readonly<T>` / `Partial<T>` / `Pick<T, K>` / `Omit<T, K>` / `Record<K, V>`。"
      }
    ],
    snippets: [
      {
        id: "ts-08-utils",
        title: "Partial + Pick 受控更新与 Record 分组",
        strictTs: true,
        expectedNote: "只覆盖允许字段并保持原对象不变",
        code: [
          "interface Profile {",
          "  readonly id: string;",
          "  name: string;",
          "  active: boolean;",
          "}",
          "",
          'type ProfilePatch = Partial<Pick<Profile, "name" | "active">>;',
          "",
          "function patchProfile(cur: Readonly<Profile>, patch: ProfilePatch): Profile {",
          "  return {",
          "    id: cur.id,",
          "    name: patch.name ?? cur.name,",
          "    active: patch.active ?? cur.active",
          "  };",
          "}",
          "",
          'const alice: Profile = { id: "u1", name: "Alice", active: true };',
          'console.log("更新后:", patchProfile(alice, { name: "Alice Chen" }));'
        ].join("\n")
      }
    ],
    pitfalls: [
      "所有 TS 类型（包括 `Readonly` / `Pick`）只在编译阶段检查，打包成 JS 后全部消失；后端接口仍要靠白名单代码防运行期多余字段越权。",
      "`Object.create(null)` 在 TS 下返回 `any`，需要显式写上目标类型注解并用 `Map` 往往更直观。"
    ],
    practiceProblemIds: ["ts-generic-groupby", "ts-utility-patch"]
  }
];

const LESSON_MAP = new Map<string, PracticeGuideLesson>(
  PRACTICE_GUIDE_LESSONS.map((lesson) => [lesson.id, lesson])
);

/** 按赛道过滤返回有序入门章节列表（不传 `trackId` 时返回全部） */
export function listPracticeGuideLessons(trackId?: string): PracticeGuideLesson[] {
  const list = trackId
    ? PRACTICE_GUIDE_LESSONS.filter((lesson) => lesson.trackId === trackId)
    : [...PRACTICE_GUIDE_LESSONS];
  return list.sort((a, b) => a.order - b.order);
}

/** 按章节 ID 获取入门章节详情 */
export function getPracticeGuideLessonById(id: string): PracticeGuideLesson | undefined {
  return LESSON_MAP.get(id);
}
