/**
 * 「题库刷题」(`quiz`) 进阶写操作层（从 quizStore.ts 抽出的低耦合增量能力）：
 * - selfAssessQuizShortAnswer：主观题自评（可反复改评，不增加 attempts，保留用户原始作答）
 * - updateQuizQuestion：单题编辑（只改传入字段，保留既有进度）
 * - appendQuizQuestions：增量追加题目（保留已有进度与既有题目，指纹去重）
 * - toggleQuizFavorite：收藏星标切换（与作答进度解耦）
 */
import {
  QUIZ_BANK_ID_RE,
  QuizQuestionSchema,
  type QuizAnswerOutcome,
  type QuizBankMeta,
  type QuizFavoriteToggleResult,
  type QuizImportIssue,
  type QuizImportResult,
  type QuizProgressRecord,
  type QuizQuestion,
  type QuizQuestionPatch
} from "../schemas/index.js";
import {
  cleanQuizText,
  normalizeQuizAnswers,
  normalizeQuizOptions,
  normalizeQuizQuestionDrafts,
  quizQuestionFingerprint,
  stripQuizQuestionNumber
} from "./quizNormalize.js";
import {
  getQuizBankDetail,
  loadProgress,
  materializeQuizImages,
  readBankIndex,
  saveProgress,
  summarize,
  writeBankFile,
  writeBankIndex
} from "./quizStore.js";

/** 把最新 meta 写回 banks.json 索引 */
function syncBankMeta(root: string, meta: QuizBankMeta): void {
  writeBankIndex(
    root,
    readBankIndex(root).map((b) => (b.id === meta.id ? meta : b))
  );
}

/**
 * 主观题自评：只更新自评结论与 correctCount，不增加 attempts、不改 lastResponse。
 * 支持反复改评（对→错 / 错→对 / 对→对 / 错→错 都能把 correctCount 校准回来）。
 */
export function selfAssessQuizShortAnswer(
  root: string,
  payload: { bankId: string; questionId: string; correct: boolean }
): QuizAnswerOutcome {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  const question = detail.questions.find((q) => q.id === payload.questionId);
  if (!question) throw new Error(`未找到题目：${payload.questionId}`);
  if (question.type !== "short") throw new Error(`题目 ${payload.questionId} 不是主观题`);

  const progressAll = loadProgress(root);
  const bankProgress = progressAll[payload.bankId] ?? {};
  const prev = bankProgress[payload.questionId];
  if (!prev || !prev.lastResponse?.length) throw new Error("请先提交作答，再进行自评");

  const nowCorrect = Boolean(payload.correct);
  const wasCorrect = prev.selfAssessedCorrect === true;
  let correctCount = prev.correctCount;
  if (wasCorrect && !nowCorrect) correctCount = Math.max(0, correctCount - 1);
  else if (!wasCorrect && nowCorrect) correctCount += 1;

  const referenceAnswer = question.explanation || question.answer.join("\n");
  const record: QuizProgressRecord = {
    ...prev,
    questionId: payload.questionId,
    attempts: prev.attempts,
    correctCount,
    lastCorrect: nowCorrect,
    lastAnsweredAt: prev.lastAnsweredAt ?? new Date().toISOString(),
    lastResponse: prev.lastResponse,
    selfAssessedCorrect: nowCorrect,
    lastOutcome: {
      correct: nowCorrect,
      expected: [...question.answer],
      normalizedResponse: [...prev.lastResponse],
      explanation: referenceAnswer
    }
  };
  bankProgress[payload.questionId] = record;
  progressAll[payload.bankId] = bankProgress;
  saveProgress(root, progressAll);

  return {
    bankId: payload.bankId,
    questionId: payload.questionId,
    correct: nowCorrect,
    expected: [...question.answer],
    normalizedResponse: [...prev.lastResponse],
    explanation: referenceAnswer,
    progress: record
  };
}

/**
 * 单题编辑：只更新传入字段；改选项时校验答案 key 仍有效，未补 answer 则拒绝以免答案悬空。
 * 待补答案题（answer: []）可先改题干/选项，再通过 patch.answer 回填答案恢复判分。
 */
export function updateQuizQuestion(
  root: string,
  payload: { bankId: string; questionId: string; patch?: QuizQuestionPatch }
): QuizQuestion {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  const index = detail.questions.findIndex((q) => q.id === payload.questionId);
  if (index < 0) throw new Error(`未找到题目：${payload.questionId}`);
  const current = detail.questions[index];
  const patch = payload.patch ?? {};
  const next: QuizQuestion = {
    ...current,
    options: [...current.options],
    answer: [...current.answer],
    tags: [...current.tags]
  };

  if (patch.stem !== undefined) {
    const stem = stripQuizQuestionNumber(cleanQuizText(patch.stem));
    if (!stem) throw new Error("题干不能为空");
    next.stem = stem.slice(0, 20000);
  }
  if (patch.explanation !== undefined) next.explanation = cleanQuizText(patch.explanation).slice(0, 20000);
  if (patch.source !== undefined) next.source = cleanQuizText(patch.source).slice(0, 300);
  if (patch.tags !== undefined) {
    const tags = Array.isArray(patch.tags) ? patch.tags : [];
    next.tags = [...new Set(tags.map((t) => cleanQuizText(t)).filter(Boolean))].slice(0, 16);
  }

  const choiceLike = next.type === "single" || next.type === "multiple" || next.type === "judge";
  if (patch.options !== undefined && choiceLike) {
    const options = normalizeQuizOptions(patch.options);
    if (options.length < 2) throw new Error("选择题至少需要 2 个选项");
    next.options = options;
  }

  if (patch.answer !== undefined) {
    const { answers, issues } = normalizeQuizAnswers(patch.answer, next.type, next.options, next.fillBlanks);
    if (answers.length === 0) throw new Error(`答案无效：${issues.join("；") || "无法识别"}`);
    next.answer = answers;
    if (next.type === "single" && answers.length > 1) next.type = "multiple";
  } else if (patch.options !== undefined && (next.type === "single" || next.type === "multiple")) {
    const keys = new Set(next.options.map((o) => o.key.toUpperCase()));
    const missing = next.answer.filter((a) => !keys.has(a.toUpperCase()));
    if (missing.length > 0) throw new Error(`答案 ${missing.join("、")} 在新选项中不存在，请同时修改 answer`);
  }

  const saved = QuizQuestionSchema.parse({ ...next });
  const questions = detail.questions.map((q, i) => (i === index ? saved : q));
  const meta: QuizBankMeta = { ...detail.meta, updatedAt: new Date().toISOString() };
  writeBankFile(root, meta, questions);
  syncBankMeta(root, meta);
  return saved;
}

/**
 * 增量追加题目：保留已有题目与既有作答进度，新题只做指纹去重后追加到队尾。
 * allowMissingAnswer 默认 false；为 true 时缺答案题以 answer: [] 追加并在 issues 提示「待补答案」。
 */
export function appendQuizQuestions(
  root: string,
  payload: { bankId: string; questions: unknown[]; allowMissingAnswer?: boolean }
): QuizImportResult {
  const bankId = String(payload?.bankId ?? "");
  if (!QUIZ_BANK_ID_RE.test(bankId)) throw new Error(`bankId 不合法：${bankId}`);
  const detail = getQuizBankDetail(root, bankId);
  if (!detail) throw new Error(`未找到题库：${bankId}`);
  if (!Array.isArray(payload.questions) || payload.questions.length === 0) {
    throw new Error("questions 不能为空");
  }

  const normalized = normalizeQuizQuestionDrafts(payload.questions, {
    allowMissingAnswer: payload.allowMissingAnswer === true
  });
  const issues: QuizImportIssue[] = [...normalized.issues];
  if (normalized.questions.length === 0) {
    const first = normalized.issues
      .slice(0, 3)
      .map((i) => `#${i.index + 1}: ${i.message}`)
      .join(" | ");
    throw new Error(`没有可用题目（全部被清洗丢弃）：${first}`);
  }

  const existing = detail.questions;
  const seenFingerprints = new Set(existing.map((q) => quizQuestionFingerprint(q)));
  const usedIds = new Set(existing.map((q) => q.id));
  let nextOrder = existing.reduce((max, q) => Math.max(max, q.order + 1), 0);
  const appended: QuizQuestion[] = [];
  let duplicates = 0;

  normalized.questions.forEach((q) => {
    const fingerprint = quizQuestionFingerprint(q);
    if (seenFingerprints.has(fingerprint)) {
      duplicates += 1;
      return;
    }
    seenFingerprints.add(fingerprint);
    let id = q.id;
    let n = 2;
    while (usedIds.has(id)) id = `${q.id}-${n++}`;
    usedIds.add(id);

    const imgIssues: string[] = [];
    const images = materializeQuizImages(root, bankId, q.images, imgIssues);
    const options = q.options.map((o) => {
      if (!o.image) return o;
      const got = materializeQuizImages(root, bankId, [o.image], imgIssues);
      return got.length === 0 ? { ...o, image: undefined } : { ...o, image: got[0] };
    });
    if (imgIssues.length) issues.push({ index: appended.length, message: imgIssues.join("；") });
    appended.push({ ...q, id, images, options, order: nextOrder });
    nextOrder += 1;
  });

  const questions = [...existing, ...appended];
  const meta: QuizBankMeta = {
    ...detail.meta,
    questionCount: questions.length,
    updatedAt: new Date().toISOString()
  };
  writeBankFile(root, meta, questions);
  syncBankMeta(root, meta);

  const progress = loadProgress(root)[bankId] ?? {};
  return {
    bank: summarize(meta, progress),
    imported: appended.length,
    dropped: normalized.dropped,
    duplicates,
    issues
  };
}

/** 切换收藏星标（不传 favorite 即取反）；不产生作答记录，不影响 answered/accuracy */
export function toggleQuizFavorite(
  root: string,
  payload: { bankId: string; questionId: string; favorite?: boolean }
): QuizFavoriteToggleResult {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  if (!detail.questions.some((q) => q.id === payload.questionId)) {
    throw new Error(`未找到题目：${payload.questionId}`);
  }
  const progressAll = loadProgress(root);
  const bankProgress = progressAll[payload.bankId] ?? {};
  const prev = bankProgress[payload.questionId];
  const nextFavorite =
    typeof payload.favorite === "boolean" ? payload.favorite : !(prev?.favorite === true);
  const record: QuizProgressRecord = prev
    ? { ...prev, questionId: payload.questionId, favorite: nextFavorite }
    : {
        questionId: payload.questionId,
        attempts: 0,
        correctCount: 0,
        lastCorrect: null,
        favorite: nextFavorite
      };
  bankProgress[payload.questionId] = record;
  progressAll[payload.bankId] = bankProgress;
  saveProgress(root, progressAll);
  return { bankId: payload.bankId, questionId: payload.questionId, favorite: nextFavorite };
}
