/**
 * 模块二文档工作台 MCP 工具注册：SQLite FTS5 检索、文件列表、按片段只读切片、伴生便签读写。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  getCompanionNote,
  listVaultFiles,
  readFileChunk,
  saveCompanionNote,
  searchVault
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerVaultTools(server: McpServer, root: string): void {
  server.registerTool(
    "search_vault",
    {
      title: "Full-Text Search Local Document Vault",
      description:
        "Search managed and linked local documents (.docx, .pdf, .html, .md, .txt, code) and companion notes via SQLite FTS5 BM25. Returns highlighted snippets and chunk counts; read-only on heavy documents.",
      inputSchema: {
        query: z.string().describe("Search keywords in any language"),
        subKind: z.enum(["light_text", "heavy_doc"]).optional().describe("Filter light text vs heavy docs"),
        tag: z.string().optional().describe("Optional tag filter"),
        limit: z.number().int().min(1).max(50).optional().default(15)
      }
    },
    async (args) => {
      try {
        const hits = searchVault(root, args);
        return okJson({ count: hits.length, hits });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "list_vault_files",
    {
      title: "List Document Vault Files",
      description:
        "List managed and linked local files with source mode, open mode, index status, tags, and chunk counts.",
      inputSchema: {
        subKind: z.enum(["light_text", "heavy_doc"]).optional(),
        sourceMode: z.enum(["managed", "linked"]).optional(),
        tag: z.string().optional(),
        status: z
          .enum(["ready", "pending", "unsupported_binary", "scanned_no_text", "missing_source", "error"])
          .optional()
      }
    },
    async (args) => {
      try {
        return okJson(listVaultFiles(root, args));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "read_file_chunk",
    {
      title: "Read Document Text Chunk (Read-Only)",
      description:
        "Read a specific extracted text slice (by chunkIndex, 0-based) for any vault document, including page-level .pdf or section-level .docx/.html text.",
      inputSchema: {
        id: z.string().describe("Vault document ID (e.g. 'doc_...')"),
        chunkIndex: z.number().int().min(0).optional().default(0).describe("Zero-based chunk index")
      }
    },
    async ({ id, chunkIndex }) => {
      try {
        return okJson(readFileChunk(root, id, chunkIndex));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "get_companion_note",
    {
      title: "Get Document Companion Note",
      description: "Read the independent Markdown companion note attached to a vault document.",
      inputSchema: {
        id: z.string().describe("Vault document ID")
      }
    },
    async ({ id }) => {
      try {
        return okJson(getCompanionNote(root, id));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "save_companion_note",
    {
      title: "Save Document Companion Note",
      description:
        "Save or update the Markdown companion note and optional tags for a vault document without modifying external linked folders.",
      inputSchema: {
        id: z.string().describe("Vault document ID"),
        markdown: z.string().describe("Companion note Markdown content"),
        tags: z.array(z.string()).optional().describe("Optional replacement tag list")
      }
    },
    async ({ id, markdown, tags }) => {
      try {
        return okJson(saveCompanionNote(root, id, markdown, tags));
      } catch (err) {
        return errText(err);
      }
    }
  );
}
