/**
 * 开发者画像白盒 Markdown 真相源、分层编译器与规则变更兼容桶出口：
 * 汇总重导出单向无环拆分的 `personaStorage`、`personaCompiler` 与 `personaMutations`。
 */
export {
  MAX_CORE_PROFILE_BULLETS,
  MAX_INJECTED_PROMPT_TOKENS,
  MAX_TOTAL_PROFILE_ENTRIES,
  PERSONA_DIMENSIONS,
  appendPersonaInbox,
  clearPersonaInbox,
  computeProfileImportance,
  deletePersonaInboxItem,
  ensurePersonaInitialized,
  estimatePersonaTokens,
  getPersonaDir,
  getPersonaInboxPath,
  getPersonaLastTracePath,
  getPersonaObservationsPath,
  getPersonaProfilePath,
  makeProfileRuleId,
  parseObservationsMarkdown,
  parseProfileEntries,
  readPersonaInbox,
  readPersonaLastTrace,
  removePersonaInboxItems,
  serializeObservationsMarkdown,
  serializeProfileEntries,
  writeObservationCandidates,
  writePersonaLastTrace,
  writeProfileEntries,
  type ProfileEntry
} from "./personaStorage.js";
export {
  buildCompactPersonaPromptBlock,
  compilePersonaPrompt,
  detectIntentDomains,
  detectIntentStacks,
  selectL0CharterBuckets
} from "./personaCompiler.js";
export {
  deletePersonaCandidate,
  deletePersonaProfileRule,
  getPersonaOverview,
  promoteCandidateToProfile,
  savePersonaMarkdown,
  togglePersonaRulePin,
  upsertPersonaProfileRule
} from "./personaMutations.js";
