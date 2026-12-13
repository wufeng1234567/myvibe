/**
 * 「古法编程」(`practice`) 题目与入门课程前置/进阶双向关联图谱（零 `node:*` 依赖，浏览器安全）：
 * - 为全部 19 道内置题定义严格无环的前置语法章节与前置题目链，自动反推进阶下一题
 * - 为 AI 自定义题目按 `category` / `tags` 智能推荐最贴近的前置入门章节
 */
import {
  getPracticeGuideLessonById,
  type PracticeGuideLesson
} from "./practiceGuideLessons.js";

/** 单题关联声明 */
export interface ProblemLearningLinkSpec {
  prerequisiteLessonIds: string[];
  prerequisiteProblemIds: string[];
  pathHint?: string;
}

/** 解析后的相关题目跳转项 */
export interface ResolvedRelatedProblem {
  id: string;
  title: string;
  difficulty: string;
  solved: boolean;
}

/** 单题完整学习路径（前置语法 + 前置题目 + 进阶后续题） */
export interface ProblemLearningPath {
  prerequisiteLessons: PracticeGuideLesson[];
  prerequisiteProblems: ResolvedRelatedProblem[];
  nextProblems: ResolvedRelatedProblem[];
  pathHint?: string;
}

/** 内置 19 题无环学习前置关系映射 */
export const BUILTIN_PROBLEM_LEARNING_LINKS: Record<string, ProblemLearningLinkSpec> = {
  "ts-price-format": {
    prerequisiteLessonIds: ["ts-01-basics", "ts-02-functions"],
    prerequisiteProblemIds: [],
    pathHint: "第 1 题热身：练熟基础类型、可选参数默认值（??）与数字边界校验"
  },
  "ts-user-badge": {
    prerequisiteLessonIds: ["ts-03-objects", "ts-05-unions-narrowing"],
    prerequisiteProblemIds: ["ts-price-format"],
    pathHint: "学会字符串字面量联合 + switch 返回结构化对象"
  },
  "ts-readonly-filter": {
    prerequisiteLessonIds: ["ts-03-objects", "ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["ts-price-format"],
    pathHint: "掌握为什么 readonly 禁止原地 sort() 以及 filter/sort/map 不可变写法"
  },
  "ts-type-narrowing": {
    prerequisiteLessonIds: ["ts-05-unions-narrowing", "ts-07-unknown-guards"],
    prerequisiteProblemIds: ["ts-user-badge"],
    pathHint: "从已知字面量联合进阶到零信任 unknown 收窄与类型守卫"
  },
  "ts-discriminated-result": {
    prerequisiteLessonIds: ["ts-04-arrays-readonly", "ts-06-discriminated-never"],
    prerequisiteProblemIds: ["ts-user-badge", "ts-readonly-filter"],
    pathHint: "综合运用只读数组遍历、判别字段收窄与 assertNever 防漏检查"
  },
  "ts-generic-groupby": {
    prerequisiteLessonIds: ["ts-04-arrays-readonly", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["ts-readonly-filter"],
    pathHint: "将泛型函数与 Object.hasOwn 原型链隔离结合解决工程坑"
  },
  "ts-utility-patch": {
    prerequisiteLessonIds: ["ts-07-unknown-guards", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["ts-type-narrowing"],
    pathHint: "理解编译期 Utility Types 擦除后，如何靠运行期白名单守住安全边界"
  },
  "node-concurrency-pool": {
    prerequisiteLessonIds: ["ts-04-arrays-readonly", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["ts-readonly-filter"],
    pathHint: "基于泛型只读输入与 Promise 并发控制下标保序"
  },
  "node-onion-compose": {
    prerequisiteLessonIds: ["ts-02-functions", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["node-concurrency-pool"],
    pathHint: "深入高阶函数返回函数、闭包状态隔离与 Promise 错误冒泡"
  },
  "node-retry-timeout": {
    prerequisiteLessonIds: ["ts-02-functions", "ts-07-unknown-guards", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["ts-type-narrowing"],
    pathHint: "用 unknown 捕获异步异常并在重试循环里精确判断短路条件"
  },
  "node-csv-line-parser": {
    prerequisiteLessonIds: ["ts-01-basics", "ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["ts-readonly-filter"],
    pathHint: "运用基础字符串扫描与数组状态累加处理复杂边界"
  },
  "node-singleflight-refresh": {
    prerequisiteLessonIds: ["ts-02-functions", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["node-concurrency-pool"],
    pathHint: "在异步限流思路基础上用闭包共享同一个在途 Promise"
  },
  "node-sliding-window-limiter": {
    prerequisiteLessonIds: ["ts-03-objects", "ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["ts-readonly-filter"],
    pathHint: "以 Map 与只读配置对象实现工程限流策略"
  },
  "algo-two-sum": {
    prerequisiteLessonIds: ["ts-02-functions", "ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["ts-price-format"],
    pathHint: "严格模式下安全下标读取 + Map 一次遍历查找"
  },
  "algo-valid-parentheses": {
    prerequisiteLessonIds: ["ts-01-basics", "ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["ts-price-format"],
    pathHint: "用数组模拟栈并在严格模式下安全判空配对"
  },
  "algo-longest-unique-substr": {
    prerequisiteLessonIds: ["ts-01-basics", "ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["algo-two-sum"],
    pathHint: "从单次 Map 查重延伸到双指针滑动窗口"
  },
  "algo-merge-intervals": {
    prerequisiteLessonIds: ["ts-04-arrays-readonly"],
    prerequisiteProblemIds: ["ts-readonly-filter"],
    pathHint: "只读元组深拷贝排序后线性合并区间"
  },
  "algo-lru-cache": {
    prerequisiteLessonIds: ["ts-03-objects", "ts-08-generics-utils"],
    prerequisiteProblemIds: ["algo-two-sum"],
    pathHint: "结合泛型类方法接口与 Map 有序语义手写缓存"
  },
  "algo-level-order-traversal": {
    prerequisiteLessonIds: ["ts-03-objects", "ts-05-unions-narrowing"],
    prerequisiteProblemIds: ["algo-valid-parentheses"],
    pathHint: "递归结构接口（TreeNode | null）配合空值收窄按层遍历"
  }
};

function isSolvedStatus(status?: string): boolean {
  return status === "solved" || status === "blind_mastered";
}

function inferCustomLessonIds(category: string, tags: readonly string[]): string[] {
  const joined = tags.join(" ").toLowerCase();
  const picked: string[] = [];
  const add = (id: string): void => {
    if (!picked.includes(id)) picked.push(id);
  };
  if (/(unknown|guard|narrow)/.test(joined)) add("ts-07-unknown-guards");
  if (/(never|discriminated|exhaust)/.test(joined)) add("ts-06-discriminated-never");
  if (/(generic|utility|pick|partial|omit)/.test(joined)) add("ts-08-generics-utils");
  if (/(readonly|array|immut|sort|tuple|stack|queue)/.test(joined)) add("ts-04-arrays-readonly");
  if (/(union|literal|enum)/.test(joined)) add("ts-05-unions-narrowing");
  if (picked.length < 2 && category === "node_engineering") add("ts-02-functions");
  if (picked.length < 2 && category === "algorithm") add("ts-04-arrays-readonly");
  if (picked.length < 2) add("ts-03-objects");
  if (picked.length < 2) add("ts-02-functions");
  return picked.slice(0, 2);
}

function buildReverseNextMap(): Map<string, string[]> {
  const nextMap = new Map<string, string[]>();
  for (const [problemId, spec] of Object.entries(BUILTIN_PROBLEM_LEARNING_LINKS)) {
    for (const prereqId of spec.prerequisiteProblemIds) {
      const list = nextMap.get(prereqId);
      if (list) list.push(problemId);
      else nextMap.set(prereqId, [problemId]);
    }
  }
  return nextMap;
}

const REVERSE_NEXT_MAP = buildReverseNextMap();

/** 解析任意题目在当前题库中的前置语法章节、前置题目与进阶后续题目 */
export function resolveProblemLearningPath(
  problem: { id: string; category: string; tags?: readonly string[] },
  catalog: readonly { id: string; title: string; difficulty: string; status?: string }[]
): ProblemLearningPath {
  const catalogById = new Map(catalog.map((item) => [item.id, item]));
  const spec = BUILTIN_PROBLEM_LEARNING_LINKS[problem.id];
  const lessonIds = spec ? spec.prerequisiteLessonIds : inferCustomLessonIds(problem.category, problem.tags ?? []);

  const prerequisiteLessons: PracticeGuideLesson[] = [];
  for (const lid of lessonIds) {
    const lesson = getPracticeGuideLessonById(lid);
    if (lesson) prerequisiteLessons.push(lesson);
  }

  const toRelated = (id: string): ResolvedRelatedProblem | null => {
    const entry = catalogById.get(id);
    if (!entry) return null;
    return {
      id: entry.id,
      title: entry.title,
      difficulty: entry.difficulty,
      solved: isSolvedStatus(entry.status)
    };
  };

  const prerequisiteProblems: ResolvedRelatedProblem[] = [];
  if (spec) {
    for (const pid of spec.prerequisiteProblemIds) {
      const resolved = toRelated(pid);
      if (resolved) prerequisiteProblems.push(resolved);
    }
  }

  const nextProblems: ResolvedRelatedProblem[] = [];
  const nextIds = REVERSE_NEXT_MAP.get(problem.id) ?? [];
  for (const nid of nextIds) {
    const resolved = toRelated(nid);
    if (resolved) nextProblems.push(resolved);
  }

  return {
    prerequisiteLessons,
    prerequisiteProblems,
    nextProblems,
    ...(spec?.pathHint ? { pathHint: spec.pathHint } : {})
  };
}
