/**
 * 刷题纯函数辅助：多空填空读写、已答统计、展示字母映射、多选三态、
 * 关键词过滤与错题经验笔记 Markdown 生成。全部无副作用、可单测。
 */
import { QUIZ_ANSWER_GROUP_ORDER, QUIZ_BASE_TYPE_SHORT_LABELS, isTypeOrSubtypeTag } from "@myvibe/core/browser";
import type {
  QuizAnswerOutcome,
  QuizOption,
  QuizProgressRecord,
  QuizQuestion,
  QuizQuestionType
} from "@myvibe/core";
import { displayLetterAt, questionTypeKind, typeLabelFor } from "../quizViewHelpers.js";

export interface WeakTagInsight {
  tag: string;
  wrong: number;
  answered: number;
  accuracy: number;
}

export interface WrongBookStats {
  total: number;
  stillWrong: number;
  recovered: number;
  byType: Array<{ type: QuizQuestionType; label: string; count: number }>;
}

function isWrongRecord(rec: QuizProgressRecord | undefined): boolean {
  if (!rec) return false;
  return typeof rec.inWrongBook === "boolean" ? rec.inWrongBook : rec.lastCorrect === false;
}

/** 计算单题累计答错次数（主观题未自评的当次提交不计为错误） */
export function questionWrongCount(rec: QuizProgressRecord | undefined): number {
  if (!rec) return 0;
  const gradedAttempts = rec.lastCorrect === null ? Math.max(0, rec.attempts - 1) : rec.attempts;
  if (gradedAttempts <= 0) return rec.lastCorrect === false ? 1 : 0;
  const diff = gradedAttempts - rec.correctCount;
  if (diff > 0) return diff;
  return rec.lastCorrect === false ? 1 : 0;
}

/** 判定单题错题状态：still=仍答错，recovered=错题本内已改对，none=不在错题本 */
export function questionWrongStatus(rec: QuizProgressRecord | undefined): "still" | "recovered" | "none" {
  if (!rec || !isWrongRecord(rec)) return "none";
  return rec.lastCorrect === true ? "recovered" : "still";
}

/** 聚合错题本总量、仍答错/已改对拆分与题型分布 */
export function computeWrongBookStats(
  questions: readonly QuizQuestion[],
  progressRecords: Record<string, QuizProgressRecord>
): WrongBookStats {
  let total = 0;
  let stillWrong = 0;
  let recovered = 0;
  const counts = new Map<QuizQuestionType, number>();
  for (const q of questions) {
    const status = questionWrongStatus(progressRecords[q.id]);
    if (status === "none") continue;
    total += 1;
    if (status === "recovered") recovered += 1;
    else stillWrong += 1;
    counts.set(q.type, (counts.get(q.type) ?? 0) + 1);
  }
  const order: QuizQuestionType[] = ["single", "multiple", "judge", "fill", "short"];
  const byType = order
    .map((type) => ({ type, label: QUIZ_BASE_TYPE_SHORT_LABELS[type], count: counts.get(type) ?? 0 }))
    .filter((item) => item.count > 0);
  return { total, stillWrong, recovered, byType };
}

/** 按知识点标签聚合已答与错题统计，忽略通用题型标签，返回最薄弱的前 maxTags 项 */
export function computeWeakTagInsights(
  questions: readonly QuizQuestion[],
  progressRecords: Record<string, QuizProgressRecord>,
  maxTags = 3
): WeakTagInsight[] {
  const limit = Math.max(0, Math.floor(maxTags));
  if (limit === 0) return [];
  const stats = new Map<string, { wrong: number; answered: number }>();

  for (const q of questions) {
    const rec = progressRecords[q.id];
    if (!rec) continue;
    // 未自评的主观题（lastCorrect === null 且不在错题本）不计入薄弱/错误统计
    if (rec.lastCorrect === null && !rec.inWrongBook) continue;
    if (rec.attempts <= 0 && !rec.inWrongBook) continue;

    const tags = new Set<string>();
    for (const raw of q.tags) {
      const tag = raw.trim();
      if (!tag || isTypeOrSubtypeTag(tag)) continue;
      tags.add(tag);
    }
    if (tags.size === 0) continue;

    const isWrong = Boolean(rec.inWrongBook) || rec.lastCorrect === false || (rec.lastCorrect !== null && rec.attempts > rec.correctCount);
    for (const tag of tags) {
      const entry = stats.get(tag) ?? { wrong: 0, answered: 0 };
      entry.answered += 1;
      if (isWrong) entry.wrong += 1;
      stats.set(tag, entry);
    }
  }

  const insights: WeakTagInsight[] = [];
  for (const [tag, { wrong, answered }] of stats) {
    if (wrong <= 0) continue;
    const accuracy = answered > 0 ? Math.round(((answered - wrong) / answered) * 100) : 0;
    insights.push({ tag, wrong, answered, accuracy });
  }

  insights.sort(
    (a, b) =>
      a.accuracy - b.accuracy ||
      b.wrong - a.wrong ||
      b.answered - a.answered ||
      a.tag.localeCompare(b.tag, "zh-CN")
  );
  return insights.slice(0, limit);
}

export function buildAnswerSheetGroups(queue: string[], byId: Map<string, QuizQuestion>) {
  const map = new Map<string, Array<{ i: number; qid: string }>>();
  queue.forEach((qid, i) => {
    const q = byId.get(qid);
    if (!q) return;
    const label = typeLabelFor(q);
    map.set(label, [...(map.get(label) ?? []), { i, qid }]);
  });
  const labels = [
    ...QUIZ_ANSWER_GROUP_ORDER.filter((l) => map.has(l)),
    ...[...map.keys()].filter((l) => !QUIZ_ANSWER_GROUP_ORDER.includes(l))
  ];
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

function sortDisplayLabels(displayKeys: readonly string[], keys: readonly string[]): string[] {
  return keys
    .map((rawKey) => {
      const idx = displayKeys.findIndex((k) => k === rawKey || k.toUpperCase() === rawKey.toUpperCase());
      return { idx, label: idx >= 0 ? displayLetterAt(idx) : rawKey };
    })
    .sort(
      (a, b) =>
        (a.idx >= 0 ? a.idx : Number.MAX_SAFE_INTEGER) - (b.idx >= 0 ? b.idx : Number.MAX_SAFE_INTEGER) ||
        a.label.length - b.label.length ||
        a.label.localeCompare(b.label)
    )
    .map((item) => item.label);
}

/** 原始 option.key → 当前展示位置字母（A/B/C/D） */
export function optionDisplayLabel(displayKeys: string[], rawKey: string): string {
  const idx = displayKeys.findIndex((k) => k === rawKey || k.toUpperCase() === rawKey.toUpperCase());
  return idx >= 0 ? displayLetterAt(idx) : rawKey;
}

export function expectedDisplayLabels(q: QuizQuestion, displayKeys: string[], expected: string[]): string[] {
  if (q.type === "fill") return expected;
  if (q.type === "judge") return expected.map((k) => q.options.find((o) => o.key === k)?.text ?? k);
  return sortDisplayLabels(displayKeys, expected);
}

/** 按当前屏幕展示顺序提取带有效 explain 的选项解析行 */
export function buildOptionExplainRows(
  q: QuizQuestion,
  displayKeys: readonly string[]
): Array<{ key: string; letter: string; explain: string }> {
  const rows: Array<{ key: string; letter: string; explain: string }> = [];
  displayKeys.forEach((key, idx) => {
    const opt = q.options.find((o) => o.key === key) as (QuizOption & { explain?: string }) | undefined;
    const explain = typeof opt?.explain === "string" ? opt.explain.trim() : "";
    if (explain) rows.push({ key, letter: displayLetterAt(idx), explain });
  });
  return rows;
}

function isChoiceOrJudge(q: QuizQuestion): boolean {
  return q.type === "single" || q.type === "multiple" || q.type === "judge";
}

/** 仅当快照 optionKeys[qid] 与当前题目选项键集合与长度完全一致时保留，否则重置为题目默认顺序 */
export function reconcileSnapshotOptionKeys(
  snapOptionKeys: Record<string, string[]> | undefined,
  questionById: Map<string, QuizQuestion>,
  queue: readonly string[]
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const source = snapOptionKeys ?? {};
  for (const qid of queue) {
    const q = questionById.get(qid);
    if (!q) continue;
    const canonical = q.options.map((o) => o.key);
    const saved = source[qid];
    const canonicalSet = new Set(canonical);
    const valid =
      Array.isArray(saved) &&
      saved.length === canonical.length &&
      new Set(saved).size === canonicalSet.size &&
      saved.every((k) => canonicalSet.has(k));
    result[qid] = valid ? [...saved] : canonical;
  }
  return result;
}

/** 过滤选择/判断题快照答案中已不存在于当前 q.options 的过期键 */
export function reconcileSnapshotAnswers(
  snapAnswers: Record<string, string[]> | undefined,
  questionById: Map<string, QuizQuestion>
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [qid, selected] of Object.entries(snapAnswers ?? {})) {
    if (!Array.isArray(selected)) continue;
    const q = questionById.get(qid);
    if (!q || !isChoiceOrJudge(q)) {
      result[qid] = [...selected];
      continue;
    }
    const validKeys = new Set(q.options.map((o) => o.key));
    const filtered = selected.filter((k) => validKeys.has(k));
    if (filtered.length > 0) result[qid] = filtered;
  }
  return result;
}

/** 丢弃选择/判断题中 expected 含已不存在键的过期判题结果，避免渲染幽灵红项 */
export function reconcileSnapshotOutcomes(
  snapOutcomes: Record<string, QuizAnswerOutcome> | undefined,
  questionById: Map<string, QuizQuestion>
): Record<string, QuizAnswerOutcome> {
  const result: Record<string, QuizAnswerOutcome> = {};
  for (const [qid, outcome] of Object.entries(snapOutcomes ?? {})) {
    if (!outcome) continue;
    const q = questionById.get(qid);
    if (q && isChoiceOrJudge(q)) {
      const validKeys = new Set(q.options.map((o) => o.key));
      if (!Array.isArray(outcome.expected) || outcome.expected.some((k) => !validKeys.has(k))) continue;
    }
    result[qid] = q ? { ...outcome, explanation: q.explanation } : outcome;
  }
  return result;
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
  displayKeys?: string[];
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
      const optionByKey = new Map(q.options.map((o) => [o.key, o]));
      const orderedOptions: QuizOption[] = [];
      const seen = new Set<string>();
      const hasDisplayKeys = Boolean(it.displayKeys && it.displayKeys.length > 0);
      if (hasDisplayKeys) {
        for (const k of it.displayKeys!) {
          const opt = optionByKey.get(k);
          if (opt && !seen.has(opt.key)) {
            seen.add(opt.key);
            orderedOptions.push(opt);
          }
        }
        for (const opt of q.options) {
          if (!seen.has(opt.key)) {
            seen.add(opt.key);
            orderedOptions.push(opt);
          }
        }
      } else {
        orderedOptions.push(...q.options);
      }
      orderedOptions.forEach((o, optIdx) => {
        const label = hasDisplayKeys ? displayLetterAt(optIdx) : o.key;
        lines.push(`- ${label}. ${o.text}`);
        const rawExplain = (o as QuizOption & { explain?: string }).explain;
        const optExplain = typeof rawExplain === "string" ? rawExplain.trim() : "";
        if (optExplain) lines.push(`  - 解析：${optExplain}`);
      });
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
  if (q.type === "judge") return selectedKeys.map((k) => optionDisplayLabel(displayKeys, k)).join("、");
  return sortDisplayLabels(displayKeys, selectedKeys).join("、");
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

export interface ProgressOutcomeLike {
  attempts: number;
  correctCount: number;
  lastCorrect: boolean | null;
  lastResponse?: string[];
  selfAssessedCorrect?: boolean;
  lastOutcome?: {
    correct: boolean;
    expected: string[];
    normalizedResponse: string[];
    explanation: string;
  };
}

/**
 * 调整题量/筛选/排序后保留本轮作答现场，并用题库进度补齐新纳入题目的历史答题状态，
 * 避免出现「答题卡仍显示已答对/错，但中间题目卡片全变成未作答」的割裂。
 */
/**
 * 计算右侧答题卡单格状态（严格与当前轮次卡片 1:1 同步，绝不回退旧题库历史造成「错题专练全红 / 模拟考剧透」）。
 */
export function computeSheetStatus(params: {
  q: QuizQuestion | undefined;
  qid: string;
  outcomes: Record<string, QuizAnswerOutcome | undefined>;
  shortSubmittedIds: ReadonlySet<string> | readonly string[];
  isExam: boolean;
  examSubmitted: boolean;
  answers: Record<string, string[]>;
  fillAnswers: Record<string, string>;
}): "pending" | "correct" | "wrong" | "submitted" | "todo" {
  const { q, qid, outcomes, shortSubmittedIds, isExam, examSubmitted, answers, fillAnswers } = params;
  if (q && q.answer.length === 0) return "pending";
  const out = outcomes[qid];
  if (out && !out.pendingAnswer) return out.correct ? "correct" : "wrong";
  const hasShort = Array.isArray(shortSubmittedIds)
    ? shortSubmittedIds.includes(qid)
    : (shortSubmittedIds as ReadonlySet<string>).has(qid);
  if (hasShort) return "submitted";
  if (isExam && !examSubmitted && q && isQuestionAnswered(q, answers, fillAnswers)) return "submitted";
  return "todo";
}

export function mergePreservedRoundState(params: {
  bankId: string;
  nextQueue: readonly string[];
  prevQueue: readonly string[];
  prevCursor: number;
  nextOptionKeys: Record<string, string[]>;
  prevOptionKeys: Record<string, string[]>;
  prevAnswers: Record<string, string[]>;
  prevFillAnswers: Record<string, string>;
  prevOutcomes: Record<string, QuizAnswerOutcome>;
  prevShortSubmittedIds: readonly string[];
  questionById: Map<string, QuizQuestion>;
  progressRecords: Record<string, ProgressOutcomeLike | undefined>;
  /** 退出错题专练时传入在错题专练中重练过的题号，这些题强制以最新 progressRecords 为准 */
  overrideIds?: ReadonlySet<string>;
}): {
  cursor: number;
  optionKeys: Record<string, string[]>;
  answers: Record<string, string[]>;
  fillAnswers: Record<string, string>;
  outcomes: Record<string, QuizAnswerOutcome>;
  shortSubmittedIds: string[];
} {
  const {
    bankId, nextQueue, prevQueue, prevCursor, nextOptionKeys, prevOptionKeys,
    prevAnswers, prevFillAnswers, prevOutcomes, prevShortSubmittedIds,
    questionById, progressRecords, overrideIds
  } = params;
  const prevCurId = prevQueue[prevCursor];
  const cursorIdx = prevCurId ? nextQueue.indexOf(prevCurId) : -1;
  const shortSet = new Set(prevShortSubmittedIds);
  const optionKeys: Record<string, string[]> = {};
  const answers: Record<string, string[]> = {};
  const fillAnswers: Record<string, string> = {};
  const outcomes: Record<string, QuizAnswerOutcome> = {};
  const shortSubmittedIds: string[] = [];

  for (const id of nextQueue) {
    const q = questionById.get(id);
    if (!q) continue;

    // 保留已有题目当前的选项展示顺序，防止改题量时选项字母突然跳变
    optionKeys[id] = prevOptionKeys[id]?.length ? [...prevOptionKeys[id]] : (nextOptionKeys[id] ? [...nextOptionKeys[id]] : q.options.map((o) => o.key));

    const forceFresh = Boolean(overrideIds?.has(id));
    const fillCount = q.type === "fill" ? fillBlankCount(q) : 0;
    const hasLocalAnswer = !forceFresh && Boolean(prevAnswers[id]?.length);
    const hasLocalOutcome = !forceFresh && Boolean(prevOutcomes[id]);
    const hasLocalShort = !forceFresh && shortSet.has(id);
    const hasLocalFill =
      !forceFresh &&
      (q.type === "short"
        ? Boolean(prevFillAnswers[id])
        : fillCount > 1
          ? Array.from({ length: fillCount }, (_, i) => prevFillAnswers[fillSlotKey(id, i, fillCount)]).some(Boolean)
          : Boolean(prevFillAnswers[id]));

    if (hasLocalAnswer) answers[id] = [...prevAnswers[id]];
    if (hasLocalOutcome) outcomes[id] = prevOutcomes[id];
    if (hasLocalShort) shortSubmittedIds.push(id);
    if (q.type === "short" && hasLocalFill) {
      fillAnswers[id] = prevFillAnswers[id];
    } else if (q.type === "fill" && hasLocalFill) {
      for (let i = 0; i < fillCount; i += 1) {
        const slot = fillSlotKey(id, i, fillCount);
        if (prevFillAnswers[slot] !== undefined) fillAnswers[slot] = prevFillAnswers[slot];
      }
    }

    if (hasLocalOutcome || hasLocalAnswer || hasLocalFill || hasLocalShort) continue;

    // 新纳入的题目若题库进度里已有作答记录，直接还原卡片答题状态以与答题卡保持一致
    const rec = progressRecords[id];
    if (!rec || rec.attempts <= 0 || q.answer.length === 0) continue;
    const resp = rec.lastResponse ?? [];
    if (q.type === "short") {
      if (resp.length > 0) {
        fillAnswers[id] = resp.join("\n");
        shortSubmittedIds.push(id);
      }
      if (rec.lastOutcome && (rec.lastCorrect !== null || rec.selfAssessedCorrect !== undefined)) {
        outcomes[id] = {
          bankId,
          questionId: id,
          correct: rec.lastOutcome.correct,
          expected: [...rec.lastOutcome.expected],
          normalizedResponse: [...rec.lastOutcome.normalizedResponse],
          explanation: rec.lastOutcome.explanation,
          progress: rec as QuizAnswerOutcome["progress"]
        };
      }
    } else if (q.type === "fill") {
      for (let i = 0; i < fillCount; i += 1) {
        if (resp[i] !== undefined) fillAnswers[fillSlotKey(id, i, fillCount)] = resp[i];
      }
      if (rec.lastOutcome) {
        outcomes[id] = {
          bankId,
          questionId: id,
          correct: rec.lastOutcome.correct,
          expected: [...rec.lastOutcome.expected],
          normalizedResponse: [...rec.lastOutcome.normalizedResponse],
          explanation: rec.lastOutcome.explanation,
          progress: rec as QuizAnswerOutcome["progress"]
        };
      }
    } else {
      if (resp.length > 0) answers[id] = [...resp];
      if (rec.lastOutcome) {
        outcomes[id] = {
          bankId,
          questionId: id,
          correct: rec.lastOutcome.correct,
          expected: [...rec.lastOutcome.expected],
          normalizedResponse: [...rec.lastOutcome.normalizedResponse],
          explanation: rec.lastOutcome.explanation,
          progress: rec as QuizAnswerOutcome["progress"]
        };
      }
    }
  }

  return {
    cursor: cursorIdx >= 0 ? cursorIdx : 0,
    optionKeys,
    answers,
    fillAnswers,
    outcomes,
    shortSubmittedIds
  };
}
