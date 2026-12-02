import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  buildProgressiveIndex,
  checkOutboundRedLight,
  CORE_VERSION,
  deleteBrick,
  deleteNote,
  ensureNotesInitialized,
  ensureRepoInitialized,
  getBrick,
  getCompanionNote,
  getNote,
  getNotesStats,
  getStatus,
  listBricks,
  listNotes,
  listVaultFiles,
  publishBrick,
  readFileChunk,
  recallContext,
  saveCompanionNote,
  saveNote,
  searchVault
} from "@myvibe/core";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MYVIBE_HOME = path.resolve(
  process.env.MYVIBE_HOME || process.env.BRICKS_ROOT || path.resolve(__dirname, "../../../myvibe-data")
);

function okJson(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

function errText(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: `Error: ${message}`
      }
    ]
  };
}

function buildServerInstructions(root: string): string {
  const staticRules = [
    "MyVibe dual-core local workbench: (1) cross-project source-code bricks & 4-tier knowledge base (`prefs`/`pitfalls`/`patterns`/`refs`) and (2) read-only document vault search.",
    "Layer 1 (Catalog Scan): Inspect `[Local Catalog]` below first; if summarized (> 30 assets), call `recall_context(intent, cwd)`. Skip immediately when unrelated. For local documents, call `search_vault(query)` only when the user asks about personal files.",
    "Layer 2 (On-Demand Spec / Note / Chunk): When relevant, call `get_brick(id, includeFiles: false)` to read `BRICK.md`, `get_note(id)` for knowledge notes, or `search_vault` / `get_companion_note` for vault documents.",
    "Layer 3 (Source Copy / Chunk Read): Call `get_brick(id, includeFiles: true)` only after confirming fit; keep reusable code decoupled. Use `read_file_chunk(id, chunkIndex)` for read-only page/section slices of heavy docs (`.docx`/`.pdf`/`.html`).",
    "Naming & Storage: Brick/Note disk IDs MUST be pure lowercase ASCII `<category>/<name>` or `<topic>/<slug>` matching [a-z0-9-], while human-facing metadata and Markdown bodies use the user's primary language. When updating an existing note, check `list_notes` and pass `append: true`. Before outward sharing or Git push, call `check_outbound_security`."
  ].join("\n");

  const catalogBlock = buildProgressiveIndex(root);
  return `${staticRules}\n\n${catalogBlock}`;
}

const server = new McpServer(
  {
    name: "myvibe-mcp",
    version: CORE_VERSION
  },
  {
    instructions: buildServerInstructions(MYVIBE_HOME)
  }
);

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
      ensureRepoInitialized(MYVIBE_HOME);
      ensureNotesInitialized(MYVIBE_HOME);
      const brickStatus = getStatus(MYVIBE_HOME);
      const noteStatus = getNotesStats(MYVIBE_HOME);
      const vaultStats = listVaultFiles(MYVIBE_HOME);
      const totalAssets = brickStatus.totalBricks + noteStatus.totalNotes;
      return okJson({
        ...brickStatus,
        ...noteStatus,
        totalVaultFiles: vaultStats.allTotal,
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
      ensureRepoInitialized(MYVIBE_HOME);
      const bricks = listBricks(MYVIBE_HOME, { query, category });
      return okJson({ root: MYVIBE_HOME, count: bricks.length, bricks });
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
      "Fetch a brick's metadata, BRICK.md manual, and optional source files. Accepts ASCII ID (<category>/<name>) or localized title/alias.",
    inputSchema: {
      id: z.string().describe("ASCII brick ID or localized title/alias"),
      includeFiles: z
        .boolean()
        .optional()
        .default(true)
        .describe("Include source files (set false first to inspect BRICK.md cheaply)")
    }
  },
  async ({ id, includeFiles }) => {
    try {
      return okJson(getBrick(MYVIBE_HOME, id, { includeFiles }));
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
      aliases: z.array(z.string()).optional().default([]).describe("Alternative search aliases"),
      categoryLabel: z.string().optional().describe("Human-readable category label"),
      summary: z.string().describe("Concise one-sentence summary"),
      stack: z.array(z.string()).optional().default([]).describe("Tech stack tags"),
      tags: z.array(z.string()).optional().default([]).describe("Search tags"),
      triggers: z.array(z.string()).optional().default([]).describe("Optional explicit recall triggers"),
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
      return okJson(publishBrick(MYVIBE_HOME, args));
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
      return okJson(deleteBrick(MYVIBE_HOME, id));
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "list_notes",
  {
    title: "List Knowledge Base Notes",
    description:
      "Search or list knowledge notes across prefs, pitfalls, patterns, and refs (metadata only).",
    inputSchema: {
      query: z.string().optional().describe("Search keywords or error symptoms"),
      topic: z.string().optional().describe("Filter by topic ('prefs', 'pitfalls', 'patterns', 'refs') or label")
    }
  },
  async ({ query, topic }) => {
    try {
      ensureNotesInitialized(MYVIBE_HOME);
      const notes = listNotes(MYVIBE_HOME, { query, topic });
      return okJson({ root: MYVIBE_HOME, count: notes.length, notes });
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "get_note",
  {
    title: "Get Knowledge Note",
    description: "Read a knowledge note's metadata and full Markdown body by ASCII ID or localized title/alias.",
    inputSchema: {
      id: z.string().describe("ASCII note ID ('<topic>/<slug>') or localized title/alias/symptom")
    }
  },
  async ({ id }) => {
    try {
      return okJson(getNote(MYVIBE_HOME, id));
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "save_note",
  {
    title: "Save or Append Knowledge Note",
    description:
      "Create, update, or append (append=true) a note under prefs, pitfalls, patterns, or refs. Returns soft security warnings instead of hard-blocking local saves.",
    inputSchema: {
      id: z.string().describe("Pure lowercase ASCII '<topic>/<slug>' (prefs/pitfalls/patterns/refs)"),
      title: z.string().optional().describe("Human-readable title"),
      aliases: z.array(z.string()).optional().default([]).describe("Alternative search aliases"),
      topicLabel: z.string().optional().describe("Localized topic label"),
      summary: z.string().optional().describe("One-sentence summary (required for new notes)"),
      stack: z.array(z.string()).optional().default([]).describe("Relevant tech stack"),
      tags: z.array(z.string()).optional().default([]).describe("Search tags"),
      symptoms: z.array(z.string()).optional().default([]).describe("Observable error or defect symptoms"),
      triggers: z.array(z.string()).optional().default([]).describe("Optional explicit recall triggers"),
      relatedBricks: z.array(z.string()).optional().default([]).describe("Related brick IDs"),
      content: z.string().describe("Markdown body formatted for its category"),
      append: z.boolean().optional().default(false).describe("Append cleanly onto an existing note"),
      commitMessage: z.string().optional().describe("Optional Git commit message"),
      allowSensitive: z
        .boolean()
        .optional()
        .default(true)
        .describe("Save locally with soft warnings if suspected secrets appear")
    }
  },
  async (args) => {
    try {
      return okJson(saveNote(MYVIBE_HOME, args));
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "delete_note",
  {
    title: "Delete Knowledge Note",
    description: "Delete a knowledge note and refresh NOTES_CATALOG.md.",
    inputSchema: {
      id: z.string().describe("ASCII note ID or localized title/alias")
    }
  },
  async ({ id }) => {
    try {
      return okJson(deleteNote(MYVIBE_HOME, id));
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "recall_context",
  {
    title: "Precision Recall Across Bricks & Notes",
    description:
      "Precision lookup across bricks and knowledge notes with workspace tech-stack tie-breaking. Returns compact IDs and one-line summaries.",
    inputSchema: {
      intent: z.string().describe("User goal, feature description, or error symptom"),
      cwd: z.string().optional().describe("Optional workspace path for tech-stack detection"),
      stack: z.array(z.string()).optional().default([]).describe("Explicit tech stack hints"),
      maxBricks: z.number().int().min(0).max(10).optional().default(3),
      maxNotes: z.number().int().min(0).max(10).optional().default(3)
    }
  },
  async ({ intent, cwd, stack, maxBricks, maxNotes }) => {
    try {
      ensureRepoInitialized(MYVIBE_HOME);
      ensureNotesInitialized(MYVIBE_HOME);
      const res = recallContext(MYVIBE_HOME, { query: intent, cwd, stack, maxBricks, maxNotes });
      if (!res.compactText) {
        return { content: [{ type: "text" as const, text: "No relevant bricks or notes found." }] };
      }
      const stackHeader =
        res.detectedStack.length > 0 ? `Detected stack: ${res.detectedStack.join(", ")}\n` : "";
      return { content: [{ type: "text" as const, text: `${stackHeader}${res.compactText}` }] };
    } catch (err) {
      return errText(err);
    }
  }
);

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
      const hits = searchVault(MYVIBE_HOME, args);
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
      return okJson(listVaultFiles(MYVIBE_HOME, args));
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
      return okJson(readFileChunk(MYVIBE_HOME, id, chunkIndex));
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
      return okJson(getCompanionNote(MYVIBE_HOME, id));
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
      return okJson(saveCompanionNote(MYVIBE_HOME, id, markdown, tags));
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "check_outbound_security",
  {
    title: "Check Outbound Red-Light Security",
    description:
      "Run the Outbound Red-Light audit before exporting share bundles or pushing to external Git repositories.",
    inputSchema: {
      includeVaultCompanionNotes: z
        .boolean()
        .optional()
        .default(false)
        .describe("Also scan vault companion notes if they will be included in an outward share")
    }
  },
  async ({ includeVaultCompanionNotes }) => {
    try {
      return okJson(checkOutboundRedLight(MYVIBE_HOME, { includeVaultCompanionNotes }));
    } catch (err) {
      return errText(err);
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[myvibe-mcp] v${CORE_VERSION} running on stdio (MYVIBE_HOME=${MYVIBE_HOME})`);
}

main().catch((err) => {
  console.error("[myvibe-mcp] fatal:", err);
  process.exit(1);
});
