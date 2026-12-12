/**
 * 持续对话问答流搬运与滑窗游标管理兼容桶出口：
 * 汇总重导出单向无环拆分的 `dialogueTranscriptParser` 与 `dialogueStreamStore`。
 */
export {
  cacheFullReplyForTurn,
  cleanUserQueryForTransport,
  extractLatestTurnFromHookPayload,
  extractTurnsFromTranscriptTail,
  getCachedFullReply,
  isSyntheticSystemQuery,
  slimAssistantReplyForTransport
} from "./dialogueTranscriptParser.js";
export {
  clearAllPendingDialogueTurns,
  countAllPendingDialogueTurns,
  deletePendingDialogueTurn,
  getPersonaAttachmentsDir,
  getPersonaStreamsDir,
  ingestDialogueTurn,
  listAllPendingDialogueTurns,
  listPendingDialogueBatches,
  markDialogueTurnsReflected,
  resolvePersonaAttachmentFile,
  sanitizeStoredPersonaStreams,
  type SessionDialogueBatch
} from "./dialogueStreamStore.js";
