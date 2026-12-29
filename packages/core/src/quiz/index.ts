/**
 * 「题库刷题」(`quiz`) 核心领域模块统一出口。
 */
export {
  cleanQuizText,
  extractQuizAnswerFromStem,
  gradeQuizResponse,
  normalizeQuizAnswers,
  normalizeQuizOptions,
  normalizeQuizQuestionDraft,
  normalizeQuizQuestionDrafts,
  normalizeQuizQuestionType,
  quizQuestionFingerprint,
  splitQuizOptionLine,
  stripQuizQuestionNumber
} from "./quizNormalize.js";
export { buildQuizRound, createQuizSeed, isQuestionInWrongBook, mulberry32, shuffleQuizArray } from "./quizRound.js";
export type { BuildQuizRoundOptions } from "./quizRound.js";
export {
  clearQuizSessionSnapshot,
  deleteQuizBank,
  ensureQuizInitialized,
  getQuizAssetPath,
  getQuizBankDetail,
  getQuizDir,
  getQuizProgressSummary,
  getQuizQuestion,
  getQuizSessionSnapshot,
  getQuizSettings,
  importQuizBank,
  listQuizBanks,
  resetQuizProgress,
  saveQuizSessionSnapshot,
  saveQuizSettings,
  sniffQuizImageExt,
  startQuizRound,
  submitQuizAnswer,
  submitQuizShortAnswer
} from "./quizStore.js";
export type { QuizImportBankPayload, StartQuizRoundPayload } from "./quizStore.js";
export {
  appendQuizQuestions,
  clearQuizWrongBook,
  deleteQuizQuestion,
  exportQuizBankJson,
  selfAssessQuizShortAnswer,
  submitQuizExam,
  toggleQuizFavorite,
  updateQuizBankMeta,
  updateQuizQuestion
} from "./quizStoreOps.js";
export {
  buildQuizDocxBuffer,
  buildQuizPdfBuffer,
  exportQuizDocument,
  prepareQuizPaper,
  quizExportVariantLabel
} from "./quizDocExport.js";
