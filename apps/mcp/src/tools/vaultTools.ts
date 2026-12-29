/**
 * 模块二文档工作台与多格式文档生成 MCP 工具注册：
 * 覆盖 SQLite FTS5 全文检索、文件列表、按片段只读切片、伴生便签读写、目录递归映射入库及多格式文件快速生成。
 * 注意：供模型读取的所有运行时字段（title / description / describe）严格保持纯英文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  generateFormattedFile,
  getCompanionNote,
  ingestVaultFile,
  ingestVaultMixedPaths,
  listVaultFiles,
  readFileChunk,
  saveCompanionNote,
  searchVault
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

const FORMAT_ENUM = z.enum([
  "pdf",
  "docx",
  "doc",
  "xlsx",
  "xls",
  "csv",
  "md",
  "txt",
  "html",
  "xml",
  "json",
  "zip",
  "rar"
]);

const CATEGORY_ENUM = z.enum([
  "pdf",
  "word",
  "excel",
  "presentation",
  "markdown",
  "text",
  "html",
  "xml",
  "code",
  "archive",
  "image",
  "other"
]);

export function registerVaultTools(server: McpServer, root: string): void {
  server.registerTool(
    "search_vault",
    {
      title: "Full-Text Search Local Document Vault",
      description:
        "Search managed and linked local documents (.pptx, .ppt, .odp, .docx, .doc, .odt, .xlsx, .xls, .ods, .csv, .tsv, .pdf, .epub, .eml, .html, .xml, .md, .txt, .zip, .rar, code) and companion notes via SQLite FTS5 BM25.",
      inputSchema: {
        query: z.string().describe("Search keywords in any language"),
        subKind: z.enum(["light_text", "heavy_doc"]).optional().describe("Filter light text vs heavy docs"),
        category: CATEGORY_ENUM.optional().describe("Optional file category filter"),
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
        "List managed and linked local files with format category, source mode, open mode, index status, tags, and chunk counts.",
      inputSchema: {
        subKind: z.enum(["light_text", "heavy_doc"]).optional(),
        category: CATEGORY_ENUM.optional().describe("Optional file category filter"),
        sourceMode: z.enum(["managed", "linked"]).optional(),
        tag: z.string().optional(),
        folder: z
          .string()
          .optional()
          .describe(
            "Optional folder filter: managed folder prefix (e.g. '速记' or '学习笔记') or linked directory path/segment"
          ),
        status: z
          .enum(["ready", "pending", "unsupported_binary", "scanned_no_text", "missing_source", "error"])
          .optional()
      }
    },
    async ({ folder, ...filters }) => {
      try {
        const res = listVaultFiles(root, filters);
        const cleanFolder = String(folder || "")
          .replace(/\\/g, "/")
          .replace(/^\/+|\/+$/g, "")
          .toLowerCase();
        if (!cleanFolder) return okJson({ ...res, total: res.items.length });
        const prefix = `${cleanFolder}/`;
        const normalizeLinkedDir = (raw: string) => {
          const norm = String(raw || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
          const lastSlash = norm.lastIndexOf("/");
          return lastSlash > 0 ? norm.slice(0, lastSlash) : "";
        };
        const matchesFolder = (item: (typeof res.items)[number]): boolean => {
          if (item.sourceMode === "managed") {
            return String(item.title || "")
              .replace(/\\/g, "/")
              .toLowerCase()
              .startsWith(prefix);
          }
          const dirCandidates = [
            normalizeLinkedDir(item.resolvedPath || ""),
            normalizeLinkedDir(item.filePath || "")
          ].filter(Boolean);
          return dirCandidates.some(
            (dir) =>
              dir === cleanFolder ||
              dir.startsWith(prefix) ||
              dir.includes(`/${cleanFolder}/`) ||
              dir.endsWith(`/${cleanFolder}`)
          );
        };
        const items = res.items.filter(matchesFolder);
        return okJson({ allTotal: res.allTotal, total: items.length, items });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "ingest_vault_path",
    {
      title: "Ingest Files or Folders into Document Vault",
      description:
        "Import one or more local file paths or folder paths into the Document Vault. Folders are recursively scanned and mapped automatically.",
      inputSchema: {
        paths: z.array(z.string()).min(1).describe("Absolute file or directory paths to import"),
        sourceMode: z
          .enum(["linked", "managed"])
          .optional()
          .default("linked")
          .describe("Use 'linked' to reference in-place or 'managed' to copy into local blobs"),
        tags: z.array(z.string()).optional().describe("Optional tags applied to imported files"),
        recursive: z.boolean().optional().default(true).describe("Recursively scan subdirectories")
      }
    },
    async ({ paths, sourceMode, tags, recursive }) => {
      try {
        const result = await ingestVaultMixedPaths(root, {
          paths,
          sourceMode,
          tags,
          recursive
        });
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "generate_file",
    {
      title: "Generate Multi-Format Document, Spreadsheet, or Archive",
      description:
        "Quickly create a real formatted file (.pdf, .docx, .doc, .xlsx, .xls, .csv, .md, .txt, .html, .xml, .json, .zip, .rar) at outputPath from Markdown content, structured sections, spreadsheet sheets, or archive entries.",
      inputSchema: {
        outputPath: z
          .string()
          .describe("Destination file path (format is inferred from extension unless format is specified)"),
        format: FORMAT_ENUM.optional().describe("Explicit target format override"),
        title: z.string().optional().describe("Document title (defaults to filename stem)"),
        subtitle: z.string().optional().describe("Optional document subtitle"),
        content: z
          .string()
          .optional()
          .describe(
            "Markdown or plain text body; headings (#/##), bullet lists (-), code fences, and Markdown tables (| a | b |) are rendered natively into PDF, Word, Excel, HTML, and XML"
          ),
        sections: z
          .array(
            z.object({
              heading: z.string().optional(),
              body: z.string().optional(),
              bullets: z.array(z.string()).optional(),
              code: z.string().optional(),
              table: z
                .object({
                  headers: z.array(z.string()),
                  rows: z.array(z.array(z.union([z.string(), z.number()])))
                })
                .optional()
            })
          )
          .optional()
          .describe("Optional structured document sections"),
        sheets: z
          .array(
            z.object({
              name: z.string(),
              headers: z.array(z.string()).optional(),
              rows: z.array(z.array(z.union([z.string(), z.number()])))
            })
          )
          .optional()
          .describe("Optional worksheet definitions when generating .xlsx, .xls, or .csv"),
        entries: z
          .array(
            z.object({
              path: z.string(),
              content: z.string().optional(),
              sourcePath: z.string().optional()
            })
          )
          .optional()
          .describe("Optional archive file entries when generating .zip or .rar"),
        overwrite: z.boolean().optional().default(true).describe("Overwrite existing file at outputPath"),
        ingestToVault: z
          .boolean()
          .optional()
          .default(false)
          .describe("Optionally register the generated file into the MyVibe Document Vault immediately"),
        sourceMode: z
          .enum(["linked", "managed"])
          .optional()
          .default("linked")
          .describe("Vault source mode when ingestToVault is true"),
        tags: z.array(z.string()).optional().describe("Optional Vault tags when ingestToVault is true")
      }
    },
    async ({ ingestToVault, sourceMode, tags, ...genArgs }) => {
      try {
        const created = await generateFormattedFile(genArgs);
        let vaultAsset = null;
        if (ingestToVault) {
          vaultAsset = await ingestVaultFile(root, {
            sourcePath: created.outputPath,
            sourceMode,
            title: genArgs.title,
            tags
          });
        }
        return okJson({ ...created, vaultAsset });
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
        "Read a specific extracted text slice (by chunkIndex, 0-based) for any vault document, including slide-level .pptx/.ppt/.odp, page-level .pdf, chapter-level .epub, sheet-level .xlsx/.xls/.ods, or section-level .docx/.doc/.odt/.html/.eml text.",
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
