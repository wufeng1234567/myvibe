/**
 * Electron Preload 上下文隔离桥：
 * 向渲染进程暴露受控、端到端强类型的 `window.myvibe` API、拖拽物理路径解析与只读原件流地址构造。
 */
import type {
  GeneratePracticeProgress,
  InterviewStreamProgress,
  PersonaReflectionTrace,
  QuickNoteOrganizeProgress,
  VaultHealthReport
} from "@myvibe/core";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import {
  type AppMenuKey,
  INTERVIEW_STREAM_PROGRESS_EVENT,
  IPC_CHANNELS,
  type IpcChannel,
  type IpcContract,
  PERSONA_REFLECT_PROGRESS_EVENT,
  PERSONA_UPDATED_EVENT,
  PRACTICE_GEN_PROGRESS_EVENT,
  QUICK_NOTE_ORGANIZE_PROGRESS_EVENT,
  QUICK_NOTE_SAVED_EVENT,
  type TrayOpenMainPayload,
  UI_STATE_GET_SYNC_EVENT,
  UI_STATE_SAVE_SYNC_EVENT,
  VAULT_AUTO_SYNCED_EVENT,
  WINDOW_NAVIGATE_TAB_EVENT,
  WINDOW_RESET_LAYOUT_EVENT,
  WINDOW_TRAY_JUMP_EVENT,
  type WindowActionKey
} from "../shared/ipcContract.js";
import type { DesktopTabId, DesktopUiSessionPatch, DesktopUiSessionState } from "../shared/uiSessionState.js";
import {
  MCP_GET_CONNECT_INFO_CHANNEL,
  MCP_INSTALL_TO_DSH_CHANNEL,
  UPDATER_IPC_CHANNELS,
  UPDATER_STATUS_EVENT,
  type AppUpdateState,
  type McpConnectInfo,
  type McpInstallToDshResult
} from "../shared/updaterIpcContract.js";

function invokeIpc<K extends IpcChannel>(
  channel: K,
  ...args: IpcContract[K]["args"]
): Promise<IpcContract[K]["result"]> {
  return ipcRenderer.invoke(channel, ...args) as Promise<IpcContract[K]["result"]>;
}

const api = {
  isElectron: true as boolean,
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  getAssetStreamUrl: (id: string, mtimeMs = 0): string =>
    `myvibe-asset://file/${encodeURIComponent(id)}?v=${mtimeMs}`,
  getVaultRelativeImageUrl: (id: string, relPath: string, mtimeMs = 0): string =>
    `myvibe-asset://vault-rel/${encodeURIComponent(id)}?rel=${encodeURIComponent(relPath)}&v=${mtimeMs}`,
  getPersonaAttachmentUrl: (fileName: string): string =>
    `myvibe-asset://persona-attachment/${encodeURIComponent(fileName)}`,
  getQuizAssetUrl: (relPath: string): string =>
    `myvibe-asset://quiz-asset/${encodeURIComponent(relPath)}`,
  getStatus: () => invokeIpc(IPC_CHANNELS.STATUS_GET),
  checkOutboundSecurity: (includeVaultCompanionNotes = true) =>
    invokeIpc(IPC_CHANNELS.SECURITY_CHECK_OUTBOUND, includeVaultCompanionNotes),

  // Vault
  listVaultFiles: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_LIST]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_LIST, ...args),
  searchVault: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_SEARCH]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_SEARCH, ...args),
  searchDialogues: (...args: IpcContract[typeof IPC_CHANNELS.DIALOGUES_SEARCH]["args"]) =>
    invokeIpc(IPC_CHANNELS.DIALOGUES_SEARCH, ...args),
  getVaultDetail: (id: string) => invokeIpc(IPC_CHANNELS.VAULT_DETAIL, id),
  readFileChunk: (id: string, chunkIndex: number) =>
    invokeIpc(IPC_CHANNELS.VAULT_READ_CHUNK, id, chunkIndex),
  inspectPaths: (paths: string[]) => invokeIpc(IPC_CHANNELS.VAULT_INSPECT_PATHS, paths),
  ingestVaultFiles: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_INGEST_FILES]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_INGEST_FILES, ...args),
  ingestVaultMixed: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_INGEST_MIXED]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_INGEST_MIXED, ...args),
  ingestVaultBuffers: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_INGEST_BUFFERS]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_INGEST_BUFFERS, ...args),
  ingestVaultDir: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_INGEST_DIR]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_INGEST_DIR, ...args),
  refreshVaultHealth: () => invokeIpc(IPC_CHANNELS.VAULT_REFRESH_HEALTH),
  saveLightText: (id: string, content: string) => invokeIpc(IPC_CHANNELS.VAULT_SAVE_INLINE, id, content),
  getCompanionNote: (id: string) => invokeIpc(IPC_CHANNELS.VAULT_GET_COMPANION, id),
  saveCompanionNote: (id: string, markdown: string, tags?: string[]) =>
    invokeIpc(IPC_CHANNELS.VAULT_SAVE_COMPANION, id, markdown, tags),
  relocateVaultFile: (id: string, newPath: string) => invokeIpc(IPC_CHANNELS.VAULT_RELOCATE, id, newPath),
  relocateVaultSmart: (id: string, newPath: string) =>
    invokeIpc(IPC_CHANNELS.VAULT_RELOCATE_SMART, id, newPath),
  deleteVaultFile: (id: string) => invokeIpc(IPC_CHANNELS.VAULT_DELETE, id),
  onVaultAutoSynced: (callback: (report: VaultHealthReport) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, report: VaultHealthReport) => {
      callback(report);
    };
    ipcRenderer.on(VAULT_AUTO_SYNCED_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(VAULT_AUTO_SYNCED_EVENT, listener);
    };
  },
  createVaultTextFile: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_CREATE_TEXT]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_CREATE_TEXT, ...args),
  toggleVaultFilePin: (id: string, pinned?: boolean) =>
    invokeIpc(IPC_CHANNELS.VAULT_TOGGLE_PIN, id, pinned),
  copyVaultFile: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_COPY_FILE]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_COPY_FILE, ...args),
  moveVaultFile: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_MOVE_FILE]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_MOVE_FILE, ...args),
  copyPathsToFolder: (
    ...args: IpcContract[typeof IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER]["args"]
  ) => invokeIpc(IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER, ...args),
  copyBuffersToFolder: (
    ...args: IpcContract[typeof IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER]["args"]
  ) => invokeIpc(IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER, ...args),
  listFolders: () => invokeIpc(IPC_CHANNELS.FOLDERS_LIST),
  createFolder: (...args: IpcContract[typeof IPC_CHANNELS.FOLDERS_CREATE]["args"]) =>
    invokeIpc(IPC_CHANNELS.FOLDERS_CREATE, ...args),
  deleteFolder: (key: string) => invokeIpc(IPC_CHANNELS.FOLDERS_DELETE, key),
  resolveFolderPath: (target: IpcContract[typeof IPC_CHANNELS.FOLDERS_RESOLVE_PATH]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.FOLDERS_RESOLVE_PATH, target),
  listWatchedFolders: () => invokeIpc(IPC_CHANNELS.WATCHED_FOLDERS_LIST),
  removeWatchedFolder: (dirPath: string) => invokeIpc(IPC_CHANNELS.WATCHED_FOLDERS_REMOVE, dirPath),
  renameVaultFile: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_RENAME_FILE]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_RENAME_FILE, ...args),
  renameVaultCustomFolder: (
    ...args: IpcContract[typeof IPC_CHANNELS.VAULT_RENAME_FOLDER]["args"]
  ) => invokeIpc(IPC_CHANNELS.VAULT_RENAME_FOLDER, ...args),
  exportVaultFile: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_EXPORT_FILE]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_EXPORT_FILE, ...args),
  exportVaultFolder: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_EXPORT_FOLDER]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_EXPORT_FOLDER, ...args),
  createQuickNote: (...args: IpcContract[typeof IPC_CHANNELS.QUICK_NOTE_CREATE]["args"]) =>
    invokeIpc(IPC_CHANNELS.QUICK_NOTE_CREATE, ...args),
  listQuickNotes: (...args: IpcContract[typeof IPC_CHANNELS.QUICK_NOTE_LIST]["args"]) =>
    invokeIpc(IPC_CHANNELS.QUICK_NOTE_LIST, ...args),
  archiveQuickNote: (...args: IpcContract[typeof IPC_CHANNELS.QUICK_NOTE_ARCHIVE]["args"]) =>
    invokeIpc(IPC_CHANNELS.QUICK_NOTE_ARCHIVE, ...args),
  organizeQuickNotesPreview: (
    ...args: IpcContract[typeof IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW]["args"]
  ) => invokeIpc(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW, ...args),
  applyQuickNoteOrganizePlan: (
    ...args: IpcContract[typeof IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY]["args"]
  ) => invokeIpc(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY, ...args),
  updateVaultTextFile: (...args: IpcContract[typeof IPC_CHANNELS.VAULT_UPDATE_TEXT]["args"]) =>
    invokeIpc(IPC_CHANNELS.VAULT_UPDATE_TEXT, ...args),

  // AI Multimodal Gateway
  getAiConfig: () => invokeIpc(IPC_CHANNELS.AI_GET_CONFIG),
  saveAiConfig: (patch: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.AI_SAVE_CONFIG>>[1]) =>
    invokeIpc(IPC_CHANNELS.AI_SAVE_CONFIG, patch),
  listGatewayModels: (
    opts?: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.AI_LIST_MODELS>>[1]
  ) => invokeIpc(IPC_CHANNELS.AI_LIST_MODELS, opts),
  chatWithGateway: (req: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.AI_CHAT>>[1]) =>
    invokeIpc(IPC_CHANNELS.AI_CHAT, req),
  analyzeVaultMultimodal: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL>>[1]
  ) => invokeIpc(IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL, payload),
  summarizeVaultWithAi: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.VAULT_AI_SUMMARIZE>>[1]
  ) => invokeIpc(IPC_CHANNELS.VAULT_AI_SUMMARIZE, payload),
  distillVaultToNoteWithAi: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.VAULT_AI_DISTILL_NOTE>>[1]
  ) => invokeIpc(IPC_CHANNELS.VAULT_AI_DISTILL_NOTE, payload),

  // Developer Persona
  getPersonaOverview: () => invokeIpc(IPC_CHANNELS.PERSONA_GET_OVERVIEW),
  savePersonaConfig: (patch: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_SAVE_CONFIG>>[1]) =>
    invokeIpc(IPC_CHANNELS.PERSONA_SAVE_CONFIG, patch),
  savePersonaMarkdown: (target: "profile" | "observations", markdown: string) =>
    invokeIpc(IPC_CHANNELS.PERSONA_SAVE_MARKDOWN, target, markdown),
  reflectPersonaNow: (opts?: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_REFLECT_NOW>>[1]) =>
    invokeIpc(IPC_CHANNELS.PERSONA_REFLECT_NOW, opts),
  promotePersonaCandidate: (candidateId: string) =>
    invokeIpc(IPC_CHANNELS.PERSONA_PROMOTE_CANDIDATE, candidateId),
  deletePersonaCandidate: (candidateId: string) =>
    invokeIpc(IPC_CHANNELS.PERSONA_DELETE_CANDIDATE, candidateId),
  deletePersonaInboxItem: (itemId: string) =>
    invokeIpc(IPC_CHANNELS.PERSONA_DELETE_INBOX_ITEM, itemId),
  deletePersonaTurn: (turnId: string) => invokeIpc(IPC_CHANNELS.PERSONA_DELETE_TURN, turnId),
  onPersonaUpdated: (callback: () => void): (() => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on(PERSONA_UPDATED_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(PERSONA_UPDATED_EVENT, listener);
    };
  },
  onPersonaReflectProgress: (callback: (trace: PersonaReflectionTrace) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, trace: PersonaReflectionTrace) => {
      callback(trace);
    };
    ipcRenderer.on(PERSONA_REFLECT_PROGRESS_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(PERSONA_REFLECT_PROGRESS_EVENT, listener);
    };
  },
  clearPersonaInbox: () => invokeIpc(IPC_CHANNELS.PERSONA_CLEAR_INBOX),
  logPersonaEditDiff: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_LOG_EDIT_DIFF>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_LOG_EDIT_DIFF, payload),
  scanGitRepoHabits: (repoDir: string) => invokeIpc(IPC_CHANNELS.PERSONA_SCAN_GIT_REPO, repoDir),
  listLocalGitRepos: () => invokeIpc(IPC_CHANNELS.PERSONA_LIST_GIT_REPOS),
  togglePersonaRulePin: (itemId: string) => invokeIpc(IPC_CHANNELS.PERSONA_TOGGLE_PIN, itemId),
  deletePersonaProfileRule: (itemId: string) => invokeIpc(IPC_CHANNELS.PERSONA_DELETE_RULE, itemId),
  compilePersonaPreview: (
    opts: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_COMPILE_PREVIEW>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_COMPILE_PREVIEW, opts),
  listAgentRuleFiles: (
    opts?: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_LIST_AGENT_RULES>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_LIST_AGENT_RULES, opts),
  readAgentRuleFile: (agentId: string) => invokeIpc(IPC_CHANNELS.PERSONA_READ_AGENT_RULE, agentId),
  saveAgentRuleFile: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE, payload),
  toggleAgentRuleSync: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC, payload),
  revealAgentRuleFile: (agentId: string) => invokeIpc(IPC_CHANNELS.PERSONA_REVEAL_AGENT_RULE, agentId),
  syncPersonaAgentSessions: (
    opts?: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS, opts),
  upsertPersonaRule: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_UPSERT_RULE>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_UPSERT_RULE, payload),
  listRuleBackups: (
    target: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS, target),
  restoreRuleBackup: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP, payload),
  readRuleBackup: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_READ_RULE_BACKUP>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_READ_RULE_BACKUP, payload),
  previewRuleSync: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_PREVIEW_RULE_SYNC>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_PREVIEW_RULE_SYNC, payload),
  listAllProjectRuleFiles: () => invokeIpc(IPC_CHANNELS.PERSONA_LIST_ALL_PROJECT_RULES),
  listProjectRuleFiles: (repoPath: string) =>
    invokeIpc(IPC_CHANNELS.PERSONA_LIST_PROJECT_RULES, repoPath),
  readProjectRuleFile: (
    repoPath: string,
    fileKey: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_READ_PROJECT_RULE>>[2]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_READ_PROJECT_RULE, repoPath, fileKey),
  saveProjectRuleFile: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_SAVE_PROJECT_RULE>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_SAVE_PROJECT_RULE, payload),
  toggleProjectRuleSync: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_TOGGLE_PROJECT_SYNC>>[1]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_TOGGLE_PROJECT_SYNC, payload),
  revealProjectRuleFile: (
    repoPath: string,
    fileKey: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE>>[2]
  ) => invokeIpc(IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE, repoPath, fileKey),

  // Clipboard & Custom App Openers
  readClipboardPaths: () => invokeIpc(IPC_CHANNELS.CLIPBOARD_READ_PATHS),
  writeClipboardPaths: (paths: string[]) => invokeIpc(IPC_CHANNELS.CLIPBOARD_WRITE_PATHS, paths),
  listOpeners: () => invokeIpc(IPC_CHANNELS.OPENERS_LIST),
  pickOpenerApp: (ext?: string, setDefault = false) =>
    invokeIpc(IPC_CHANNELS.OPENERS_PICK_APP, ext, setDefault),
  setDefaultOpener: (appPath: string | null, ext: string) =>
    invokeIpc(IPC_CHANNELS.OPENERS_SET_DEFAULT, appPath, ext),
  resolveOpenWith: (assetId: string) => invokeIpc(IPC_CHANNELS.OPENERS_RESOLVE, assetId),
  quickDefaultOpener: (assetId: string) => invokeIpc(IPC_CHANNELS.OPENERS_QUICK_DEFAULT, assetId),
  cachedOpenWith: (ext: string) => invokeIpc(IPC_CHANNELS.OPENERS_CACHED, ext),

  // Bricks & Notes
  listBricks: (...args: IpcContract[typeof IPC_CHANNELS.BRICKS_LIST]["args"]) =>
    invokeIpc(IPC_CHANNELS.BRICKS_LIST, ...args),
  getBrick: (id: string, includeFiles = true) => invokeIpc(IPC_CHANNELS.BRICKS_GET, id, includeFiles),
  publishBrick: (...args: IpcContract[typeof IPC_CHANNELS.BRICKS_PUBLISH]["args"]) =>
    invokeIpc(IPC_CHANNELS.BRICKS_PUBLISH, ...args),
  deleteBrick: (id: string) => invokeIpc(IPC_CHANNELS.BRICKS_DELETE, id),
  getBrickOriginStatus: (brickId: string) => invokeIpc(IPC_CHANNELS.BRICKS_ORIGIN_STATUS, brickId),
  pullBrickFromOrigin: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.BRICKS_PULL_FROM_ORIGIN>>[1]
  ) => invokeIpc(IPC_CHANNELS.BRICKS_PULL_FROM_ORIGIN, payload),
  applyBrickToDir: (...args: IpcContract[typeof IPC_CHANNELS.BRICKS_APPLY_TO_DIR]["args"]) =>
    invokeIpc(IPC_CHANNELS.BRICKS_APPLY_TO_DIR, ...args),
  listRepoFiles: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.BRICKS_LIST_REPO_FILES>>[1]
  ) => invokeIpc(IPC_CHANNELS.BRICKS_LIST_REPO_FILES, payload),
  readRepoFiles: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.BRICKS_READ_REPO_FILES>>[1]
  ) => invokeIpc(IPC_CHANNELS.BRICKS_READ_REPO_FILES, payload),

  listNotes: (...args: IpcContract[typeof IPC_CHANNELS.NOTES_LIST]["args"]) =>
    invokeIpc(IPC_CHANNELS.NOTES_LIST, ...args),
  getNote: (id: string) => invokeIpc(IPC_CHANNELS.NOTES_GET, id),
  saveNote: (...args: IpcContract[typeof IPC_CHANNELS.NOTES_SAVE]["args"]) =>
    invokeIpc(IPC_CHANNELS.NOTES_SAVE, ...args),
  deleteNote: (id: string) => invokeIpc(IPC_CHANNELS.NOTES_DELETE, id),

  // Ancient Practice
  listPracticeProblems: (...args: IpcContract[typeof IPC_CHANNELS.PRACTICE_LIST]["args"]) =>
    invokeIpc(IPC_CHANNELS.PRACTICE_LIST, ...args),
  getPracticeDetail: (problemId: string) => invokeIpc(IPC_CHANNELS.PRACTICE_GET_DETAIL, problemId),
  savePracticeDraft: (problemId: string, code: string, elapsedSeconds?: number) =>
    invokeIpc(IPC_CHANNELS.PRACTICE_SAVE_DRAFT, problemId, code, elapsedSeconds),
  resetPracticeDraft: (problemId: string) => invokeIpc(IPC_CHANNELS.PRACTICE_RESET_DRAFT, problemId),
  judgePractice: (
    input: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PRACTICE_JUDGE>>[1]
  ) => invokeIpc(IPC_CHANNELS.PRACTICE_JUDGE, input),
  markPracticeSolutionViewed: (problemId: string) =>
    invokeIpc(IPC_CHANNELS.PRACTICE_MARK_SOLUTION_VIEWED, problemId),
  startPracticeBlindRetry: (problemId: string) =>
    invokeIpc(IPC_CHANNELS.PRACTICE_START_BLIND_RETRY, problemId),
  exportPracticePitfall: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PRACTICE_EXPORT_PITFALL>>[1]
  ) => invokeIpc(IPC_CHANNELS.PRACTICE_EXPORT_PITFALL, payload),
  deleteCustomPracticeProblem: (problemId: string) =>
    invokeIpc(IPC_CHANNELS.PRACTICE_DELETE_CUSTOM, problemId),
  getPracticeSettings: () => invokeIpc(IPC_CHANNELS.PRACTICE_GET_SETTINGS),
  savePracticeSettings: (
    patch: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PRACTICE_SAVE_SETTINGS>>[1]
  ) => invokeIpc(IPC_CHANNELS.PRACTICE_SAVE_SETTINGS, patch),
  generatePracticeProblems: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PRACTICE_GENERATE>>[1]
  ) => invokeIpc(IPC_CHANNELS.PRACTICE_GENERATE, payload),
  runPracticeScratchpad: (
    input: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.PRACTICE_RUN_SCRATCHPAD>>[1]
  ) => invokeIpc(IPC_CHANNELS.PRACTICE_RUN_SCRATCHPAD, input),
  onPracticeGenProgress: (callback: (progress: GeneratePracticeProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: GeneratePracticeProgress) => {
      callback(progress);
    };
    ipcRenderer.on(PRACTICE_GEN_PROGRESS_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(PRACTICE_GEN_PROGRESS_EVENT, listener);
    };
  },

  // AI Interview
  listInterviewQuestions: (...args: IpcContract[typeof IPC_CHANNELS.INTERVIEW_LIST]["args"]) =>
    invokeIpc(IPC_CHANNELS.INTERVIEW_LIST, ...args),
  getInterviewDetail: (questionId: string) =>
    invokeIpc(IPC_CHANNELS.INTERVIEW_GET_DETAIL, questionId),
  submitInterviewTurn: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.INTERVIEW_SUBMIT_TURN>>[1]
  ) => invokeIpc(IPC_CHANNELS.INTERVIEW_SUBMIT_TURN, payload),
  evaluateInterviewSession: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.INTERVIEW_EVALUATE>>[1]
  ) => invokeIpc(IPC_CHANNELS.INTERVIEW_EVALUATE, payload),
  generateInterviewQuestion: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION>>[1]
  ) => invokeIpc(IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION, payload),
  deleteCustomInterviewQuestion: (questionId: string) =>
    invokeIpc(IPC_CHANNELS.INTERVIEW_DELETE_CUSTOM, questionId),
  deleteInterviewSession: (sessionId: string) =>
    invokeIpc(IPC_CHANNELS.INTERVIEW_DELETE_SESSION, sessionId),
  updateInterviewMastery: (
    ...args: IpcContract[typeof IPC_CHANNELS.INTERVIEW_UPDATE_MASTERY]["args"]
  ) => invokeIpc(IPC_CHANNELS.INTERVIEW_UPDATE_MASTERY, ...args),
  exportInterviewPitfall: (
    payload: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.INTERVIEW_EXPORT_PITFALL>>[1]
  ) => invokeIpc(IPC_CHANNELS.INTERVIEW_EXPORT_PITFALL, payload),
  getInterviewSettings: () => invokeIpc(IPC_CHANNELS.INTERVIEW_GET_SETTINGS),
  saveInterviewSettings: (
    patch: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.INTERVIEW_SAVE_SETTINGS>>[1]
  ) => invokeIpc(IPC_CHANNELS.INTERVIEW_SAVE_SETTINGS, patch),
  cancelInterviewStream: (requestId: string) =>
    invokeIpc(IPC_CHANNELS.INTERVIEW_CANCEL_STREAM, requestId),
  onInterviewStreamProgress: (
    callback: (progress: InterviewStreamProgress) => void
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: InterviewStreamProgress) => {
      callback(progress);
    };
    ipcRenderer.on(INTERVIEW_STREAM_PROGRESS_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(INTERVIEW_STREAM_PROGRESS_EVENT, listener);
    };
  },

  // Quiz Drill
  listQuizBanks: () => invokeIpc(IPC_CHANNELS.QUIZ_LIST),
  getQuizBank: (bankId: string) => invokeIpc(IPC_CHANNELS.QUIZ_GET_BANK, bankId),
  importQuizBank: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_IMPORT_BANK]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_IMPORT_BANK, payload),
  appendQuizQuestions: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_APPEND_QUESTIONS]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_APPEND_QUESTIONS, payload),
  updateQuizQuestion: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_UPDATE_QUESTION]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_UPDATE_QUESTION, payload),
  deleteQuizQuestion: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_DELETE_QUESTION]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_DELETE_QUESTION, payload),
  exportQuizBank: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_EXPORT_BANK]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_EXPORT_BANK, payload),
  exportQuizDocuments: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_EXPORT_DOCUMENTS]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_EXPORT_DOCUMENTS, payload),
  updateQuizBankMeta: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_UPDATE_BANK_META]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_UPDATE_BANK_META, payload),
  startQuizRound: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_START_ROUND]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_START_ROUND, payload),
  submitQuizAnswer: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_SUBMIT_ANSWER]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_SUBMIT_ANSWER, payload),
  submitQuizExam: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_SUBMIT_EXAM]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_SUBMIT_EXAM, payload),
  submitQuizShortAnswer: (
    payload: IpcContract[typeof IPC_CHANNELS.QUIZ_SUBMIT_SHORT_ANSWER]["args"][0]
  ) => invokeIpc(IPC_CHANNELS.QUIZ_SUBMIT_SHORT_ANSWER, payload),
  selfAssessQuizShort: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_SELF_ASSESS_SHORT]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_SELF_ASSESS_SHORT, payload),
  toggleQuizFavorite: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_TOGGLE_FAVORITE]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_TOGGLE_FAVORITE, payload),
  getQuizProgress: (bankId: string) => invokeIpc(IPC_CHANNELS.QUIZ_GET_PROGRESS, bankId),
  resetQuizProgress: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_RESET_PROGRESS]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_RESET_PROGRESS, payload),
  clearQuizWrongBook: (payload: IpcContract[typeof IPC_CHANNELS.QUIZ_CLEAR_WRONG_BOOK]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_CLEAR_WRONG_BOOK, payload),
  deleteQuizBank: (bankId: string) => invokeIpc(IPC_CHANNELS.QUIZ_DELETE_BANK, bankId),
  getQuizSettings: () => invokeIpc(IPC_CHANNELS.QUIZ_GET_SETTINGS),
  saveQuizSettings: (patch: IpcContract[typeof IPC_CHANNELS.QUIZ_SAVE_SETTINGS]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_SAVE_SETTINGS, patch),
  getQuizSession: (bankId: string) => invokeIpc(IPC_CHANNELS.QUIZ_GET_SESSION, bankId),
  saveQuizSession: (snapshot: IpcContract[typeof IPC_CHANNELS.QUIZ_SAVE_SESSION]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.QUIZ_SAVE_SESSION, snapshot),
  clearQuizSession: (bankId: string) => invokeIpc(IPC_CHANNELS.QUIZ_CLEAR_SESSION, bankId),

  // Export & Native Shell
  exportBundle: (...args: IpcContract[typeof IPC_CHANNELS.BUNDLE_EXPORT]["args"]) =>
    invokeIpc(IPC_CHANNELS.BUNDLE_EXPORT, ...args),
  importBundle: (srcDir: string) => invokeIpc(IPC_CHANNELS.BUNDLE_IMPORT, srcDir),
  getDataRepoGitStatus: () => invokeIpc(IPC_CHANNELS.DATA_REPO_GIT_STATUS),
  syncDataRepoGit: (
    opts?: Parameters<typeof invokeIpc<typeof IPC_CHANNELS.DATA_REPO_GIT_SYNC>>[1]
  ) => invokeIpc(IPC_CHANNELS.DATA_REPO_GIT_SYNC, opts),
  openAsset: (assetId: string) => invokeIpc(IPC_CHANNELS.SHELL_OPEN_ASSET, assetId),
  openAssetWithApp: (assetId: string, appPath: string) =>
    invokeIpc(IPC_CHANNELS.SHELL_OPEN_WITH_APP, assetId, appPath),
  openAssetWithDialog: (assetId: string) =>
    invokeIpc(IPC_CHANNELS.SHELL_OPEN_WITH_DIALOG, assetId),
  revealAsset: (assetId: string) => invokeIpc(IPC_CHANNELS.SHELL_REVEAL_ASSET, assetId),
  openDirectory: (target: IpcContract[typeof IPC_CHANNELS.SHELL_OPEN_DIR]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.SHELL_OPEN_DIR, target),
  openDataDir: () => invokeIpc(IPC_CHANNELS.SHELL_OPEN_DATA_DIR),
  popupMenu: (menuKey: AppMenuKey, x?: number, y?: number) =>
    invokeIpc(IPC_CHANNELS.WINDOW_POPUP_MENU, menuKey, x, y),
  windowAction: (action: WindowActionKey) => invokeIpc(IPC_CHANNELS.WINDOW_ACTION, action),
  getInitialUiState: (): DesktopUiSessionState =>
    ipcRenderer.sendSync(UI_STATE_GET_SYNC_EVENT) as DesktopUiSessionState,
  saveUiState: (patch: DesktopUiSessionPatch) =>
    invokeIpc(IPC_CHANNELS.UI_STATE_SAVE, patch),
  saveUiStateSync: (patch: DesktopUiSessionPatch): boolean =>
    Boolean(ipcRenderer.sendSync(UI_STATE_SAVE_SYNC_EVENT, patch)),
  onLayoutReset: (callback: () => void): (() => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on(WINDOW_RESET_LAYOUT_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(WINDOW_RESET_LAYOUT_EVENT, listener);
    };
  },
  onNavigateTab: (callback: (tab: DesktopTabId) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, tab: DesktopTabId) => {
      callback(tab);
    };
    ipcRenderer.on(WINDOW_NAVIGATE_TAB_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(WINDOW_NAVIGATE_TAB_EVENT, listener);
    };
  },
  openMainWorkbench: (payload?: TrayOpenMainPayload) =>
    invokeIpc(IPC_CHANNELS.TRAY_OPEN_MAIN, payload),
  hideTrayWindow: () => invokeIpc(IPC_CHANNELS.TRAY_HIDE),
  onTrayJump: (callback: (payload: TrayOpenMainPayload) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: TrayOpenMainPayload) => {
      callback(payload || {});
    };
    ipcRenderer.on(WINDOW_TRAY_JUMP_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(WINDOW_TRAY_JUMP_EVENT, listener);
    };
  },
  pickFiles: () => invokeIpc(IPC_CHANNELS.DIALOG_PICK_FILES),
  pickDirectory: (title?: string) => invokeIpc(IPC_CHANNELS.DIALOG_PICK_DIRECTORY, title),
  pickSaveFile: (opts?: IpcContract[typeof IPC_CHANNELS.DIALOG_PICK_SAVE_FILE]["args"][0]) =>
    invokeIpc(IPC_CHANNELS.DIALOG_PICK_SAVE_FILE, opts),
  openQuickNoteWindow: () => invokeIpc(IPC_CHANNELS.QUICK_NOTE_OPEN_WINDOW),
  closeQuickNoteWindow: () => invokeIpc(IPC_CHANNELS.QUICK_NOTE_CLOSE_WINDOW),
  setQuickNoteAlwaysOnTop: (alwaysOnTop: boolean) =>
    invokeIpc(IPC_CHANNELS.QUICK_NOTE_SET_ALWAYS_ON_TOP, alwaysOnTop),
  getQuickNoteWindowState: () => invokeIpc(IPC_CHANNELS.QUICK_NOTE_GET_WINDOW_STATE),
  onQuickNoteSaved: (callback: () => void): (() => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on(QUICK_NOTE_SAVED_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(QUICK_NOTE_SAVED_EVENT, listener);
    };
  },
  onQuickNoteOrganizeProgress: (
    callback: (progress: QuickNoteOrganizeProgress) => void
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: QuickNoteOrganizeProgress) => {
      callback(progress);
    };
    ipcRenderer.on(QUICK_NOTE_ORGANIZE_PROGRESS_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(QUICK_NOTE_ORGANIZE_PROGRESS_EVENT, listener);
    };
  },
  getWinContextMenuStatus: () => invokeIpc(IPC_CHANNELS.WIN_CONTEXT_MENU_STATUS),
  setWinContextMenuEnabled: (enabled: boolean) =>
    invokeIpc(IPC_CHANNELS.WIN_CONTEXT_MENU_TOGGLE, enabled),

  // Auto Updater (GitHub Releases)
  getUpdateState: () => ipcRenderer.invoke(UPDATER_IPC_CHANNELS.GET_STATE) as Promise<AppUpdateState>,
  checkForUpdates: () => ipcRenderer.invoke(UPDATER_IPC_CHANNELS.CHECK) as Promise<AppUpdateState>,
  downloadUpdate: () => ipcRenderer.invoke(UPDATER_IPC_CHANNELS.DOWNLOAD) as Promise<AppUpdateState>,
  installUpdate: () => ipcRenderer.invoke(UPDATER_IPC_CHANNELS.INSTALL) as Promise<boolean>,
  openReleasePage: () => ipcRenderer.invoke(UPDATER_IPC_CHANNELS.OPEN_RELEASES) as Promise<boolean>,
  skipUpdateVersion: (version?: string) =>
    ipcRenderer.invoke(UPDATER_IPC_CHANNELS.SKIP_VERSION, version) as Promise<AppUpdateState>,
  getMcpConnectInfo: () =>
    ipcRenderer.invoke(MCP_GET_CONNECT_INFO_CHANNEL) as Promise<McpConnectInfo>,
  installMcpToDsh: () =>
    ipcRenderer.invoke(MCP_INSTALL_TO_DSH_CHANNEL) as Promise<McpInstallToDshResult>,
  onUpdateStatus: (callback: (state: AppUpdateState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: AppUpdateState) => {
      callback(state);
    };
    ipcRenderer.on(UPDATER_STATUS_EVENT, listener);
    return () => {
      ipcRenderer.removeListener(UPDATER_STATUS_EVENT, listener);
    };
  }
};

contextBridge.exposeInMainWorld("myvibe", api);
export type MyVibeBridge = Omit<typeof api, "cancelInterviewStream"> & {
  cancelInterviewStream?: (typeof api)["cancelInterviewStream"];
};
