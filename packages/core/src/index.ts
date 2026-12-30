/**
 * @myvibe/core 统一出口：汇总模式类型、SQLite/FTS5 数据库、安全扫描、
 * 模块一（代码轮子与四层经验库）、全类型文本提取与富预览、多格式文档生成器及模块二（双源文档工作台）。
 */
export * from "./schemas/index.js";
export {
  CURRENT_SCHEMA_VERSION,
  closeAllDatabases,
  closeDatabase,
  getDatabase,
  getSchemaVersion,
  registerDbCloseCleanup,
  runInImmediateTransaction,
  tokenizeForFts,
  buildFtsMatchQueries,
  type BuiltFtsMatchQueries
} from "./db/database.js";
export {
  checkOutboundRedLight,
  scanCouplingWarnings,
  scanSensitivePatterns
} from "./security/scanner.js";
export {
  BRICK_ID_RE,
  CORE_VERSION,
  applyBrickToDirectory,
  deleteBrick,
  ensureDataRepoGitignore,
  ensureRepoInitialized,
  getBrick,
  getBrickOriginStatus,
  getBricksRoot,
  getStatus,
  listBricks,
  publishBrick,
  pullBrickUpdateFromOrigin,
  readAllBricks,
  regenerateCatalog,
  resolveBrickId,
  saveBrickOriginRecord,
  syncBrickToDb,
  type PublishBrickPayload,
  type PublishBrickResult
} from "./bricks/bricksStore.js";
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
  deleteNote,
  ensureNotesInitialized,
  getNote,
  getNotesRoot,
  getNotesStats,
  listNotes,
  readAllNotes,
  regenerateNotesCatalog,
  resolveNoteId,
  saveNote,
  syncNoteToDb,
  type SaveNotePayload,
  type SaveNoteResult
} from "./bricks/notesStore.js";
export { reconcileDiskAssetsToDb } from "./bricks/reconcile.js";
export {
  buildProgressiveIndex,
  detectWorkspaceContext,
  detectWorkspaceStack,
  recallContext,
  type RecallContextResult
} from "./bricks/recall.js";
export { describeFileType, isLightTextExtension, type FileTypeDescriptor } from "./extractors/fileTypes.js";
export { buildRar5StoreBuffer, buildZipBuffer, computeCrc32, listArchiveEntries } from "./extractors/archiveParser.js";
export {
  extractDocxChartSvgByRelId,
  extractXlsxChartsBySheetName,
  parseOoxmlChartXml,
  renderStatisticalChartSvg,
  type RenderedChartItem,
  type StatisticalChartKind,
  type StatisticalChartSeries,
  type StatisticalChartSpec
} from "./extractors/chartParser.js";
export { convertLatexToMathMl } from "./extractors/latexToMathMl.js";
export {
  convertOmmlFragmentToMathMl,
  convertOmmlFragmentToText,
  preprocessDocxOmmlBuffer,
  preprocessDocxOmmlForHtml
} from "./extractors/ommlParser.js";
export {
  classifyExtension,
  extractFileText,
  isExtractableExtension,
  isHeavyExtractExt,
  type ExtractionResult,
  type RawChunk
} from "./extractors/extractText.js";
export {
  extractDocxSupplementaryText,
  extractEmlDocument,
  extractEpubDocument,
  extractOdtDocument
} from "./extractors/extraDocsParser.js";
export { decodeTextBufferSmart } from "./extractors/officeHelpers.js";
export {
  extractPptxSlideImageDataUrls,
  parsePresentationFile,
  type ParsedPresentationResult,
  type ParsedSlideItem
} from "./extractors/presentationParser.js";
export { buildVaultRichPreview } from "./extractors/renderPreview.js";
export { sanitizePreviewHtml } from "./extractors/htmlSanitizer.js";
export { extractFileInBackground, terminateExtractWorker } from "./extractors/workerRunner.js";
export {
  generateFormattedFile,
  parseMarkdownIntoSections,
  resolveGenerateFormat
} from "./generator/fileGenerator.js";
export {
  QUICK_NOTE_ARCHIVED_TAG,
  QUICK_NOTE_ARCHIVE_DIR,
  QUICK_NOTE_DIR,
  archiveQuickNote,
  assertAllowedVaultDirectory,
  buildQuickNoteFileName,
  copyBuffersToVaultFolder,
  copyPathsToVaultFolder,
  copyVaultFileToFolder,
  countPendingQuickNotes,
  countVaultFiles,
  createQuickNote,
  createVaultCustomFolder,
  createVaultTextFile,
  deleteVaultCustomFolder,
  deleteVaultFile,
  expandVaultInputPaths,
  exportVaultFile,
  exportVaultFolder,
  getBlobsDir,
  getCompanionNote,
  getCompanionNotesDir,
  getVaultAssetPath,
  getVaultFileDetail,
  getVaultRelativeImageAsset,
  ingestVaultBuffers,
  ingestVaultDirectory,
  ingestVaultFile,
  ingestVaultMixedPaths,
  listQuickNotes,
  listVaultCustomFolders,
  listVaultFiles,
  listWatchedFolders,
  migrateLegacyManagedBlobs,
  moveVaultFileToFolder,
  normalizeCandidatePath,
  readFileChunk,
  refreshVaultHealth,
  registerWatchedFolder,
  relocateVaultFile,
  relocateVaultFileSmart,
  removeWatchedFolder,
  renameVaultCustomFolder,
  renameVaultFile,
  resolveManagedSubDirAbsPath,
  resolveVaultFolderPath,
  saveCompanionNote,
  saveLightTextContent,
  searchVault,
  syncWatchedFolders,
  toggleVaultFilePin,
  updateVaultTextFile,
  type ArchiveQuickNoteResult,
  type CreateQuickNotePayload,
  type ExportVaultFilePayload,
  type ExportVaultFileResult,
  type ExportVaultFolderPayload,
  type ExportVaultFolderResult,
  type ListQuickNotesOptions,
  type QuickNoteItem,
  type QuickNotesListResult,
  type RenameVaultFilePayload,
  type RenameVaultFileResult,
  type RenameVaultFolderPayload,
  type RenameVaultFolderResult,
  type UpdateVaultTextFilePayload
} from "./vault/vaultStore.js";
export {
  applyQuickNoteOrganizePlan,
  organizeQuickNotesPreview,
  parseQuickNoteOrganizePlan,
  resolveQuickNoteOrganizeModel,
  sanitizeOrganizeVaultFolder,
  type AppliedOrganizeOutput,
  type ApplyQuickNoteOrganizePayload,
  type ApplyQuickNoteOrganizeResult,
  type OrganizeQuickNotesPreviewPayload,
  type QuickNoteOrganizeDraftItem,
  type QuickNoteOrganizePhase,
  type QuickNoteOrganizePreviewResult,
  type QuickNoteOrganizeProgress,
  type QuickNoteOrganizeTarget
} from "./vault/quickNoteOrganize.js";
export {
  startVaultFolderWatcher,
  type VaultFolderWatcherHandle
} from "./vault/folderWatcher.js";
export {
  clearDefaultOpenerForExt,
  getPreferredOpenerForExt,
  listCustomOpeners,
  saveCustomOpener
} from "./vault/openersStore.js";
export {
  exportMyVibeBundle,
  importMyVibeBundle,
  type ExportBundleOptions,
  type ExportBundleResult
} from "./vault/bundle.js";
export {
  DEFAULT_MAGPIE_API_KEY,
  DEFAULT_MAGPIE_BASE_URL,
  DEFAULT_MAGPIE_MODEL,
  DEFAULT_REASONING_EFFORT,
  getAiGatewayConfig,
  getGatewayConfigPath,
  normalizeGatewayBaseUrl,
  saveAiGatewayConfig
} from "./ai/gatewayStore.js";
export {
  clearGatewayCatalogCache,
  fetchGatewayModels,
  invokeGatewayChat,
  isFlashTierModel,
  parseGatewayModelEntry,
  parseModelPricing
} from "./ai/magpieGateway.js";
export { renderPdfPagesAsPngDataUrls } from "./ai/pdfRasterizer.js";
export {
  analyzeVaultFileWithMultimodal,
  distillVaultFileToNoteWithAi,
  summarizeVaultFileWithAi
} from "./vault/vaultMultimodal.js";
export {
  DEFAULT_DSH_MAX_CONCURRENCY,
  DEFAULT_DSH_MODEL,
  DEFAULT_DSH_PROFILE,
  DEFAULT_DSH_PROVIDER,
  DEFAULT_DSH_TIMEOUT_MS,
  buildDelegatedTaskPrompt,
  buildDshPatchYaml,
  clearDshStatusCache,
  delegateToDsh,
  getDshDelegateConfig,
  getDshDelegateConfigPath,
  getDshTask,
  inspectDshStatus,
  parseDshDumpConfigYaml,
  resolveDshRuntime,
  saveDshDelegateConfig,
  shutdownAllDshJobs,
  type ParsedDshDumpConfig,
  type ResolvedDshRuntime
} from "./ai/dshDelegate.js";
export {
  canAttemptAutoReflection,
  classifyGatewayError,
  getPersonaCircuitCooldownMs,
  getPersonaConfig,
  getPersonaConfigPath,
  getPersonaRuntimePath,
  getPersonaRuntimeState,
  isGatewayRecoverablePersonaError,
  isWorkspaceExcluded,
  redactCredentialPhrases,
  redactObservationText,
  registerPersonaConfigSyncHook,
  registerPersonaProfileSyncHooks,
  resetPersonaCircuit,
  savePersonaConfig,
  savePersonaRuntimeState,
  withPersonaLock
} from "./persona/personaConfig.js";
export {
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  buildPersonaSyncedRuleBlock,
  inspectSyncedRuleFiles,
  resolveDefaultSyncRuleTargets,
  stripPersonaBlockFromMarkdown,
  syncPersonaBlockIntoMarkdown,
  syncPersonaToRuleFiles
} from "./persona/personaSync.js";
export {
  listAgentGlobalRuleFiles,
  listAllDiscoveredProjectRuleFiles,
  listProjectAgentRuleFiles,
  listRuleFileBackups,
  previewPersonaSyncForRule,
  readAgentGlobalRuleFile,
  readProjectAgentRuleFile,
  readRuleFileBackup,
  resolveAgentRuleEntry,
  restoreRuleFileBackup,
  saveAgentGlobalRuleFile,
  saveProjectAgentRuleFile,
  toggleAgentRuleSync,
  toggleProjectRuleSync,
  type AgentRuleCatalogOptions
} from "./persona/agentRuleCatalog.js";
export {
  assertAllowedLocalProjectDir,
  registerAllowedLocalProjectDir
} from "./persona/localRepoGuard.js";
export { syncLocalAgentSessions } from "./persona/multiAgentSessions.js";
export {
  cleanUserQueryForTransport,
  clearAllPendingDialogueTurns,
  countAllPendingDialogueTurns,
  deletePendingDialogueTurn,
  extractLatestTurnFromHookPayload,
  extractTurnsFromTranscriptTail,
  getPersonaAttachmentsDir,
  getPersonaStreamsDir,
  ingestDialogueTurn,
  isSyntheticSystemQuery,
  listAllPendingDialogueTurns,
  listPendingDialogueBatches,
  markDialogueTurnsReflected,
  resolvePersonaAttachmentFile,
  sanitizeStoredPersonaStreams,
  slimAssistantReplyForTransport,
  type SessionDialogueBatch
} from "./persona/dialogueStream.js";
export {
  MAX_CORE_PROFILE_BULLETS,
  MAX_INJECTED_PROMPT_TOKENS,
  MAX_TOTAL_PROFILE_ENTRIES,
  PERSONA_DIMENSIONS,
  buildCompactPersonaPromptBlock,
  clearPersonaInbox,
  compilePersonaPrompt,
  computeProfileImportance,
  deletePersonaCandidate,
  deletePersonaInboxItem,
  deletePersonaProfileRule,
  detectIntentDomains,
  detectIntentStacks,
  ensurePersonaInitialized,
  estimatePersonaTokens,
  getPersonaDir,
  getPersonaInboxPath,
  getPersonaLastTracePath,
  getPersonaObservationsPath,
  getPersonaOverview,
  getPersonaProfilePath,
  makeProfileRuleId,
  parseObservationsMarkdown,
  parseProfileEntries,
  promoteCandidateToProfile,
  readPersonaInbox,
  readPersonaLastTrace,
  savePersonaMarkdown,
  selectL0CharterBuckets,
  togglePersonaRulePin,
  upsertPersonaProfileRule,
  writePersonaLastTrace
} from "./persona/personaFiles.js";
export { listRepoSourceFiles, readRepoSourceFiles } from "./bricks/projectExtractor.js";
export { getDataRepoGitStatus, syncDataRepoGit } from "./bricks/dataRepoGit.js";
export {
  discoverLocalGitRepos,
  logPersonaEditDiff,
  logPersonaObservation,
  scanGitRepoHabits,
  type LogObservationInput,
  type LogObservationResult
} from "./persona/personaSignals.js";
export {
  backfillDialogueHistoryFromStreams,
  extractSafeMentionedBasenames,
  getDialogueHistoryStats,
  listRecentDialogueRecords,
  searchDialogues,
  upsertDialogueHistoryTurn
} from "./persona/dialogueHistory.js";
export {
  isPersonaReflecting,
  probeAndRecoverPersonaGateway,
  runPersonaReflection
} from "./persona/personaReflector.js";
export {
  BUILTIN_PRACTICE_PROBLEMS,
  BUILTIN_PROBLEM_LEARNING_LINKS,
  PRACTICE_GUIDE_LESSONS,
  PRACTICE_GUIDE_TRACKS,
  PRACTICE_SUBMISSION_CAP,
  deleteCustomPracticeProblem,
  ensurePracticeInitialized,
  exportPracticePitfallNote,
  generatePracticeFromSources,
  getDefaultPracticeSettings,
  getPracticeDir,
  getPracticeGuideLessonById,
  getPracticeProblem,
  getPracticeProblemDetail,
  getPracticeProgress,
  getPracticeSettings,
  judgeAndRecordPractice,
  judgePracticeCode,
  listPracticeGuideLessons,
  listPracticeProblems,
  listPracticeSubmissions,
  markPracticeSolutionViewed,
  recordPracticeSubmission,
  resetPracticeDraft,
  resolveJudgeWorkerPath,
  resolveProblemLearningPath,
  runPracticeScratchpad,
  saveCustomPracticeProblem,
  savePracticeDraft,
  savePracticeSettings,
  shutdownPracticeJudgeJobs,
  startBlindRetry,
  type ExportPracticePitfallPayload,
  type GeneratePracticeResult,
  type JudgeAndRecordPracticeInput,
  type JudgeAndRecordPracticeResult,
  type JudgePracticeCodeInput,
  type PracticeGuideAnalogy,
  type PracticeGuideLesson,
  type PracticeGuideSnippet,
  type PracticeGuideTrack,
  type ProblemLearningLinkSpec,
  type ProblemLearningPath,
  type RecordPracticeSubmissionInput,
  type ResolvedRelatedProblem
} from "./practice/index.js";
export {
  BUILTIN_INTERVIEW_QUESTIONS,
  createInterviewSessionId,
  createInterviewTurnId,
  deleteCustomInterviewQuestion,
  deleteInterviewSession,
  ensureInterviewInitialized,
  evaluateInterviewSession,
  exportInterviewPitfall,
  generateInterviewQuestion,
  getInterviewDir,
  getInterviewQuestionById,
  getInterviewQuestionDetail,
  getInterviewSession,
  getInterviewSettings,
  listInterviewQuestions,
  resolveInterviewModel,
  saveCustomInterviewQuestion,
  saveInterviewSettings,
  submitInterviewTurn,
  updateInterviewMastery,
  upsertInterviewSession
} from "./interview/index.js";
export {
  QUIZ_ANSWER_GROUP_ORDER,
  QUIZ_BASE_TYPE_LABELS,
  QUIZ_BASE_TYPE_SHORT_LABELS,
  QUIZ_BASE_TYPE_TAGS,
  QUIZ_SHORT_SUBTYPES,
  buildQuizRound,
  cleanQuizText,
  clearQuizSessionSnapshot,
  clearQuizWrongBook,
  computeFilterableQuizTags,
  createQuizSeed,
  isQuestionInWrongBook,
  isTypeOrSubtypeTag,
  resolveQuestionSubType,
  resolveQuestionTypeKind,
  resolveQuestionTypeLabel,
  deleteQuizBank,
  deleteQuizQuestion,
  ensureQuizInitialized,
  exportQuizBankJson,
  exportQuizDocument,
  buildQuizDocxBuffer,
  buildQuizPdfBuffer,
  prepareQuizPaper,
  quizExportVariantLabel,
  extractQuizAnswerFromStem,
  appendQuizQuestions,
  getQuizAssetPath,
  getQuizBankDetail,
  getQuizDir,
  getQuizProgressSummary,
  getQuizQuestion,
  getQuizSessionSnapshot,
  getQuizSettings,
  gradeQuizResponse,
  importQuizBank,
  listQuizBanks,
  mulberry32,
  normalizeQuizAnswers,
  normalizeQuizOptions,
  normalizeQuizQuestionDraft,
  normalizeQuizQuestionDrafts,
  normalizeQuizQuestionType,
  quizQuestionFingerprint,
  resetQuizProgress,
  saveQuizSessionSnapshot,
  saveQuizSettings,
  selfAssessQuizShortAnswer,
  shuffleQuizArray,
  sniffQuizImageExt,
  splitQuizOptionLine,
  startQuizRound,
  stripQuizQuestionNumber,
  submitQuizAnswer,
  submitQuizExam,
  submitQuizShortAnswer,
  toggleQuizFavorite,
  updateQuizBankMeta,
  updateQuizQuestion,
  type BuildQuizRoundOptions,
  type QuizImportBankPayload,
  type StartQuizRoundPayload
} from "./quiz/index.js";
