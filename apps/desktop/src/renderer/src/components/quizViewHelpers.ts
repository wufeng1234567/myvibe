/**
 * QuizView 纯展示辅助：题型文案、标签过滤、确定性 mulberry32 选项洗牌。
 * 富文本渲染统一迁至 quiz/quizRichText.ts 并在此重导出保持兼容。
 */
import type { QuizQuestion } from "@myvibe/core";
import { escapeQuizHtml, quizRichHtml } from "./quiz/quizRichText.js";

export { escapeQuizHtml, quizRichHtml };

export const QUIZ_TYPE_LABELS: Record<string, string> = {
  single: "单选题",
  multiple: "多选题",
  judge: "判断题",
  fill: "填空题",
  short: "主观题"
};

export function typeLabelFor(q: QuizQuestion): string {
  if (q.type === "short") {
    const sub = q.tags.find((t) => ["简答题", "计算题", "设计题"].includes(t));
    return sub ?? "主观题";
  }
  return QUIZ_TYPE_LABELS[q.type] ?? q.type;
}

export function visibleTags(q: QuizQuestion): string[] {
  const used = typeLabelFor(q);
  return q.tags.filter((t) => t !== used);
}

export function questionTypeKind(q: QuizQuestion): string {
  if (q.type === "short") {
    if (q.tags.includes("计算题")) return "calc";
    if (q.tags.includes("设计题")) return "design";
    return "short";
  }
  return q.type;
}

export function questionTypeShort(q: QuizQuestion): string {
  const kind = questionTypeKind(q);
  return (
    { single: "单", multiple: "多", judge: "判", fill: "填", short: "简", calc: "计", design: "设" } as Record<string, string>
  )[kind] ?? "?";
}

/** mulberry32 确定性伪随机生成器（返回 [0,1)） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 确定性 Fisher–Yates 洗牌：同 seed 结果完全一致（替代 Math.random） */
export function shuffleOptionKeys(keys: string[], seed = 1): string[] {
  const arr = [...keys];
  const rng = mulberry32(seed);
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isSameOptionOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, idx) => item === b[idx]);
}

/** 生成与上一轮不同的非零 32 位随机种子 */
export function nextQuizShuffleSeed(prevSeed = 0, rng: () => number = Math.random): number {
  const prev = prevSeed >>> 0;
  let next = (Math.floor(rng() * 0x7fffffff) || 1) >>> 0;
  if (next === prev) next = ((next % 0x7fffffff) + 1) >>> 0;
  return next;
}

/** 重新洗牌选项：选项数 >= 3 时避开指定旧顺序（原序/上次乱序），避免重勾看起来没变化 */
export function reshuffleOptionKeys(
  keys: string[],
  seed: number,
  avoidOrders: readonly (readonly string[])[] = []
): string[] {
  const baseSeed = seed >>> 0 || 1;
  let candidate = shuffleOptionKeys(keys, baseSeed);
  if (keys.length < 3 || avoidOrders.length === 0) return candidate;
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    if (!avoidOrders.some((order) => isSameOptionOrder(candidate, order))) return candidate;
    candidate = shuffleOptionKeys(keys, (baseSeed + Math.imul(attempt, 0x9e3779b1)) >>> 0 || attempt);
  }
  return candidate;
}

/** 展示位置序号 → A/B/C/D（超过 26 个顺延 AA/AB） */
export function displayLetterAt(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}
