/**
 * `@myvibe/core/browser` 纯浏览器安全子出口：
 * 仅导出零 `node:*` 依赖的纯计算渲染模块（LaTeX → MathML 编译器与统计图表 SVG 渲染器），
 * 供桌面端渲染进程与 Web 调试模式直接按需引入。
 */
export {
  renderStatisticalChartSvg,
  type StatisticalChartKind,
  type StatisticalChartSeries,
  type StatisticalChartSpec
} from "./extractors/chartSvgRenderer.js";
export { convertLatexToMathMl } from "./extractors/latexToMathMl.js";
export {
  NOTE_DOMAINS,
  NOTE_DOMAIN_LABELS,
  formatNoteDomainLabel,
  inferNoteDomain,
  normalizeNoteDomain,
  normalizeNoteProjects,
  sanitizeNoteTags
} from "./bricks/noteTaxonomy.js";
export {
  PRACTICE_GUIDE_LESSONS,
  PRACTICE_GUIDE_TRACKS,
  getPracticeGuideLessonById,
  listPracticeGuideLessons,
  type PracticeGuideAnalogy,
  type PracticeGuideLesson,
  type PracticeGuideSnippet,
  type PracticeGuideTrack
} from "./practice/practiceGuideLessons.js";
export {
  BUILTIN_PROBLEM_LEARNING_LINKS,
  resolveProblemLearningPath,
  type ProblemLearningLinkSpec,
  type ProblemLearningPath,
  type ResolvedRelatedProblem
} from "./practice/practiceLearningGraph.js";
export {
  QUIZ_ANSWER_GROUP_ORDER,
  QUIZ_BASE_TYPE_LABELS,
  QUIZ_BASE_TYPE_SHORT_LABELS,
  QUIZ_BASE_TYPE_TAGS,
  QUIZ_SHORT_SUBTYPES,
  computeFilterableQuizTags,
  isTypeOrSubtypeTag,
  resolveQuestionSubType,
  resolveQuestionTypeKind,
  resolveQuestionTypeLabel
} from "./quiz/quizTaxonomy.js";
