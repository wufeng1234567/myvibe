/**
 * 仅限本地开发调试的 Vite 中间件（`pnpm dev:web` / `electron-vite dev --rendererOnly`）：
 * 在真实浏览器中直接拦截 `/__myvibe_api/:channel` 并路由至 `@myvibe/core` 读写 `myvibe-data`，
 * 使浏览器环境与 Electron 桌面端拥有一致的真实实时数据与热更新调试体验。
 */
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";
import { IPC_CHANNELS } from "./ipcContract.js";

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

function readJsonBody(req: IncomingMessage): Promise<{ args?: unknown[] }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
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
    req.on("error", reject);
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

      server.middlewares.use("/__myvibe_api/", async (req, res, next) => {
        if (req.method !== "POST") {
          next();
          return;
        }

        const rawChannel = (req.url || "").split("?")[0].replace(/^\/+/, "");
        const channel = decodeURIComponent(rawChannel);

        res.setHeader("Content-Type", "application/json; charset=utf-8");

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
            [IPC_CHANNELS.VAULT_DETAIL]: (id) => core.getVaultFileDetail(root, id),
            [IPC_CHANNELS.VAULT_READ_CHUNK]: (id, chunkIndex) => core.readFileChunk(root, id, chunkIndex),
            [IPC_CHANNELS.VAULT_REFRESH_HEALTH]: () => core.refreshVaultHealth(root),
            [IPC_CHANNELS.VAULT_SAVE_INLINE]: (id, content) => core.saveLightTextContent(root, id, content),
            [IPC_CHANNELS.VAULT_GET_COMPANION]: (id) => core.getCompanionNote(root, id),
            [IPC_CHANNELS.VAULT_SAVE_COMPANION]: (id, markdown, tags) =>
              core.saveCompanionNote(root, id, markdown, tags),
            [IPC_CHANNELS.VAULT_DELETE]: (id) => core.deleteVaultFile(root, id),
            [IPC_CHANNELS.BRICKS_LIST]: (opts) => core.listBricks(root, opts || {}),
            [IPC_CHANNELS.BRICKS_GET]: (id, includeFiles = true) =>
              core.getBrick(root, id, { includeFiles }),
            [IPC_CHANNELS.BRICKS_PUBLISH]: (payload) => core.publishBrick(root, payload),
            [IPC_CHANNELS.BRICKS_DELETE]: (id) => core.deleteBrick(root, id),
            [IPC_CHANNELS.NOTES_LIST]: (opts) => core.listNotes(root, opts || {}),
            [IPC_CHANNELS.NOTES_GET]: (id) => core.getNote(root, id),
            [IPC_CHANNELS.NOTES_SAVE]: (payload) => core.saveNote(root, payload),
            [IPC_CHANNELS.NOTES_DELETE]: (id) => core.deleteNote(root, id),
            [IPC_CHANNELS.BUNDLE_EXPORT]: (opts) => core.exportMyVibeBundle(root, opts),
            [IPC_CHANNELS.BUNDLE_IMPORT]: (srcDir) => core.importMyVibeBundle(root, srcDir),
            [IPC_CHANNELS.WINDOW_POPUP_MENU]: () => false,
            [IPC_CHANNELS.SHELL_OPEN_DATA_DIR]: () => {
              throw new Error("请在桌面客户端中使用原生系统弹窗/菜单");
            },
            [IPC_CHANNELS.SHELL_OPEN_ASSET]: () => {
              throw new Error("请在桌面客户端中使用原生系统弹窗/菜单");
            },
            [IPC_CHANNELS.SHELL_REVEAL_ASSET]: () => {
              throw new Error("请在桌面客户端中使用原生系统弹窗/菜单");
            },
            [IPC_CHANNELS.DIALOG_PICK_FILES]: () => {
              throw new Error("请在桌面客户端中使用原生系统弹窗/菜单");
            },
            [IPC_CHANNELS.DIALOG_PICK_DIRECTORY]: () => {
              throw new Error("请在桌面客户端中使用原生系统弹窗/菜单");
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
          res.statusCode = 500;
          const message = err instanceof Error ? err.message : String(err);
          res.end(JSON.stringify({ error: message }));
        }
      });
    }
  };
}
