/**
 * 模块二文件库完整 CRUD、文件夹管理、导入导出与「速记/」临时笔记转化 MCP 工具注册：
 * - 供外部智能体按三层渐进式披露完成随手记清单扫描、按需读正文、结构化改写/落盘及归档至「速记/已整理」
 * - 所有供宿主模型读取的运行时字段（title / description / describe / 报错文本）严格保持英文，源码注释保持中文
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import path from "node:path";
import {
  archiveQuickNote,
  copyVaultFileToFolder,
  createQuickNote,
  createVaultCustomFolder,
  createVaultTextFile,
  deleteVaultCustomFolder,
  deleteVaultFile,
  exportVaultFile,
  exportVaultFolder,
  getVaultFileDetail,
  listQuickNotes,
  listVaultCustomFolders,
  listVaultFiles,
  refreshVaultHealth,
  renameVaultCustomFolder,
  saveCompanionNote,
  updateVaultTextFile
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

function collectManagedVirtualFolders(root: string): string[] {
  const dirs = new Set<string>();
  for (const folder of listVaultCustomFolders(root)) {
    if (folder.sourceMode !== "managed") continue;
    const clean = String(folder.dirPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (clean) dirs.add(clean);
  }
  for (const item of listVaultFiles(root, { sourceMode: "managed" }).items) {
    const clean = String(item.title || "").replace(/\\/g, "/");
    const parts = clean.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join("/"));
    }
  }
  return [...dirs].sort((a, b) => a.localeCompare(b));
}

function buildFolderDeleteKey(sourceMode: "managed" | "linked", dirPath: string): string {
  const clean =
    sourceMode === "managed"
      ? String(dirPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
      : path.resolve(String(dirPath || "")).replace(/\\/g, "/").replace(/\/+$/, "");
  return `${sourceMode}:${clean.toLowerCase()}`;
}

/** 注册 10 个文件库全量 CRUD、目录管理、单文件/目录导出、运维巡检及随手记工作流工具 */
export function registerVaultCrudTools(server: McpServer, root: string): void {
  server.registerTool(
    "list_quick_notes",
    {
      title: "List Scratchpad Quick Notes",
      description:
        "List temporary scratchpad notes stored under the managed '速记/' folder, with pending and archived counts. Defaults to unorganized pending notes only.",
      inputSchema: {
        includeArchived: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include already organized notes under '速记/已整理/'"),
        limit: z.number().int().min(1).max(200).optional().default(50).describe("Maximum items to return")
      }
    },
    async ({ includeArchived, limit }) => {
      try {
        return okJson(listQuickNotes(root, { includeArchived, limit }));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "create_quick_note",
    {
      title: "Create Scratchpad Quick Note",
      description:
        "Capture a temporary note or rough thought directly into the managed '速记/' folder as a Markdown file.",
      inputSchema: {
        content: z.string().min(1).describe("Raw scratchpad text or Markdown content"),
        title: z.string().optional().describe("Optional short filename hint without path separators"),
        tags: z.array(z.string()).optional().describe("Optional tags to attach")
      }
    },
    async ({ content, title, tags }) => {
      try {
        return okJson(await createQuickNote(root, { content, title, tags }));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "archive_quick_note",
    {
      title: "Archive Quick Note as Organized",
      description:
        "Move a processed quick note from '速记/' into '速记/已整理/' (non-destructive archival) and attach the '已整理' tag plus an optional conversion summary in its companion note.",
      inputSchema: {
        id: z.string().describe("Quick note Vault document ID (e.g. 'doc_...')"),
        noteSummary: z
          .string()
          .optional()
          .describe("Optional short trace note (e.g. target note ID or vault file created from this scratchpad)")
      }
    },
    async ({ id, noteSummary }) => {
      try {
        return okJson(await archiveQuickNote(root, id, { noteSummary }));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "get_vault_file",
    {
      title: "Inspect Vault File Metadata & Inline Text",
      description:
        "Fetch structured metadata, tags, companion note Markdown, chunk outline, and (for light text/Markdown/code files) bounded inline content without heavy HTML preview payloads.",
      inputSchema: {
        id: z.string().describe("Vault document ID (e.g. 'doc_...')"),
        includeContent: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include inline text body for light_text files"),
        maxChars: z
          .number()
          .int()
          .min(200)
          .max(80000)
          .optional()
          .default(24000)
          .describe("Maximum character slice of inlineContent to return"),
        charOffset: z
          .number()
          .int()
          .min(0)
          .optional()
          .default(0)
          .describe("Starting character offset inside inlineContent for paging long text files")
      }
    },
    async ({ id, includeContent, maxChars, charOffset }) => {
      try {
        const detail = await getVaultFileDetail(root, id, { includePreview: false });
        const a = detail.asset;
        const leanAsset = {
          id: a.id,
          title: a.title,
          summary: a.summary,
          category: a.category,
          formatLabel: a.formatLabel,
          subKind: a.subKind,
          sourceMode: a.sourceMode,
          openMode: a.openMode,
          ext: a.ext,
          filePath: a.filePath,
          resolvedPath: a.resolvedPath,
          companionNotePath: a.companionNotePath,
          tags: a.tags,
          fileSize: a.fileSize,
          chunkCount: a.chunkCount,
          pinned: Boolean(a.pinned),
          createdAt: a.createdAt,
          updatedAt: a.updatedAt
        };

        const isInline = a.openMode === "inline_edit";
        let content: string | null = null;
        let totalChars = 0;
        let truncated = false;
        let readHint: string | undefined;

        let nextOffset: number | null = null;
        if (!isInline) {
          readHint = "Heavy document is read-only; call read_file_chunk(id, chunkIndex) to inspect slices.";
        } else if (includeContent && detail.inlineContent !== undefined) {
          totalChars = detail.inlineContent.length;
          const safeOffset = Math.min(Math.max(0, charOffset), totalChars);
          const endOffset = Math.min(totalChars, safeOffset + maxChars);
          content = detail.inlineContent.slice(safeOffset, endOffset);
          truncated = endOffset < totalChars;
          if (truncated) nextOffset = endOffset;
        }

        return okJson({
          asset: leanAsset,
          companionMarkdown: detail.companionMarkdown,
          chunks: detail.chunks,
          ...(isInline && includeContent ? { content, totalChars, truncated, charOffset, nextOffset } : {}),
          ...(readHint ? { readHint } : {})
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "create_vault_file",
    {
      title: "Create Managed Text or Markdown File in Vault",
      description:
        "Create a managed plain-text, Markdown, JSON, YAML, or code file directly inside the MyVibe local Vault (optionally under a nested folder such as '学习笔记/前端') with optional tags.",
      inputSchema: {
        name: z.string().min(1).describe("File name (defaults to .txt if no extension; include .md for Markdown)"),
        content: z.string().describe("Full UTF-8 file content"),
        folder: z
          .string()
          .optional()
          .default("")
          .describe("Optional managed virtual subfolder (e.g. '学习笔记' or '速记/已整理')"),
        tags: z.array(z.string()).optional().describe("Optional tags to attach")
      }
    },
    async ({ name, content, folder, tags }) => {
      try {
        const created = await createVaultTextFile(root, {
          sourceMode: "managed",
          dirPath: folder,
          name,
          content
        });
        const cleanTags = Array.isArray(tags)
          ? [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))]
          : [];
        const finalAsset =
          cleanTags.length > 0 ? saveCompanionNote(root, created.id, "", cleanTags) : created;
        return okJson(finalAsset);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "update_vault_file",
    {
      title: "Update Vault File Content, Name, Folder, Tags, or Pin",
      description:
        "Update a light-text/Markdown Vault file's content (replace or append), rename it in-place, move it to another managed folder, update tags, or toggle pinning. Refuses binary body overwrites.",
      inputSchema: {
        id: z.string().describe("Vault document ID"),
        content: z.string().optional().describe("New text body (for inline_edit files only)"),
        mode: z
          .enum(["replace", "append"])
          .optional()
          .default("replace")
          .describe("How content is applied when content is provided"),
        newName: z.string().optional().describe("Optional new leaf filename (without path separators)"),
        targetFolder: z
          .string()
          .optional()
          .describe("Optional destination managed folder (pass empty string '' for managed root)"),
        tags: z.array(z.string()).optional().describe("Optional replacement tag list (preserves companion note)"),
        pinned: z.boolean().optional().describe("Optional pin state toggle")
      }
    },
    async (args) => {
      try {
        return okJson(await updateVaultTextFile(root, args));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "delete_vault_file",
    {
      title: "Delete Vault File",
      description:
        "Remove a file entry from the MyVibe Document Vault index, deleting its companion note and (for managed files by default) its local blob file.",
      inputSchema: {
        id: z.string().describe("Vault document ID"),
        deleteManagedBlob: z
          .boolean()
          .optional()
          .default(true)
          .describe("Also delete the managed physical file under blobs/ when sourceMode is managed")
      }
    },
    async ({ id, deleteManagedBlob }) => {
      try {
        return okJson(deleteVaultFile(root, id, { deleteManagedBlob }));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "manage_vault_folder",
    {
      title: "List, Create, Rename, or Delete Vault Folders",
      description:
        "Manage folders in the Document Vault: list registered and virtual folders, create a new subfolder, rename a folder (migrating nested files), or delete an empty custom folder.",
      inputSchema: {
        action: z.enum(["list", "create", "rename", "delete"]).describe("Folder operation to execute"),
        sourceMode: z.enum(["managed", "linked"]).optional().default("managed"),
        dirPath: z.string().optional().describe("Target folder path (required for rename, or delete without key)"),
        parentDirPath: z.string().optional().describe("Optional parent folder path when creating a subfolder"),
        name: z.string().optional().describe("New folder name when action='create'"),
        newName: z.string().optional().describe("New folder name when action='rename'"),
        key: z.string().optional().describe("Custom folder key (e.g. 'managed:my-folder') when action='delete'")
      }
    },
    async ({ action, sourceMode, dirPath, parentDirPath, name, newName, key }) => {
      try {
        if (action === "list") {
          return okJson({
            registeredFolders: listVaultCustomFolders(root),
            managedFolders: collectManagedVirtualFolders(root)
          });
        }
        if (action === "create") {
          if (!name || !name.trim()) throw new Error("Parameter 'name' is required for action='create'.");
          return okJson(createVaultCustomFolder(root, { sourceMode, parentDirPath, name }));
        }
        if (action === "rename") {
          if (!dirPath || !dirPath.trim() || !newName || !newName.trim()) {
            throw new Error("Parameters 'dirPath' and 'newName' are required for action='rename'.");
          }
          return okJson(await renameVaultCustomFolder(root, { sourceMode, dirPath, newName }));
        }
        const targetKey = key?.trim() || (dirPath ? buildFolderDeleteKey(sourceMode, dirPath) : "");
        if (!targetKey) {
          throw new Error("Provide 'key' or 'dirPath' for action='delete'.");
        }
        return okJson(deleteVaultCustomFolder(root, targetKey));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "export_vault_file",
    {
      title: "Export Vault File or Folder to Local Disk",
      description:
        "Export either a single Vault document (by id + outputPath) or an entire Vault folder tree (by outputDir + optional folder) to a local disk path with overwrite protection.",
      inputSchema: {
        id: z.string().optional().describe("Vault document ID for single-file export"),
        outputPath: z
          .string()
          .optional()
          .describe("Destination file or directory path for single-file export"),
        folder: z
          .string()
          .optional()
          .describe("Managed virtual folder (or linked folder path) to export when exporting a folder"),
        sourceMode: z
          .enum(["managed", "linked"])
          .optional()
          .default("managed")
          .describe("Source mode for folder export"),
        outputDir: z.string().optional().describe("Destination directory path for folder export"),
        overwrite: z
          .boolean()
          .optional()
          .default(false)
          .describe("Allow overwriting existing destination files")
      }
    },
    async ({ id, outputPath, folder, sourceMode, outputDir, overwrite }) => {
      try {
        if (id && id.trim()) {
          if (!outputPath || !outputPath.trim()) {
            throw new Error("Parameter 'outputPath' is required when exporting a single file by 'id'.");
          }
          return okJson(await exportVaultFile(root, { id: id.trim(), outputPath, overwrite }));
        }
        if (outputDir && outputDir.trim()) {
          return okJson(
            await exportVaultFolder(root, {
              sourceMode,
              dirPath: folder ?? "",
              outputDir,
              overwrite
            })
          );
        }
        throw new Error(
          "Specify either (id + outputPath) for single-file export or (outputDir + optional folder) for folder export."
        );
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "vault_maintain",
    {
      title: "Copy Vault File or Refresh Vault Health",
      description:
        "Maintain the Document Vault: physically clone an existing file to a target folder (action='copy_file') or scan all indexed files for missing sources, modified reindexing, and watched-folder sync (action='refresh_health').",
      inputSchema: {
        action: z.enum(["copy_file", "refresh_health"]).describe("Maintenance operation to execute"),
        id: z.string().optional().describe("Source Vault document ID (required for action='copy_file')"),
        targetSourceMode: z
          .enum(["managed", "linked"])
          .optional()
          .default("managed")
          .describe("Destination source mode for action='copy_file' (default 'managed')"),
        targetDirPath: z
          .string()
          .optional()
          .describe("Destination managed subfolder or linked directory path for action='copy_file'")
      }
    },
    async ({ action, id, targetSourceMode, targetDirPath }) => {
      try {
        if (action === "copy_file") {
          if (!id?.trim()) throw new Error("Parameter 'id' is required for action='copy_file'.");
          const asset = await copyVaultFileToFolder(root, {
            id: id.trim(),
            target: {
              sourceMode: targetSourceMode,
              ...(targetDirPath !== undefined ? { dirPath: targetDirPath } : {})
            }
          });
          return okJson({ action, asset });
        }
        const report = await refreshVaultHealth(root);
        return okJson({ action, ...report });
      } catch (err) {
        return errText(err);
      }
    }
  );
}
