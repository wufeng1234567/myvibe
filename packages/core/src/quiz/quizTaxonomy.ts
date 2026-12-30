/**
 * 「题库刷题」(`quiz`) 题型与细分标签单一真源（闭集合精确匹配，禁用正则猜测）：
 * - 基础判分原语保持 5 种：single / multiple / judge / fill / short
 * - 主观题（short）通过精确子题型白名单映射展示名称、答题卡分组与角标
 * - 标签过滤与薄弱知识点统一剔除题型词、子题型词及全库 100% 覆盖的无效区分标签
 */
import type { QuizQuestion, QuizQuestionType } from "../schemas/index.js";

/** 5 种基础判分题型中文名 */
export const QUIZ_BASE_TYPE_LABELS: Readonly<Record<QuizQuestionType, string>> = {
  single: "单选题",
  multiple: "多选题",
  judge: "判断题",
  fill: "填空题",
  short: "主观题"
};

/** 筛选栏基础题型短名 */
export const QUIZ_BASE_TYPE_SHORT_LABELS: Readonly<Record<QuizQuestionType, string>> = {
  single: "单选",
  multiple: "多选",
  judge: "判断",
  fill: "填空",
  short: "主观"
};

/** 通用大类/基础题型标签（禁止进入筛选标签下拉与薄弱知识点） */
export const QUIZ_BASE_TYPE_TAGS: readonly string[] = [
  "单选题",
  "多选题",
  "判断题",
  "填空题",
  "选择题",
  "客观题",
  "主观题"
];

/** 主观题（short）细分展示题型精确闭集合（顺序即答题卡分组展示顺序） */
export const QUIZ_SHORT_SUBTYPES: readonly string[] = [
  "简答题",
  "编程题",
  "计算题",
  "设计题",
  "论述题",
  "案例分析",
  "作图题",
  "翻译题",
  "写作题"
];

/** 答题卡题型分组稳定顺序 */
export const QUIZ_ANSWER_GROUP_ORDER: readonly string[] = [
  "单选题",
  "多选题",
  "判断题",
  "填空题",
  ...QUIZ_SHORT_SUBTYPES,
  "主观题"
];

const SHORT_SUBTYPE_SET = new Set(QUIZ_SHORT_SUBTYPES);
const TYPE_AND_SUBTYPE_TAG_SET = new Set([...QUIZ_BASE_TYPE_TAGS, ...QUIZ_SHORT_SUBTYPES]);

/** 判断某标签是否为基础题型词或闭集合主观子题型词（精确匹配，避免误伤高频题/真题/练习题） */
export function isTypeOrSubtypeTag(tag: string): boolean {
  return TYPE_AND_SUBTYPE_TAG_SET.has(tag.trim());
}

/** 提取主观题的闭集合子题型；非 short 或未命中白名单返回 null */
export function resolveQuestionSubType(q: Pick<QuizQuestion, "type" | "tags">): string | null {
  if (q.type !== "short") return null;
  for (const raw of q.tags) {
    const trimmed = raw.trim();
    if (SHORT_SUBTYPE_SET.has(trimmed)) return trimmed;
  }
  return null;
}

/** 单一展示题型文案（卡片徽标、答题卡分组、Word/PDF 导出共用） */
export function resolveQuestionTypeLabel(q: Pick<QuizQuestion, "type" | "tags">): string {
  return resolveQuestionSubType(q) ?? QUIZ_BASE_TYPE_LABELS[q.type] ?? q.type;
}

/** 答题卡视觉点位语义分类 */
export function resolveQuestionTypeKind(q: Pick<QuizQuestion, "type" | "tags">): string {
  if (q.type !== "short") return q.type;
  const sub = resolveQuestionSubType(q);
  if (sub === "计算题") return "calc";
  if (sub === "设计题") return "design";
  if (sub === "编程题") return "code";
  return "short";
}

/**
 * 基于「全库题目」计算真正有筛选价值的标签：
 * - 剔除所有基础题型词与闭集合主观子题型词
 * - 剔除覆盖率 = 100% 的全库通用标签（如所有题目都带「老师资料」）
 */
export function computeFilterableQuizTags(questions: readonly Pick<QuizQuestion, "tags">[]): string[] {
  const total = questions.length;
  if (total === 0) return [];
  const counts = new Map<string, number>();
  for (const q of questions) {
    const seen = new Set<string>();
    for (const raw of q.tags) {
      const tag = raw.trim();
      if (!tag || isTypeOrSubtypeTag(tag) || seen.has(tag)) continue;
      seen.add(tag);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const out: string[] = [];
  for (const [tag, count] of counts) {
    if (count >= total) continue;
    out.push(tag);
  }
  return out.sort((a, b) => a.localeCompare(b, "zh-CN"));
}
