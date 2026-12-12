/**
 * 「古法编程」(`practice`) 核心持久化存储层：
 * - 数据目录 `<root>/practice/`：custom-problems.json / progress.json / submissions.json / settings.json
 * - 全文件采用 `writeFileAtomicSync` 原子写盘，读取通过 `readStoreEnvelope` 逐条 `safeParse` 容错降级
 * - 强制执行「看答案 → 标记 solution_viewed → 必须清空盲打方能晋升 blind_mastered」状态机
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { saveNote, type SaveNoteResult } from "../bricks/notesStore.js";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import {
  PRACTICE_ID_RE, PracticeProblemSchema, PracticeProgressRecordSchema, PracticeSettingsSchema,
  PracticeSubmissionSchema, type PracticeJudgeResult, type PracticeProblem, type PracticeProblemDetail,
  type PracticeProblemInput, type PracticeProblemListFilters, type PracticeProblemListItem,
  type PracticeProgressRecord, type PracticeProgressStatus, type PracticeSettings, type PracticeSubmission
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { BUILTIN_PRACTICE_PROBLEMS } from "./builtinProblems.js";

/** 单题最多保留的提交历史条数 */
export const PRACTICE_SUBMISSION_CAP = 20;

const PRACTICE_DIR = "practice";
const CUSTOM_PROBLEMS_FILE = "custom-problems.json";
const PROGRESS_FILE = "progress.json";
const SUBMISSIONS_FILE = "submissions.json";
const SETTINGS_FILE = "settings.json";

/** 提交记录写入参数 */
export interface RecordPracticeSubmissionInput {
  problemId: string;
  code: string;
  judgeResult: PracticeJudgeResult;
  elapsedSeconds?: number;
}

/** 导出错题至四层知识库 `notes/pitfalls/` 的参数 */
export interface ExportPracticePitfallPayload {
  problemId: string;
  submissionId?: string;
  reflection?: string;
  failedCode?: string;
  diagnosticSummary?: string;
  append?: boolean;
}

/** 获取 `<root>/practice` 绝对目录路径 */
export function getPracticeDir(root: string): string {
  return path.join(path.resolve(root), PRACTICE_DIR);
}

/** 幂等初始化 practice 目录并刷新数据仓 `.gitignore`（隔离本机刷题进度与设置） */
export function ensurePracticeInitialized(root: string): string {
  const absRoot = path.resolve(root);
  ensureDataRepoGitignore(absRoot);
  const dir = getPracticeDir(absRoot);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function filePathOf(root: string, fileName: string): string {
  return path.join(getPracticeDir(root), fileName);
}

/** 容错读取本地 JSON 存储信封：缺失、损坏或外层结构异常时安全退回 fallback */
function readStoreEnvelope<T>(root: string, fileName: string, fallback: T, parseEnvelope: (raw: Record<string, unknown>) => T): T {
  const fp = filePathOf(root, fileName);
  if (!fs.existsSync(fp)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return fallback;
    return parseEnvelope(Array.isArray(parsed) ? { items: parsed } : (parsed as Record<string, unknown>));
  } catch {
    return fallback;
  }
}

function writeStoreEnvelope(root: string, fileName: string, payload: unknown): void {
  ensurePracticeInitialized(root);
  writeFileAtomicSync(filePathOf(root, fileName), `${JSON.stringify(payload, null, 2)}\n`);
}

function readEnvelopeRecord<T>(root: string, fileName: string, mapKey: string, parseEntry: (key: string, val: unknown) => T | null): Record<string, T> {
  return readStoreEnvelope(root, fileName, Object.create(null) as Record<string, T>, (raw) => {
    const mapObj = Object.hasOwn(raw, mapKey) ? raw[mapKey] : undefined;
    if (!mapObj || typeof mapObj !== "object" || Array.isArray(mapObj)) {
      return Object.create(null) as Record<string, T>;
    }
    // 使用 null 原型字典隔离 "constructor" / "__proto__" 等键名，防止命中 Object.prototype
    const out: Record<string, T> = Object.create(null) as Record<string, T>;
    for (const [k, v] of Object.entries(mapObj as Record<string, unknown>)) {
      if (k === "__proto__") continue;
      const item = parseEntry(k, v);
      if (item !== null) out[k] = item;
    }
    return out;
  });
}

function loadCustomProblems(root: string): PracticeProblem[] {
  return readStoreEnvelope(root, CUSTOM_PROBLEMS_FILE, [], (raw) => {
    const byId = new Map<string, PracticeProblem>();
    for (const item of Array.isArray(raw.items) ? raw.items : []) {
      const parsed = PracticeProblemSchema.safeParse(item);
      if (parsed.success) byId.set(parsed.data.id, parsed.data);
    }
    return [...byId.values()];
  });
}

function loadAllProblems(root: string): PracticeProblem[] {
  const builtinIds = new Set(BUILTIN_PRACTICE_PROBLEMS.map((p) => p.id));
  const custom = loadCustomProblems(root)
    .filter((p) => !builtinIds.has(p.id))
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return [...BUILTIN_PRACTICE_PROBLEMS, ...custom];
}

function loadProgressMap(root: string): Record<string, PracticeProgressRecord> {
  return readEnvelopeRecord(root, PROGRESS_FILE, "records", (key, val) => {
    if (key === "__proto__" || !PRACTICE_ID_RE.test(key)) return null;
    if (!val || typeof val !== "object" || Array.isArray(val)) return null;
    const obj = val as Record<string, unknown>;
    const parsed = PracticeProgressRecordSchema.safeParse({ ...obj, problemId: obj.problemId ?? key });
    if (!parsed.success || parsed.data.problemId !== key) return null;
    return parsed.data;
  });
}

function loadSubmissionsMap(root: string): Record<string, PracticeSubmission[]> {
  return readEnvelopeRecord(root, SUBMISSIONS_FILE, "byProblem", (problemId, list) => {
    if (problemId === "__proto__" || !PRACTICE_ID_RE.test(problemId) || !Array.isArray(list)) return null;
    const valid: PracticeSubmission[] = [];
    for (const item of list) {
      const parsed = PracticeSubmissionSchema.safeParse(item);
      if (parsed.success && parsed.data.problemId === problemId) valid.push(parsed.data);
    }
    return valid.length > 0 ? valid.slice(0, PRACTICE_SUBMISSION_CAP) : null;
  });
}

function makeDefaultProgress(problemId: string, starterCode = ""): PracticeProgressRecord {
  return {
    problemId, status: "unsolved", draftCode: starterCode, solutionViewed: false,
    blindRetryActive: false, attempts: 0, passedCount: 0, lastElapsedSeconds: 0, updatedAt: ""
  };
}

function requireProblem(root: string, problemId: string): PracticeProblem {
  const problem = getPracticeProblem(root, problemId);
  if (!problem) throw new Error(`Practice problem not found: "${problemId}".`);
  return problem;
}

/** 获取默认古法编程设置 */
export function getDefaultPracticeSettings(): PracticeSettings {
  return PracticeSettingsSchema.parse({});
}

/** 读取古法编程设置（逐字段容错降级，单项损坏不影响其余合法配置） */
export function getPracticeSettings(root: string): PracticeSettings {
  const defaults = getDefaultPracticeSettings();
  return readStoreEnvelope(root, SETTINGS_FILE, defaults, (raw) => {
    const rawSettings =
      Object.hasOwn(raw, "settings") && raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)
        ? (raw.settings as Record<string, unknown>)
        : raw;
    const shape = PracticeSettingsSchema.shape;
    const cleaned: Record<string, unknown> = {};
    for (const key of Object.keys(shape) as Array<keyof typeof shape>) {
      const val = Object.hasOwn(rawSettings, key) ? rawSettings[key] : undefined;
      const res = shape[key].safeParse(val);
      if (res.success) cleaned[key] = res.data;
    }
    return PracticeSettingsSchema.parse(cleaned);
  });
}

/** 保存古法编程设置增量补丁并原子写盘 */
export function savePracticeSettings(root: string, patch: Partial<PracticeSettings>): PracticeSettings {
  const prev = getPracticeSettings(root);
  const cleanPatch = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<PracticeSettings>;
  const next = PracticeSettingsSchema.parse({
    ...prev,
    ...cleanPatch,
    ...(typeof cleanPatch.generationModel === "string"
      ? { generationModel: cleanPatch.generationModel.trim() }
      : {}),
    ...(typeof cleanPatch.generationReasoningEffort === "string"
      ? { generationReasoningEffort: cleanPatch.generationReasoningEffort.trim() }
      : {}),
    updatedAt: new Date().toISOString()
  });
  writeStoreEnvelope(root, SETTINGS_FILE, { version: 1, settings: next });
  return next;
}

/** 列出全部练习题摘要（附带当前进度与草稿标记），支持多维过滤 */
export function listPracticeProblems(root: string, filters: PracticeProblemListFilters = {}): PracticeProblemListItem[] {
  const progressMap = loadProgressMap(root);
  const q = filters.query ? filters.query.trim().toLowerCase() : "";
  return loadAllProblems(root).flatMap((p) => {
    const prog = Object.hasOwn(progressMap, p.id)
      ? progressMap[p.id]
      : makeDefaultProgress(p.id, p.starterCode);
    if (filters.category && p.category !== filters.category) return [];
    if (filters.difficulty && p.difficulty !== filters.difficulty) return [];
    if (filters.sourceType && p.sourceType !== filters.sourceType) return [];
    if (filters.status && prog.status !== filters.status) return [];
    if (q && !`${p.id} ${p.title} ${p.summary} ${p.tags.join(" ")}`.toLowerCase().includes(q)) return [];
    return [{
      id: p.id, title: p.title, category: p.category, difficulty: p.difficulty, judgeMode: p.judgeMode,
      sourceType: p.sourceType, sourceRefs: p.sourceRefs, summary: p.summary, tags: p.tags,
      forbidAny: p.forbidAny, testCaseCount: p.testCases.length, status: prog.status,
      solutionViewed: prog.solutionViewed, blindRetryActive: prog.blindRetryActive, attempts: prog.attempts,
      hasDraft: Boolean(prog.draftCode && prog.draftCode !== p.starterCode),
      ...(prog.lastSubmittedAt ? { lastSubmittedAt: prog.lastSubmittedAt } : {}),
      createdAt: p.createdAt, updatedAt: p.updatedAt
    }];
  });
}

/** 按 ID 读取完整未脱敏题目（供判题器与生成器内部使用） */
export function getPracticeProblem(root: string, id: string): PracticeProblem | null {
  if (typeof id !== "string" || !PRACTICE_ID_RE.test(id)) return null;
  const hit = BUILTIN_PRACTICE_PROBLEMS.find((p) => p.id === id) ?? loadCustomProblems(root).find((p) => p.id === id);
  return hit ? structuredClone(hit) : null;
}

function isSolutionUnlocked(progress: PracticeProgressRecord): boolean {
  // 盲打重挑战期间强制锁定答案，防止通过详情页或错题导出绕过盲打限制
  return (
    !progress.blindRetryActive &&
    (progress.solutionViewed || progress.status === "solved" || progress.status === "blind_mastered")
  );
}

/** 读取题目详情；隐藏测试用例仅保留标识与名称，未解锁或盲打中剥离参考答案与解析防止剧透 */
export function getPracticeProblemDetail(root: string, id: string): PracticeProblemDetail | null {
  const problem = getPracticeProblem(root, id);
  if (!problem) return null;
  const progress = getPracticeProgress(root, id);
  const submissions = listPracticeSubmissions(root, id);
  const redactedProblem: PracticeProblem = {
    ...problem,
    testCases: problem.testCases.map((tc) =>
      tc.hidden ? { id: tc.id, name: tc.name, hidden: true } : tc
    )
  };
  if (isSolutionUnlocked(progress)) {
    return { problem: redactedProblem, progress, submissions, solutionLocked: false };
  }
  const { referenceSolution: _ref, solutionNotes: _notes, ...publicProblem } = redactedProblem;
  return { problem: publicProblem, progress, submissions, solutionLocked: true };
}

/** 保存或更新自定义/AI 生成题目（禁止覆写内置精选题目） */
export function saveCustomPracticeProblem(root: string, input: PracticeProblemInput | PracticeProblem): PracticeProblem {
  const parsed = PracticeProblemSchema.parse(input);
  if (BUILTIN_PRACTICE_PROBLEMS.some((p) => p.id === parsed.id)) {
    throw new Error(`Cannot overwrite builtin practice problem "${parsed.id}".`);
  }
  const now = new Date().toISOString();
  const existingList = loadCustomProblems(root);
  const prev = existingList.find((p) => p.id === parsed.id);
  const saved: PracticeProblem = {
    ...parsed,
    sourceType: "ai_generated",
    createdAt: prev?.createdAt || parsed.createdAt || now,
    updatedAt: now
  };
  writeStoreEnvelope(root, CUSTOM_PROBLEMS_FILE, { version: 1, items: [saved, ...existingList.filter((p) => p.id !== saved.id)] });
  return saved;
}

/** 删除自定义题目并级联清理其进度与提交历史 */
export function deleteCustomPracticeProblem(root: string, id: string): { deleted: boolean } {
  if (BUILTIN_PRACTICE_PROBLEMS.some((p) => p.id === id)) {
    throw new Error(`Cannot delete builtin practice problem "${id}".`);
  }
  const existingList = loadCustomProblems(root);
  const nextList = existingList.filter((p) => p.id !== id);
  if (nextList.length === existingList.length) return { deleted: false };
  writeStoreEnvelope(root, CUSTOM_PROBLEMS_FILE, { version: 1, items: nextList });

  const progressMap = loadProgressMap(root);
  if (Object.hasOwn(progressMap, id)) {
    delete progressMap[id];
    writeStoreEnvelope(root, PROGRESS_FILE, { version: 1, records: progressMap });
  }
  const submissionsMap = loadSubmissionsMap(root);
  if (Object.hasOwn(submissionsMap, id)) {
    delete submissionsMap[id];
    writeStoreEnvelope(root, SUBMISSIONS_FILE, { version: 1, byProblem: submissionsMap });
  }
  return { deleted: true };
}

/** 获取单题当前练习进度（无记录时返回带 starterCode 的初始状态） */
export function getPracticeProgress(root: string, problemId: string): PracticeProgressRecord {
  const progressMap = loadProgressMap(root);
  if (typeof problemId === "string" && Object.hasOwn(progressMap, problemId)) {
    return progressMap[problemId];
  }
  return makeDefaultProgress(problemId, getPracticeProblem(root, problemId)?.starterCode || "");
}

function updateProgressRecord(
  root: string,
  problemId: string,
  updater: (prev: PracticeProgressRecord, problem: PracticeProblem, now: string) => PracticeProgressRecord
): PracticeProgressRecord {
  const problem = requireProblem(root, problemId);
  const progressMap = loadProgressMap(root);
  const prev = Object.hasOwn(progressMap, problem.id)
    ? progressMap[problem.id]
    : makeDefaultProgress(problem.id, problem.starterCode);
  const next = PracticeProgressRecordSchema.parse(updater(prev, problem, new Date().toISOString()));
  progressMap[problem.id] = next;
  writeStoreEnvelope(root, PROGRESS_FILE, { version: 1, records: progressMap });
  return next;
}

/** 保存当前编辑区草稿与计时秒数 */
export function savePracticeDraft(root: string, problemId: string, code: string, elapsedSeconds?: number): PracticeProgressRecord {
  return updateProgressRecord(root, problemId, (prev, _p, now) => ({
    ...prev,
    draftCode: String(code ?? ""),
    lastElapsedSeconds:
      typeof elapsedSeconds === "number" && Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0
        ? Math.round(elapsedSeconds)
        : prev.lastElapsedSeconds,
    updatedAt: now
  }));
}

/** 重置草稿代码回初始模板（不改变已看答案标记） */
export function resetPracticeDraft(root: string, problemId: string): PracticeProgressRecord {
  return updateProgressRecord(root, problemId, (prev, problem, now) => ({
    ...prev, draftCode: problem.starterCode, lastElapsedSeconds: 0, updatedAt: now
  }));
}

/** 显式标记用户已查看参考答案；若未通关则降级/锁定为 `solution_viewed`，并清除盲打进行态 */
export function markPracticeSolutionViewed(root: string, problemId: string): PracticeProgressRecord {
  return updateProgressRecord(root, problemId, (prev, _p, now) => ({
    ...prev,
    solutionViewed: true,
    solutionViewedAt: prev.solutionViewedAt || now,
    // 盲打期间偷看答案须清除 blindRetryActive，防止后续通过直接晋升 blind_mastered
    blindRetryActive: false,
    status: prev.status === "unsolved" ? "solution_viewed" : prev.status,
    updatedAt: now
  }));
}

/** 看过答案后开启盲打重挑战：清空代码回初始模板并激活 `blindRetryActive` */
export function startBlindRetry(root: string, problemId: string): PracticeProgressRecord {
  return updateProgressRecord(root, problemId, (prev, problem, now) => ({
    ...prev, draftCode: problem.starterCode, solutionViewed: true,
    solutionViewedAt: prev.solutionViewedAt || now,
    status: prev.status === "unsolved" ? "solution_viewed" : prev.status,
    blindRetryActive: true, blindRetryStartedAt: now, lastElapsedSeconds: 0, updatedAt: now
  }));
}

/** 列出指定题目（或全部题目）的提交记录，按时间倒序排列 */
export function listPracticeSubmissions(root: string, problemId?: string): PracticeSubmission[] {
  const map = loadSubmissionsMap(root);
  const list = problemId !== undefined
    ? Object.hasOwn(map, problemId)
      ? [...map[problemId]]
      : []
    : Object.values(map).flat();
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function resolveNextProgressStatus(prev: PracticeProgressRecord, passed: boolean): { status: PracticeProgressStatus; blindRetryActive: boolean } {
  if (!passed) return { status: prev.status, blindRetryActive: prev.blindRetryActive };
  if (prev.status === "blind_mastered" || prev.blindRetryActive) return { status: "blind_mastered", blindRetryActive: false };
  // 已看过答案但未经过清空盲打流程时，禁止直接晋升通关状态
  if (prev.status === "solution_viewed" || prev.solutionViewed) return { status: "solution_viewed", blindRetryActive: false };
  return { status: "solved", blindRetryActive: false };
}

/**
 * 写入单次提交记录（单题最多保留 20 条）并推进盲打进度状态机：
 * 未看答案直接通过 -> solved；看过答案未开启盲打直接通过 -> 仍保持 solution_viewed；开启盲打后通过 -> blind_mastered。
 */
export function recordPracticeSubmission(root: string, input: RecordPracticeSubmissionInput): { submission: PracticeSubmission; progress: PracticeProgressRecord } {
  const problem = requireProblem(root, input.problemId);
  const progressMap = loadProgressMap(root);
  const prev = Object.hasOwn(progressMap, problem.id)
    ? progressMap[problem.id]
    : makeDefaultProgress(problem.id, problem.starterCode);
  const now = new Date().toISOString();
  const createdAt = input.judgeResult.judgedAt || now;
  const rawElapsed =
    typeof input.elapsedSeconds === "number" && Number.isFinite(input.elapsedSeconds)
      ? input.elapsedSeconds
      : prev.lastElapsedSeconds;
  const elapsedSeconds = Math.max(0, Math.round(Number.isFinite(rawElapsed) ? rawElapsed : 0));

  const submission = PracticeSubmissionSchema.parse({
    id: `sub_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    problemId: problem.id, code: input.code, status: input.judgeResult.status, passed: input.judgeResult.passed,
    passedCount: input.judgeResult.passedCount, totalCount: input.judgeResult.totalCount,
    durationMs: input.judgeResult.durationMs, elapsedSeconds, isBlindRetry: prev.blindRetryActive,
    diagnosticCount: input.judgeResult.diagnostics.length,
    ...(input.judgeResult.errorMessage ? { errorMessage: input.judgeResult.errorMessage } : {}),
    createdAt
  });

  const transition = resolveNextProgressStatus(prev, input.judgeResult.passed);
  const bestDurationMs = input.judgeResult.passed
    ? prev.bestDurationMs === undefined ? input.judgeResult.durationMs : Math.min(prev.bestDurationMs, input.judgeResult.durationMs)
    : prev.bestDurationMs;
  const nextProgress = PracticeProgressRecordSchema.parse({
    ...prev, draftCode: input.code, status: transition.status, blindRetryActive: transition.blindRetryActive,
    attempts: prev.attempts + 1, passedCount: prev.passedCount + (input.judgeResult.passed ? 1 : 0),
    lastJudgeStatus: input.judgeResult.status, lastElapsedSeconds: elapsedSeconds, bestDurationMs,
    firstSolvedAt: input.judgeResult.passed ? prev.firstSolvedAt || createdAt : prev.firstSolvedAt,
    lastSubmittedAt: createdAt, updatedAt: now
  });

  const submissionsMap = loadSubmissionsMap(root);
  const existingSubs = Object.hasOwn(submissionsMap, problem.id) ? submissionsMap[problem.id] : [];
  submissionsMap[problem.id] = [submission, ...existingSubs].slice(0, PRACTICE_SUBMISSION_CAP);
  progressMap[problem.id] = nextProgress;

  // 全部 Schema 校验通过后再依次落盘，避免仅写入 submissions.json 导致状态分裂
  writeStoreEnvelope(root, SUBMISSIONS_FILE, { version: 1, byProblem: submissionsMap });
  writeStoreEnvelope(root, PROGRESS_FILE, { version: 1, records: progressMap });
  return { submission, progress: nextProgress };
}

function buildMarkdownCodeFence(body: string, lang: string): string[] {
  let maxRun = 0;
  for (const match of body.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = "`".repeat(Math.max(3, maxRun + 1));
  return [`${fence}${lang}`, body, fence, ""];
}

/** 将古法编程错题复盘沉淀为模块一 `notes/pitfalls/` 经验文档（严格遵守未解锁不泄露参考答案） */
export function exportPracticePitfallNote(root: string, payload: ExportPracticePitfallPayload): SaveNoteResult {
  const problem = requireProblem(root, payload.problemId);
  const progress = getPracticeProgress(root, problem.id);
  const submissions = listPracticeSubmissions(root, problem.id);
  const targetSub = payload.submissionId ? submissions.find((s) => s.id === payload.submissionId) : submissions.find((s) => !s.passed) || submissions[0];
  const snippet = (payload.failedCode ?? targetSub?.code ?? progress.draftCode ?? "").trim();
  const diag = (payload.diagnosticSummary ?? targetSub?.errorMessage ?? "").trim();
  const reflection = payload.reflection?.trim() ?? "";

  const sections = [
    `# 古法编程复盘：${problem.title}`, "",
    `- **题号**: \`${problem.id}\` | **分类**: \`${problem.category}\` | **难度**: \`${problem.difficulty}\``,
    `- **摘要**: ${problem.summary}`, ""
  ];
  if (diag) sections.push("## 报错与判题诊断", "", ...buildMarkdownCodeFence(diag, "text"));
  if (snippet) sections.push("## 当时编写的代码片段", "", ...buildMarkdownCodeFence(snippet, "ts"));
  if (reflection) sections.push("## 个人复盘与避坑要点", "", reflection, "");
  const solutionNotes = problem.solutionNotes.trim();
  const referenceSolution = problem.referenceSolution.trim();
  if (isSolutionUnlocked(progress) && (solutionNotes || referenceSolution)) {
    sections.push("## 参考思路与标准实现", "");
    if (solutionNotes) sections.push(solutionNotes, "");
    if (referenceSolution) sections.push(...buildMarkdownCodeFence(referenceSolution, "ts"));
  }

  return saveNote(root, {
    id: `pitfalls/practice-${problem.id}`, title: `古法编程复盘：${problem.title}`,
    domain: problem.category === "node_engineering" ? "backend" : "engineering",
    summary: `古法编程《${problem.title}》错题诊断与避坑复盘`,
    stack: ["typescript", problem.category === "node_engineering" ? "nodejs" : "algorithm"],
    tags: ["ancient-practice", problem.category, problem.difficulty, ...problem.tags].slice(0, 10),
    symptoms: [diag || problem.summary], content: sections.join("\n"), append: payload.append ?? false
  });
}
