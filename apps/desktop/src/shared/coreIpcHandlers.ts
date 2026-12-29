/**
 * Electron 主进程与 Vite 本地开发中间件共享的无状态 `@myvibe/core` IPC 处理器工厂：
 * - 通过注入 `core` 模块参数，同时兼容主进程静态导入与 `devApiPlugin` 运行时动态导入
 * - 所有通道签名严格对齐 `IpcContract`，彻底消除主进程与开发代理桥的双份重复映射
 */
import type * as CoreModule from "@myvibe/core";
import { IPC_CHANNELS, type IpcChannel, type IpcContract } from "./ipcContract.js";

export type CoreApi = typeof CoreModule;

export type IpcHandlerFn<K extends IpcChannel> = (
  ...args: IpcContract[K]["args"]
) => IpcContract[K]["result"] | Promise<IpcContract[K]["result"]>;

export type HandleIpcFn = <K extends IpcChannel>(channel: K, handler: IpcHandlerFn<K>) => void;

export type CoreIpcHandlerMap = {
  [K in IpcChannel]?: IpcHandlerFn<K>;
};

export interface CoreIpcHooks {
  /** 目录入库或移除监听目录后回调，主进程用于刷新实时目录监听器 */
  onWatchedFoldersChanged?: () => void;
  /** 保存 AI 网关配置后回调，主进程用于触发画像自愈探活 */
  onAiConfigSaved?: () => void;
  /** 拉取模型列表完成后回调，主进程用于检测网关恢复并解除熔断 */
  onAiModelsListed?: (ok: boolean) => void;
  /** 随手记新建或归档后回调，主进程用于广播刷新所有窗口文件台 */
  onQuickNoteMutated?: () => void;
}

/** 构造所有与宿主窗口无关的 `@myvibe/core` 强类型 IPC 处理器映射表 */
export function createCoreIpcHandlers(
  root: string,
  core: CoreApi,
  hooks?: CoreIpcHooks
): CoreIpcHandlerMap {
  return {
    [IPC_CHANNELS.STATUS_GET]: () => {
      const brickStatus = core.getStatus(root);
      const noteStatus = core.getNotesStats(root);
      // 优先走轻量 COUNT(*) 查询（若 core 已导出 countVaultFiles），否则回退全量统计
      const fastCount = (core as { countVaultFiles?: (dataRoot: string) => number }).countVaultFiles;
      const totalVaultFiles =
        typeof fastCount === "function" ? fastCount(root) : core.listVaultFiles(root).allTotal;
      return {
        ...brickStatus,
        ...noteStatus,
        totalVaultFiles,
        version: core.CORE_VERSION
      };
    },
    [IPC_CHANNELS.SECURITY_CHECK_OUTBOUND]: (includeVaultCompanionNotes = true) =>
      core.checkOutboundRedLight(root, {
        includeVaultCompanionNotes: Boolean(includeVaultCompanionNotes)
      }),

    // --- 模块二：文件台 ---
    [IPC_CHANNELS.VAULT_LIST]: (filters) => core.listVaultFiles(root, filters || {}),
    [IPC_CHANNELS.VAULT_SEARCH]: (opts) => core.searchVault(root, opts),
    [IPC_CHANNELS.DIALOGUES_SEARCH]: (opts) => core.searchDialogues(root, opts),
    [IPC_CHANNELS.VAULT_DETAIL]: (id) => core.getVaultFileDetail(root, id),
    [IPC_CHANNELS.VAULT_READ_CHUNK]: (id, chunkIndex) => core.readFileChunk(root, id, chunkIndex),
    [IPC_CHANNELS.VAULT_INSPECT_PATHS]: (rawPaths) => {
      const list = rawPaths || [];
      const expanded = core.expandVaultInputPaths(list, { recursive: true });
      return {
        fileCount: expanded.files.length,
        folderCount: expanded.folderCount,
        validPaths: list.filter((p) => !expanded.invalidPaths.includes(p.trim())),
        invalidPaths: expanded.invalidPaths
      };
    },
    [IPC_CHANNELS.VAULT_INGEST_FILES]: async (payload) => {
      const results: CoreModule.VaultAsset[] = [];
      for (const filePath of payload.paths) {
        results.push(
          await core.ingestVaultFile(root, {
            sourcePath: filePath,
            sourceMode: payload.sourceMode,
            tags: payload.tags
          })
        );
      }
      return results;
    },
    [IPC_CHANNELS.VAULT_INGEST_MIXED]: async (payload) => {
      const res = await core.ingestVaultMixedPaths(root, payload);
      hooks?.onWatchedFoldersChanged?.();
      return res;
    },
    [IPC_CHANNELS.VAULT_INGEST_BUFFERS]: (payload) => core.ingestVaultBuffers(root, payload),
    [IPC_CHANNELS.VAULT_INGEST_DIR]: async (payload) => {
      const res = await core.ingestVaultDirectory(root, payload);
      hooks?.onWatchedFoldersChanged?.();
      return res;
    },
    [IPC_CHANNELS.VAULT_REFRESH_HEALTH]: () => core.refreshVaultHealth(root),
    [IPC_CHANNELS.VAULT_SAVE_INLINE]: (id, content) => core.saveLightTextContent(root, id, content),
    [IPC_CHANNELS.VAULT_GET_COMPANION]: (id) => core.getCompanionNote(root, id),
    [IPC_CHANNELS.VAULT_SAVE_COMPANION]: (id, markdown, tags) =>
      core.saveCompanionNote(root, id, markdown, tags),
    [IPC_CHANNELS.VAULT_RELOCATE]: (id, newPath) => core.relocateVaultFile(root, id, newPath),
    [IPC_CHANNELS.VAULT_RELOCATE_SMART]: (id, newPath) => core.relocateVaultFileSmart(root, id, newPath),
    [IPC_CHANNELS.VAULT_DELETE]: (id) => core.deleteVaultFile(root, id),
    [IPC_CHANNELS.VAULT_CREATE_TEXT]: (payload) => core.createVaultTextFile(root, payload),
    [IPC_CHANNELS.VAULT_TOGGLE_PIN]: (id, pinned) => core.toggleVaultFilePin(root, id, pinned),
    [IPC_CHANNELS.VAULT_COPY_FILE]: (payload) => core.copyVaultFileToFolder(root, payload),
    [IPC_CHANNELS.VAULT_MOVE_FILE]: (payload) => core.moveVaultFileToFolder(root, payload),
    [IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER]: async (payload) => {
      const res = await core.copyPathsToVaultFolder(root, payload);
      hooks?.onWatchedFoldersChanged?.();
      return res;
    },
    [IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER]: (payload) =>
      core.copyBuffersToVaultFolder(root, payload),
    [IPC_CHANNELS.VAULT_RENAME_FILE]: (payload) => core.renameVaultFile(root, payload),
    [IPC_CHANNELS.VAULT_RENAME_FOLDER]: (payload) => core.renameVaultCustomFolder(root, payload),
    [IPC_CHANNELS.VAULT_EXPORT_FILE]: (payload) => core.exportVaultFile(root, payload),
    [IPC_CHANNELS.VAULT_EXPORT_FOLDER]: (payload) => core.exportVaultFolder(root, payload),
    [IPC_CHANNELS.QUICK_NOTE_CREATE]: async (payload) => {
      const created = await core.createQuickNote(root, payload);
      hooks?.onQuickNoteMutated?.();
      return created;
    },
    [IPC_CHANNELS.QUICK_NOTE_LIST]: (opts) => core.listQuickNotes(root, opts || {}),
    [IPC_CHANNELS.QUICK_NOTE_ARCHIVE]: async (id, opts) => {
      const archived = await core.archiveQuickNote(root, id, opts || {});
      hooks?.onQuickNoteMutated?.();
      return archived;
    },
    [IPC_CHANNELS.VAULT_UPDATE_TEXT]: async (payload) => {
      const updated = await core.updateVaultTextFile(root, payload);
      hooks?.onQuickNoteMutated?.();
      return updated;
    },
    [IPC_CHANNELS.FOLDERS_LIST]: () => core.listVaultCustomFolders(root),
    [IPC_CHANNELS.FOLDERS_CREATE]: (payload) => core.createVaultCustomFolder(root, payload),
    [IPC_CHANNELS.FOLDERS_DELETE]: (key) => core.deleteVaultCustomFolder(root, key),
    [IPC_CHANNELS.FOLDERS_RESOLVE_PATH]: (target) =>
      core.resolveVaultFolderPath(root, target, { ensureManagedExists: true }),
    [IPC_CHANNELS.WATCHED_FOLDERS_LIST]: () => core.listWatchedFolders(root),
    [IPC_CHANNELS.WATCHED_FOLDERS_REMOVE]: (dirPath) => {
      const res = core.removeWatchedFolder(root, dirPath);
      hooks?.onWatchedFoldersChanged?.();
      return res;
    },

    // --- 统一多模态大模型网关 ---
    [IPC_CHANNELS.AI_GET_CONFIG]: () => core.getAiGatewayConfig(root),
    [IPC_CHANNELS.AI_SAVE_CONFIG]: (patch) => {
      core.clearGatewayCatalogCache();
      const saved = core.saveAiGatewayConfig(root, patch);
      hooks?.onAiConfigSaved?.();
      return saved;
    },
    [IPC_CHANNELS.AI_LIST_MODELS]: async (opts) => {
      const res = await core.fetchGatewayModels(root, opts || {});
      hooks?.onAiModelsListed?.(res.ok);
      return res;
    },
    [IPC_CHANNELS.AI_CHAT]: (req) => core.invokeGatewayChat(root, req),
    [IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL]: (payload) =>
      core.analyzeVaultFileWithMultimodal(root, payload),
    [IPC_CHANNELS.VAULT_AI_SUMMARIZE]: (payload) => core.summarizeVaultFileWithAi(root, payload),
    [IPC_CHANNELS.VAULT_AI_DISTILL_NOTE]: (payload) =>
      core.distillVaultFileToNoteWithAi(root, payload),

    // --- 双核白盒开发者画像与项目规则（纯核心通道） ---
    [IPC_CHANNELS.PERSONA_GET_OVERVIEW]: () => core.getPersonaOverview(root),
    [IPC_CHANNELS.PERSONA_SAVE_MARKDOWN]: (target, markdown) =>
      core.savePersonaMarkdown(root, target, markdown),
    [IPC_CHANNELS.PERSONA_PROMOTE_CANDIDATE]: (candidateId) =>
      core.promoteCandidateToProfile(root, candidateId),
    [IPC_CHANNELS.PERSONA_DELETE_CANDIDATE]: (candidateId) =>
      core.deletePersonaCandidate(root, candidateId),
    [IPC_CHANNELS.PERSONA_DELETE_INBOX_ITEM]: (itemId) => {
      core.deletePersonaInboxItem(root, itemId);
      return core.getPersonaOverview(root);
    },
    [IPC_CHANNELS.PERSONA_DELETE_TURN]: (turnId) => {
      core.deletePendingDialogueTurn(root, turnId);
      return core.getPersonaOverview(root);
    },
    [IPC_CHANNELS.PERSONA_CLEAR_INBOX]: () => {
      core.clearPersonaInbox(root);
      return core.getPersonaOverview(root);
    },
    [IPC_CHANNELS.PERSONA_LOG_EDIT_DIFF]: (payload) => {
      const r = core.logPersonaEditDiff(root, payload);
      return { recorded: r.recorded, pendingCount: r.pendingCount };
    },
    [IPC_CHANNELS.PERSONA_SCAN_GIT_REPO]: (repoDir) => core.scanGitRepoHabits(root, repoDir),
    [IPC_CHANNELS.PERSONA_LIST_GIT_REPOS]: () => core.discoverLocalGitRepos(root),
    [IPC_CHANNELS.PERSONA_TOGGLE_PIN]: (itemId) => core.togglePersonaRulePin(root, itemId),
    [IPC_CHANNELS.PERSONA_DELETE_RULE]: (itemId) => core.deletePersonaProfileRule(root, itemId),
    [IPC_CHANNELS.PERSONA_COMPILE_PREVIEW]: (opts) => core.compilePersonaPrompt(root, opts || {}),
    [IPC_CHANNELS.PERSONA_UPSERT_RULE]: (payload) => core.upsertPersonaProfileRule(root, payload),
    [IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS]: (target) => core.listRuleFileBackups(root, target),
    [IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP]: (payload) =>
      core.restoreRuleFileBackup(root, payload),
    [IPC_CHANNELS.PERSONA_READ_RULE_BACKUP]: (payload) => core.readRuleFileBackup(root, payload),
    [IPC_CHANNELS.PERSONA_PREVIEW_RULE_SYNC]: (payload) =>
      core.previewPersonaSyncForRule(root, payload),
    [IPC_CHANNELS.PERSONA_LIST_ALL_PROJECT_RULES]: () =>
      core.listAllDiscoveredProjectRuleFiles(root),
    [IPC_CHANNELS.PERSONA_LIST_PROJECT_RULES]: (repoPath) =>
      core.listProjectAgentRuleFiles(root, repoPath),
    [IPC_CHANNELS.PERSONA_READ_PROJECT_RULE]: (repoPath, fileKey) =>
      core.readProjectAgentRuleFile(root, repoPath, fileKey),
    [IPC_CHANNELS.PERSONA_SAVE_PROJECT_RULE]: (payload) =>
      core.saveProjectAgentRuleFile(root, payload.repoPath, payload.fileKey, payload.content),
    [IPC_CHANNELS.PERSONA_TOGGLE_PROJECT_SYNC]: (payload) =>
      core.toggleProjectRuleSync(root, payload.repoPath, payload.fileKey, payload.enabled),

    // --- 自定义打开程序列表 ---
    [IPC_CHANNELS.OPENERS_LIST]: () => core.listCustomOpeners(root),

    // --- 模块一：代码轮子与四层经验笔记 ---
    [IPC_CHANNELS.BRICKS_LIST]: (opts) => core.listBricks(root, opts || {}),
    [IPC_CHANNELS.BRICKS_GET]: (id, includeFiles = true) =>
      core.getBrick(root, id, { includeFiles }),
    [IPC_CHANNELS.BRICKS_PUBLISH]: (payload) => core.publishBrick(root, payload),
    [IPC_CHANNELS.BRICKS_ORIGIN_STATUS]: (brickId) => core.getBrickOriginStatus(root, brickId),
    [IPC_CHANNELS.BRICKS_PULL_FROM_ORIGIN]: (payload) =>
      core.pullBrickUpdateFromOrigin(root, payload),
    [IPC_CHANNELS.BRICKS_DELETE]: (id) => core.deleteBrick(root, id),
    [IPC_CHANNELS.BRICKS_APPLY_TO_DIR]: (payload) => core.applyBrickToDirectory(root, payload),
    [IPC_CHANNELS.BRICKS_LIST_REPO_FILES]: (payload) =>
      core.listRepoSourceFiles(root, payload.repoPath, payload.query),
    [IPC_CHANNELS.BRICKS_READ_REPO_FILES]: (payload) =>
      core.readRepoSourceFiles(root, payload.repoPath, payload.relPaths),

    [IPC_CHANNELS.NOTES_LIST]: (opts) => core.listNotes(root, opts || {}),
    [IPC_CHANNELS.NOTES_GET]: (id) => core.getNote(root, id),
    [IPC_CHANNELS.NOTES_SAVE]: (payload) => core.saveNote(root, payload),
    [IPC_CHANNELS.NOTES_DELETE]: (id) => core.deleteNote(root, id),

    // --- 备份分享包与数据仓 Git 同步 ---
    [IPC_CHANNELS.BUNDLE_EXPORT]: (opts) => core.exportMyVibeBundle(root, opts),
    [IPC_CHANNELS.BUNDLE_IMPORT]: (srcDir) => core.importMyVibeBundle(root, srcDir),
    [IPC_CHANNELS.DATA_REPO_GIT_STATUS]: () => core.getDataRepoGitStatus(root),
    [IPC_CHANNELS.DATA_REPO_GIT_SYNC]: (opts) => core.syncDataRepoGit(root, opts || {}),

    // --- 古法编程专项训练（无状态核心通道；流式出题由宿主/开发代理单独注册） ---
    [IPC_CHANNELS.PRACTICE_LIST]: (filters) => core.listPracticeProblems(root, filters || {}),
    [IPC_CHANNELS.PRACTICE_GET_DETAIL]: (problemId) => core.getPracticeProblemDetail(root, problemId),
    [IPC_CHANNELS.PRACTICE_SAVE_DRAFT]: (problemId, code, elapsedSeconds) =>
      core.savePracticeDraft(root, problemId, code, elapsedSeconds),
    [IPC_CHANNELS.PRACTICE_RESET_DRAFT]: (problemId) => core.resetPracticeDraft(root, problemId),
    [IPC_CHANNELS.PRACTICE_JUDGE]: (input) => core.judgeAndRecordPractice(root, input),
    [IPC_CHANNELS.PRACTICE_MARK_SOLUTION_VIEWED]: (problemId) =>
      core.markPracticeSolutionViewed(root, problemId),
    [IPC_CHANNELS.PRACTICE_START_BLIND_RETRY]: (problemId) => core.startBlindRetry(root, problemId),
    [IPC_CHANNELS.PRACTICE_EXPORT_PITFALL]: (payload) => core.exportPracticePitfallNote(root, payload),
    [IPC_CHANNELS.PRACTICE_DELETE_CUSTOM]: (problemId) => core.deleteCustomPracticeProblem(root, problemId),
    [IPC_CHANNELS.PRACTICE_GET_SETTINGS]: () => core.getPracticeSettings(root),
    [IPC_CHANNELS.PRACTICE_SAVE_SETTINGS]: (patch) => core.savePracticeSettings(root, patch || {}),
    [IPC_CHANNELS.PRACTICE_RUN_SCRATCHPAD]: (input) => core.runPracticeScratchpad(root, input),

    // --- AI 模拟面试（无状态核心通道；流式追问/评估/出题由宿主与开发代理单独注册） ---
    [IPC_CHANNELS.INTERVIEW_LIST]: (filters) => core.listInterviewQuestions(root, filters || {}),
    [IPC_CHANNELS.INTERVIEW_GET_DETAIL]: (questionId) => core.getInterviewQuestionDetail(root, questionId),
    [IPC_CHANNELS.INTERVIEW_DELETE_CUSTOM]: (questionId) => core.deleteCustomInterviewQuestion(root, questionId),
    [IPC_CHANNELS.INTERVIEW_DELETE_SESSION]: (sessionId) => core.deleteInterviewSession(root, sessionId),
    [IPC_CHANNELS.INTERVIEW_UPDATE_MASTERY]: (questionId, status) =>
      core.updateInterviewMastery(root, questionId, status),
    [IPC_CHANNELS.INTERVIEW_EXPORT_PITFALL]: (payload) => core.exportInterviewPitfall(root, payload),
    [IPC_CHANNELS.INTERVIEW_GET_SETTINGS]: () => core.getInterviewSettings(root),
    [IPC_CHANNELS.INTERVIEW_SAVE_SETTINGS]: (patch) => core.saveInterviewSettings(root, patch || {}),

    // --- 题库刷题 ---
    [IPC_CHANNELS.QUIZ_LIST]: () => core.listQuizBanks(root),
    [IPC_CHANNELS.QUIZ_GET_BANK]: (bankId) => core.getQuizBankDetail(root, bankId),
    [IPC_CHANNELS.QUIZ_IMPORT_BANK]: (payload) =>
      core.importQuizBank(root, {
        id: payload?.bankId,
        name: payload?.name ?? "",
        description: payload?.description,
        sourceFile: payload?.sourceFile,
        tags: payload?.tags,
        replace: payload?.replace,
        allowMissingAnswer: payload?.allowMissingAnswer,
        questions: payload?.questions ?? []
      }),
    [IPC_CHANNELS.QUIZ_APPEND_QUESTIONS]: (payload) => core.appendQuizQuestions(root, payload),
    [IPC_CHANNELS.QUIZ_UPDATE_QUESTION]: (payload) =>
      core.updateQuizQuestion(root, {
        bankId: payload.bankId,
        questionId: payload.questionId,
        patch: payload.patch
      }),
    [IPC_CHANNELS.QUIZ_DELETE_QUESTION]: (payload) => core.deleteQuizQuestion(root, payload),
    [IPC_CHANNELS.QUIZ_EXPORT_BANK]: (payload) =>
      core.exportQuizBankJson(root, payload.bankId, { embedImages: payload.embedImages }),
    [IPC_CHANNELS.QUIZ_UPDATE_BANK_META]: (payload) => core.updateQuizBankMeta(root, payload),
    [IPC_CHANNELS.QUIZ_START_ROUND]: (payload) => core.startQuizRound(root, payload),
    [IPC_CHANNELS.QUIZ_SUBMIT_ANSWER]: (payload) => core.submitQuizAnswer(root, payload),
    [IPC_CHANNELS.QUIZ_SUBMIT_EXAM]: (payload) => core.submitQuizExam(root, payload),
    [IPC_CHANNELS.QUIZ_SUBMIT_SHORT_ANSWER]: (payload) => core.submitQuizShortAnswer(root, payload),
    [IPC_CHANNELS.QUIZ_SELF_ASSESS_SHORT]: (payload) => core.selfAssessQuizShortAnswer(root, payload),
    [IPC_CHANNELS.QUIZ_TOGGLE_FAVORITE]: (payload) => core.toggleQuizFavorite(root, payload),
    [IPC_CHANNELS.QUIZ_GET_PROGRESS]: (bankId) => core.getQuizProgressSummary(root, bankId),
    [IPC_CHANNELS.QUIZ_RESET_PROGRESS]: (payload) => core.resetQuizProgress(root, payload || {}),
    [IPC_CHANNELS.QUIZ_CLEAR_WRONG_BOOK]: (payload) => core.clearQuizWrongBook(root, payload || {}),
    [IPC_CHANNELS.QUIZ_DELETE_BANK]: (bankId) => core.deleteQuizBank(root, bankId),
    [IPC_CHANNELS.QUIZ_GET_SETTINGS]: () => core.getQuizSettings(root),
    [IPC_CHANNELS.QUIZ_SAVE_SETTINGS]: (patch) => core.saveQuizSettings(root, patch || {}),
    [IPC_CHANNELS.QUIZ_GET_SESSION]: (bankId) => core.getQuizSessionSnapshot(root, bankId),
    [IPC_CHANNELS.QUIZ_SAVE_SESSION]: (snapshot) => core.saveQuizSessionSnapshot(root, snapshot),
    [IPC_CHANNELS.QUIZ_CLEAR_SESSION]: (bankId) => core.clearQuizSessionSnapshot(root, bankId)
  };
}
