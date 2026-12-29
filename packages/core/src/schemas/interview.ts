/**
 * 「模拟面试」(`interview`) 核心领域契约与 Zod v4 运行时校验 Schema：
 * 涵盖 AI 全栈底层能力题库、多轮压力追问会话、四维评估报告、掌握度状态机、设置与流式进度事件。
 */
import { z } from "zod";

/** 面试题唯一标识正则：纯小写字母/数字与连字符，长度 2..80 */
export const INTERVIEW_ID_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;

/** 面试题核心板块 */
export const InterviewCategorySchema = z.enum([
  "engineering_boundary",
  "ai_engineering",
  "fullstack_core",
  "observability_security",
  "data_collection",
  "nestjs",
  "algo_handwrite",
  "system_design"
]);
export type InterviewCategory = z.infer<typeof InterviewCategorySchema>;

/** 题目难度 */
export const InterviewDifficultySchema = z.enum(["easy", "medium", "hard"]);
export type InterviewDifficulty = z.infer<typeof InterviewDifficultySchema>;

/** 题目来源 */
export const InterviewSourceTypeSchema = z.enum(["builtin", "ai_generated"]);
export type InterviewSourceType = z.infer<typeof InterviewSourceTypeSchema>;

/** 单题掌握度状态机 */
export const InterviewMasteryStatusSchema = z.enum([
  "unseen",
  "drilling",
  "needs_review",
  "mastered"
]);
export type InterviewMasteryStatus = z.infer<typeof InterviewMasteryStatusSchema>;

/** 面试官模式：小白带练 / 标准面试 / 高压反背诵 */
export const InterviewStrictnessSchema = z.enum(["guided", "standard", "pressure"]);
export type InterviewStrictness = z.infer<typeof InterviewStrictnessSchema>;

/** 专有名词大白话词条 */
export const InterviewGlossaryItemSchema = z.object({
  term: z.string().min(1).max(60),
  explain: z.string().min(2).max(240)
});
export type InterviewGlossaryItem = z.infer<typeof InterviewGlossaryItemSchema>;

/** 小白人话速懂卡（先用生活类比讲清概念，再翻译术语，最后给口述步骤） */
export const InterviewPlainGuideSchema = z.object({
  whatIsIt: z.string().min(6).max(400),
  whyCare: z.string().min(6).max(400),
  glossary: z.array(InterviewGlossaryItemSchema).max(8).default([]),
  stepByStep: z.array(z.string().min(4).max(300)).max(6).default([])
});
export type InterviewPlainGuide = z.infer<typeof InterviewPlainGuideSchema>;

/** 面试题完整定义 */
export const InterviewQuestionSchema = z.object({
  id: z.string().regex(INTERVIEW_ID_RE),
  title: z.string().min(4).max(160),
  category: InterviewCategorySchema,
  difficulty: InterviewDifficultySchema,
  sourceType: InterviewSourceTypeSchema.default("builtin"),
  tags: z.array(z.string().min(1).max(32)).max(8).default([]),
  prompt: z.string().min(10).max(2000),
  targetAbility: z.string().min(4).max(400),
  answerSkeleton: z.array(z.string().min(2).max(400)).min(2).max(8),
  followUpAngles: z.array(z.string().min(2).max(400)).min(2).max(6),
  pitfalls: z.array(z.string().min(2).max(400)).min(1).max(6),
  plainGuide: InterviewPlainGuideSchema.optional(),
  createdAt: z.string().optional()
});
export type InterviewQuestion = z.infer<typeof InterviewQuestionSchema>;

/** 单轮对话消息 */
export const InterviewTurnSchema = z.object({
  id: z.string().min(1).max(80),
  role: z.enum(["interviewer", "candidate"]),
  content: z.string().min(1).max(12_000),
  createdAt: z.string().min(1)
});
export type InterviewTurn = z.infer<typeof InterviewTurnSchema>;

/** 四维打分（每项 0..5 分） */
export const InterviewRubricScoresSchema = z.object({
  fundamentals: z.number().min(0).max(5),
  boundaries: z.number().min(0).max(5),
  tradeoffs: z.number().min(0).max(5),
  clarity: z.number().min(0).max(5)
});
export type InterviewRubricScores = z.infer<typeof InterviewRubricScoresSchema>;

/** 单场面试评估报告 */
export const InterviewEvaluationSchema = z.object({
  overallScore: z.number().min(0).max(100),
  verdict: z.enum(["pass", "borderline", "fail"]),
  scores: InterviewRubricScoresSchema,
  strengths: z.array(z.string().min(1).max(400)).max(6).default([]),
  blindSpots: z.array(z.string().min(1).max(400)).max(8).default([]),
  modelAnswer: z.string().min(1).max(6000),
  evaluatedAt: z.string().min(1),
  model: z.string().min(1).max(160)
});
export type InterviewEvaluation = z.infer<typeof InterviewEvaluationSchema>;

/** 单场模拟面试会话记录 */
export const InterviewSessionSchema = z.object({
  id: z.string().min(1).max(80),
  questionId: z.string().regex(INTERVIEW_ID_RE),
  status: z.enum(["in_progress", "completed"]),
  strictness: InterviewStrictnessSchema.default("pressure"),
  turns: z.array(InterviewTurnSchema).max(200).default([]),
  evaluation: InterviewEvaluationSchema.optional(),
  startedAt: z.string().min(1),
  updatedAt: z.string().min(1),
  elapsedSeconds: z.number().int().min(0).default(0)
});
export type InterviewSession = z.infer<typeof InterviewSessionSchema>;

/** 单题掌握进度 */
export const InterviewProgressRecordSchema = z.object({
  questionId: z.string().regex(INTERVIEW_ID_RE),
  status: InterviewMasteryStatusSchema.default("unseen"),
  attempts: z.number().int().min(0).default(0),
  bestScore: z.number().min(0).max(100).optional(),
  lastSessionId: z.string().max(80).optional(),
  lastPracticedAt: z.string().optional()
});
export type InterviewProgressRecord = z.infer<typeof InterviewProgressRecordSchema>;

/** 模拟面试模块设置（持久化本机） */
export const InterviewSettingsSchema = z.object({
  defaultModel: z.string().trim().max(160).default(""),
  reasoningEffort: z.string().trim().max(32).default(""),
  strictness: InterviewStrictnessSchema.default("pressure"),
  timerMinutes: z.number().int().min(1).max(20).default(3)
});
export type InterviewSettings = z.infer<typeof InterviewSettingsSchema>;

/** 列表筛选条件 */
export interface InterviewQuestionListFilters {
  category?: InterviewCategory | "all";
  difficulty?: InterviewDifficulty | "all";
  status?: InterviewMasteryStatus | "all";
  query?: string;
}

/** 题库列表项（含进度摘要） */
export interface InterviewQuestionListItem {
  id: string;
  title: string;
  category: InterviewCategory;
  difficulty: InterviewDifficulty;
  sourceType: InterviewSourceType;
  tags: string[];
  targetAbility: string;
  status: InterviewMasteryStatus;
  attempts: number;
  bestScore?: number;
  lastPracticedAt?: string;
}

/** 单题详情（含历史会话与进度） */
export interface InterviewQuestionDetail {
  question: InterviewQuestion;
  progress: InterviewProgressRecord;
  sessions: InterviewSession[];
}

/** 提交一轮回答并获取 AI 面试官追问 */
export const InterviewSubmitTurnPayloadSchema = z.object({
  questionId: z.string().regex(INTERVIEW_ID_RE),
  sessionId: z.string().min(1).max(80).optional(),
  answer: z.string().trim().min(1).max(8000),
  strictness: InterviewStrictnessSchema.optional(),
  model: z.string().max(160).optional(),
  reasoningEffort: z.string().trim().max(32).optional(),
  elapsedSeconds: z.number().int().min(0).optional(),
  /** 重生成上一条追问：由服务端裁掉末尾旧问答后再写入，避免重复轮次 */
  replaceLastTurn: z.boolean().optional(),
  requestId: z.string().max(80).optional()
});
export type InterviewSubmitTurnPayload = z.infer<typeof InterviewSubmitTurnPayloadSchema>;

/** 结束本场面试并生成四维评分报告 */
export const InterviewEvaluatePayloadSchema = z.object({
  sessionId: z.string().min(1).max(80),
  model: z.string().max(160).optional(),
  reasoningEffort: z.string().trim().max(32).optional(),
  elapsedSeconds: z.number().int().min(0).optional(),
  requestId: z.string().max(80).optional()
});
export type InterviewEvaluatePayload = z.infer<typeof InterviewEvaluatePayloadSchema>;

/** AI 按主题/薄弱点自定义出题参数 */
export const InterviewGenerateQuestionPayloadSchema = z.object({
  topic: z.string().trim().min(2).max(400),
  category: InterviewCategorySchema.optional(),
  difficulty: InterviewDifficultySchema.optional(),
  model: z.string().max(160).optional(),
  reasoningEffort: z.string().trim().max(32).optional(),
  requestId: z.string().max(80).optional()
});
export type InterviewGenerateQuestionPayload = z.infer<typeof InterviewGenerateQuestionPayloadSchema>;

/** 导出复盘至四层知识库 notes/pitfalls/ 参数 */
export interface ExportInterviewPitfallPayload {
  sessionId: string;
  reflection?: string;
}

/** AI 面试流式进度事件 */
export interface InterviewStreamProgress {
  requestId?: string;
  kind: "reply" | "evaluate" | "generate";
  phase: "thinking" | "streaming" | "done" | "error";
  model: string;
  partialContent: string;
  reasoningContent: string;
  elapsedMs: number;
  errorMessage?: string;
}
