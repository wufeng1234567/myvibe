/**
 * 浏览器调试自动降级桥接器：
 * 当界面直接运行在 Chrome/Edge 等纯浏览器环境（window.myvibe 未由 Electron Preload 注入）时，
 * 自动挂载一套同契约的 `window.myvibe`（isElectron = false），通过 `/__myvibe_api/*` 与 `/__myvibe_file/*` 读写真实本地数据。
 */
import type { MyVibeBridge } from "../../../preload/index.js";
import { IPC_CHANNELS, type IpcChannel, type IpcContract } from "../../../shared/ipcContract.js";
import type { DesktopUiSessionState } from "../../../shared/uiSessionState.js";

async function postBridge<K extends IpcChannel>(
  channel: K,
  ...args: IpcContract[K]["args"]
): Promise<IpcContract[K]["result"]> {
  const resp = await fetch(`/__myvibe_api/${encodeURIComponent(channel)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ args })
  });
  const payload = (await resp.json().catch(() => ({}))) as {
    data?: IpcContract[K]["result"];
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(payload.error || `调试接口请求失败（HTTP ${resp.status}）`);
  }
  return payload.data as IpcContract[K]["result"];
}

export function ensureBrowserBridge(): void {
  if (typeof window !== "undefined" && typeof window.myvibe !== "undefined") {
    return;
  }

  const browserApi: MyVibeBridge = {
    isElectron: false,
    getPathForFile: () => "",
    getAssetStreamUrl: (id: string, mtimeMs = 0) =>
      `/__myvibe_file/${encodeURIComponent(id)}?v=${mtimeMs}`,
    getVaultRelativeImageUrl: (id: string, relPath: string, mtimeMs = 0) =>
      `/__myvibe_file/vault-rel/${encodeURIComponent(id)}?rel=${encodeURIComponent(relPath)}&v=${mtimeMs}`,
    getPersonaAttachmentUrl: (fileName: string) =>
      `/__myvibe_file/persona-attachment/${encodeURIComponent(fileName)}`,
    getQuizAssetUrl: (relPath: string) => `/__myvibe_file/quiz-asset/${encodeURIComponent(relPath)}`,
    getStatus: () => postBridge(IPC_CHANNELS.STATUS_GET),
    checkOutboundSecurity: (includeVaultCompanionNotes = true) =>
      postBridge(IPC_CHANNELS.SECURITY_CHECK_OUTBOUND, includeVaultCompanionNotes),

    listVaultFiles: (...args) => postBridge(IPC_CHANNELS.VAULT_LIST, ...args),
    searchVault: (...args) => postBridge(IPC_CHANNELS.VAULT_SEARCH, ...args),
    searchDialogues: (...args) => postBridge(IPC_CHANNELS.DIALOGUES_SEARCH, ...args),
    getVaultDetail: (id) => postBridge(IPC_CHANNELS.VAULT_DETAIL, id),
    readFileChunk: (id, chunkIndex) => postBridge(IPC_CHANNELS.VAULT_READ_CHUNK, id, chunkIndex),
    inspectPaths: (paths) => postBridge(IPC_CHANNELS.VAULT_INSPECT_PATHS, paths),
    ingestVaultFiles: (...args) => postBridge(IPC_CHANNELS.VAULT_INGEST_FILES, ...args),
    ingestVaultMixed: (...args) => postBridge(IPC_CHANNELS.VAULT_INGEST_MIXED, ...args),
    ingestVaultBuffers: (...args) => postBridge(IPC_CHANNELS.VAULT_INGEST_BUFFERS, ...args),
    ingestVaultDir: (...args) => postBridge(IPC_CHANNELS.VAULT_INGEST_DIR, ...args),
    refreshVaultHealth: () => postBridge(IPC_CHANNELS.VAULT_REFRESH_HEALTH),
    saveLightText: (id, content) => postBridge(IPC_CHANNELS.VAULT_SAVE_INLINE, id, content),
    getCompanionNote: (id) => postBridge(IPC_CHANNELS.VAULT_GET_COMPANION, id),
    saveCompanionNote: (id, markdown, tags) =>
      postBridge(IPC_CHANNELS.VAULT_SAVE_COMPANION, id, markdown, tags),
    relocateVaultFile: (id, newPath) => postBridge(IPC_CHANNELS.VAULT_RELOCATE, id, newPath),
    relocateVaultSmart: (id, newPath) => postBridge(IPC_CHANNELS.VAULT_RELOCATE_SMART, id, newPath),
    deleteVaultFile: (id) => postBridge(IPC_CHANNELS.VAULT_DELETE, id),
    onVaultAutoSynced: () => () => {},
    createVaultTextFile: (...args) => postBridge(IPC_CHANNELS.VAULT_CREATE_TEXT, ...args),
    toggleVaultFilePin: (id, pinned) => postBridge(IPC_CHANNELS.VAULT_TOGGLE_PIN, id, pinned),
    copyVaultFile: (...args) => postBridge(IPC_CHANNELS.VAULT_COPY_FILE, ...args),
    moveVaultFile: (...args) => postBridge(IPC_CHANNELS.VAULT_MOVE_FILE, ...args),
    copyPathsToFolder: (...args) => postBridge(IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER, ...args),
    copyBuffersToFolder: (...args) => postBridge(IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER, ...args),
    listFolders: () => postBridge(IPC_CHANNELS.FOLDERS_LIST),
    createFolder: (...args) => postBridge(IPC_CHANNELS.FOLDERS_CREATE, ...args),
    deleteFolder: (key) => postBridge(IPC_CHANNELS.FOLDERS_DELETE, key),
    resolveFolderPath: (target) => postBridge(IPC_CHANNELS.FOLDERS_RESOLVE_PATH, target),
    listWatchedFolders: () => postBridge(IPC_CHANNELS.WATCHED_FOLDERS_LIST),
    removeWatchedFolder: (dirPath) => postBridge(IPC_CHANNELS.WATCHED_FOLDERS_REMOVE, dirPath),
    renameVaultFile: (...args) => postBridge(IPC_CHANNELS.VAULT_RENAME_FILE, ...args),
    renameVaultCustomFolder: (...args) => postBridge(IPC_CHANNELS.VAULT_RENAME_FOLDER, ...args),
    exportVaultFile: (...args) => postBridge(IPC_CHANNELS.VAULT_EXPORT_FILE, ...args),
    exportVaultFolder: (...args) => postBridge(IPC_CHANNELS.VAULT_EXPORT_FOLDER, ...args),
    createQuickNote: (...args) => postBridge(IPC_CHANNELS.QUICK_NOTE_CREATE, ...args),
    listQuickNotes: (...args) => postBridge(IPC_CHANNELS.QUICK_NOTE_LIST, ...args),
    archiveQuickNote: (...args) => postBridge(IPC_CHANNELS.QUICK_NOTE_ARCHIVE, ...args),
    organizeQuickNotesPreview: (...args) =>
      postBridge(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW, ...args),
    applyQuickNoteOrganizePlan: (...args) =>
      postBridge(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY, ...args),
    updateVaultTextFile: (...args) => postBridge(IPC_CHANNELS.VAULT_UPDATE_TEXT, ...args),

    getAiConfig: () => postBridge(IPC_CHANNELS.AI_GET_CONFIG),
    saveAiConfig: (patch) => postBridge(IPC_CHANNELS.AI_SAVE_CONFIG, patch),
    listGatewayModels: (opts) => postBridge(IPC_CHANNELS.AI_LIST_MODELS, opts),
    chatWithGateway: (req) => postBridge(IPC_CHANNELS.AI_CHAT, req),
    analyzeVaultMultimodal: (payload) => postBridge(IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL, payload),
    summarizeVaultWithAi: (payload) => postBridge(IPC_CHANNELS.VAULT_AI_SUMMARIZE, payload),
    distillVaultToNoteWithAi: (payload) => postBridge(IPC_CHANNELS.VAULT_AI_DISTILL_NOTE, payload),

    getPersonaOverview: () => postBridge(IPC_CHANNELS.PERSONA_GET_OVERVIEW),
    savePersonaConfig: (patch) => postBridge(IPC_CHANNELS.PERSONA_SAVE_CONFIG, patch),
    savePersonaMarkdown: (target, markdown) =>
      postBridge(IPC_CHANNELS.PERSONA_SAVE_MARKDOWN, target, markdown),
    reflectPersonaNow: (opts) => postBridge(IPC_CHANNELS.PERSONA_REFLECT_NOW, opts),
    promotePersonaCandidate: (candidateId) =>
      postBridge(IPC_CHANNELS.PERSONA_PROMOTE_CANDIDATE, candidateId),
    deletePersonaCandidate: (candidateId) =>
      postBridge(IPC_CHANNELS.PERSONA_DELETE_CANDIDATE, candidateId),
    deletePersonaInboxItem: (itemId) => postBridge(IPC_CHANNELS.PERSONA_DELETE_INBOX_ITEM, itemId),
    deletePersonaTurn: (turnId) => postBridge(IPC_CHANNELS.PERSONA_DELETE_TURN, turnId),
    onPersonaUpdated: () => () => {},
    onPersonaReflectProgress: () => () => {},
    clearPersonaInbox: () => postBridge(IPC_CHANNELS.PERSONA_CLEAR_INBOX),
    logPersonaEditDiff: (payload) => postBridge(IPC_CHANNELS.PERSONA_LOG_EDIT_DIFF, payload),
    scanGitRepoHabits: (repoDir) => postBridge(IPC_CHANNELS.PERSONA_SCAN_GIT_REPO, repoDir),
    listLocalGitRepos: () => postBridge(IPC_CHANNELS.PERSONA_LIST_GIT_REPOS),
    togglePersonaRulePin: (itemId) => postBridge(IPC_CHANNELS.PERSONA_TOGGLE_PIN, itemId),
    deletePersonaProfileRule: (itemId) => postBridge(IPC_CHANNELS.PERSONA_DELETE_RULE, itemId),
    compilePersonaPreview: (opts) => postBridge(IPC_CHANNELS.PERSONA_COMPILE_PREVIEW, opts),
    listAgentRuleFiles: (opts) => postBridge(IPC_CHANNELS.PERSONA_LIST_AGENT_RULES, opts),
    readAgentRuleFile: (agentId) => postBridge(IPC_CHANNELS.PERSONA_READ_AGENT_RULE, agentId),
    saveAgentRuleFile: (payload) => postBridge(IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE, payload),
    toggleAgentRuleSync: (payload) => postBridge(IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC, payload),
    revealAgentRuleFile: (agentId) => postBridge(IPC_CHANNELS.PERSONA_REVEAL_AGENT_RULE, agentId),
    syncPersonaAgentSessions: (opts) => postBridge(IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS, opts),
    upsertPersonaRule: (payload) => postBridge(IPC_CHANNELS.PERSONA_UPSERT_RULE, payload),
    listRuleBackups: (target) => postBridge(IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS, target),
    restoreRuleBackup: (payload) => postBridge(IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP, payload),
    readRuleBackup: (payload) => postBridge(IPC_CHANNELS.PERSONA_READ_RULE_BACKUP, payload),
    previewRuleSync: (payload) => postBridge(IPC_CHANNELS.PERSONA_PREVIEW_RULE_SYNC, payload),
    listAllProjectRuleFiles: () => postBridge(IPC_CHANNELS.PERSONA_LIST_ALL_PROJECT_RULES),
    listProjectRuleFiles: (repoPath) =>
      postBridge(IPC_CHANNELS.PERSONA_LIST_PROJECT_RULES, repoPath),
    readProjectRuleFile: (repoPath, fileKey) =>
      postBridge(IPC_CHANNELS.PERSONA_READ_PROJECT_RULE, repoPath, fileKey),
    saveProjectRuleFile: (payload) => postBridge(IPC_CHANNELS.PERSONA_SAVE_PROJECT_RULE, payload),
    toggleProjectRuleSync: (payload) =>
      postBridge(IPC_CHANNELS.PERSONA_TOGGLE_PROJECT_SYNC, payload),
    revealProjectRuleFile: (repoPath, fileKey) =>
      postBridge(IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE, repoPath, fileKey),

    readClipboardPaths: () => postBridge(IPC_CHANNELS.CLIPBOARD_READ_PATHS),
    writeClipboardPaths: (paths) => postBridge(IPC_CHANNELS.CLIPBOARD_WRITE_PATHS, paths),
    listOpeners: () => postBridge(IPC_CHANNELS.OPENERS_LIST),
    pickOpenerApp: (ext, setDefault = false) =>
      postBridge(IPC_CHANNELS.OPENERS_PICK_APP, ext, setDefault),
    setDefaultOpener: (appPath, ext) => postBridge(IPC_CHANNELS.OPENERS_SET_DEFAULT, appPath, ext),
    quickDefaultOpener: async () => ({ ext: "", appName: "系统默认打开", isCustom: false }),
    cachedOpenWith: async () => null,
    resolveOpenWith: async (assetId) => {
      // 纯浏览器调试环境无原生文件图标能力，仅提供「系统默认关联」兜底候选
      const systemOnly = {
        key: "system",
        kind: "system" as const,
        appName: "系统默认关联",
        isDefault: true
      };
      try {
        const d = await postBridge(IPC_CHANNELS.VAULT_DETAIL, assetId);
        return { ext: d.asset.ext, default: systemOnly, options: [systemOnly] };
      } catch {
        return { ext: "", default: systemOnly, options: [systemOnly] };
      }
    },

    listBricks: (...args) => postBridge(IPC_CHANNELS.BRICKS_LIST, ...args),
    getBrick: (id, includeFiles = true) => postBridge(IPC_CHANNELS.BRICKS_GET, id, includeFiles),
    publishBrick: (...args) => postBridge(IPC_CHANNELS.BRICKS_PUBLISH, ...args),
    deleteBrick: (id) => postBridge(IPC_CHANNELS.BRICKS_DELETE, id),
    getBrickOriginStatus: (brickId) => postBridge(IPC_CHANNELS.BRICKS_ORIGIN_STATUS, brickId),
    pullBrickFromOrigin: (payload) => postBridge(IPC_CHANNELS.BRICKS_PULL_FROM_ORIGIN, payload),
    applyBrickToDir: (...args) => postBridge(IPC_CHANNELS.BRICKS_APPLY_TO_DIR, ...args),
    listRepoFiles: (payload) => postBridge(IPC_CHANNELS.BRICKS_LIST_REPO_FILES, payload),
    readRepoFiles: (payload) => postBridge(IPC_CHANNELS.BRICKS_READ_REPO_FILES, payload),

    listNotes: (...args) => postBridge(IPC_CHANNELS.NOTES_LIST, ...args),
    getNote: (id) => postBridge(IPC_CHANNELS.NOTES_GET, id),
    saveNote: (...args) => postBridge(IPC_CHANNELS.NOTES_SAVE, ...args),
    deleteNote: (id) => postBridge(IPC_CHANNELS.NOTES_DELETE, id),

    listPracticeProblems: (...args) => postBridge(IPC_CHANNELS.PRACTICE_LIST, ...args),
    getPracticeDetail: (problemId) => postBridge(IPC_CHANNELS.PRACTICE_GET_DETAIL, problemId),
    savePracticeDraft: (problemId, code, elapsedSeconds) =>
      postBridge(IPC_CHANNELS.PRACTICE_SAVE_DRAFT, problemId, code, elapsedSeconds),
    resetPracticeDraft: (problemId) => postBridge(IPC_CHANNELS.PRACTICE_RESET_DRAFT, problemId),
    judgePractice: (input) => postBridge(IPC_CHANNELS.PRACTICE_JUDGE, input),
    markPracticeSolutionViewed: (problemId) =>
      postBridge(IPC_CHANNELS.PRACTICE_MARK_SOLUTION_VIEWED, problemId),
    startPracticeBlindRetry: (problemId) =>
      postBridge(IPC_CHANNELS.PRACTICE_START_BLIND_RETRY, problemId),
    exportPracticePitfall: (payload) => postBridge(IPC_CHANNELS.PRACTICE_EXPORT_PITFALL, payload),
    deleteCustomPracticeProblem: (problemId) =>
      postBridge(IPC_CHANNELS.PRACTICE_DELETE_CUSTOM, problemId),
    getPracticeSettings: () => postBridge(IPC_CHANNELS.PRACTICE_GET_SETTINGS),
    savePracticeSettings: (patch) => postBridge(IPC_CHANNELS.PRACTICE_SAVE_SETTINGS, patch),
    generatePracticeProblems: (payload) => postBridge(IPC_CHANNELS.PRACTICE_GENERATE, payload),
    runPracticeScratchpad: (input) => postBridge(IPC_CHANNELS.PRACTICE_RUN_SCRATCHPAD, input),
    onPracticeGenProgress: () => () => {},

    listInterviewQuestions: (...args) => postBridge(IPC_CHANNELS.INTERVIEW_LIST, ...args),
    getInterviewDetail: (questionId) => postBridge(IPC_CHANNELS.INTERVIEW_GET_DETAIL, questionId),
    submitInterviewTurn: (payload) => postBridge(IPC_CHANNELS.INTERVIEW_SUBMIT_TURN, payload),
    evaluateInterviewSession: (payload) => postBridge(IPC_CHANNELS.INTERVIEW_EVALUATE, payload),
    generateInterviewQuestion: (payload) =>
      postBridge(IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION, payload),
    deleteCustomInterviewQuestion: (questionId) =>
      postBridge(IPC_CHANNELS.INTERVIEW_DELETE_CUSTOM, questionId),
    deleteInterviewSession: (sessionId) =>
      postBridge(IPC_CHANNELS.INTERVIEW_DELETE_SESSION, sessionId),
    updateInterviewMastery: (...args) =>
      postBridge(IPC_CHANNELS.INTERVIEW_UPDATE_MASTERY, ...args),
    exportInterviewPitfall: (payload) => postBridge(IPC_CHANNELS.INTERVIEW_EXPORT_PITFALL, payload),
    getInterviewSettings: () => postBridge(IPC_CHANNELS.INTERVIEW_GET_SETTINGS),
    saveInterviewSettings: (patch) => postBridge(IPC_CHANNELS.INTERVIEW_SAVE_SETTINGS, patch),
    cancelInterviewStream: (requestId) => postBridge(IPC_CHANNELS.INTERVIEW_CANCEL_STREAM, requestId),
    onInterviewStreamProgress: () => () => {},

    listQuizBanks: () => postBridge(IPC_CHANNELS.QUIZ_LIST),
    getQuizBank: (bankId) => postBridge(IPC_CHANNELS.QUIZ_GET_BANK, bankId),
    importQuizBank: (payload) => postBridge(IPC_CHANNELS.QUIZ_IMPORT_BANK, payload),
    appendQuizQuestions: (payload) => postBridge(IPC_CHANNELS.QUIZ_APPEND_QUESTIONS, payload),
    updateQuizQuestion: (payload) => postBridge(IPC_CHANNELS.QUIZ_UPDATE_QUESTION, payload),
    deleteQuizQuestion: (payload) => postBridge(IPC_CHANNELS.QUIZ_DELETE_QUESTION, payload),
    exportQuizBank: (payload) => postBridge(IPC_CHANNELS.QUIZ_EXPORT_BANK, payload),
    exportQuizDocuments: () => Promise.reject(new Error("Word / PDF 导出仅在桌面客户端中可用")),
    updateQuizBankMeta: (payload) => postBridge(IPC_CHANNELS.QUIZ_UPDATE_BANK_META, payload),
    startQuizRound: (payload) => postBridge(IPC_CHANNELS.QUIZ_START_ROUND, payload),
    submitQuizAnswer: (payload) => postBridge(IPC_CHANNELS.QUIZ_SUBMIT_ANSWER, payload),
    submitQuizExam: (payload) => postBridge(IPC_CHANNELS.QUIZ_SUBMIT_EXAM, payload),
    submitQuizShortAnswer: (payload) => postBridge(IPC_CHANNELS.QUIZ_SUBMIT_SHORT_ANSWER, payload),
    selfAssessQuizShort: (payload) => postBridge(IPC_CHANNELS.QUIZ_SELF_ASSESS_SHORT, payload),
    toggleQuizFavorite: (payload) => postBridge(IPC_CHANNELS.QUIZ_TOGGLE_FAVORITE, payload),
    getQuizProgress: (bankId) => postBridge(IPC_CHANNELS.QUIZ_GET_PROGRESS, bankId),
    resetQuizProgress: (payload) => postBridge(IPC_CHANNELS.QUIZ_RESET_PROGRESS, payload),
    clearQuizWrongBook: (payload) => postBridge(IPC_CHANNELS.QUIZ_CLEAR_WRONG_BOOK, payload),
    deleteQuizBank: (bankId) => postBridge(IPC_CHANNELS.QUIZ_DELETE_BANK, bankId),
    getQuizSettings: () => postBridge(IPC_CHANNELS.QUIZ_GET_SETTINGS),
    saveQuizSettings: (patch) => postBridge(IPC_CHANNELS.QUIZ_SAVE_SETTINGS, patch),
    getQuizSession: (bankId) => postBridge(IPC_CHANNELS.QUIZ_GET_SESSION, bankId),
    saveQuizSession: (snapshot) => postBridge(IPC_CHANNELS.QUIZ_SAVE_SESSION, snapshot),
    clearQuizSession: (bankId) => postBridge(IPC_CHANNELS.QUIZ_CLEAR_SESSION, bankId),

    exportBundle: (...args) => postBridge(IPC_CHANNELS.BUNDLE_EXPORT, ...args),
    importBundle: (srcDir) => postBridge(IPC_CHANNELS.BUNDLE_IMPORT, srcDir),
    getDataRepoGitStatus: () => postBridge(IPC_CHANNELS.DATA_REPO_GIT_STATUS),
    syncDataRepoGit: (opts) => postBridge(IPC_CHANNELS.DATA_REPO_GIT_SYNC, opts),
    openAsset: (assetId) => postBridge(IPC_CHANNELS.SHELL_OPEN_ASSET, assetId),
    openAssetWithApp: (assetId, appPath) =>
      postBridge(IPC_CHANNELS.SHELL_OPEN_WITH_APP, assetId, appPath),
    openAssetWithDialog: (assetId) => postBridge(IPC_CHANNELS.SHELL_OPEN_WITH_DIALOG, assetId),
    revealAsset: (assetId) => postBridge(IPC_CHANNELS.SHELL_REVEAL_ASSET, assetId),
    openDirectory: (target) => postBridge(IPC_CHANNELS.SHELL_OPEN_DIR, target),
    openDataDir: () => postBridge(IPC_CHANNELS.SHELL_OPEN_DATA_DIR),
    popupMenu: (menuKey, x, y) => postBridge(IPC_CHANNELS.WINDOW_POPUP_MENU, menuKey, x, y),
    windowAction: (action) => postBridge(IPC_CHANNELS.WINDOW_ACTION, action),
    getInitialUiState: () => {
      try {
        const raw = window.localStorage.getItem("myvibe:desktop-ui-state:v1");
        if (raw) return JSON.parse(raw) as DesktopUiSessionState;
      } catch {
        // 忽略损坏缓存
      }
      return { version: 1 };
    },
    saveUiState: (patch) => postBridge(IPC_CHANNELS.UI_STATE_SAVE, patch),
    saveUiStateSync: () => true,
    onLayoutReset: () => () => {},
    onNavigateTab: () => () => {},
    openMainWorkbench: async () => {
      if (typeof window !== "undefined" && window.location.search.includes("window=tray")) {
        window.location.href = "/";
      }
      return true;
    },
    hideTrayWindow: async () => true,
    onTrayJump: () => () => {},
    pickFiles: () => postBridge(IPC_CHANNELS.DIALOG_PICK_FILES),
    pickDirectory: (title) => postBridge(IPC_CHANNELS.DIALOG_PICK_DIRECTORY, title),
    pickSaveFile: (opts) => postBridge(IPC_CHANNELS.DIALOG_PICK_SAVE_FILE, opts),
    openQuickNoteWindow: () => postBridge(IPC_CHANNELS.QUICK_NOTE_OPEN_WINDOW),
    closeQuickNoteWindow: () => postBridge(IPC_CHANNELS.QUICK_NOTE_CLOSE_WINDOW),
    setQuickNoteAlwaysOnTop: (alwaysOnTop) =>
      postBridge(IPC_CHANNELS.QUICK_NOTE_SET_ALWAYS_ON_TOP, alwaysOnTop),
    getQuickNoteWindowState: () => postBridge(IPC_CHANNELS.QUICK_NOTE_GET_WINDOW_STATE),
    onQuickNoteSaved: () => () => {},
    onQuickNoteOrganizeProgress: () => () => {},
    getWinContextMenuStatus: () => postBridge(IPC_CHANNELS.WIN_CONTEXT_MENU_STATUS),
    setWinContextMenuEnabled: (enabled) => postBridge(IPC_CHANNELS.WIN_CONTEXT_MENU_TOGGLE, enabled),
    getUpdateState: async () => ({
      phase: "dev",
      currentVersion: "",
      releaseUrl: "https://github.com/wufeng1234567/myvibe/releases"
    }),
    checkForUpdates: async () => ({
      phase: "dev",
      currentVersion: "",
      manual: true,
      releaseUrl: "https://github.com/wufeng1234567/myvibe/releases"
    }),
    downloadUpdate: async () => ({
      phase: "dev",
      currentVersion: "",
      releaseUrl: "https://github.com/wufeng1234567/myvibe/releases"
    }),
    installUpdate: async () => false,
    openReleasePage: async () => {
      if (typeof window !== "undefined") {
        window.open("https://github.com/wufeng1234567/myvibe/releases", "_blank", "noopener");
      }
      return true;
    },
    skipUpdateVersion: async () => ({
      phase: "dev",
      currentVersion: "",
      releaseUrl: "https://github.com/wufeng1234567/myvibe/releases"
    }),
    getMcpConnectInfo: async () => ({
      name: "myvibe",
      bundled: false,
      available: false,
      entryPath: "resources/mcp/dist/index.js",
      dataDir: "",
      command: "node",
      args: [],
      argsText: "",
      env: {},
      envText: "",
      jsonSnippet: ""
    }),
    installMcpToDsh: async () => ({
      ok: false,
      action: "inserted",
      configPath: "",
      error: "浏览器模式不支持写入本地 DSH 配置，请在桌面客户端中操作"
    }),
    onUpdateStatus: () => () => {}
  };

  window.myvibe = browserApi;
}
