/**
 * 仅限本地开发调试的 Vite 中间件（`pnpm dev:web` / `electron-vite dev --rendererOnly`）：
 * - `/__myvibe_api/:channel` 路由至 `@myvibe/core` 读写 `myvibe-data`
 * - `/__myvibe_file/:id` 提供按 `assetId` 受控流式输出原件（供浏览器端直接预览 PDF 与图片）
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";
import { enrichAgentDetailWithIcon, enrichAgentEntriesWithIcons } from "./agentIcons.js";
import { IPC_CHANNELS } from "./ipcContract.js";
import {
  mergeUiSessionState,
  readDesktopUiStateFromDisk,
  writeDesktopUiStateToDisk,
  type DesktopUiSessionPatch
} from "./uiSessionState.js";
import {
  launchFileWithApplication,
  launchSystemOpenWithDialog,
  readSystemClipboardPaths,
  writeSystemClipboardPaths
} from "./osActions.js";

function resolveDevDataRoot(): string {
  if (process.env.MYVIBE_HOME) return path.resolve(process.env.MYVIBE_HOME);
  if (process.env.BRICKS_ROOT) return path.resolve(process.env.BRICKS_ROOT);

  let cursor = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (fs.existsSync(path.join(cursor, "pnpm-workspace.yaml"))) {
      return path.resolve(cursor, "..", "myvibe-data");
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.resolve(process.cwd(), "../myvibe-data");
}

const MAX_DEV_BODY_BYTES = 32 * 1024 * 1024;

function isLocalLoopbackHost(hostHeader?: string): boolean {
  const host = String(hostHeader || "").trim().toLowerCase();
  return /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host);
}

function verifyDevRequestSecurity(
  req: IncomingMessage,
  res: ServerResponse,
  { requireJson }: { requireJson: boolean }
): boolean {
  if (!isLocalLoopbackHost(req.headers.host)) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Forbidden host" }));
    return false;
  }
  if (req.headers["sec-fetch-site"] === "cross-site") {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Cross-site request blocked" }));
    return false;
  }
  if (req.headers.origin) {
    try {
      const originHost = new URL(req.headers.origin).hostname.toLowerCase();
      if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(originHost)) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: "Cross-origin request blocked" }));
        return false;
      }
    } catch {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: "Invalid origin" }));
      return false;
    }
  }
  if (requireJson && !String(req.headers["content-type"] || "").toLowerCase().includes("application/json")) {
    res.statusCode = 415;
    res.end(JSON.stringify({ error: "Expected application/json" }));
    return false;
  }
  return true;
}

function readJsonBody(req: IncomingMessage): Promise<{ args?: unknown[] }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_DEV_BODY_BYTES) {
        rejected = true;
        reject(Object.assign(new Error("请求体超出 32MB 上限"), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw) as { args?: unknown[] });
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", (err) => {
      if (!rejected) reject(err);
    });
  });
}

export function myvibeDevApiPlugin(): Plugin {
  return {
    name: "myvibe-dev-api-bridge",
    apply: "serve",
    async configureServer(server) {
      const core = await import("@myvibe/core");
      const root = resolveDevDataRoot();

      try {
        core.ensureRepoInitialized(root);
        core.ensureNotesInitialized(root);
        core.reconcileDiskAssetsToDb(root);
      } catch (err) {
        console.error("[myvibe-dev-bridge] init warning:", err);
      }

      // 受控只读原件流端点（承载浏览器内嵌 PDF 预览与图片展示）
      server.middlewares.use("/__myvibe_file/", (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          next();
          return;
        }
        if (!verifyDevRequestSecurity(req, res, { requireJson: false })) return;
        const streamFile = (
          resolvedPath: string,
          mimeType: string,
          ext: string,
          cacheControl?: string
        ) => {
          const stat = fs.statSync(resolvedPath);
          res.statusCode = 200;
          res.setHeader("Content-Type", mimeType);
          res.setHeader("Content-Length", String(stat.size));
          res.setHeader("Content-Disposition", "inline");
          if (cacheControl) res.setHeader("Cache-Control", cacheControl);
          res.setHeader("X-Content-Type-Options", "nosniff");
          if (ext === ".svg") {
            res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
          }
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          fs.createReadStream(resolvedPath).pipe(res);
        };
        try {
          const rawId = (req.url || "").split("?")[0].replace(/^\/+/, "");
          if (rawId.startsWith("persona-attachment/")) {
            const name = decodeURIComponent(rawId.slice("persona-attachment/".length));
            const att = core.resolvePersonaAttachmentFile(root, name);
            if (!att.exists) {
              res.statusCode = 404;
              res.end("Not Found");
              return;
            }
            streamFile(
              att.resolvedPath,
              att.mimeType,
              path.extname(att.resolvedPath).toLowerCase(),
              "private, max-age=86400"
            );
            return;
          }

          if (rawId.startsWith("vault-rel/")) {
            const assetId = decodeURIComponent(rawId.slice("vault-rel/".length));
            const rel = new URL(req.url || "", "http://127.0.0.1").searchParams.get("rel") || "";
            if (!assetId || !rel) {
              res.statusCode = 400;
              res.end("Missing relative asset params");
              return;
            }
            const relInfo = core.getVaultRelativeImageAsset(root, assetId, rel);
            if (!relInfo.exists) {
              res.statusCode = 404;
              res.end("Not Found");
              return;
            }
            streamFile(relInfo.resolvedPath, relInfo.mimeType, relInfo.ext);
            return;
          }

          const id = decodeURIComponent(rawId);
          const info = core.getVaultAssetPath(root, id);
          if (!info.exists) {
            res.statusCode = 404;
            res.end("Not Found");
            return;
          }
          streamFile(info.resolvedPath, info.mimeType, info.ext);
        } catch {
          res.statusCode = 404;
          res.end("Not Found");
        }
      });

      server.middlewares.use("/__myvibe_api/", async (req, res, next) => {
        if (req.method !== "POST") {
          next();
          return;
        }

        const rawChannel = (req.url || "").split("?")[0].replace(/^\/+/, "");
        const channel = decodeURIComponent(rawChannel);

        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (!verifyDevRequestSecurity(req, res, { requireJson: true })) return;

        try {
          const body = await readJsonBody(req);
          const args = Array.isArray(body.args) ? body.args : [];

          const handlers: Record<string, (...params: any[]) => unknown | Promise<unknown>> = {
            [IPC_CHANNELS.STATUS_GET]: () => {
              const brickStatus = core.getStatus(root);
              const noteStatus = core.getNotesStats(root);
              const vaultStatus = core.listVaultFiles(root);
              return {
                ...brickStatus,
                ...noteStatus,
                totalVaultFiles: vaultStatus.allTotal,
                version: core.CORE_VERSION
              };
            },
            [IPC_CHANNELS.SECURITY_CHECK_OUTBOUND]: (includeVaultCompanionNotes = true) =>
              core.checkOutboundRedLight(root, {
                includeVaultCompanionNotes: Boolean(includeVaultCompanionNotes)
              }),
            [IPC_CHANNELS.VAULT_LIST]: (filters) => core.listVaultFiles(root, filters || {}),
            [IPC_CHANNELS.VAULT_SEARCH]: (opts) => core.searchVault(root, opts),
            [IPC_CHANNELS.DIALOGUES_SEARCH]: (opts) => core.searchDialogues(root, opts),
            [IPC_CHANNELS.VAULT_DETAIL]: (id) => core.getVaultFileDetail(root, id),
            [IPC_CHANNELS.VAULT_READ_CHUNK]: (id, chunkIndex) => core.readFileChunk(root, id, chunkIndex),
            [IPC_CHANNELS.VAULT_INSPECT_PATHS]: (rawPaths: string[]) => {
              const expanded = core.expandVaultInputPaths(rawPaths || [], { recursive: true });
              return {
                fileCount: expanded.files.length,
                folderCount: expanded.folderCount,
                validPaths: (rawPaths || []).filter((p) => !expanded.invalidPaths.includes(p.trim())),
                invalidPaths: expanded.invalidPaths
              };
            },
            [IPC_CHANNELS.VAULT_INGEST_FILES]: async (payload) => {
              const results = [];
              for (const fp of payload.paths) {
                results.push(
                  await core.ingestVaultFile(root, {
                    sourcePath: fp,
                    sourceMode: payload.sourceMode,
                    tags: payload.tags
                  })
                );
              }
              return results;
            },
            [IPC_CHANNELS.VAULT_INGEST_MIXED]: (payload) => core.ingestVaultMixedPaths(root, payload),
            [IPC_CHANNELS.VAULT_INGEST_BUFFERS]: (payload) => core.ingestVaultBuffers(root, payload),
            [IPC_CHANNELS.VAULT_INGEST_DIR]: (payload) => core.ingestVaultDirectory(root, payload),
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
            [IPC_CHANNELS.VAULT_COPY_PATHS_TO_FOLDER]: (payload) =>
              core.copyPathsToVaultFolder(root, payload),
            [IPC_CHANNELS.VAULT_COPY_BUFFERS_TO_FOLDER]: (payload) =>
              core.copyBuffersToVaultFolder(root, payload),
            [IPC_CHANNELS.FOLDERS_LIST]: () => core.listVaultCustomFolders(root),
            [IPC_CHANNELS.FOLDERS_CREATE]: (payload) => core.createVaultCustomFolder(root, payload),
            [IPC_CHANNELS.FOLDERS_DELETE]: (key) => core.deleteVaultCustomFolder(root, key),
            [IPC_CHANNELS.WATCHED_FOLDERS_LIST]: () => core.listWatchedFolders(root),
            [IPC_CHANNELS.WATCHED_FOLDERS_REMOVE]: (dirPath) => core.removeWatchedFolder(root, dirPath),
            [IPC_CHANNELS.AI_GET_CONFIG]: () => core.getAiGatewayConfig(root),
            [IPC_CHANNELS.AI_SAVE_CONFIG]: (patch) => {
              core.clearGatewayCatalogCache();
              return core.saveAiGatewayConfig(root, patch);
            },
            [IPC_CHANNELS.AI_LIST_MODELS]: (opts) => core.fetchGatewayModels(root, opts || {}),
            [IPC_CHANNELS.AI_CHAT]: (req) => core.invokeGatewayChat(root, req),
            [IPC_CHANNELS.VAULT_ANALYZE_MULTIMODAL]: (payload) =>
              core.analyzeVaultFileWithMultimodal(root, payload),
            [IPC_CHANNELS.VAULT_AI_SUMMARIZE]: (payload) =>
              core.summarizeVaultFileWithAi(root, payload),
            [IPC_CHANNELS.VAULT_AI_DISTILL_NOTE]: (payload) =>
              core.distillVaultFileToNoteWithAi(root, payload),
            [IPC_CHANNELS.PERSONA_GET_OVERVIEW]: () => core.getPersonaOverview(root),
            [IPC_CHANNELS.PERSONA_SAVE_CONFIG]: (patch) => {
              core.savePersonaConfig(root, patch);
              return core.getPersonaOverview(root);
            },
            [IPC_CHANNELS.PERSONA_SAVE_MARKDOWN]: (target, markdown) =>
              core.savePersonaMarkdown(root, target, markdown),
            [IPC_CHANNELS.PERSONA_REFLECT_NOW]: (opts) =>
              core.runPersonaReflection(root, opts || { force: true }),
            [IPC_CHANNELS.PERSONA_PROMOTE_CANDIDATE]: (id) =>
              core.promoteCandidateToProfile(root, id),
            [IPC_CHANNELS.PERSONA_DELETE_CANDIDATE]: (id) =>
              core.deletePersonaCandidate(root, id),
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
            [IPC_CHANNELS.PERSONA_SCAN_GIT_REPO]: (repoDir) =>
              core.scanGitRepoHabits(root, repoDir),
            [IPC_CHANNELS.PERSONA_LIST_GIT_REPOS]: () =>
              core.discoverLocalGitRepos(root),
            [IPC_CHANNELS.PERSONA_TOGGLE_PIN]: (itemId) =>
              core.togglePersonaRulePin(root, itemId),
            [IPC_CHANNELS.PERSONA_DELETE_RULE]: (itemId) =>
              core.deletePersonaProfileRule(root, itemId),
            [IPC_CHANNELS.PERSONA_COMPILE_PREVIEW]: (opts) =>
              core.compilePersonaPrompt(root, opts || {}),
            [IPC_CHANNELS.PERSONA_LIST_AGENT_RULES]: async (opts?: { forceRefresh?: boolean }) =>
              enrichAgentEntriesWithIcons(root, core.listAgentGlobalRuleFiles(root), {
                forceRefresh: opts?.forceRefresh
              }),
            [IPC_CHANNELS.PERSONA_READ_AGENT_RULE]: async (agentId) =>
              enrichAgentDetailWithIcon(root, core.readAgentGlobalRuleFile(root, agentId)),
            [IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE]: async (payload) =>
              enrichAgentDetailWithIcon(
                root,
                core.saveAgentGlobalRuleFile(root, payload.agentId, payload.content)
              ),
            [IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC]: async (payload) => {
              const res = core.toggleAgentRuleSync(root, payload.agentId, payload.enabled);
              const [entries, detail] = await Promise.all([
                enrichAgentEntriesWithIcons(root, res.entries),
                enrichAgentDetailWithIcon(root, res.detail)
              ]);
              return { ...res, entries, detail };
            },
            [IPC_CHANNELS.PERSONA_REVEAL_AGENT_RULE]: () => false,
            [IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS]: (opts) =>
              core.syncLocalAgentSessions(root, opts || {}),
            [IPC_CHANNELS.PERSONA_UPSERT_RULE]: (payload) =>
              core.upsertPersonaProfileRule(root, payload),
            [IPC_CHANNELS.PERSONA_LIST_RULE_BACKUPS]: (target) =>
              core.listRuleFileBackups(root, target),
            [IPC_CHANNELS.PERSONA_RESTORE_RULE_BACKUP]: (payload) =>
              core.restoreRuleFileBackup(root, payload),
            [IPC_CHANNELS.PERSONA_READ_RULE_BACKUP]: (payload) =>
              core.readRuleFileBackup(root, payload),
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
            [IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE]: () => false,
            [IPC_CHANNELS.CLIPBOARD_READ_PATHS]: () => readSystemClipboardPaths(),
            [IPC_CHANNELS.CLIPBOARD_WRITE_PATHS]: async (paths: string[]) => ({
              ok: await writeSystemClipboardPaths(paths)
            }),
            [IPC_CHANNELS.OPENERS_LIST]: () => core.listCustomOpeners(root),
            [IPC_CHANNELS.OPENERS_CACHED]: () => null,
            [IPC_CHANNELS.OPENERS_SET_DEFAULT]: (appPath: string | null, ext: string) => {
              if (!appPath) return core.clearDefaultOpenerForExt(root, ext);
              const absApp = path.resolve(String(appPath)).toLowerCase();
              const registered = core.listCustomOpeners(root).some((o) => o.appPath.toLowerCase() === absApp);
              if (!registered) {
                throw new Error("未授权的外部程序路径，请在桌面端通过文件选择器登记");
              }
              return core.saveCustomOpener(root, { appPath, setDefaultForExt: ext });
            },
            [IPC_CHANNELS.OPENERS_PICK_APP]: () => {
              throw new Error("请在桌面客户端中选择本地程序，或直接输入应用程序路径");
            },
            [IPC_CHANNELS.BRICKS_LIST]: (opts) => core.listBricks(root, opts || {}),
            [IPC_CHANNELS.BRICKS_GET]: (id, includeFiles = true) =>
              core.getBrick(root, id, { includeFiles }),
            [IPC_CHANNELS.BRICKS_PUBLISH]: (payload) => core.publishBrick(root, payload),
            [IPC_CHANNELS.BRICKS_ORIGIN_STATUS]: (brickId) =>
              core.getBrickOriginStatus(root, brickId),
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
            [IPC_CHANNELS.BUNDLE_EXPORT]: (opts) => core.exportMyVibeBundle(root, opts),
            [IPC_CHANNELS.BUNDLE_IMPORT]: (srcDir) => core.importMyVibeBundle(root, srcDir),
            [IPC_CHANNELS.DATA_REPO_GIT_STATUS]: () => core.getDataRepoGitStatus(root),
            [IPC_CHANNELS.DATA_REPO_GIT_SYNC]: (opts) => core.syncDataRepoGit(root, opts || {}),
            [IPC_CHANNELS.WINDOW_POPUP_MENU]: () => false,
            [IPC_CHANNELS.SHELL_OPEN_ASSET]: (assetId: string) => {
              const info = core.getVaultAssetPath(root, assetId);
              if (!info.exists) throw new Error(`原文件不存在：${info.resolvedPath}`);
              const preferred = core.getPreferredOpenerForExt(root, info.ext);
              if (preferred) {
                launchFileWithApplication(info.resolvedPath, preferred.appPath);
                return true;
              }
              if (process.platform === "win32") {
                spawn("cmd.exe", ["/c", "start", "", info.resolvedPath], {
                  detached: true,
                  stdio: "ignore",
                  windowsHide: true
                }).unref();
                return true;
              }
              throw new Error("请在桌面客户端中打开文件");
            },
            [IPC_CHANNELS.SHELL_OPEN_WITH_APP]: (assetId: string, appPath: string) => {
              const info = core.getVaultAssetPath(root, assetId);
              if (!info.exists) throw new Error(`原文件不存在：${info.resolvedPath}`);
              const absApp = path.resolve(String(appPath)).toLowerCase();
              const registered = core.listCustomOpeners(root).some((o) => o.appPath.toLowerCase() === absApp);
              if (!registered) {
                throw new Error("未授权的外部程序路径，请在桌面端通过文件选择器登记");
              }
              core.saveCustomOpener(root, { appPath });
              launchFileWithApplication(info.resolvedPath, appPath);
              return true;
            },
            [IPC_CHANNELS.SHELL_OPEN_WITH_DIALOG]: (assetId: string) => {
              const info = core.getVaultAssetPath(root, assetId);
              if (!info.exists) throw new Error(`原文件不存在：${info.resolvedPath}`);
              launchSystemOpenWithDialog(info.resolvedPath);
              return true;
            },
            [IPC_CHANNELS.SHELL_REVEAL_ASSET]: (assetId: string) => {
              const info = core.getVaultAssetPath(root, assetId);
              if (!info.exists) throw new Error(`原文件不存在：${info.resolvedPath}`);
              if (process.platform === "win32") {
                spawn("explorer.exe", [`/select,${info.resolvedPath}`], {
                  detached: true,
                  stdio: "ignore"
                }).unref();
                return true;
              }
              throw new Error("请在桌面客户端中定位文件");
            },
            [IPC_CHANNELS.SHELL_OPEN_DIR]: (dirPath: string) => {
              const abs = core.assertAllowedVaultDirectory(root, dirPath);
              if (process.platform === "win32") {
                spawn("explorer.exe", [abs], { detached: true, stdio: "ignore" }).unref();
                return true;
              }
              throw new Error("请在桌面客户端中打开文件夹");
            },
            [IPC_CHANNELS.SHELL_OPEN_DATA_DIR]: () => {
              if (process.platform === "win32") {
                spawn("explorer.exe", [root], { detached: true, stdio: "ignore" }).unref();
                return true;
              }
              throw new Error("请在桌面客户端中打开数据目录");
            },
            [IPC_CHANNELS.DIALOG_PICK_FILES]: () => {
              throw new Error("浏览器模式请直接使用 Ctrl+V 粘贴或输入路径导入");
            },
            [IPC_CHANNELS.DIALOG_PICK_DIRECTORY]: () => {
              throw new Error("浏览器模式请直接在路径框粘贴文件夹路径导入");
            },
            [IPC_CHANNELS.UI_STATE_GET]: () => readDesktopUiStateFromDisk(root),
            [IPC_CHANNELS.UI_STATE_SAVE]: (patch: DesktopUiSessionPatch) => {
              const next = mergeUiSessionState(readDesktopUiStateFromDisk(root), patch || {});
              writeDesktopUiStateToDisk(root, next);
              return next;
            }
          };

          const fn = handlers[channel];
          if (!fn) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: `未支持的浏览器调试通道：${channel}` }));
            return;
          }

          const data = await fn(...args);
          res.statusCode = 200;
          res.end(JSON.stringify({ data }));
        } catch (err) {
          const code =
            err && typeof err === "object" && "statusCode" in err && typeof err.statusCode === "number"
              ? err.statusCode
              : 500;
          res.statusCode = code;
          const message = err instanceof Error ? err.message : String(err);
          res.end(JSON.stringify({ error: message }));
        }
      });
    }
  };
}
