/**
 * 「古法编程」(`practice`) 模块统一出口：汇总内置题库、持久化存储与隔离沙箱判题调度器。
 */
export { BUILTIN_PRACTICE_PROBLEMS } from "./builtinProblems.js";
export {
  PRACTICE_SUBMISSION_CAP,
  deleteCustomPracticeProblem,
  ensurePracticeInitialized,
  exportPracticePitfallNote,
  getDefaultPracticeSettings,
  getPracticeDir,
  getPracticeProblem,
  getPracticeProblemDetail,
  getPracticeProgress,
  getPracticeSettings,
  listPracticeProblems,
  listPracticeSubmissions,
  markPracticeSolutionViewed,
  recordPracticeSubmission,
  resetPracticeDraft,
  saveCustomPracticeProblem,
  savePracticeDraft,
  savePracticeSettings,
  startBlindRetry,
  type ExportPracticePitfallPayload,
  type RecordPracticeSubmissionInput
} from "./practiceStore.js";
export {
  judgeAndRecordPractice,
  judgePracticeCode,
  resolveJudgeWorkerPath,
  runPracticeScratchpad,
  shutdownPracticeJudgeJobs,
  type JudgeAndRecordPracticeInput,
  type JudgeAndRecordPracticeResult,
  type JudgePracticeCodeInput
} from "./practiceJudge.js";
export {
  generatePracticeFromSources,
  type GeneratePracticeResult
} from "./practiceGenerator.js";
export {
  PRACTICE_GUIDE_LESSONS,
  PRACTICE_GUIDE_TRACKS,
  getPracticeGuideLessonById,
  listPracticeGuideLessons,
  type PracticeGuideAnalogy,
  type PracticeGuideLesson,
  type PracticeGuideSnippet,
  type PracticeGuideTrack
} from "./practiceGuideLessons.js";
export {
  BUILTIN_PROBLEM_LEARNING_LINKS,
  resolveProblemLearningPath,
  type ProblemLearningLinkSpec,
  type ProblemLearningPath,
  type ResolvedRelatedProblem
} from "./practiceLearningGraph.js";
