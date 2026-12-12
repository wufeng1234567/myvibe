/**
 * 「古法编程」(`practice`) 专项训练核心领域契约与 Zod v4 运行时校验 Schema：
 * 涵盖题库模型、AI 结构化出题契约、沙箱判题诊断、盲打进度状态机、练习设置及流式出题进度事件。
 */
import { z } from "zod";

/** 练习题唯一标识正则：纯小写字母/数字与连字符，长度 2..80 */
export const PRACTICE_ID_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;

/** 练习题分类：TS 基础类型体操 / Node 工程实战 / 算法与数据结构 */
export const PracticeCategorySchema = z.enum(["ts_basics", "node_engineering", "algorithm"]);
export type PracticeCategory = z.infer<typeof PracticeCategorySchema>;

/** 题目难度等级 */
export const PracticeDifficultySchema = z.enum(["easy", "medium", "hard"]);
export type PracticeDifficulty = z.infer<typeof PracticeDifficultySchema>;

/** 判题模式：导出函数用例校验 / Node 标准输入输出脚本校验 */
export const PracticeJudgeModeSchema = z.enum(["function_cases", "node_script"]);
export type PracticeJudgeMode = z.infer<typeof PracticeJudgeModeSchema>;

/** 题目来源类型 */
export const PracticeSourceTypeSchema = z.enum(["builtin", "ai_generated"]);
export type PracticeSourceType = z.infer<typeof PracticeSourceTypeSchema>;

/** 题目练习进度状态（看过参考答案后须开启盲打并通过方能晋升 blind_mastered） */
export const PracticeProgressStatusSchema = z.enum([
  "unsolved",
  "solved",
  "solution_viewed",
  "blind_mastered"
]);
export type PracticeProgressStatus = z.infer<typeof PracticeProgressStatusSchema>;

/** 单次提交判题结果状态 */
export const PracticeJudgeStatusSchema = z.enum([
  "passed",
  "compile_error",
  "wrong_answer",
  "runtime_error",
  "timeout"
]);
export type PracticeJudgeStatus = z.infer<typeof PracticeJudgeStatusSchema>;

/** 出题关联知识来源类型 */
export const PracticeSourceRefKindSchema = z.enum(["vault", "note"]);
export type PracticeSourceRefKind = z.infer<typeof PracticeSourceRefKindSchema>;

/** 题目关联的本地知识库文档引用 */
export const PracticeSourceRefSchema = z.object({
  kind: PracticeSourceRefKindSchema,
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(200)
});
export type PracticeSourceRef = z.infer<typeof PracticeSourceRefSchema>;

/** 单个判题测试用例定义 */
export const PracticeTestCaseSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(160),
  args: z.array(z.unknown()).optional(),
  stdin: z.string().max(20_000).optional(),
  evalCode: z.string().max(20_000).optional(),
  expected: z.unknown().optional(),
  expectedStdout: z.string().max(20_000).optional(),
  hidden: z.boolean().optional(),
  explanation: z.string().max(800).optional()
});
export type PracticeTestCase = z.infer<typeof PracticeTestCaseSchema>;

/** 校验 function_cases 模式必须提供合法的导出函数标识符 */
function refinePracticeProblemEntryExport(
  val: { judgeMode: PracticeJudgeMode; entryExport?: string },
  ctx: z.RefinementCtx
): void {
  if (val.judgeMode !== "function_cases") return;
  const entry = val.entryExport?.trim() ?? "";
  if (!entry) {
    ctx.addIssue({
      code: "custom",
      path: ["entryExport"],
      message: "entryExport is required when judgeMode is 'function_cases'."
    });
    return;
  }
  if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(entry)) {
    ctx.addIssue({
      code: "custom",
      path: ["entryExport"],
      message: "entryExport must be a valid TypeScript identifier."
    });
  }
}

/** 练习题基础对象 Schema（未附加 refine，便于派生 AI 生成与详情裁剪 Schema） */
export const PracticeProblemBaseSchema = z.object({
  id: z.string().regex(PRACTICE_ID_RE, "Practice problem id must match /^[a-z0-9][a-z0-9-]{1,79}$/."),
  title: z.string().min(2).max(160),
  category: PracticeCategorySchema,
  difficulty: PracticeDifficultySchema,
  judgeMode: PracticeJudgeModeSchema,
  sourceType: PracticeSourceTypeSchema,
  sourceRefs: z.array(PracticeSourceRefSchema).max(5).default([]),
  summary: z.string().min(1).max(400),
  promptMarkdown: z.string().min(10).max(24_000),
  hints: z.array(z.string().min(1).max(600)).max(6).default([]),
  tags: z.array(z.string().min(1).max(40)).max(12).default([]),
  starterCode: z.string().min(1).max(24_000),
  entryExport: z.string().trim().max(80).optional(),
  forbidAny: z.boolean().default(true),
  timeoutMs: z.number().int().min(500).max(15_000).optional(),
  testCases: z.array(PracticeTestCaseSchema).min(1).max(20),
  referenceSolution: z.string().min(1).max(24_000),
  solutionNotes: z.string().max(12_000).default(""),
  createdAt: z.string().default(""),
  updatedAt: z.string().default("")
});

/** 完整练习题校验 Schema（强制校验 function_cases 入口导出名） */
export const PracticeProblemSchema = PracticeProblemBaseSchema.superRefine(refinePracticeProblemEntryExport);
export type PracticeProblem = z.infer<typeof PracticeProblemSchema>;
export type PracticeProblemInput = z.input<typeof PracticeProblemSchema>;

/** AI 结构化生成单道题目的输出契约 Schema */
export const AiGeneratedPracticeProblemSchema = PracticeProblemBaseSchema.omit({
  id: true,
  sourceType: true,
  sourceRefs: true,
  createdAt: true,
  updatedAt: true
})
  .extend({
    slugHint: z.string().min(2).max(60).optional(),
    countHint: z.number().int().min(1).max(20).optional()
  })
  .superRefine(refinePracticeProblemEntryExport);
export type AiGeneratedPracticeProblem = z.infer<typeof AiGeneratedPracticeProblemSchema>;

/** 编译类型检查、forbidAny 静态扫描与沙箱违规诊断条目 */
export const PracticeDiagnosticSchema = z.object({
  line: z.number().int().min(0),
  column: z.number().int().min(0),
  endLine: z.number().int().min(0).optional(),
  endColumn: z.number().int().min(0).optional(),
  code: z.number().int(),
  severity: z.enum(["error", "warning"]),
  message: z.string(),
  source: z.enum(["typescript", "forbid_any", "sandbox"]).default("typescript")
});
export type PracticeDiagnostic = z.infer<typeof PracticeDiagnosticSchema>;

/** 单个测试用例执行结果 */
export const PracticeCaseResultSchema = z.object({
  caseId: z.string(),
  name: z.string(),
  passed: z.boolean(),
  hidden: z.boolean().default(false),
  durationMs: z.number().min(0).default(0),
  actual: z.unknown().optional(),
  expected: z.unknown().optional(),
  stdout: z.string().optional(),
  stderr: z.string().optional(),
  errorMessage: z.string().optional(),
  explanation: z.string().optional()
});
export type PracticeCaseResult = z.infer<typeof PracticeCaseResultSchema>;

/** 判题执行完整返回体 */
export const PracticeJudgeResultSchema = z.object({
  problemId: z.string(),
  status: PracticeJudgeStatusSchema,
  passed: z.boolean(),
  passedCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  durationMs: z.number().min(0),
  diagnostics: z.array(PracticeDiagnosticSchema).default([]),
  forbidAnyViolations: z.array(PracticeDiagnosticSchema).optional(),
  caseResults: z.array(PracticeCaseResultSchema).default([]),
  stdout: z.string().default(""),
  stderr: z.string().default(""),
  errorMessage: z.string().optional(),
  judgedAt: z.string()
});
export type PracticeJudgeResult = z.infer<typeof PracticeJudgeResultSchema>;

/** 单次练习提交持久化记录 */
export const PracticeSubmissionSchema = z.object({
  id: z.string().min(1),
  problemId: z.string().regex(PRACTICE_ID_RE),
  code: z.string(),
  status: PracticeJudgeStatusSchema,
  passed: z.boolean(),
  passedCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  durationMs: z.number().min(0),
  elapsedSeconds: z.number().int().min(0).default(0),
  isBlindRetry: z.boolean().default(false),
  diagnosticCount: z.number().int().min(0).default(0),
  errorMessage: z.string().optional(),
  createdAt: z.string()
});
export type PracticeSubmission = z.infer<typeof PracticeSubmissionSchema>;

/** 单题练习进度与防剧透盲打状态记录 */
export const PracticeProgressRecordSchema = z.object({
  problemId: z.string().regex(PRACTICE_ID_RE),
  status: PracticeProgressStatusSchema.default("unsolved"),
  draftCode: z.string().default(""),
  solutionViewed: z.boolean().default(false),
  solutionViewedAt: z.string().optional(),
  blindRetryActive: z.boolean().default(false),
  blindRetryStartedAt: z.string().optional(),
  attempts: z.number().int().min(0).default(0),
  passedCount: z.number().int().min(0).default(0),
  lastJudgeStatus: PracticeJudgeStatusSchema.optional(),
  lastElapsedSeconds: z.number().int().min(0).default(0),
  bestDurationMs: z.number().min(0).optional(),
  firstSolvedAt: z.string().optional(),
  lastSubmittedAt: z.string().optional(),
  updatedAt: z.string().default("")
});
export type PracticeProgressRecord = z.infer<typeof PracticeProgressRecordSchema>;

/** 古法编程工作台全局设置（持久化于 practice/settings.json） */
export const PracticeSettingsSchema = z.object({
  generationModel: z.string().max(160).default(""),
  generationReasoningEffort: z.string().max(32).default(""),
  defaultTimerMin: z.number().int().min(0).max(180).default(30),
  defaultDifficulty: PracticeDifficultySchema.default("medium"),
  defaultCount: z.number().int().min(1).max(3).default(1),
  defaultTimeoutMs: z.number().int().min(1000).max(15_000).default(5000),
  strictTypeCheck: z.boolean().default(true),
  editorFontSize: z.number().int().min(12).max(22).default(14),
  updatedAt: z.string().default("")
});
export type PracticeSettings = z.infer<typeof PracticeSettingsSchema>;

/** 题库列表轻量项（不含题面正文与参考答案） */
export const PracticeProblemListItemSchema = z.object({
  id: z.string().regex(PRACTICE_ID_RE),
  title: z.string(),
  category: PracticeCategorySchema,
  difficulty: PracticeDifficultySchema,
  judgeMode: PracticeJudgeModeSchema,
  sourceType: PracticeSourceTypeSchema,
  sourceRefs: z.array(PracticeSourceRefSchema).default([]),
  summary: z.string(),
  tags: z.array(z.string()).default([]),
  forbidAny: z.boolean().default(true),
  testCaseCount: z.number().int().min(0),
  status: PracticeProgressStatusSchema.default("unsolved"),
  solutionViewed: z.boolean().default(false),
  blindRetryActive: z.boolean().default(false),
  attempts: z.number().int().min(0).default(0),
  hasDraft: z.boolean().default(false),
  lastSubmittedAt: z.string().optional(),
  createdAt: z.string().default(""),
  updatedAt: z.string().default("")
});
export type PracticeProblemListItem = z.infer<typeof PracticeProblemListItemSchema>;

/** 题目详情视图契约（未解锁答案前隐藏 referenceSolution 与 solutionNotes） */
export const PracticeProblemDetailSchema = z.object({
  problem: PracticeProblemBaseSchema.extend({
    referenceSolution: z.string().optional(),
    solutionNotes: z.string().optional()
  }),
  progress: PracticeProgressRecordSchema,
  submissions: z.array(PracticeSubmissionSchema).default([]),
  solutionLocked: z.boolean()
});
export type PracticeProblemDetail = z.infer<typeof PracticeProblemDetailSchema>;

/** AI 出题请求参数契约 */
export const GeneratePracticePayloadSchema = z.object({
  count: z.number().int().min(1).max(3).optional(),
  focusTopic: z.string().max(400).optional(),
  topicPrompt: z.string().max(2000).optional(),
  category: PracticeCategorySchema.optional(),
  difficulty: PracticeDifficultySchema.optional(),
  judgeMode: PracticeJudgeModeSchema.optional(),
  sourceRefs: z
    .array(
      z.object({
        kind: PracticeSourceRefKindSchema,
        id: z.string().min(1).max(200),
        title: z.string().max(200).optional()
      })
    )
    .max(5)
    .optional(),
  model: z.string().max(160).optional(),
  reasoningEffort: z.string().max(32).optional(),
  requestId: z.string().max(120).optional()
});
export type GeneratePracticePayload = z.infer<typeof GeneratePracticePayloadSchema>;

/** AI 出题阶段 */
export const GeneratePracticePhaseSchema = z.enum([
  "reading_docs",
  "thinking",
  "generating",
  "verifying",
  "repairing",
  "saving",
  "done",
  "error"
]);
export type GeneratePracticePhase = z.infer<typeof GeneratePracticePhaseSchema>;

/** AI 流式出题实时进度快照 */
export const GeneratePracticeProgressSchema = z.object({
  requestId: z.string().optional(),
  phase: GeneratePracticePhaseSchema,
  model: z.string(),
  currentIndex: z.number().int().min(0).optional(),
  totalCount: z.number().int().min(0).optional(),
  partialContent: z.string().default(""),
  reasoningContent: z.string().default(""),
  elapsedMs: z.number().min(0).default(0),
  problemIds: z.array(z.string()).optional(),
  errorMessage: z.string().optional()
});
export type GeneratePracticeProgress = z.infer<typeof GeneratePracticeProgressSchema>;

/** 题目列表筛选条件 */
export interface PracticeProblemListFilters {
  category?: PracticeCategory;
  difficulty?: PracticeDifficulty;
  sourceType?: PracticeSourceType;
  status?: PracticeProgressStatus;
  query?: string;
}

/** 本地磁盘 envelope 结构（供 Zod v4 record 解析复用） */
export const PracticeProgressEnvelopeSchema = z.object({
  version: z.number().int().default(1),
  records: z.record(z.string(), PracticeProgressRecordSchema).default({})
});
export const PracticeSubmissionsEnvelopeSchema = z.object({
  version: z.number().int().default(1),
  byProblem: z.record(z.string(), z.array(PracticeSubmissionSchema)).default({})
});

/** 练手台执行语言解析结果（纯 JavaScript / TypeScript） */
export const PracticeScratchpadResolvedLanguageSchema = z.enum(["js", "ts"]);
export type PracticeScratchpadResolvedLanguage = z.infer<typeof PracticeScratchpadResolvedLanguageSchema>;

/** 练手台支持输入的语言模式（默认 auto 自动识别混合 JS/TS 写法） */
export const PracticeScratchpadLanguageSchema = z.enum(["auto", "js", "ts"]);
export type PracticeScratchpadLanguage = z.infer<typeof PracticeScratchpadLanguageSchema>;

/** 练手台单次运行状态 */
export const PracticeScratchpadStatusSchema = z.enum(["ok", "compile_error", "runtime_error", "timeout"]);
export type PracticeScratchpadStatus = z.infer<typeof PracticeScratchpadStatusSchema>;

/** 练手台运行请求载荷 */
export const PracticeScratchpadRunInputSchema = z.object({
  language: PracticeScratchpadLanguageSchema.default("auto"),
  code: z.string().max(64_000),
  strictTypeCheck: z.boolean().optional(),
  timeoutMs: z.number().int().min(100).max(15_000).optional()
});
export type PracticeScratchpadRunInput = z.infer<typeof PracticeScratchpadRunInputSchema>;

/** 练手台沙箱运行结果 */
export const PracticeScratchpadResultSchema = z.object({
  language: PracticeScratchpadResolvedLanguageSchema,
  status: PracticeScratchpadStatusSchema,
  ok: z.boolean(),
  durationMs: z.number().min(0).default(0),
  diagnostics: z.array(PracticeDiagnosticSchema).default([]),
  stdout: z.string().default(""),
  stderr: z.string().default(""),
  errorMessage: z.string().optional(),
  executedAt: z.string()
});
export type PracticeScratchpadResult = z.infer<typeof PracticeScratchpadResultSchema>;
