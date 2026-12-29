/**
 * 模块一代码轮子（Brick）相关 MCP 工具注册：状态查询、列表检索、详情读取、发布更新与删除。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  deleteBrick,
  ensureNotesInitialized,
  ensureRepoInitialized,
  getBrick,
  getNotesStats,
  getStatus,
  listBricks,
  countVaultFiles,
  publishBrick
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerBricksTools(server: McpServer, root: string): void {
  server.registerTool(
    "bricks_status",
    {
      title: "MyVibe Workbench Status",
      description:
        "Check connection status, data root path, Git status, brick/note/vault counts, server version, and progressive disclosure mode.",
      inputSchema: {}
    },
    async () => {
      try {
        ensureRepoInitialized(root);
        ensureNotesInitialized(root);
        const brickStatus = getStatus(root);
        const noteStatus = getNotesStats(root);
        const totalAssets = brickStatus.totalBricks + noteStatus.totalNotes;
        return okJson({
          ...brickStatus,
          ...noteStatus,
          totalVaultFiles: countVaultFiles(root),
          progressiveMode: totalAssets <= 30 ? "inline-catalog" : "recall-on-demand"
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "list_bricks",
    {
      title: "List Reusable Bricks",
      description:
        "Search or list reusable code bricks in the local library (lightweight metadata only). Supports multilingual multi-keyword matching across title, aliases, tags, stack, and summary.",
      inputSchema: {
        query: z.string().optional().describe("Space- or comma-separated search keywords"),
        category: z.string().optional().describe("Filter by category directory or localized categoryLabel")
      }
    },
    async ({ query, category }) => {
      try {
        ensureRepoInitialized(root);
        const bricks = listBricks(root, { query, category });
        return okJson({ root, count: bricks.length, bricks });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "get_brick",
    {
      title: "Get Brick Details and Files",
      description:
        "Fetch a brick's metadata, BRICK.md manual, and filePaths by default (includeFiles=false for Layer 2 progressive disclosure). Pass includeFiles=true only after confirming fit to load full source files. Accepts ASCII ID (<category>/<name>) or localized title/alias.",
      inputSchema: {
        id: z.string().describe("ASCII brick ID or localized title/alias"),
        includeFiles: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include full source file contents (default false: returns metadata, BRICK.md, and filePaths)")
      }
    },
    async ({ id, includeFiles }) => {
      try {
        if (includeFiles) {
          return okJson(getBrick(root, id, { includeFiles: true }));
        }
        const full = getBrick(root, id, { includeFiles: true });
        return okJson({
          meta: full.meta,
          brickMd: full.brickMd,
          filePaths: (full.files ?? []).map((f) => f.path)
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "publish_brick",
    {
      title: "Publish or Update Brick",
      description:
        "Save or update a decoupled reusable code brick. Returns soft security/coupling warnings instead of hard-blocking local saves; set allowSensitive=false to require pre-save confirmation when secrets are detected.",
      inputSchema: {
        id: z.string().describe("Pure lowercase ASCII '<category>/<name>'"),
        title: z.string().optional().describe("Human-readable title in the user's primary language"),
        aliases: z.array(z.string()).optional().describe("Alternative search aliases"),
        categoryLabel: z.string().optional().describe("Human-readable category label"),
        summary: z.string().describe("Concise one-sentence summary"),
        // stack / tags 保持 undefined 时由 core 沿用旧元数据，避免局部更新误清空原有数组
        stack: z.array(z.string()).optional().describe("Tech stack tags"),
        tags: z.array(z.string()).optional().describe("Search tags"),
        triggers: z.array(z.string()).optional().describe("Optional explicit recall triggers"),
        brickMd: z.string().describe("Concise BRICK.md manual"),
        files: z
          .array(z.object({ path: z.string(), content: z.string() }))
          .min(1)
          .describe("Self-contained source files"),
        version: z.string().optional().describe("Explicit semver; omit to auto-bump patch"),
        commitMessage: z.string().optional().describe("Optional custom Git commit message"),
        allowSensitive: z
          .boolean()
          .optional()
          .default(true)
          .describe("Save locally with soft warnings if suspected secrets appear (set false to dry-run block)")
      }
    },
    async (args) => {
      try {
        return okJson(publishBrick(root, args));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "delete_brick",
    {
      title: "Delete Brick",
      description: "Remove a brick from the repository and refresh BRICKS_CATALOG.md.",
      inputSchema: {
        id: z.string().describe("ASCII brick ID or localized title/alias")
      }
    },
    async ({ id }) => {
      try {
        return okJson(deleteBrick(root, id));
      } catch (err) {
        return errText(err);
      }
    }
  );
}
