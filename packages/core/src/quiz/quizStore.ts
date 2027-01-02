/**
 * 「题库刷题」(`quiz`) 本地持久化存储层（纯 Node，无额外依赖）：
 * - 数据目录 `<root>/quiz/`：banks.json / bank-<id>.json / progress.json / settings.json / assets/
 * - 所有 JSON 写入走 writeFileAtomicSync；读取逐条 safeParse，遇到损坏 JSON 静默降级为空
 * - 图片：从 Agent 给的本地路径或 data URL 读入，按 SHA-256 去重后存入 quiz/assets/<bankId>/
 * - 导入时对题目做统一数据清洗（见 quizNormalize.ts），不合格的题逐条回报 issue
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import {
  QUIZ_BANK_ID_RE,
  QuizBankMetaSchema,
  QuizProgressRecordSchema,
  QuizQuestionSchema,
  QuizSessionSnapshotSchema,
  QuizSettingsSchema,
  type QuizAnswerOutcome,
  type QuizSessionSnapshot,
  type QuizBankDetail,
  type QuizBankMeta,
  type QuizBankProgressSummary,
  type QuizBankSummary,
  type QuizImportIssue,
  type QuizImportResult,
  type QuizProgressRecord,
  type QuizQuestion,
  type QuizRound,
  type QuizSettings,
  type QuizShortSubmitResult
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { cleanQuizText, normalizeQuizQuestionDrafts, gradeQuizResponse } from "./quizNormalize.js";
import { buildQuizRound, isQuestionInWrongBook, type BuildQuizRoundOptions } from "./quizRound.js";

const QUIZ_DIR = "quiz";
const BANKS_FILE = "banks.json";
const PROGRESS_FILE = "progress.json";
const SETTINGS_FILE = "settings.json";

export function getQuizDir(root: string): string {
  return path.join(path.resolve(root), QUIZ_DIR);
}

export function ensureQuizInitialized(root: string): string {
  const absRoot = path.resolve(root);
  ensureDataRepoGitignore(absRoot);
  const dir = getQuizDir(absRoot);
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  return dir;
}

export function bankFilePath(root: string, bankId: string): string {
  return path.join(getQuizDir(root), `bank-${bankId}.json`);
}

function safeReadJson<T>(file: string, fallback: T): T {
  try {
    if (!fs.existsSync(file)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function readBankIndex(root: string): QuizBankMeta[] {
  const raw = safeReadJson<{ banks?: unknown }>(path.join(getQuizDir(root), BANKS_FILE), {});
  const list = Array.isArray(raw.banks) ? raw.banks : [];
  const out: QuizBankMeta[] = [];
  for (const item of list) {
    const p = QuizBankMetaSchema.safeParse(item);
    if (p.success) out.push(p.data);
  }
  return out;
}

export function writeBankIndex(root: string, banks: QuizBankMeta[]): void {
  ensureQuizInitialized(root);
  writeFileAtomicSync(path.join(getQuizDir(root), BANKS_FILE), `${JSON.stringify({ version: 1, banks }, null, 2)}\n`);
}

const bankQuestionIdsCache = new Map<string, { mtimeMs: number; size: number; ids: Set<string> }>();
const QUIZ_TYPES = new Set(["single", "multiple", "judge", "fill", "short"]);

function isFastValidQuizQuestion(item: unknown): item is QuizQuestion {
  if (!item || typeof item !== "object") return false;
  const q = item as Record<string, unknown>;
  if (
    typeof q.id !== "string" || !q.id || q.id.length > 120 ||
    typeof q.type !== "string" || !QUIZ_TYPES.has(q.type) ||
    typeof q.stem !== "string" || !q.stem || q.stem.length > 20000 ||
    !Array.isArray(q.options) || q.options.length > 16 ||
    !Array.isArray(q.answer) || q.answer.length > 16 ||
    !Array.isArray(q.images) || q.images.length > 16 ||
    !Array.isArray(q.tags) || q.tags.length > 16 ||
    typeof q.order !== "number" || !Number.isInteger(q.order) || q.order < 0 ||
    typeof q.explanation !== "string" || q.explanation.length > 20000 ||
    typeof q.source !== "string" || q.source.length > 300 ||
    (q.fillBlanks !== undefined && (typeof q.fillBlanks !== "number" || !Number.isInteger(q.fillBlanks) || q.fillBlanks < 2 || q.fillBlanks > 16)) ||
    (q.groupId !== undefined && (typeof q.groupId !== "string" || !q.groupId || q.groupId.length > 80)) ||
    (q.groupTitle !== undefined && (typeof q.groupTitle !== "string" || q.groupTitle.length > 300)) ||
    (q.groupContext !== undefined && (typeof q.groupContext !== "string" || q.groupContext.length > 20000))
  ) return false;
  for (const o of q.options) {
    if (!o || typeof o !== "object") return false;
    const { key, text, image, explain } = o as Record<string, unknown>;
    if (typeof key !== "string" || !key || key.length > 16 || typeof text !== "string" || !text || text.length > 4000) return false;
    if ((image !== undefined && (typeof image !== "string" || image.length > 500)) || (explain !== undefined && (typeof explain !== "string" || explain.length > 4000))) return false;
  }
  return (
    q.answer.every((a) => typeof a === "string" && a.length > 0 && a.length <= 500) &&
    q.images.every((i) => typeof i === "string" && i.length > 0 && i.length <= 500) &&
    q.tags.every((t) => typeof t === "string" && t.length > 0 && t.length <= 40)
  );
}

/** 写入单题库文件（元数据 + 题目列表）；banks.json 索引由调用方维护 */
export function writeBankFile(root: string, meta: QuizBankMeta, questions: readonly QuizQuestion[]): void {
  ensureQuizInitialized(root);
  const fp = bankFilePath(root, meta.id);
  const body = { version: 1, ...meta, questions };
  const json = questions.length > 50 ? JSON.stringify(body) : JSON.stringify(body, null, 2);
  writeFileAtomicSync(fp, `${json}\n`);
  try {
    const st = fs.statSync(fp);
    if (bankQuestionIdsCache.size > 256) bankQuestionIdsCache.clear();
    bankQuestionIdsCache.set(fp, { mtimeMs: st.mtimeMs, size: st.size, ids: new Set(questions.map((q) => q.id)) });
  } catch {
    bankQuestionIdsCache.delete(fp);
  }
}

export type ProgressMap = Record<string, Record<string, QuizProgressRecord>>;

export function loadProgress(root: string): ProgressMap {
  const raw = safeReadJson<{ banks?: unknown }>(path.join(getQuizDir(root), PROGRESS_FILE), {});
  const banksRaw = raw && typeof raw === "object" ? (raw as { banks?: unknown }).banks : undefined;
  const out: ProgressMap = Object.create(null) as ProgressMap;
  if (!banksRaw || typeof banksRaw !== "object" || Array.isArray(banksRaw)) return out;
  for (const [bankId, qmap] of Object.entries(banksRaw as Record<string, unknown>)) {
    if (bankId === "__proto__" || !qmap || typeof qmap !== "object" || Array.isArray(qmap)) continue;
    const inner: Record<string, QuizProgressRecord> = Object.create(null) as Record<string, QuizProgressRecord>;
    for (const [qid, rec] of Object.entries(qmap as Record<string, unknown>)) {
      if (qid === "__proto__") continue;
      const p = QuizProgressRecordSchema.safeParse(rec);
      if (p.success) inner[qid] = p.data;
    }
    out[bankId] = inner;
  }
  return out;
}

export function saveProgress(root: string, map: ProgressMap): void {
  ensureQuizInitialized(root);
  let total = 0;
  const slim: ProgressMap = Object.create(null) as ProgressMap;
  for (const [bankId, qmap] of Object.entries(map)) {
    const inner: Record<string, QuizProgressRecord> = Object.create(null) as Record<string, QuizProgressRecord>;
    for (const [qid, rec] of Object.entries(qmap)) {
      total += 1;
      inner[qid] = rec.lastOutcome?.explanation ? { ...rec, lastOutcome: { ...rec.lastOutcome, explanation: "" } } : rec;
    }
    slim[bankId] = inner;
  }
  const body = { version: 1, banks: slim };
  const json = total > 30 ? JSON.stringify(body) : JSON.stringify(body, null, 2);
  writeFileAtomicSync(path.join(getQuizDir(root), PROGRESS_FILE), `${json}\n`);
}

export function readBankQuestions(root: string, bankId: string): QuizQuestion[] {
  const raw = safeReadJson<{ version?: unknown; questions?: unknown }>(bankFilePath(root, bankId), {});
  const list = Array.isArray(raw.questions) ? raw.questions : [];
  const fast = raw.version === 1;
  const out: QuizQuestion[] = [];
  for (const item of list) {
    if (fast && isFastValidQuizQuestion(item)) { out.push(item); continue; }
    const p = QuizQuestionSchema.safeParse(item);
    if (p.success) out.push(p.data);
  }
  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function summarize(
  meta: QuizBankMeta,
  progress: Record<string, QuizProgressRecord>,
  activeQuestionIds?: ReadonlySet<string>
): QuizBankSummary {
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  for (const qid of Object.keys(progress)) {
    const rec = progress[qid];
    if (!rec || rec.attempts <= 0) continue;
    answered += 1;
    if (rec.lastCorrect === true) correct += 1;
    if ((!activeQuestionIds || activeQuestionIds.has(qid)) && isQuestionInWrongBook(rec)) wrong += 1;
  }
  return {
    ...meta,
    answered,
    correct,
    wrong,
    untouched: Math.max(0, meta.questionCount - answered),
    accuracy: answered > 0 ? Math.round((correct / answered) * 100) : 0
  };
}

/** 轻量读取题库当前有效题号集合（stat 缓存命中直接返回，排除已删除题目的孤儿错题计数） */
function readBankQuestionIds(root: string, bankId: string): Set<string> {
  const fp = bankFilePath(root, bankId);
  let st: fs.Stats;
  try { st = fs.statSync(fp); } catch { bankQuestionIdsCache.delete(fp); return new Set(); }
  const hit = bankQuestionIdsCache.get(fp);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.ids;
  const raw = safeReadJson<{ questions?: unknown }>(fp, {});
  const list = Array.isArray(raw.questions) ? raw.questions : [];
  const ids = new Set<string>();
  for (const item of list) {
    if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") ids.add((item as { id: string }).id);
  }
  if (bankQuestionIdsCache.size > 256) bankQuestionIdsCache.clear();
  bankQuestionIdsCache.set(fp, { mtimeMs: st.mtimeMs, size: st.size, ids });
  return ids;
}

/** 列出全部题库（含进度摘要），按 updatedAt 倒序 */
export function listQuizBanks(root: string): QuizBankSummary[] {
  const progress = loadProgress(root);
  return readBankIndex(root)
    .map((meta) => summarize(meta, progress[meta.id] ?? {}, readBankQuestionIds(root, meta.id)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** 取单个题库的完整明细；不存在返回 null */
export function getQuizBankDetail(root: string, bankId: string): QuizBankDetail | null {
  if (!QUIZ_BANK_ID_RE.test(bankId)) return null;
  const meta = readBankIndex(root).find((b) => b.id === bankId);
  if (!meta) return null;
  return { meta, questions: readBankQuestions(root, bankId) };
}

export function getQuizQuestion(root: string, bankId: string, questionId: string): QuizQuestion | null {
  return getQuizBankDetail(root, bankId)?.questions.find((q) => q.id === questionId) ?? null;
}

function newBankId(root: string): string {
  const existing = new Set(readBankIndex(root).map((b) => b.id));
  for (let i = 0; i < 20; i += 1) {
    const id = `quiz-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
    if (!existing.has(id)) return id;
  }
  return `quiz-${crypto.randomBytes(6).toString("hex")}`;
}

/** 用文件头识别图片类型（拒绝 SVG / HTML 伪装） */
export function sniffQuizImageExt(buf: Buffer): { ext: string; mimeType: string } | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: "png", mimeType: "image/png" };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", mimeType: "image/jpeg" };
  if (buf.length >= 6 && buf.subarray(0, 6).toString("ascii").startsWith("GIF8")) return { ext: "gif", mimeType: "image/gif" };
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return { ext: "webp", mimeType: "image/webp" };
  return null;
}

const MAX_QUIZ_IMAGE_BYTES = 20 * 1024 * 1024;

function readImageSpec(spec: string): Buffer | null {
  const s = spec.trim();
  if (!s) return null;
  if (s.startsWith("data:")) {
    const m = s.match(/^data:[^;,]+;base64,(.+)$/s);
    if (!m) return null;
    const b64 = m[1].replace(/\s+/g, "");
    // 先按 base64 长度拒绝超大数据 URL，避免解码时分配超大缓冲
    if (b64.length > Math.ceil((MAX_QUIZ_IMAGE_BYTES * 4) / 3) + 16) return null;
    try {
      const buf = Buffer.from(b64, "base64");
      if (buf.length > MAX_QUIZ_IMAGE_BYTES) return null;
      return buf;
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(s)) return null;
  try {
    if (!fs.existsSync(s)) return null;
    const st = fs.statSync(s);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_QUIZ_IMAGE_BYTES) return null;
    return fs.readFileSync(s);
  } catch {
    return null;
  }
}

export interface QuizImageBatchCache {
  dirCreated?: boolean;
  specToRel: Map<string, string>;
  existingFiles?: Set<string>;
}

export function materializeQuizImages(
  root: string,
  bankId: string,
  images: readonly string[],
  issues: string[],
  batchCache?: QuizImageBatchCache
): string[] {
  if (images.length === 0) return [];
  const out: string[] = [];
  const assetDir = path.join(getQuizDir(root), "assets", bankId);
  for (const spec of images) {
    if (spec.startsWith(`assets/${bankId}/`)) {
      const rest = spec.slice(`assets/${bankId}/`.length);
      if (/^[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(rest)) {
        if (!batchCache?.existingFiles?.has(rest)) {
          if (!fs.existsSync(path.join(assetDir, rest))) { issues.push(`图片文件缺失：${spec}`); continue; }
          batchCache?.existingFiles?.add(rest);
        }
        out.push(spec);
        continue;
      }
      issues.push(`图片路径不合法：${spec.slice(0, 80)}`);
      continue;
    }
    const cached = batchCache?.specToRel.get(spec);
    if (cached) { if (!out.includes(cached)) out.push(cached); continue; }
    const buf = readImageSpec(spec);
    if (!buf) { issues.push(`图片无法读取或被拒绝：${spec.slice(0, 80)}`); continue; }
    const sniff = sniffQuizImageExt(buf);
    if (!sniff) { issues.push(`图片格式不受支持（仅 png/jpg/gif/webp）：${spec.slice(0, 80)}`); continue; }
    const fileName = `${crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24)}.${sniff.ext}`;
    if (!batchCache?.dirCreated) { fs.mkdirSync(assetDir, { recursive: true }); if (batchCache) batchCache.dirCreated = true; }
    if (!batchCache?.existingFiles?.has(fileName)) {
      const abs = path.join(assetDir, fileName);
      if (!fs.existsSync(abs)) fs.writeFileSync(abs, buf);
      batchCache?.existingFiles?.add(fileName);
    }
    const rel = `assets/${bankId}/${fileName}`;
    batchCache?.specToRel.set(spec, rel);
    if (!out.includes(rel)) out.push(rel);
  }
  return out;
}

export interface QuizImportBankPayload {
  id?: string;
  /** 与 id 等价；两者都传时以 id 为准 */
  bankId?: string;
  name?: string;
  description?: string;
  sourceFile?: string;
  tags?: string[];
  replace?: boolean;
  /** 默认 false：缺答案题被丢弃；为 true 时缺答案题以 answer: [] 入库并在 issues 提示「待补答案」 */
  allowMissingAnswer?: boolean;
  questions: unknown[];
}

/** 导入一个题库（可覆盖）→ 返回导入回执（含 dropped / duplicates / issues） */
export function importQuizBank(root: string, payload: QuizImportBankPayload): QuizImportResult {
  const name = cleanQuizText(payload.name ?? "").slice(0, 120);
  if (!name) throw new Error("name 不能为空");
  if (!Array.isArray(payload.questions) || payload.questions.length === 0) {
    throw new Error("questions 不能为空");
  }

  const existing = readBankIndex(root);
  const requestedId = payload.id ?? payload.bankId;
  let bankId = requestedId ? String(requestedId).trim().toLowerCase() : "";
  if (bankId && !QUIZ_BANK_ID_RE.test(bankId)) {
    throw new Error(`bankId 不合法（仅小写字母数字连字符，2..64 位）：${requestedId}`);
  }
  if (bankId && existing.some((b) => b.id === bankId) && !payload.replace) {
    throw new Error(`题库 ${bankId} 已存在；如需覆盖请传 replace: true`);
  }
  if (!bankId) bankId = newBankId(root);

  const normalized = normalizeQuizQuestionDrafts(payload.questions, {
    allowMissingAnswer: payload.allowMissingAnswer === true
  });
  const issues: QuizImportIssue[] = [...normalized.issues];
  if (normalized.questions.length === 0) {
    const first = normalized.issues.slice(0, 3).map((i) => `#${i.index + 1}: ${i.message}`).join(" | ");
    throw new Error(`没有可用题目（全部被清洗丢弃）：${first}`);
  }

  const imgCache: QuizImageBatchCache = { specToRel: new Map(), existingFiles: new Set() };
  const questions: QuizQuestion[] = normalized.questions.map((q) => {
    const imgIssues: string[] = [];
    const images = materializeQuizImages(root, bankId, q.images, imgIssues, imgCache);
    const options = q.options.map((o) => {
      if (!o.image) return o;
      const got = materializeQuizImages(root, bankId, [o.image], imgIssues, imgCache);
      return got.length === 0 ? { ...o, image: undefined } : { ...o, image: got[0] };
    });
    if (imgIssues.length) issues.push({ index: q.order, message: imgIssues.join("；") });
    return { ...q, images, options };
  });

  const now = new Date().toISOString();
  const prev = existing.find((b) => b.id === bankId);
  const meta: QuizBankMeta = QuizBankMetaSchema.parse({
    id: bankId,
    name,
    description: cleanQuizText(payload.description ?? ""),
    sourceFile: cleanQuizText(payload.sourceFile ?? ""),
    tags: [...new Set((payload.tags ?? []).map((t) => cleanQuizText(t)).filter(Boolean))].slice(0, 20),
    questionCount: questions.length,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now
  });

  ensureQuizInitialized(root);
  writeBankFile(root, meta, questions);
  const nextIndex = existing.filter((b) => b.id !== bankId).concat(meta);
  writeBankIndex(root, nextIndex);

  // 覆盖旧题库时旧题号已不对应新题：清掉旧进度，避免 answered>questionCount 与错题继承
  if (prev) {
    const allProgress = loadProgress(root);
    if (allProgress[bankId]) {
      delete allProgress[bankId];
      saveProgress(root, allProgress);
    }
    // 旧题号已被新题集合替换，旧「刷题现场」快照同样必须作废，不能贴到新题上
    clearQuizSessionSnapshot(root, bankId);
  }
  const progress = loadProgress(root)[bankId] ?? {};
  return {
    bank: summarize(meta, progress, new Set(questions.map((q) => q.id))),
    imported: questions.length,
    dropped: normalized.dropped,
    duplicates: normalized.duplicates,
    issues
  };
}

export function deleteQuizBank(root: string, bankId: string): { deleted: boolean } {
  if (!QUIZ_BANK_ID_RE.test(bankId)) return { deleted: false };
  const existing = readBankIndex(root);
  if (!existing.some((b) => b.id === bankId)) return { deleted: false };
  writeBankIndex(root, existing.filter((b) => b.id !== bankId));
  const fp = bankFilePath(root, bankId);
  bankQuestionIdsCache.delete(fp);
  try { fs.rmSync(fp, { force: true }); } catch { /* ignore */ }
  const progress = loadProgress(root);
  delete progress[bankId];
  saveProgress(root, progress);
  try {
    fs.rmSync(path.join(getQuizDir(root), "assets", bankId), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  clearQuizSessionSnapshot(root, bankId);
  return { deleted: true };
}

/**
 * 读取并判分，落盘进度；返回判题结果与最新进度。
 * 待补答案题（question.answer 为空）：不抛错，返回 correct:false / expected:[]，
 * 进度保持 lastCorrect:null 且不写 lastOutcome，因此不写入错题本；请编辑补答案后再判分。
 */
export function submitQuizAnswer(
  root: string,
  payload: { bankId: string; questionId: string; response: string | string[] }
): QuizAnswerOutcome {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  const question = detail.questions.find((q) => q.id === payload.questionId);
  if (!question) throw new Error(`未找到题目：${payload.questionId}`);
  const pendingAnswer = question.answer.length === 0;
  const grade = gradeQuizResponse(question, payload.response);

  const progressAll = loadProgress(root);
  const bankProgress = progressAll[payload.bankId] ?? {};
  const prev = bankProgress[payload.questionId];
  const wasInWrong = isQuestionInWrongBook(prev);
  const nextInWrong = pendingAnswer
    ? prev?.inWrongBook ?? (prev?.lastCorrect === false ? true : undefined)
    : !grade.correct
      ? true
      : wasInWrong
        ? true
        : prev?.inWrongBook;
  const record: QuizProgressRecord = {
    questionId: payload.questionId,
    attempts: (prev?.attempts ?? 0) + (pendingAnswer ? 0 : 1),
    correctCount: (prev?.correctCount ?? 0) + (!pendingAnswer && grade.correct ? 1 : 0),
    lastCorrect: pendingAnswer ? null : grade.correct,
    lastAnsweredAt: new Date().toISOString(),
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
  bankProgress[payload.questionId] = record;
  progressAll[payload.bankId] = bankProgress;
  saveProgress(root, progressAll);

  return {
    ...grade,
    bankId: payload.bankId,
    questionId: payload.questionId,
    explanation: question.explanation,
    progress: record,
    ...(pendingAnswer ? { pendingAnswer: true } : {})
  };
}

/** 主观题（简答/计算/设计）提交：只记录作答文本，不自动判对错（lastCorrect=null，待自评） */
export function submitQuizShortAnswer(
  root: string,
  payload: { bankId: string; questionId: string; response: string }
): QuizShortSubmitResult {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  const question = detail.questions.find((q) => q.id === payload.questionId);
  if (!question) throw new Error(`未找到题目：${payload.questionId}`);
  if (question.type !== "short") throw new Error(`题目 ${payload.questionId} 不是主观题`);
  const text = cleanQuizText(payload.response);
  if (!text) throw new Error("答案不能为空");

  const progressAll = loadProgress(root);
  const bankProgress = progressAll[payload.bankId] ?? {};
  const prev = bankProgress[payload.questionId];
  const keepWrong = isQuestionInWrongBook(prev) ? true : prev?.inWrongBook;
  const record: QuizProgressRecord = {
    questionId: payload.questionId,
    attempts: (prev?.attempts ?? 0) + 1,
    correctCount: prev?.correctCount ?? 0,
    lastCorrect: null,
    lastAnsweredAt: new Date().toISOString(),
    lastResponse: [text].flatMap((s) => s.split("\n")).slice(0, 16).map((s) => s.slice(0, 500)),
    ...(prev?.favorite === true ? { favorite: true } : {}),
    ...(typeof keepWrong === "boolean" ? { inWrongBook: keepWrong } : {}),
    lastOutcome: undefined
  };
  bankProgress[payload.questionId] = record;
  progressAll[payload.bankId] = bankProgress;
  saveProgress(root, progressAll);

  return {
    bankId: payload.bankId,
    questionId: payload.questionId,
    response: text,
    referenceAnswer: question.explanation || question.answer.join("\n"),
    progress: record
  };
}

/** 收藏保留位：重置进度时只留下星标，不留下任何作答痕迹 */
function favoriteSlot(questionId: string): QuizProgressRecord {
  return { questionId, attempts: 0, correctCount: 0, lastCorrect: null, favorite: true };
}

/** 记录里是否存在任何作答痕迹（有则可被 reset 计数） */
function hasAnswerTrace(rec: QuizProgressRecord): boolean {
  return rec.attempts > 0 || rec.lastCorrect !== null || Boolean(rec.lastResponse?.length) || Boolean(rec.lastOutcome);
}

function resetBankProgressMap(qmap: Record<string, QuizProgressRecord>): { kept: Record<string, QuizProgressRecord>; count: number } {
  let count = 0;
  const kept: Record<string, QuizProgressRecord> = Object.create(null) as Record<string, QuizProgressRecord>;
  for (const [qid, rec] of Object.entries(qmap)) {
    if (rec.favorite === true) {
      if (hasAnswerTrace(rec)) count += 1;
      kept[qid] = favoriteSlot(qid);
    } else count += 1;
  }
  return { kept, count };
}

/**
 * 清空作答进度；`favorite === true` 的收藏星标始终保留（仅清作答记录）。
 * 返回被清掉作答记录的条数。
 */
export function resetQuizProgress(root: string, payload: { bankId?: string; questionId?: string }): { reset: number } {
  const all = loadProgress(root);
  if (payload.bankId) clearQuizSessionSnapshot(root, payload.bankId);
  if (!payload.bankId) {
    try {
      for (const name of fs.readdirSync(getQuizDir(root))) {
        if (name.startsWith("session-") && name.endsWith(".json")) fs.rmSync(path.join(getQuizDir(root), name), { force: true });
      }
    } catch { /* ignore */ }
    let count = 0;
    const kept: ProgressMap = Object.create(null) as ProgressMap;
    for (const [bankId, qmap] of Object.entries(all)) {
      const res = resetBankProgressMap(qmap);
      count += res.count;
      if (Object.keys(res.kept).length > 0) kept[bankId] = res.kept;
    }
    saveProgress(root, kept);
    return { reset: count };
  }
  const bankProgress = all[payload.bankId];
  if (!bankProgress) return { reset: 0 };
  if (payload.questionId) {
    const rec = bankProgress[payload.questionId];
    if (!rec) return { reset: 0 };
    const cleared = hasAnswerTrace(rec);
    if (rec.favorite === true) bankProgress[payload.questionId] = favoriteSlot(payload.questionId);
    else delete bankProgress[payload.questionId];
    all[payload.bankId] = bankProgress;
    saveProgress(root, all);
    return { reset: cleared ? 1 : 0 };
  }
  const res = resetBankProgressMap(bankProgress);
  if (Object.keys(res.kept).length > 0) all[payload.bankId] = res.kept;
  else delete all[payload.bankId];
  saveProgress(root, all);
  return { reset: res.count };
}

/** 单题库进度摘要 + 错题 id 列表（错题 = 持久化 inWrongBook 标记，答对不自动移除） */
export function getQuizProgressSummary(root: string, bankId: string): QuizBankProgressSummary | null {
  const detail = getQuizBankDetail(root, bankId);
  if (!detail) return null;
  const progress = loadProgress(root)[bankId] ?? {};
  const wrongQuestionIds = detail.questions
    .filter((q) => isQuestionInWrongBook(progress[q.id]))
    .map((q) => q.id);
  const favoriteQuestionIds = detail.questions
    .filter((q) => progress[q.id]?.favorite === true)
    .map((q) => q.id);
  return {
    ...summarize(detail.meta, progress, new Set(detail.questions.map((q) => q.id))),
    wrongQuestionIds,
    favoriteQuestionIds,
    records: progress
  };
}

export function getQuizSettings(root: string): QuizSettings {
  const raw = safeReadJson<{ settings?: unknown }>(path.join(getQuizDir(root), SETTINGS_FILE), {});
  const parsed = QuizSettingsSchema.safeParse(raw.settings ?? raw);
  return parsed.success ? parsed.data : QuizSettingsSchema.parse({});
}

export function saveQuizSettings(root: string, patch: Partial<QuizSettings>): QuizSettings {
  const next = QuizSettingsSchema.parse({ ...getQuizSettings(root), ...(patch ?? {}) });
  ensureQuizInitialized(root);
  writeFileAtomicSync(path.join(getQuizDir(root), SETTINGS_FILE), `${JSON.stringify({ version: 1, settings: next }, null, 2)}\n`);
  return next;
}

export interface StartQuizRoundPayload extends BuildQuizRoundOptions {
  bankId: string;
}

function quizSessionFilePath(root: string, bankId: string): string {
  return path.join(getQuizDir(root), `session-${bankId}.json`);
}

/** 读取某题库的「刷题现场」快照（上次做到哪、选了什么、判分结果） */
export function getQuizSessionSnapshot(root: string, bankId: string): QuizSessionSnapshot | null {
  if (!QUIZ_BANK_ID_RE.test(bankId)) return null;
  const raw = safeReadJson<unknown>(quizSessionFilePath(root, bankId), null);
  const parsed = QuizSessionSnapshotSchema.safeParse(raw);
  if (!parsed.success || parsed.data.bankId !== bankId) return null;
  const validIds = readBankQuestionIds(root, bankId);
  const questionIds = parsed.data.questionIds.filter((id) => validIds.has(id));
  if (questionIds.length === 0) return null;
  return { ...parsed.data, questionIds, cursor: Math.max(0, Math.min(parsed.data.cursor, questionIds.length - 1)) };
}

function trimOutcomeExplanations(outcomes: QuizSessionSnapshot["outcomes"]): QuizSessionSnapshot["outcomes"] {
  const out: QuizSessionSnapshot["outcomes"] = {};
  for (const [qid, o] of Object.entries(outcomes)) {
    const progress = o.progress.lastOutcome?.explanation
      ? { ...o.progress, lastOutcome: { ...o.progress.lastOutcome, explanation: "" } }
      : o.progress;
    out[qid] = o.explanation || progress !== o.progress ? { ...o, explanation: "", progress } : o;
  }
  return out;
}

/** 保存某题库的「刷题现场」快照（每次作答/跳题/翻页后调用） */
export function saveQuizSessionSnapshot(root: string, snapshot: QuizSessionSnapshot): QuizSessionSnapshot {
  if (!QUIZ_BANK_ID_RE.test(snapshot.bankId)) throw new Error(`bankId 不合法：${snapshot.bankId}`);
  const parsed = QuizSessionSnapshotSchema.parse({ ...snapshot, updatedAt: new Date().toISOString() });
  const toPersist: QuizSessionSnapshot = {
    ...parsed,
    outcomes: trimOutcomeExplanations(parsed.outcomes),
    ...(parsed.savedNormalRound
      ? { savedNormalRound: { ...parsed.savedNormalRound, outcomes: trimOutcomeExplanations(parsed.savedNormalRound.outcomes) } }
      : {})
  };
  ensureQuizInitialized(root);
  writeFileAtomicSync(quizSessionFilePath(root, parsed.bankId), `${JSON.stringify(toPersist)}\n`);
  return parsed;
}

export function clearQuizSessionSnapshot(root: string, bankId: string): { cleared: boolean } {
  if (!QUIZ_BANK_ID_RE.test(bankId)) return { cleared: false };
  const fp = quizSessionFilePath(root, bankId);
  const existed = fs.existsSync(fp);
  try { fs.rmSync(fp, { force: true }); } catch { /* ignore */ }
  return { cleared: existed };
}

/** 按当前设置与可选覆盖参数生成一轮（供 MCP / UI 共用） */
export function startQuizRound(root: string, payload: StartQuizRoundPayload): QuizRound {
  const detail = getQuizBankDetail(root, payload.bankId);
  if (!detail) throw new Error(`未找到题库：${payload.bankId}`);
  const settings = getQuizSettings(root);
  const progress = loadProgress(root)[payload.bankId] ?? {};
  const options: BuildQuizRoundOptions = {
    mode: payload.mode ?? (settings.shuffleQuestions ? "random" : "ordered"),
    limit: payload.limit,
    wrongOnly: payload.wrongOnly,
    wrongStatus: payload.wrongStatus,
    sortBy: payload.sortBy,
    seed: payload.seed,
    shuffleOptions: payload.shuffleOptions ?? settings.shuffleOptions,
    types: payload.types,
    tags: payload.tags,
    favoriteOnly: payload.favoriteOnly,
    untouchedOnly: payload.untouchedOnly,
    missingAnswerOnly: payload.missingAnswerOnly
  };
  return buildQuizRound(payload.bankId, detail.questions, { ...options, progress });
}

/** 校验 quiz 资源相对路径并解析为绝对路径（防目录穿越） */
export function getQuizAssetPath(
  root: string,
  relPath: string
): { exists: boolean; resolvedPath: string; mimeType: string; ext: string } {
  const base = path.resolve(getQuizDir(root));
  const assetsBase = path.resolve(base, "assets");
  const abs = path.resolve(base, relPath);
  const rel = path.relative(assetsBase, abs);
  const empty = { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext: "" };
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return empty;
  try {
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return empty;
    const ext = path.extname(abs).toLowerCase().replace(/^\./, "");
    const mime = ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "application/octet-stream";
    return { exists: true, resolvedPath: abs, mimeType: mime, ext };
  } catch {
    return empty;
  }
}
