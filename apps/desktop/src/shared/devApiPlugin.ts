/**
 * 仅限本地开发调试的 Vite 中间件（`pnpm dev:web` / `electron-vite dev --rendererOnly`）：
 * - `/__myvibe_api/:channel` 复用 `createCoreIpcHandlers` 路由至 `@myvibe/core` 读写 `myvibe-data`
 * - `/__myvibe_file/:id` 提供按 `assetId` 受控流式输出原件（供浏览器端直接预览 PDF 与图片）
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { VaultTargetFolder } from "@myvibe/core";
import type { Plugin } from "vite";
import { enrichAgentDetailWithIcon, enrichAgentEntriesWithIcons } from "./agentIcons.js";
import { createCoreIpcHandlers } from "./coreIpcHandlers.js";
import { IPC_CHANNELS } from "./ipcContract.js";
import {
  launchFileWithApplication,
  launchSystemOpenWithDialog,
  readSystemClipboardPaths,
  writeSystemClipboardPaths
} from "./osActions.js";
import {
  mergeUiSessionState,
  readDesktopUiStateFromDisk,
  writeDesktopUiStateToDisk,
  type DesktopUiSessionPatch
} from "./uiSessionState.js";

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

/** Windows 下安全以默认关联应用打开文件：通过环境变量 + `-LiteralPath` 彻底杜绝 `cmd.exe` 元字符注入 */
function launchDefaultWindowsFile(targetPath: string): void {
  const abs = path.resolve(targetPath);
  spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "Invoke-Item -LiteralPath $env:MYVIBE_OPEN_TARGET"],
    {
      detached: true,
      shell: false,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        MYVIBE_OPEN_TARGET: abs
      }
    }
  ).unref();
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
        core.ensurePracticeInitialized(root);
        core.ensureInterviewInitialized(root);
        core.ensureQuizInitialized(root);
        core.reconcileDiskAssetsToDb(root);
      } catch (err) {
        console.error("[myvibe-dev-bridge] init warning:", err);
      }

      // 在中间件外部一次性构造处理器表，避免每次 POST 请求重复分配百余个闭包
      const coreHandlers = createCoreIpcHandlers(root, core);
      const activeInterviewStreams = new Map<string, AbortController>();
      async function runTrackedInterviewStream<T>(
        requestId: string | undefined,
        task: (signal?: AbortSignal) => Promise<T>
      ): Promise<T> {
        const id = typeof requestId === "string" ? requestId.trim() : "";
        if (!id) return task(undefined);
        activeInterviewStreams.get(id)?.abort();
        const controller = new AbortController();
        activeInterviewStreams.set(id, controller);
        try {
          return await task(controller.signal);
        } finally {
          if (activeInterviewStreams.get(id) === controller) {
            activeInterviewStreams.delete(id);
          }
        }
      }
      const handlers: Record<string, (...params: any[]) => unknown | Promise<unknown>> = {
        ...coreHandlers,
        [IPC_CHANNELS.PERSONA_SAVE_CONFIG]: (patch) => {
          core.savePersonaConfig(root, patch);
          return core.getPersonaOverview(root);
        },
        [IPC_CHANNELS.PERSONA_REFLECT_NOW]: (opts) =>
          core.runPersonaReflection(root, opts || { force: true }),
        [IPC_CHANNELS.PRACTICE_GENERATE]: (payload) =>
          core.generatePracticeFromSources(root, payload),
        [IPC_CHANNELS.INTERVIEW_SUBMIT_TURN]: (payload) =>
          runTrackedInterviewStream(payload?.requestId, (signal) =>
            core.submitInterviewTurn(root, payload, undefined, signal)
          ),
        [IPC_CHANNELS.INTERVIEW_EVALUATE]: (payload) =>
          runTrackedInterviewStream(payload?.requestId, (signal) =>
            core.evaluateInterviewSession(root, payload, undefined, signal)
          ),
        [IPC_CHANNELS.INTERVIEW_GENERATE_QUESTION]: (payload) =>
          runTrackedInterviewStream(payload?.requestId, (signal) =>
            core.generateInterviewQuestion(root, payload, undefined, signal)
          ),
        [IPC_CHANNELS.INTERVIEW_CANCEL_STREAM]: (requestId: string) => {
          const id = typeof requestId === "string" ? requestId.trim() : "";
          const controller = id ? activeInterviewStreams.get(id) : undefined;
          if (!controller) return { canceled: false };
          activeInterviewStreams.delete(id);
          controller.abort();
          return { canceled: true };
        },
        [IPC_CHANNELS.PERSONA_LIST_AGENT_RULES]: async (opts?: { forceRefresh?: boolean }) =>
          enrichAgentEntriesWithIcons(root, core.listAgentGlobalRuleFiles(root), {
            forceRefresh: opts?.forceRefresh
          }),
        [IPC_CHANNELS.PERSONA_READ_AGENT_RULE]: async (agentId: string) =>
          enrichAgentDetailWithIcon(root, core.readAgentGlobalRuleFile(root, agentId)),
        [IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE]: async (payload: { agentId: string; content: string }) =>
          enrichAgentDetailWithIcon(
            root,
            core.saveAgentGlobalRuleFile(root, payload.agentId, payload.content)
          ),
        [IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC]: async (payload: { agentId: string; enabled: boolean }) => {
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
        [IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE]: () => false,
        [IPC_CHANNELS.CLIPBOARD_READ_PATHS]: () => readSystemClipboardPaths(),
        [IPC_CHANNELS.CLIPBOARD_WRITE_PATHS]: async (paths: string[]) => ({
          ok: await writeSystemClipboardPaths(paths)
        }),
        [IPC_CHANNELS.OPENERS_CACHED]: () => null,
        [IPC_CHANNELS.OPENERS_QUICK_DEFAULT]: (assetId: string) => {
          const info = core.getVaultAssetPath(root, assetId);
          const ext = (info.ext || "").toLowerCase();
          const preferred = core.getPreferredOpenerForExt(root, ext);
          if (preferred) {
            return { ext: info.ext, appName: preferred.appName, isCustom: true };
          }
          return { ext: info.ext, appName: "系统默认打开", isCustom: false };
        },
        [IPC_CHANNELS.OPENERS_RESOLVE]: (assetId: string) => {
          const info = core.getVaultAssetPath(root, assetId);
          const ext = (info.ext || "").toLowerCase();
          const preferred = core.getPreferredOpenerForExt(root, ext);
          const custom = core.listCustomOpeners(root);
          const preferredKey = preferred ? preferred.appPath.toLowerCase() : "";
          const options = [
            {
              key: "system",
              kind: "system" as const,
              appName: "系统默认关联",
              isDefault: !preferred
            },
            ...custom.map((item) => {
              const key = item.appPath.toLowerCase();
              return {
                key: `app:${key}`,
                kind: "custom" as const,
                appPath: item.appPath,
                appName: item.appName,
                isDefault: preferredKey === key
              };
            })
          ];
          options.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
          const defaultOption = options.find((o) => o.isDefault) || options[0];
          return { ext: info.ext, default: defaultOption, options };
        },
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
        [IPC_CHANNELS.WINDOW_POPUP_MENU]: () => false,
        [IPC_CHANNELS.WINDOW_ACTION]: () => ({ ok: true, zoomPercent: 100 }),
        [IPC_CHANNELS.TRAY_OPEN_MAIN]: () => true,
        [IPC_CHANNELS.TRAY_HIDE]: () => true,
        [IPC_CHANNELS.SHELL_OPEN_ASSET]: (assetId: string) => {
          const info = core.getVaultAssetPath(root, assetId);
          if (!info.exists) throw new Error(`原文件不存在：${info.resolvedPath}`);
          const preferred = core.getPreferredOpenerForExt(root, info.ext);
          if (preferred) {
            launchFileWithApplication(info.resolvedPath, preferred.appPath);
            return true;
          }
          if (process.platform === "win32") {
            launchDefaultWindowsFile(info.resolvedPath);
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
        [IPC_CHANNELS.SHELL_OPEN_DIR]: (target: string | VaultTargetFolder) => {
          const abs =
            typeof target === "string"
              ? core.assertAllowedVaultDirectory(root, target)
              : core.resolveVaultFolderPath(root, target, { ensureManagedExists: true });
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
        [IPC_CHANNELS.DIALOG_PICK_SAVE_FILE]: () => {
          throw new Error("浏览器模式暂不支持系统导出保存弹窗，请在桌面客户端中导出");
        },
        [IPC_CHANNELS.QUICK_NOTE_OPEN_WINDOW]: () => ({ visible: true, alwaysOnTop: true }),
        [IPC_CHANNELS.QUICK_NOTE_CLOSE_WINDOW]: () => true,
        [IPC_CHANNELS.QUICK_NOTE_SET_ALWAYS_ON_TOP]: (alwaysOnTop: boolean) => ({
          visible: true,
          alwaysOnTop: Boolean(alwaysOnTop)
        }),
        [IPC_CHANNELS.QUICK_NOTE_GET_WINDOW_STATE]: () => ({ visible: false, alwaysOnTop: true }),
        [IPC_CHANNELS.WIN_CONTEXT_MENU_STATUS]: () => ({ supported: false, enabled: false }),
        [IPC_CHANNELS.WIN_CONTEXT_MENU_TOGGLE]: () => ({ supported: false, enabled: false }),
        [IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW]: (payload) =>
          core.organizeQuickNotesPreview(root, payload || {}),
        [IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY]: (payload) =>
          core.applyQuickNoteOrganizePlan(root, payload),
        [IPC_CHANNELS.UI_STATE_GET]: () => readDesktopUiStateFromDisk(root),
        [IPC_CHANNELS.UI_STATE_SAVE]: (patch: DesktopUiSessionPatch) => {
          const next = mergeUiSessionState(readDesktopUiStateFromDisk(root), patch || {});
          writeDesktopUiStateToDisk(root, next);
          return next;
        }
      };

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
          const stream = fs.createReadStream(resolvedPath);
          stream.on("error", () => {
            if (!res.headersSent) {
              res.statusCode = 404;
              res.end("Not Found");
            } else {
              res.destroy();
            }
          });
          res.on("close", () => {
            if (!stream.destroyed) stream.destroy();
          });
          stream.pipe(res);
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

          if (rawId.startsWith("quiz-asset/")) {
            const rel = decodeURIComponent(rawId.slice("quiz-asset/".length));
            const info = core.getQuizAssetPath(root, rel);
            if (!info.exists) {
              res.statusCode = 404;
              res.end("Not Found");
              return;
            }
            streamFile(info.resolvedPath, info.mimeType, info.ext);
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
          const fn = Object.prototype.hasOwnProperty.call(handlers, channel)
            ? handlers[channel]
            : undefined;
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
