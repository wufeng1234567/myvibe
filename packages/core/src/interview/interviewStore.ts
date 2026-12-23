/**
 * 「模拟面试」(`interview`) 核心持久化存储层：
 * - 数据目录 `<root>/interview/`：custom-questions.json / progress.json / sessions.json / settings.json
 * - 全文件采用 `writeFileAtomicSync` 原子写盘，逐条 `safeParse` 容错降级
 * - 支持将面试暴露的盲区与复盘一键沉淀到四层知识库 `notes/pitfalls/`
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { saveNote, type SaveNoteResult } from "../bricks/notesStore.js";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import {
  InterviewProgressRecordSchema,
  InterviewQuestionSchema,
  InterviewSessionSchema,
  InterviewSettingsSchema,
  type ExportInterviewPitfallPayload,
  type InterviewCategory,
  type InterviewMasteryStatus,
  type InterviewProgressRecord,
  type InterviewQuestion,
  type InterviewQuestionDetail,
  type InterviewQuestionListFilters,
  type InterviewQuestionListItem,
  type InterviewSession,
  type InterviewSettings
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { BUILTIN_INTERVIEW_QUESTIONS } from "./builtinQuestions.js";

const INTERVIEW_DIR = "interview";
const CUSTOM_QUESTIONS_FILE = "custom-questions.json";
const PROGRESS_FILE = "progress.json";
const SESSIONS_FILE = "sessions.json";
const SETTINGS_FILE = "settings.json";
const MAX_STORED_SESSIONS = 80;

const CATEGORY_LABELS: Record<InterviewCategory, string> = {
  engineering_boundary: "工程边界与场景",
  ai_engineering: "AI 应用工程",
  fullstack_core: "全栈核心底座",
  observability_security: "排障安全与评测",
  data_collection: "数据采集",
  nestjs: "NestJS 框架",
  algo_handwrite: "算法与手写",
  system_design: "系统设计"
};

export function getInterviewDir(root: string): string {
  return path.join(path.resolve(root), INTERVIEW_DIR);
}

export function ensureInterviewInitialized(root: string): string {
  const absRoot = path.resolve(root);
  ensureDataRepoGitignore(absRoot);
  const dir = getInterviewDir(absRoot);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function filePathOf(root: string, fileName: string): string {
  return path.join(getInterviewDir(root), fileName);
}

function readJsonEnvelope<T>(root: string, fileName: string, fallback: T, parse: (raw: Record<string, unknown>) => T): T {
  const fp = filePathOf(root, fileName);
  if (!fs.existsSync(fp)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return fallback;
    return parse(Array.isArray(parsed) ? { items: parsed } : (parsed as Record<string, unknown>));
  } catch {
    return fallback;
  }
}

function writeJsonEnvelope(root: string, fileName: string, payload: unknown): void {
  ensureInterviewInitialized(root);
  writeFileAtomicSync(filePathOf(root, fileName), `${JSON.stringify(payload, null, 2)}\n`);
}

function loadCustomQuestions(root: string): InterviewQuestion[] {
  return readJsonEnvelope(root, CUSTOM_QUESTIONS_FILE, [], (raw) => {
    const map = new Map<string, InterviewQuestion>();
    for (const item of Array.isArray(raw.items) ? raw.items : []) {
      const parsed = InterviewQuestionSchema.safeParse(item);
      if (parsed.success) map.set(parsed.data.id, parsed.data);
    }
    return [...map.values()];
  });
}

function loadAllQuestions(root: string): InterviewQuestion[] {
  const builtinIds = new Set(BUILTIN_INTERVIEW_QUESTIONS.map((q) => q.id));
  const custom = loadCustomQuestions(root)
    .filter((q) => !builtinIds.has(q.id))
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return [...BUILTIN_INTERVIEW_QUESTIONS, ...custom];
}

function loadProgressMap(root: string): Record<string, InterviewProgressRecord> {
  return readJsonEnvelope(root, PROGRESS_FILE, Object.create(null) as Record<string, InterviewProgressRecord>, (raw) => {
    const mapObj = Object.hasOwn(raw, "progress") ? raw.progress : undefined;
    if (!mapObj || typeof mapObj !== "object" || Array.isArray(mapObj)) {
      return Object.create(null) as Record<string, InterviewProgressRecord>;
    }
    const out: Record<string, InterviewProgressRecord> = Object.create(null);
    for (const [k, v] of Object.entries(mapObj as Record<string, unknown>)) {
      if (k === "__proto__") continue;
      const parsed = InterviewProgressRecordSchema.safeParse(v);
      if (parsed.success) out[k] = parsed.data;
    }
    return out;
  });
}

function saveProgressMap(root: string, map: Record<string, InterviewProgressRecord>): void {
  writeJsonEnvelope(root, PROGRESS_FILE, { version: 1, progress: map });
}

function loadSessions(root: string): InterviewSession[] {
  return readJsonEnvelope(root, SESSIONS_FILE, [], (raw) => {
    const out: InterviewSession[] = [];
    for (const item of Array.isArray(raw.items) ? raw.items : []) {
      const parsed = InterviewSessionSchema.safeParse(item);
      if (parsed.success) out.push(parsed.data);
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
}

function saveSessions(root: string, sessions: InterviewSession[]): void {
  const sorted = [...sessions]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_STORED_SESSIONS);
  writeJsonEnvelope(root, SESSIONS_FILE, { version: 1, items: sorted });
}

export function getInterviewSettings(root: string): InterviewSettings {
  return readJsonEnvelope(root, SETTINGS_FILE, InterviewSettingsSchema.parse({}), (raw) => {
    const parsed = InterviewSettingsSchema.safeParse(raw.settings ?? raw);
    return parsed.success ? parsed.data : InterviewSettingsSchema.parse({});
  });
}

export function saveInterviewSettings(root: string, patch: Partial<InterviewSettings>): InterviewSettings {
  const current = getInterviewSettings(root);
  const next = InterviewSettingsSchema.parse({ ...current, ...patch });
  writeJsonEnvelope(root, SETTINGS_FILE, { version: 1, settings: next });
  return next;
}

export function listInterviewQuestions(
  root: string,
  filters?: InterviewQuestionListFilters
): InterviewQuestionListItem[] {
  const all = loadAllQuestions(root);
  const progressMap = loadProgressMap(root);
  const query = (filters?.query ?? "").trim().toLowerCase();

  return all
    .map((q): InterviewQuestionListItem => {
      const prog = progressMap[q.id];
      return {
        id: q.id,
        title: q.title,
        category: q.category,
        difficulty: q.difficulty,
        sourceType: q.sourceType,
        tags: q.tags,
        targetAbility: q.targetAbility,
        status: prog?.status ?? "unseen",
        attempts: prog?.attempts ?? 0,
        bestScore: prog?.bestScore,
        lastPracticedAt: prog?.lastPracticedAt
      };
    })
    .filter((item) => {
      if (filters?.category && filters.category !== "all" && item.category !== filters.category) return false;
      if (filters?.difficulty && filters.difficulty !== "all" && item.difficulty !== filters.difficulty) return false;
      if (filters?.status && filters.status !== "all" && item.status !== filters.status) return false;
      if (query) {
        const hay = `${item.title} ${item.targetAbility} ${item.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
}

export function getInterviewQuestionById(root: string, questionId: string): InterviewQuestion | null {
  return loadAllQuestions(root).find((q) => q.id === questionId) ?? null;
}

export function getInterviewQuestionDetail(root: string, questionId: string): InterviewQuestionDetail | null {
  const question = getInterviewQuestionById(root, questionId);
  if (!question) return null;
  const progressMap = loadProgressMap(root);
  const progress: InterviewProgressRecord = progressMap[questionId] ?? {
    questionId,
    status: "unseen",
    attempts: 0
  };
  const sessions = loadSessions(root).filter((s) => s.questionId === questionId);
  return { question, progress, sessions };
}

export function saveCustomInterviewQuestion(root: string, question: InterviewQuestion): InterviewQuestion {
  const parsed = InterviewQuestionSchema.parse({
    ...question,
    sourceType: "ai_generated",
    createdAt: question.createdAt || new Date().toISOString()
  });
  const builtinIds = new Set(BUILTIN_INTERVIEW_QUESTIONS.map((q) => q.id));
  if (builtinIds.has(parsed.id)) {
    throw new Error(`题目 ID "${parsed.id}" 与内置题库冲突`);
  }
  const existing = loadCustomQuestions(root).filter((q) => q.id !== parsed.id);
  writeJsonEnvelope(root, CUSTOM_QUESTIONS_FILE, { version: 1, items: [parsed, ...existing] });
  return parsed;
}

export function deleteCustomInterviewQuestion(root: string, questionId: string): { deleted: boolean } {
  const existing = loadCustomQuestions(root);
  const next = existing.filter((q) => q.id !== questionId);
  if (next.length === existing.length) return { deleted: false };
  writeJsonEnvelope(root, CUSTOM_QUESTIONS_FILE, { version: 1, items: next });
  return { deleted: true };
}

export function getInterviewSession(root: string, sessionId: string): InterviewSession | null {
  return loadSessions(root).find((s) => s.id === sessionId) ?? null;
}

export function upsertInterviewSession(root: string, session: InterviewSession): InterviewSession {
  const parsed = InterviewSessionSchema.parse(session);
  const all = loadSessions(root).filter((s) => s.id !== parsed.id);
  saveSessions(root, [parsed, ...all]);

  const progressMap = loadProgressMap(root);
  const prev = progressMap[parsed.questionId] ?? {
    questionId: parsed.questionId,
    status: "unseen" as InterviewMasteryStatus,
    attempts: 0
  };

  let nextStatus: InterviewMasteryStatus = prev.status;
  let nextBestScore = prev.bestScore;
  if (parsed.evaluation) {
    const score = parsed.evaluation.overallScore;
    nextBestScore = nextBestScore === undefined ? score : Math.max(nextBestScore, score);
    if (score >= 80 && parsed.evaluation.verdict === "pass") {
      nextStatus = "mastered";
    } else if (prev.status !== "mastered") {
      nextStatus = "needs_review";
    }
  } else if (prev.status === "unseen") {
    nextStatus = "drilling";
  }

  const isNewSession = prev.lastSessionId !== parsed.id;
  progressMap[parsed.questionId] = {
    questionId: parsed.questionId,
    status: nextStatus,
    attempts: isNewSession ? prev.attempts + 1 : Math.max(1, prev.attempts),
    bestScore: nextBestScore,
    lastSessionId: parsed.id,
    lastPracticedAt: parsed.updatedAt
  };
  saveProgressMap(root, progressMap);
  return parsed;
}

export function updateInterviewMastery(
  root: string,
  questionId: string,
  status: InterviewMasteryStatus
): InterviewProgressRecord {
  const progressMap = loadProgressMap(root);
  const prev = progressMap[questionId] ?? { questionId, status: "unseen", attempts: 0 };
  const next: InterviewProgressRecord = {
    ...prev,
    questionId,
    status,
    lastPracticedAt: prev.lastPracticedAt ?? new Date().toISOString()
  };
  progressMap[questionId] = next;
  saveProgressMap(root, progressMap);
  return next;
}

export function deleteInterviewSession(root: string, sessionId: string): { deleted: boolean } {
  const existing = loadSessions(root);
  const next = existing.filter((s) => s.id !== sessionId);
  if (next.length === existing.length) return { deleted: false };
  saveSessions(root, next);
  return { deleted: true };
}

export function exportInterviewPitfall(
  root: string,
  payload: ExportInterviewPitfallPayload
): SaveNoteResult {
  const session = getInterviewSession(root, payload.sessionId);
  if (!session) throw new Error(`未找到面试记录：${payload.sessionId}`);
  const question = getInterviewQuestionById(root, session.questionId);
  if (!question) throw new Error(`未找到对应面试题：${session.questionId}`);

  const evalData = session.evaluation;
  const slug = `interview-${question.id}`.slice(0, 60).replace(/-+$/g, "");
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# 面试复盘：${question.title}`,
    "",
    `- **分类**：${CATEGORY_LABELS[question.category]}`,
    `- **考察能力**：${question.targetAbility}`,
    `- **复盘日期**：${dateStr}`,
    ...(evalData
      ? [
          `- **综合得分**：${evalData.overallScore} / 100（${evalData.verdict === "pass" ? "通过" : evalData.verdict === "borderline" ? "待补强" : "未通过"}）`,
          `- **四维评分**：底层原理 ${evalData.scores.fundamentals}/5 · 工程边界 ${evalData.scores.boundaries}/5 · 权衡取舍 ${evalData.scores.tradeoffs}/5 · 表达清晰 ${evalData.scores.clarity}/5`
        ]
      : []),
    "",
    "## 暴露的盲区与失分点",
    ...(evalData?.blindSpots.length
      ? evalData.blindSpots.map((s) => `- ${s}`)
      : question.pitfalls.map((s) => `- ${s}`)),
    "",
    "## 参考满分答题骨架",
    ...question.answerSkeleton.map((s, i) => `${i + 1}. ${s}`),
    ...(evalData?.modelAnswer ? ["", "## 针对本场对话的补充答法", "", evalData.modelAnswer] : []),
    ...(payload.reflection?.trim() ? ["", "## 个人复盘备注", "", payload.reflection.trim()] : [])
  ];

  return saveNote(root, {
    id: `pitfalls/${slug}`,
    title: `面试复盘：${question.title}`,
    domain: question.category === "ai_engineering" ? "ai" : "engineering",
    summary: `${CATEGORY_LABELS[question.category]} · ${question.targetAbility}`.slice(0, 140),
    stack: ["ai-fullstack", question.category],
    tags: ["interview", question.category, ...question.tags.slice(0, 3)],
    symptoms: evalData?.blindSpots.slice(0, 3) ?? question.pitfalls.slice(0, 2),
    content: lines.join("\n"),
    append: true
  });
}

export function createInterviewTurnId(): string {
  return `turn_${crypto.randomBytes(4).toString("hex")}`;
}

export function createInterviewSessionId(): string {
  return `ivs_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}
