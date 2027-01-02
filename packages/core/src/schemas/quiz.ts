/**
 * 「题库刷题」(`quiz`) 核心领域契约：
 * 面向从 Word / PDF 等文档导入的选择题 / 多选题 / 判断题 / 填空题，
 * 覆盖题库、题目、作答进度、刷题设置与随机轮次的数据结构。
 */
import { z } from "zod";

/** 题库 ID 正则：纯小写 ASCII 字母数字与连字符，2..64 位（同时用作安全文件名） */
export const QUIZ_BANK_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** 题型：单选 / 多选 / 判断 / 填空 / 主观题（简答、计算、设计等，查看参考答案自评） */
export const QuizQuestionTypeSchema = z.enum(["single", "multiple", "judge", "fill", "short"]);
export type QuizQuestionType = z.infer<typeof QuizQuestionTypeSchema>;

/** 单个选项（key 为大写选项字母，如 A / B / C / D） */
export const QuizOptionSchema = z.object({
  key: z.string().min(1).max(16),
  text: z.string().min(1).max(4000),
  image: z.string().max(500).optional(),
  explain: z.string().max(4000).optional()
});
export type QuizOption = z.infer<typeof QuizOptionSchema>;

/** 单道题目 */
export const QuizQuestionSchema = z.object({
  id: z.string().min(1).max(120),
  type: QuizQuestionTypeSchema,
  stem: z.string().min(1).max(20000),
  options: z.array(QuizOptionSchema).max(16).default([]),
  /**
   * 选择题为选项 key 数组（如 ["C"] / ["A","C"]）；填空题为全部可接受答案。
   * 空数组 [] 仅表示「待补答案」（allowMissingAnswer 导入的无答案题，判分前建议编辑补答案）。
   */
  answer: z.array(z.string().min(1).max(500)).min(0).max(16),
  /** 多空填空题的空数（仅 >=2 时写入；缺省=单空旧语义，answer[i] 对应第 i 空，元素内 `|` 为同空备选） */
  fillBlanks: z.number().int().min(2).max(16).optional(),
  explanation: z.string().max(20000).default(""),
  /** 相对 quiz 目录的图片路径（assets/<bankId>/<sha>.<ext>） */
  images: z.array(z.string().min(1).max(500)).max(16).default([]),
  source: z.string().max(300).default(""),
  tags: z.array(z.string().min(1).max(40)).max(16).default([]),
  /** 组合题（大题套小题）所属大题 ID：洗牌时同组小题成组移动且保持组内顺序 */
  groupId: z.string().min(1).max(80).optional(),
  /** 组合题标题（如「案例分析：学生选课模块」） */
  groupTitle: z.string().max(300).optional(),
  /** 组合题共享材料/公共题干（连续同组只渲染一次，单题模式顶部折叠挂载） */
  groupContext: z.string().max(20000).optional(),
  order: z.number().int().min(0).default(0)
});
export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

/** 单题编辑补丁（只更新传入字段，未传字段保持原值） */
export interface QuizQuestionPatch {
  stem?: string;
  options?: unknown;
  answer?: unknown;
  explanation?: string;
  tags?: string[];
  source?: string;
}

/** 题库元数据（题干明细存独立文件 bank-<id>.json） */
export const QuizBankMetaSchema = z.object({
  id: z.string().regex(QUIZ_BANK_ID_RE),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(""),
  sourceFile: z.string().max(500).default(""),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  questionCount: z.number().int().min(0).default(0),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1)
});
export type QuizBankMeta = z.infer<typeof QuizBankMetaSchema>;

/** 列表页展示的题库摘要（含作答进度统计） */
export interface QuizBankSummary extends QuizBankMeta {
  answered: number;
  correct: number;
  wrong: number;
  untouched: number;
  /** 正确率百分比（0..100，整数） */
  accuracy: number;
}

/** 单个题库的完整明细 */
export interface QuizBankDetail {
  meta: QuizBankMeta;
  questions: QuizQuestion[];
}

/** 单题作答进度 */
export const QuizProgressRecordSchema = z.object({
  questionId: z.string().min(1).max(120),
  attempts: z.number().int().min(0).default(0),
  correctCount: z.number().int().min(0).default(0),
  lastCorrect: z.boolean().nullable().default(null),
  lastAnsweredAt: z.string().optional(),
  /** 最近一次提交的规范化作答（下次进来回填/记录用） */
  lastResponse: z.array(z.string().max(500)).max(16).optional(),
  /** 最近一次完整作答结果（下次进来还原题目反馈） */
  lastOutcome: z
    .object({
      correct: z.boolean(),
      expected: z.array(z.string()).default([]),
      normalizedResponse: z.array(z.string()).default([]),
      explanation: z.string().default("")
    })
    .optional(),
  /** 收藏星标（与作答进度分离；resetQuizProgress 保留该标记） */
  favorite: z.boolean().optional(),
  /** 主观题最近一次自评是否为正确（反复改评时用于校准 correctCount；重做提交时清除） */
  selfAssessedCorrect: z.boolean().optional(),
  /** 是否保留在错题本中：答错自动置 true，重答对不自动移除，须手动移出错题/清空错题才会置 false */
  inWrongBook: z.boolean().optional()
});
export type QuizProgressRecord = z.infer<typeof QuizProgressRecordSchema>;

/** 三种刷题设置：practice=刷题模式（点击即判）；exam=模拟考试（只选不判，交卷统一判）；review=背题模式（直接看答案） */
export const QuizAnswerModeSchema = z.enum(["practice", "exam", "review"]);
export type QuizAnswerMode = z.infer<typeof QuizAnswerModeSchema>;

/** 错题状态筛选（all=全部错题本；still=最近仍答错；recovered=曾错但最近已改对） */
export const QuizWrongFilterSchema = z.enum(["all", "still", "recovered"]);
export type QuizWrongFilter = z.infer<typeof QuizWrongFilterSchema>;

/** 轮次排序方式（缺省=遵循随机/原序；非缺省时按确定性顺序排列） */
export const QuizRoundSortSchema = z.enum(["wrong-desc", "recent-desc", "recent-asc"]);
export type QuizRoundSort = z.infer<typeof QuizRoundSortSchema>;

/** 刷题设置（持久化到 quiz/settings.json） */
export const QuizSettingsSchema = z.object({
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  answerMode: QuizAnswerModeSchema.default("practice"),
  viewMode: z.enum(["waterfall", "single"]).default("waterfall"),
  roundLimit: z.number().int().min(0).max(500).default(0),
  /** 题型筛选（空数组=全部题型） */
  selectedTypes: z.array(z.string().min(1).max(40)).default([]),
  lastBankId: z.string().max(64).default("")
});
export type QuizSettings = z.infer<typeof QuizSettingsSchema>;

/** 单个题库的「刷题现场」快照：下次进来原样恢复 queue/选项/作答/进度显示 */
export const QuizSessionOutcomeSchema = z.object({
  bankId: z.string(),
  questionId: z.string(),
  correct: z.boolean(),
  expected: z.array(z.string()).default([]),
  normalizedResponse: z.array(z.string()).default([]),
  explanation: z.string().default(""),
  progress: QuizProgressRecordSchema
});
export const QuizSessionSnapshotSchema = z.object({
  bankId: z.string(),
  questionIds: z.array(z.string()).default([]),
  optionKeys: z.record(z.string(), z.array(z.string())).default({}),
  answers: z.record(z.string(), z.array(z.string())).default({}),
  fillAnswers: z.record(z.string(), z.string()).default({}),
  outcomes: z.record(z.string(), QuizSessionOutcomeSchema).default({}),
  /** 本轮已提交的主观题题号（重抽即可重做，不依赖全局 progress） */
  shortSubmittedIds: z.array(z.string()).optional(),
  /** 模拟考试开始时间（ISO 字符串，用于计时器） */
  examStartedAt: z.string().optional(),
  /** 模拟考试是否已交卷 */
  examSubmitted: z.boolean().optional(),
  /** 当前轮次是否为错题专练（重启后保留错题专练状态与答题卡语义） */
  wrongOnly: z.boolean().optional(),
  /** 错题专练前的正常轮次暂存快照（刷新后点退出错题专练仍能回到原正常题位） */
  savedNormalRound: z
    .object({
      bankId: z.string(),
      queue: z.array(z.string()).default([]),
      optionKeys: z.record(z.string(), z.array(z.string())).default({}),
      cursor: z.number().int().min(0).default(0),
      answers: z.record(z.string(), z.array(z.string())).default({}),
      fillAnswers: z.record(z.string(), z.string()).default({}),
      outcomes: z.record(z.string(), QuizSessionOutcomeSchema).default({}),
      shortSubmittedIds: z.array(z.string()).default([]),
      roundSeed: z.number().int().default(0)
    })
    .nullable()
    .optional(),
  /** 本次错题专练中作答/重做/移出过的题目 id（用于退出时同步回正常轮次） */
  touchedIds: z.array(z.string()).optional(),
  /** 瀑布流滚动条位置（px） */
  waterfallScrollTop: z.number().int().min(0).optional(),
  /** 本库筛选条件现场（含题型筛选、错题状态与排序，严格按题库隔离） */
  filters: z
    .object({
      selectedTypes: z.array(z.string().min(1).max(40)).optional(),
      tagFilter: z.string().optional(),
      keyword: z.string().optional(),
      untouchedOnly: z.boolean().optional(),
      favoriteOnly: z.boolean().optional(),
      missingAnswerOnly: z.boolean().optional(),
      wrongFilter: QuizWrongFilterSchema.optional(),
      sortBy: QuizRoundSortSchema.optional()
    })
    .optional(),
  cursor: z.number().int().min(0).default(0),
  seed: z.number().int().default(0),
  mode: z.enum(["random", "ordered"]).default("random"),
  updatedAt: z.string().default("")
});
export type QuizSessionSnapshot = z.infer<typeof QuizSessionSnapshotSchema>;

/** 一轮刷题的出场顺序（由 buildQuizRound 纯函数生成） */
export interface QuizRound {
  bankId: string;
  questionIds: string[];
  /** 每题在本轮的选项展示顺序（key 数组），未乱序时等于原顺序 */
  optionKeys: Record<string, string[]>;
  seed: number;
  mode: "random" | "ordered";
}

/** 判题结果（纯函数） */
export interface QuizAnswerGrade {
  correct: boolean;
  expected: string[];
  normalizedResponse: string[];
}

/** 提交答案后的完整结果（含已落盘的最新进度） */
export interface QuizAnswerOutcome extends QuizAnswerGrade {
  bankId: string;
  questionId: string;
  explanation: string;
  progress: QuizProgressRecord;
  /** true 表示该题为待补答案（answer 为空）：未真正判分，lastCorrect 保持 null 且不写入错题本 */
  pendingAnswer?: boolean;
}

/** 主观题提交（只记录作答，不自动判对错；lastCorrect 置 null 表示待自评） */
export interface QuizShortSubmitResult {
  bankId: string;
  questionId: string;
  response: string;
  referenceAnswer: string;
  progress: QuizProgressRecord;
}

/** 数据清洗时发现的单题问题（index 为原始提交数组下标，从 0 开始） */
export interface QuizImportIssue {
  index: number;
  message: string;
}

/** quiz_import_bank 的结果回执 */
export interface QuizImportResult {
  bank: QuizBankSummary;
  imported: number;
  dropped: number;
  duplicates: number;
  issues: QuizImportIssue[];
}

/** 题库进度摘要（quiz_get_progress 用） */
export interface QuizBankProgressSummary extends QuizBankSummary {
  wrongQuestionIds: string[];
  /** 已收藏的题号列表 */
  favoriteQuestionIds: string[];
  /** 每道题的最近作答记录（答题卡按题号显示 对/错/未答 用） */
  records: Record<string, QuizProgressRecord>;
}

/** 收藏切换结果 */
export interface QuizFavoriteToggleResult {
  bankId: string;
  questionId: string;
  favorite: boolean;
}

/** 清空单个或全部错题的结果 */
export interface QuizClearWrongResult {
  cleared: number;
  remaining: number;
}

/** 单题删除结果 */
export interface QuizDeleteQuestionResult {
  deleted: boolean;
  questionCount: number;
}

/** 导出可分享题库 JSON 的结果 */
export interface QuizExportBankResult {
  filename: string;
  data: {
    name: string;
    description: string;
    sourceFile: string;
    tags: string[];
    questions: Array<{
      id: string;
      type: QuizQuestionType;
      stem: string;
      options: QuizOption[];
      answer: string[];
      fillBlanks?: number;
      explanation: string;
      images: string[];
      source: string;
      tags: string[];
      groupId?: string;
      groupTitle?: string;
      groupContext?: string;
    }>;
  };
  imageCount: number;
  warnings: string[];
}

/** Word / PDF 试卷导出格式与版本 */
export type QuizExportFormat = "docx" | "pdf";
export type QuizExportVariant = "blank" | "with-answers" | "answer-only";

export interface QuizExportDocumentOptions {
  bankId: string;
  format: QuizExportFormat;
  variant: QuizExportVariant;
  /** 指定题号顺序（传入当前轮次 queue 即与界面打乱/筛选顺序一致） */
  questionIds?: string[];
  /** 指定每题选项顺序（传入当前轮次 optionKeys，导出答案字母自动重映射为展示字母） */
  optionKeys?: Record<string, string[]>;
  /** 副标题中展示的顺序说明（如「当前轮次 · 随机顺序 · 选项乱序」） */
  orderLabel?: string;
}

export interface QuizExportBatchPayload {
  bankId: string;
  formats: QuizExportFormat[];
  variants: QuizExportVariant[];
  questionIds?: string[];
  optionKeys?: Record<string, string[]>;
  orderLabel?: string;
}

export interface QuizExportBatchResult {
  canceled: boolean;
  files: string[];
  dir?: string;
  warnings: string[];
}
