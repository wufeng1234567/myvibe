/**
 * 题库导入/追加/示例导入与错题收集纯动作，供 useQuizController 调用。
 */
import type { QuizImportResult, QuizQuestion } from "@myvibe/core";
import { quizBridge } from "./quizBridge.js";
import { SAMPLE_QUIZ_BANK } from "./quizTemplates.js";
import { expectedDisplayLabels, readFillValues, userAnswerDisplay, type MistakeExportItem } from "./quizRoundHelpers.js";

export type ImportModalRequest =
  | { kind: "sample" }
  | {
      kind: "import";
      name: string;
      bankId?: string;
      description?: string;
      sourceFile?: string;
      tags?: string[];
      replace?: boolean;
      allowMissingAnswer?: boolean;
      questions: unknown[];
    }
  | { kind: "append"; bankId: string; allowMissingAnswer?: boolean; questions: unknown[] };

export async function executeImportRequest(req: ImportModalRequest): Promise<QuizImportResult> {
  const bridge = quizBridge();
  if (req.kind === "sample") {
    return bridge.importQuizBank({
      name: SAMPLE_QUIZ_BANK.name,
      description: SAMPLE_QUIZ_BANK.description,
      sourceFile: SAMPLE_QUIZ_BANK.sourceFile,
      tags: SAMPLE_QUIZ_BANK.tags,
      questions: SAMPLE_QUIZ_BANK.questions
    });
  }
  if (req.kind === "append") {
    return bridge.appendQuizQuestions({
      bankId: req.bankId,
      allowMissingAnswer: Boolean(req.allowMissingAnswer),
      questions: req.questions
    });
  }
  const cleanId = (req.bankId ?? "").trim().toLowerCase();
  return bridge.importQuizBank({
    ...(cleanId ? { bankId: cleanId } : {}),
    name: req.name.trim() || "导入的题库",
    description: req.description ?? "",
    sourceFile: req.sourceFile,
    tags: req.tags,
    replace: Boolean(req.replace),
    allowMissingAnswer: Boolean(req.allowMissingAnswer),
    questions: req.questions
  });
}

/** 收集指定范围内答错的题目（优先看本轮 outcome，无 outcome 时回退全局错题 id） */
export function collectMistakeItems(params: {
  questions: QuizQuestion[];
  scopeIds?: string[];
  fallbackWrongIds: string[];
  outcomes: Record<string, { correct: boolean; pendingAnswer?: boolean; explanation?: string; normalizedResponse?: string[] } | undefined>;
  answers: Record<string, string[]>;
  fillAnswers: Record<string, string>;
  optionKeys: Record<string, string[]>;
}): MistakeExportItem[] {
  const { questions, scopeIds, fallbackWrongIds, outcomes, answers, fillAnswers, optionKeys } = params;
  const idFilter = scopeIds ? new Set(scopeIds) : null;
  const isBankScope = idFilter === null;
  const items: MistakeExportItem[] = [];
  for (const q of questions) {
    if (idFilter && !idFilter.has(q.id)) continue;
    if (q.answer.length === 0) continue;
    const outcome = outcomes[q.id];
    if (outcome?.pendingAnswer) continue;
    const inWrongBook = fallbackWrongIds.includes(q.id);
    const isWrong = outcome
      ? outcome.correct === false || (isBankScope && inWrongBook)
      : inWrongBook;
    if (!isWrong) continue;
    const displayKeys = optionKeys[q.id] ?? q.options.map((o) => o.key);
    const userText = outcome?.normalizedResponse && q.type !== "short"
      ? (q.type === "fill" ? outcome.normalizedResponse.join(" ｜ ") : outcome.normalizedResponse.map((k) => expectedDisplayLabels(q, displayKeys, [k])[0]).join("、"))
      : userAnswerDisplay(q, answers[q.id] || [], readFillValues(q, fillAnswers), displayKeys);
    const expectedText = q.type === "short"
      ? (q.explanation || q.answer.join("\n")).slice(0, 600)
      : expectedDisplayLabels(q, displayKeys, q.answer).join(" / ");
    items.push({
      q,
      userResponseText: userText || outcome?.normalizedResponse?.join(" ｜ ") || "",
      expectedText,
      explanation: q.explanation || outcome?.explanation || "",
      displayKeys
    });
  }
  return items;
}
