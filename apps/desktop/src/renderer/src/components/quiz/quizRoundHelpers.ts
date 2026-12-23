/**
 * 刷题纯函数辅助：多空填空读写、已答统计、展示字母映射、多选三态、
 * 关键词过滤与错题经验笔记 Markdown 生成。全部无副作用、可单测。
 */
import type { QuizAnswerOutcome, QuizQuestion } from "@myvibe/core";
import { displayLetterAt, questionTypeKind, typeLabelFor } from "../quizViewHelpers.js";

const ANSWER_GROUP_ORDER = ["单选题", "多选题", "判断题", "填空题", "简答题", "计算题", "设计题"];

export function buildAnswerSheetGroups(queue: string[], byId: Map<string, QuizQuestion>) {
  const map = new Map<string, Array<{ i: number; qid: string }>>();
  queue.forEach((qid, i) => {
    const q = byId.get(qid);
    if (!q) return;
    const label = typeLabelFor(q);
    map.set(label, [...(map.get(label) ?? []), { i, qid }]);
  });
  const labels = [...ANSWER_GROUP_ORDER.filter((l) => map.has(l)), ...[...map.keys()].filter((l) => !ANSWER_GROUP_ORDER.includes(l))];
  return labels.map((label) => ({
    label,
    kind: questionTypeKind(byId.get(map.get(label)![0].qid)!),
    items: map.get(label)!
  }));
}

export function formatLastAnsweredAt(records: Record<string, { lastAnsweredAt?: string }>): string {
  let latest = "";
  for (const rec of Object.values(records)) if (rec.lastAnsweredAt && rec.lastAnsweredAt > latest) latest = rec.lastAnsweredAt;
  if (!latest) return "—";
  const d = new Date(latest);
  return Number.isNaN(d.getTime()) ? latest : d.toLocaleString("zh-CN", { hour12: false });
}

export type QuestionWithBlanks = QuizQuestion & { fillBlanks?: number };

export function fillBlankCount(q: QuizQuestion): number {
  const n = (q as QuestionWithBlanks).fillBlanks;
  if (q.type !== "fill") return 0;
  return typeof n === "number" && Number.isFinite(n) && n > 1 ? Math.min(16, Math.floor(n)) : 1;
}

/** 单空沿用 qid 键保持快照兼容；多空用 qid#0 / qid#1 存进 fillAnswers: Record<string,string> */
export function fillSlotKey(qid: string, index: number, blankCount: number): string {
  return blankCount > 1 ? `${qid}#${index}` : qid;
}

export function readFillValues(q: QuizQuestion, fillAnswers: Record<string, string>): string[] {
  const n = fillBlankCount(q) || 1;
  return Array.from({ length: n }, (_, i) => fillAnswers[fillSlotKey(q.id, i, n)] ?? "");
}

export function fillPayloadFor(q: QuizQuestion, fillAnswers: Record<string, string>): string | string[] {
  const n = fillBlankCount(q);
  const vals = readFillValues(q, fillAnswers);
  return n > 1 ? vals.map((v) => v.trim()) : vals[0] ?? "";
}

export function isQuestionAnswered(
  q: QuizQuestion,
  answers: Record<string, string[]>,
  fillAnswers: Record<string, string>
): boolean {
  if (q.type === "short" || q.type === "fill") {
    const vals = q.type === "short" ? [fillAnswers[q.id] ?? ""] : readFillValues(q, fillAnswers);
    return vals.every((v) => Boolean(v.trim()));
  }
  return (answers[q.id] || []).length > 0;
}

/** 原始 option.key → 当前展示位置字母（A/B/C/D） */
export function optionDisplayLabel(displayKeys: string[], rawKey: string): string {
  const idx = displayKeys.findIndex((k) => k === rawKey || k.toUpperCase() === rawKey.toUpperCase());
  return idx >= 0 ? displayLetterAt(idx) : rawKey;
}

export function expectedDisplayLabels(q: QuizQuestion, displayKeys: string[], expected: string[]): string[] {
  if (q.type === "fill") return expected;
  return expected.map((k) => optionDisplayLabel(displayKeys, k));
}

export function isExpectedOption(q: QuizQuestion, outcome: QuizAnswerOutcome | undefined, key: string): boolean {
  const expected = outcome ? outcome.expected : q.answer;
  return expected.some((e) => e === key || e.toUpperCase() === key.toUpperCase());
}

/** 选项 CSS 状态：多选细分 selected-right / selected-wrong / missed；单选判断沿用 right/wrong；背题模式直接高亮正确项 */
export function optionStateClass(
  q: QuizQuestion,
  key: string,
  selectedKeys: string[],
  outcome: QuizAnswerOutcome | undefined,
  graded: boolean,
  reviewMode = false
): string {
  if (reviewMode) {
    if (q.answer.length === 0) return "";
    const exp = isExpectedOption(q, undefined, key);
    return exp ? (q.type === "multiple" ? "selected-right" : "right") : "";
  }
  const chosen = selectedKeys.includes(key);
  if (!graded || !outcome || outcome.pendingAnswer) return chosen ? "selected" : "";
  const exp = isExpectedOption(q, outcome, key);
  if (q.type === "multiple") {
    if (chosen && exp) return "selected-right";
    if (chosen && !exp) return "selected-wrong";
    if (!chosen && exp) return "missed";
    return "";
  }
  const parts: string[] = [];
  if (chosen) parts.push("selected");
  if (exp) parts.push("right");
  else if (chosen) parts.push("wrong");
  return parts.join(" ");
}

export function matchesKeyword(q: QuizQuestion, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return true;
  const hay = [
    q.stem,
    q.explanation,
    q.source,
    ...q.tags,
    ...q.answer,
    ...q.options.map((o) => `${o.key} ${o.text}`)
  ]
    .join("\n")
    .toLowerCase();
  return kw.split(/\s+/).every((part) => hay.includes(part));
}

export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export interface MistakeExportItem {
  q: QuizQuestion;
  userResponseText: string;
  expectedText: string;
  explanation: string;
}

export function buildMistakesMarkdown(
  bankName: string,
  sourceFile: string,
  items: MistakeExportItem[]
): string {
  const date = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# 刷题错题复盘：${bankName}`,
    "",
    `- **题库**：${bankName}`,
    ...(sourceFile ? [`- **来源文件**：${sourceFile}`] : []),
    `- **导出日期**：${date}`,
    `- **错题数量**：${items.length}`,
    "",
    "---",
    ""
  ];
  items.forEach((it, idx) => {
    const { q } = it;
    lines.push(`## ${idx + 1}. [${typeLabelFor(q)}] ${q.stem}`, "");
    if (q.options.length > 0) {
      for (const o of q.options) lines.push(`- ${o.key}. ${o.text}`);
      lines.push("");
    }
    lines.push(`- **我的作答**：${it.userResponseText || "（未作答）"}`);
    lines.push(`- **正确答案 / 参考答案**：${it.expectedText || "见解析"}`);
    if (q.source) lines.push(`- **题目来源**：${q.source}`);
    if (q.tags.length) lines.push(`- **标签**：${q.tags.join("、")}`);
    if (it.explanation.trim()) lines.push("", "### 解析与要点", "", it.explanation.trim());
    lines.push("", "---", "");
  });
  return lines.join("\n");
}

export function userAnswerDisplay(
  q: QuizQuestion,
  selectedKeys: string[],
  fillValues: string[],
  displayKeys: string[]
): string {
  if (q.type === "short" || q.type === "fill") return fillValues.filter((v) => v.trim()).join(" ｜ ");
  return selectedKeys.map((k) => optionDisplayLabel(displayKeys, k)).join("、");
}

/** 逐题/筛选模式下按匹配下标序列前后步进 */
export function stepMatchingIndex(
  matchedIndices: readonly number[],
  current: number,
  direction: -1 | 1,
  queueLength: number
): number {
  if (matchedIndices.length === 0) return current;
  const pos = matchedIndices.indexOf(current);
  if (direction === -1) {
    if (pos > 0) return matchedIndices[pos - 1];
    const before = matchedIndices.filter((i) => i < current);
    return before.length > 0 ? before[before.length - 1] : matchedIndices[0];
  }
  if (pos >= 0 && pos < matchedIndices.length - 1) return matchedIndices[pos + 1];
  const after = matchedIndices.filter((i) => i > current);
  if (after.length > 0) return after[0];
  return pos === matchedIndices.length - 1 ? queueLength : matchedIndices[0];
}

/** 从当前题之后环形查找下一道待作答题（跳过已完成与待补答案题），找不到返回 -1 */
export function findNextUnansweredIndex(
  queue: readonly string[],
  cursor: number,
  statusOf: (qid: string) => string
): number {
  const n = queue.length;
  if (n === 0) return -1;
  if (cursor < 0 || cursor >= n) {
    return queue.findIndex((qid) => statusOf(qid) === "todo");
  }
  if (n === 1) return -1;
  for (let offset = 1; offset < n; offset += 1) {
    const idx = (cursor + offset) % n;
    if (statusOf(queue[idx]) === "todo") return idx;
  }
  return -1;
}
