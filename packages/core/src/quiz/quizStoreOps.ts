/**
 * 「题库刷题」(`quiz`) 进阶写操作层（从 quizStore.ts 抽出的低耦合增量能力）：
 * - selfAssessQuizShortAnswer：主观题自评（可反复改评，不增加 attempts，保留用户原始作答）
 * - updateQuizQuestion：单题编辑（只改传入字段，保留既有进度）
 * - appendQuizQuestions：增量追加题目（保留已有进度与既有题目，指纹去重）
 * - toggleQuizFavorite：收藏星标切换（与作答进度解耦）
 */
import fs from "node:fs";
import {
  QUIZ_BANK_ID_RE,
  QuizQuestionSchema,
  type QuizAnswerOutcome,
  type QuizBankMeta,
  type QuizClearWrongResult,
  type QuizDeleteQuestionResult,
  type QuizExportBankResult,
  type QuizFavoriteToggleResult,
  type QuizImportIssue,
  type QuizImportResult,
  type QuizOption,
  type QuizProgressRecord,
  type QuizQuestion,
  type QuizQuestionPatch
} from "../schemas/index.js";
import {
  CANONICAL_JUDGE_OPTIONS,
  cleanQuizText,
  gradeQuizResponse,
  normalizeQuizAnswers,
  normalizeQuizOptions,
  normalizeQuizQuestionDrafts,
  quizQuestionFingerprint,
  resolveJudgeCanonicalAnswer,
  stripQuizQuestionNumber
} from "./quizNormalize.js";
import { isQuestionInWrongBook } from "./quizRound.js";
import {
  clearQuizSessionSnapshot,
  getQuizAssetPath,
  getQuizBankDetail,
  getQuizSessionSnapshot,
  loadProgress,
  materializeQuizImages,
  type QuizImageBatchCache,
  readBankIndex,
  saveProgress,
  saveQuizSessionSnapshot,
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

function collectJudgeOptionMeta(
  options: readonly QuizOption[]
): Map<"T" | "F", { image?: string; explain?: string }> {
  const meta = new Map<"T" | "F", { image?: string; explain?: string }>();
  for (const o of options) {
    if (!o.image && !o.explain) continue;
    const canon = resolveJudgeCanonicalAnswer(o.text, []) ?? resolveJudgeCanonicalAnswer(o.key, []);
    if (!canon) continue;
    const prev = meta.get(canon) ?? {};
    meta.set(canon, {
      image: prev.image ?? (o.image || undefined),
      explain: prev.explain ?? (o.explain || undefined)
    });
  }
  return meta;
}

function mergeJudgeOptions(
  incomingOptions: readonly QuizOption[] | undefined,
  currentOptions: readonly QuizOption[]
): QuizOption[] {
  const incomingMeta = incomingOptions ? collectJudgeOptionMeta(incomingOptions) : undefined;
  const currentMeta = collectJudgeOptionMeta(currentOptions);
  return CANONICAL_JUDGE_OPTIONS.map((o) => {
    const canon = o.key as "T" | "F";
    const image = incomingMeta?.get(canon)?.image ?? currentMeta.get(canon)?.image;
    const explain = incomingMeta?.get(canon)?.explain ?? currentMeta.get(canon)?.explain;
    return {
      ...o,
      ...(image ? { image } : {}),
      ...(explain ? { explain } : {})
    };
  });
}

function hasDefinedOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
}

function nextOptionKey(used: Set<string>): string {
  for (let i = 0; i < 26; i += 1) {
    const k = String.fromCharCode(65 + i);
    if (!used.has(k)) return k;
  }
  for (let i = 1; i <= 99; i += 1) {
    const k = String(i);
    if (!used.has(k)) return k;
  }
  return `X${used.size + 1}`;
}

function getExplicitOptionFlags(raw: unknown): Map<string, { hasImage: boolean; hasExplain: boolean }> {
  const flags = new Map<string, { hasImage: boolean; hasExplain: boolean }>();
  const usedKeys = new Set<string>();
  const usedTexts = new Set<string>();
  const record = (rawKey: unknown, text: string, hasImage: boolean, hasExplain: boolean) => {
    const normText = cleanQuizText(text);
    if (!normText || usedTexts.has(normText)) return;
    let key = String(rawKey ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
    if (!key || usedKeys.has(key)) key = nextOptionKey(usedKeys);
    usedKeys.add(key);
    usedTexts.add(normText);
    if (hasImage || hasExplain) flags.set(key, { hasImage, hasExplain });
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" || typeof item === "number") {
        for (const opt of normalizeQuizOptions([item])) record(opt.key, opt.text, false, false);
      } else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>;
        const text = cleanQuizText(o.text ?? o.label ?? o.content ?? o.value ?? "");
        if (!text) continue;
        const hasImage = hasDefinedOwn(o, "image");
        const hasExplain = hasDefinedOwn(o, "explain") || hasDefinedOwn(o, "explanation") || hasDefinedOwn(o, "note");
        record(o.key ?? o.letter ?? o.optionKey, text, hasImage, hasExplain);
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const obj = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
      const text = cleanQuizText(
        typeof v === "string" ? v : obj ? obj.text ?? obj.label ?? obj.content ?? obj.value ?? "" : ""
      );
      if (!text) continue;
      const hasImage = Boolean(obj && hasDefinedOwn(obj, "image"));
      const hasExplain = Boolean(
        obj && (hasDefinedOwn(obj, "explain") || hasDefinedOwn(obj, "explanation") || hasDefinedOwn(obj, "note"))
      );
      record(k, text, hasImage, hasExplain);
    }
  }
  return flags;
}

function preserveChoiceOptionMeta(
  options: QuizOption[],
  currentOptions: readonly QuizOption[],
  rawOptions: unknown
): QuizOption[] {
  const prevByKey = new Map(currentOptions.map((o) => [o.key.toUpperCase(), o]));
  const explicit = getExplicitOptionFlags(rawOptions);
  return options.map((opt) => {
    const key = opt.key.toUpperCase();
    const prev = prevByKey.get(key);
    if (!prev) return opt;
    const flags = explicit.get(key);
    const image = opt.image || (!flags?.hasImage && prev.image ? prev.image : undefined);
    const explain = opt.explain || (!flags?.hasExplain && prev.explain ? prev.explain : undefined);
    return {
      ...opt,
      ...(image ? { image } : {}),
      ...(explain ? { explain } : {})
    };
  });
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
  const keepWrong = !nowCorrect ? true : isQuestionInWrongBook(prev) ? true : prev.inWrongBook;
  const record: QuizProgressRecord = {
    ...prev,
    questionId: payload.questionId,
    attempts: prev.attempts,
    correctCount,
    lastCorrect: nowCorrect,
    lastAnsweredAt: prev.lastAnsweredAt ?? new Date().toISOString(),
    lastResponse: prev.lastResponse,
    selfAssessedCorrect: nowCorrect,
    ...(typeof keepWrong === "boolean" ? { inWrongBook: keepWrong } : {}),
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

  if (next.type === "judge") {
    const incomingOptions = patch.options !== undefined ? normalizeQuizOptions(patch.options) : undefined;
    if (incomingOptions !== undefined && incomingOptions.length < 2) {
      throw new Error("选择题至少需要 2 个选项");
    }
    const resolveOptions = incomingOptions ?? current.options;
    if (patch.answer !== undefined) {
      const { answers, issues } = normalizeQuizAnswers(patch.answer, "judge", resolveOptions, next.fillBlanks);
      if (answers.length === 0 || answers.some((a) => a !== "T" && a !== "F")) {
        throw new Error(`判断题答案无效：${issues.join("；") || "仅支持 T 或 F"}`);
      }
      next.answer = answers;
    } else if (patch.options !== undefined) {
      if (next.answer.length === 0 || next.answer.some((a) => a !== "T" && a !== "F")) {
        throw new Error("修改判断题选项时请同时提供有效的 T/F 答案");
      }
    } else if (next.answer.length > 0) {
      const { answers, issues } = normalizeQuizAnswers(next.answer, "judge", resolveOptions, next.fillBlanks);
      if (answers.length === 0 || answers.some((a) => a !== "T" && a !== "F")) {
        throw new Error(`判断题答案无效：${issues.join("；") || "仅支持 T 或 F"}`);
      }
      next.answer = answers;
    }
    next.options = mergeJudgeOptions(incomingOptions, current.options);
  } else {
    const choiceLike = next.type === "single" || next.type === "multiple";
    if (patch.options !== undefined && choiceLike) {
      const options = normalizeQuizOptions(patch.options);
      if (options.length < 2) throw new Error("选择题至少需要 2 个选项");
      next.options = preserveChoiceOptionMeta(options, current.options, patch.options);
    }

    if (patch.answer !== undefined) {
      const { answers, issues } = normalizeQuizAnswers(patch.answer, next.type, next.options, next.fillBlanks);
      if (answers.length === 0) throw new Error(`答案无效：${issues.join("；") || "无法识别"}`);
      next.answer = answers;
      if (next.type === "single" && answers.length > 1) next.type = "multiple";
    } else if (patch.options !== undefined && choiceLike) {
      const keys = new Set(next.options.map((o) => o.key.toUpperCase()));
      const missing = next.answer.filter((a) => !keys.has(a.toUpperCase()));
      if (missing.length > 0) throw new Error(`答案 ${missing.join("、")} 在新选项中不存在，请同时修改 answer`);
    }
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

  const imgCache: QuizImageBatchCache = { specToRel: new Map(), existingFiles: new Set() };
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
    const images = materializeQuizImages(root, bankId, q.images, imgIssues, imgCache);
    const options = q.options.map((o) => {
      if (!o.image) return o;
      const got = materializeQuizImages(root, bankId, [o.image], imgIssues, imgCache);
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
    bank: summarize(meta, progress, new Set(questions.map((q) => q.id))),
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

/**
 * 删除题库中的单道题目，并同步清理该题的进度与当前刷题现场快照（保留其余题目与进度）。
 */
export function deleteQuizQuestion(
  root: string,
  payload: { bankId: string; questionId: string }
): QuizDeleteQuestionResult {
  const bankId = String(payload?.bankId ?? "");
  if (!QUIZ_BANK_ID_RE.test(bankId)) throw new Error(`bankId 不合法：${bankId}`);
  const detail = getQuizBankDetail(root, bankId);
  if (!detail) throw new Error(`未找到题库：${bankId}`);
  const questionId = String(payload?.questionId ?? "");
  const questions = detail.questions.filter((q) => q.id !== questionId);
  if (questions.length === detail.questions.length) {
    throw new Error(`未找到题目：${questionId}`);
  }

  const meta: QuizBankMeta = {
    ...detail.meta,
    questionCount: questions.length,
    updatedAt: new Date().toISOString()
  };
  writeBankFile(root, meta, questions);
  syncBankMeta(root, meta);

  const progressAll = loadProgress(root);
  if (progressAll[bankId]?.[questionId]) {
    delete progressAll[bankId][questionId];
    if (Object.keys(progressAll[bankId]).length === 0) delete progressAll[bankId];
    saveProgress(root, progressAll);
  }

  const snap = getQuizSessionSnapshot(root, bankId);
  if (snap) {
    const nextIds = snap.questionIds.filter((id) => id !== questionId);
    if (nextIds.length === 0) {
      clearQuizSessionSnapshot(root, bankId);
    } else {
      const nextOpt = { ...snap.optionKeys };
      delete nextOpt[questionId];
      const nextAns = { ...snap.answers };
      delete nextAns[questionId];
      const nextOut = { ...snap.outcomes };
      delete nextOut[questionId];
      const nextFill: Record<string, string> = {};
      for (const [k, v] of Object.entries(snap.fillAnswers)) {
        if (k === questionId || k.startsWith(`${questionId}#`)) continue;
        nextFill[k] = v;
      }
      const nextShort = Array.isArray(snap.shortSubmittedIds)
        ? snap.shortSubmittedIds.filter((id) => id !== questionId)
        : undefined;
      // 错题专练前的正常轮次暂存同样要摘掉被删题，避免退出专练后恢复出幽灵题
      let nextSaved = snap.savedNormalRound ?? null;
      if (nextSaved) {
        const saved = nextSaved;
        const queue = saved.queue.filter((id) => id !== questionId);
        if (queue.length === 0) {
          nextSaved = null;
        } else {
          const savedOpt = { ...saved.optionKeys };
          delete savedOpt[questionId];
          const savedAns = { ...saved.answers };
          delete savedAns[questionId];
          const savedOut = { ...saved.outcomes };
          delete savedOut[questionId];
          const savedFill: Record<string, string> = {};
          for (const [k, v] of Object.entries(saved.fillAnswers)) {
            if (k === questionId || k.startsWith(`${questionId}#`)) continue;
            savedFill[k] = v;
          }
          nextSaved = {
            ...saved,
            queue,
            optionKeys: savedOpt,
            answers: savedAns,
            outcomes: savedOut,
            fillAnswers: savedFill,
            shortSubmittedIds: (saved.shortSubmittedIds ?? []).filter((id) => id !== questionId),
            cursor: Math.max(0, Math.min(saved.cursor, queue.length - 1))
          };
        }
      }
      const nextTouched = Array.isArray(snap.touchedIds)
        ? snap.touchedIds.filter((id) => id !== questionId)
        : undefined;
      saveQuizSessionSnapshot(root, {
        ...snap,
        questionIds: nextIds,
        optionKeys: nextOpt,
        answers: nextAns,
        fillAnswers: nextFill,
        outcomes: nextOut,
        ...(nextShort ? { shortSubmittedIds: nextShort } : {}),
        ...(snap.savedNormalRound !== undefined ? { savedNormalRound: nextSaved } : {}),
        ...(nextTouched ? { touchedIds: nextTouched } : {}),
        cursor: Math.max(0, Math.min(snap.cursor, nextIds.length - 1))
      });
    }
  }
  return { deleted: true, questionCount: questions.length };
}

const MAX_EXPORT_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;

function inlineQuizImage(
  root: string,
  relPath: string,
  warnings: string[],
  cache: Map<string, string>
): { value: string; embedded: boolean } {
  if (!relPath || relPath.startsWith("data:")) return { value: relPath, embedded: false };
  const cached = cache.get(relPath);
  if (cached) return { value: cached, embedded: true };
  const asset = getQuizAssetPath(root, relPath);
  if (!asset.exists) {
    warnings.push(`图片缺失，已跳过内嵌：${relPath}`);
    return { value: relPath, embedded: false };
  }
  try {
    const stat = fs.statSync(asset.resolvedPath);
    if (stat.size > MAX_EXPORT_INLINE_IMAGE_BYTES) {
      warnings.push(`图片超过 5 MB，已跳过内嵌：${relPath}`);
      return { value: relPath, embedded: false };
    }
    const b64 = fs.readFileSync(asset.resolvedPath).toString("base64");
    const dataUrl = `data:${asset.mimeType};base64,${b64}`;
    cache.set(relPath, dataUrl);
    return { value: dataUrl, embedded: true };
  } catch {
    warnings.push(`图片读取失败，已跳过内嵌：${relPath}`);
    return { value: relPath, embedded: false };
  }
}

/**
 * 导出题库为可跨电脑分享的标准 JSON（默认将本地图片内嵌为 data URL，方便发给同学导入）。
 */
export function exportQuizBankJson(
  root: string,
  bankId: string,
  options?: { embedImages?: boolean }
): QuizExportBankResult {
  if (!QUIZ_BANK_ID_RE.test(bankId)) throw new Error(`bankId 不合法：${bankId}`);
  const detail = getQuizBankDetail(root, bankId);
  if (!detail) throw new Error(`未找到题库：${bankId}`);

  const embed = options?.embedImages !== false;
  const warnings: string[] = [];
  const cache = new Map<string, string>();
  let imageCount = 0;

  const questions = detail.questions.map((q) => {
    const images = embed
      ? q.images.map((rel) => {
          const got = inlineQuizImage(root, rel, warnings, cache);
          if (got.embedded) imageCount += 1;
          return got.value;
        })
      : [...q.images];
    const optList = q.options.map((o) => {
      if (!o.image || !embed) return o;
      const got = inlineQuizImage(root, o.image, warnings, cache);
      if (got.embedded) imageCount += 1;
      return { ...o, image: got.value };
    });
    return {
      id: q.id,
      type: q.type,
      stem: q.stem,
      options: optList,
      answer: [...q.answer],
      ...(q.fillBlanks ? { fillBlanks: q.fillBlanks } : {}),
      explanation: q.explanation,
      images,
      source: q.source,
      tags: [...q.tags],
      ...(q.groupId ? { groupId: q.groupId } : {}),
      ...(q.groupTitle ? { groupTitle: q.groupTitle } : {}),
      ...(q.groupContext ? { groupContext: q.groupContext } : {})
    };
  });

  const safeName = detail.meta.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || bankId;
  return {
    filename: `${safeName}.json`,
    data: {
      name: detail.meta.name,
      description: detail.meta.description,
      sourceFile: detail.meta.sourceFile,
      tags: [...detail.meta.tags],
      questions
    },
    imageCount,
    warnings
  };
}

/** 更新题库元数据（名称 / 描述 / 标签），不改动题目与作答进度 */
export function updateQuizBankMeta(
  root: string,
  payload: { bankId: string; name?: string; description?: string; tags?: string[] }
): QuizBankMeta {
  const bankId = String(payload?.bankId ?? "");
  if (!QUIZ_BANK_ID_RE.test(bankId)) throw new Error(`bankId 不合法：${bankId}`);
  const detail = getQuizBankDetail(root, bankId);
  if (!detail) throw new Error(`未找到题库：${bankId}`);

  const nextName =
    payload.name !== undefined ? cleanQuizText(payload.name).slice(0, 120) : detail.meta.name;
  if (!nextName) throw new Error("题库名称不能为空");
  const nextDesc =
    payload.description !== undefined
      ? cleanQuizText(payload.description).slice(0, 1000)
      : detail.meta.description;
  const nextTags =
    payload.tags !== undefined
      ? [...new Set(payload.tags.map((t) => cleanQuizText(t)).filter(Boolean))].slice(0, 20)
      : detail.meta.tags;

  const meta: QuizBankMeta = {
    ...detail.meta,
    name: nextName,
    description: nextDesc,
    tags: nextTags,
    updatedAt: new Date().toISOString()
  };
  writeBankFile(root, meta, detail.questions);
  syncBankMeta(root, meta);
  return meta;
}

/**
 * 显式移出单个或全部错题本条目（只将 inWrongBook 置 false，保留作答记录、正确率与收藏）。
 */
export function clearQuizWrongBook(
  root: string,
  payload: { bankId: string; questionId?: string; recoveredOnly?: boolean }
): QuizClearWrongResult {
  const bankId = String(payload?.bankId ?? "");
  if (!QUIZ_BANK_ID_RE.test(bankId)) throw new Error(`bankId 不合法：${bankId}`);
  const detail = getQuizBankDetail(root, bankId);
  if (!detail) throw new Error(`未找到题库：${bankId}`);

  const rawQuestionId = payload?.questionId;
  if (rawQuestionId !== undefined && (typeof rawQuestionId !== "string" || !rawQuestionId.trim())) {
    throw new Error("questionId 必须是非空字符串");
  }
  const questionId = typeof rawQuestionId === "string" ? rawQuestionId.trim() : undefined;

  const progressAll = loadProgress(root);
  const bankProgress = progressAll[bankId];
  if (!bankProgress) return { cleared: 0, remaining: 0 };

  let cleared = 0;
  if (questionId !== undefined) {
    const rec = bankProgress[questionId];
    if (rec && isQuestionInWrongBook(rec)) {
      bankProgress[questionId] = { ...rec, inWrongBook: false };
      cleared = 1;
    }
  } else {
    for (const [qid, rec] of Object.entries(bankProgress)) {
      if (!rec || !isQuestionInWrongBook(rec)) continue;
      if (payload?.recoveredOnly && rec.lastCorrect !== true) continue;
      bankProgress[qid] = { ...rec, inWrongBook: false };
      cleared += 1;
    }
  }

  if (cleared > 0) {
    progressAll[bankId] = bankProgress;
    saveProgress(root, progressAll);
  }
  const remaining = detail.questions.filter((q) => isQuestionInWrongBook(bankProgress[q.id])).length;
  return { cleared, remaining };
}

/**
 * 模拟考试批量交卷：题库与进度各只读一次，内存逐题判分后只写一次 progress.json。
 * 判分与进度语义与 submitQuizAnswer 完全一致（待补答案题不判错、收藏保留、错题本不回退）。
 * 未知 questionId 跳过判分并记入 missing，便于前端提示。
 */
export function submitQuizExam(
  root: string,
  payload: { bankId: string; items: Array<{ questionId: string; response: string | string[] }> }
): { outcomes: Record<string, QuizAnswerOutcome>; missing: string[] } {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  const questionById = new Map(detail.questions.map((q) => [q.id, q]));
  const progressAll = loadProgress(root);
  const bankProgress = progressAll[payload.bankId] ?? {};
  const outcomes: Record<string, QuizAnswerOutcome> = {};
  const missing: string[] = [];
  const now = new Date().toISOString();
  let touched = false;
  const items = Array.isArray(payload.items) ? payload.items : [];
  for (const item of items) {
    const question = questionById.get(item.questionId);
    if (!question) {
      if (!missing.includes(item.questionId)) missing.push(item.questionId);
      continue;
    }
    const pendingAnswer = question.answer.length === 0;
    const grade = gradeQuizResponse(question, item.response);
    const prev = bankProgress[item.questionId];
    const wasInWrong = isQuestionInWrongBook(prev);
    const nextInWrong = pendingAnswer
      ? prev?.inWrongBook ?? (prev?.lastCorrect === false ? true : undefined)
      : !grade.correct
        ? true
        : wasInWrong
          ? true
          : prev?.inWrongBook;
    const record: QuizProgressRecord = {
      questionId: item.questionId,
      attempts: (prev?.attempts ?? 0) + (pendingAnswer ? 0 : 1),
      correctCount: (prev?.correctCount ?? 0) + (!pendingAnswer && grade.correct ? 1 : 0),
      lastCorrect: pendingAnswer ? null : grade.correct,
      lastAnsweredAt: now,
      lastResponse: grade.normalizedResponse.slice(0, 16),
      ...(prev?.favorite === true ? { favorite: true } : {}),
      ...(typeof nextInWrong === "boolean" ? { inWrongBook: nextInWrong } : {}),
      ...(pendingAnswer
        ? {}
        : {
            lastOutcome: {
              correct: grade.correct,
              expected: grade.expected,
              normalizedResponse: grade.normalizedResponse,
              explanation: question.explanation
            }
          })
    };
    bankProgress[item.questionId] = record;
    touched = true;
    outcomes[item.questionId] = {
      ...grade,
      bankId: payload.bankId,
      questionId: item.questionId,
      explanation: question.explanation,
      progress: record,
      ...(pendingAnswer ? { pendingAnswer: true } : {})
    };
  }
  if (touched) {
    progressAll[payload.bankId] = bankProgress;
    saveProgress(root, progressAll);
  }
  return { outcomes, missing };
}
