import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  deleteNote,
  ensureNotesInitialized,
  getNote,
  getNotesStats,
  listNotes,
  saveNote
} from "./notes.mjs";
import { buildProgressiveIndex, recallContext } from "./recall.mjs";
import {
  deleteBrick,
  ensureRepoInitialized,
  getBrick,
  getStatus,
  listBricks,
  publishBrick
} from "./store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRICKS_ROOT = path.resolve(
  process.env.BRICKS_ROOT || path.resolve(__dirname, "../../repo")
);

function okJson(data) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

function errText(err) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Error: ${message}`
      }
    ]
  };
}

function buildServerInstructions(root) {
  const staticRules = [
    "Cross-project reusable source-code bricks and structured knowledge base (prefs/pitfalls/patterns/refs) using 3-layer progressive disclosure.",
    "Layer 1 (Catalog Scan): Inspect the local catalog index below first; if the catalog is summarized (> 30 assets) or you need deeper matching, call recall_context(intent, cwd). Skip immediately for unrelated tasks.",
    "Layer 2 (On-Demand Spec/Note): Only when semantically relevant, call get_brick(id, includeFiles: false) to inspect BRICK.md before copying files, or call get_note(id) to follow preferences (`prefs/`), avoid pitfalls (`pitfalls/`), reuse patterns (`patterns/`), or ground in verified facts (`refs/`).",
    "Layer 3 (Source Copy): Call get_brick(id, includeFiles: true) only after confirming fit; keep reusable code strictly decoupled from project-specific stores/APIs.",
    "Naming & Storage: Disk IDs (`id`) MUST be pure lowercase ASCII `<category>/<name>` or `<topic>/<slug>` matching [a-z0-9-] (canonical note topics: `prefs`, `pitfalls`, `patterns`, `refs`), while display/search fields and Markdown bodies support multilingual text (write them in the user's primary language). When updating an existing note, call list_notes first and pass `append: true`."
  ].join("\n");

  const catalogBlock = buildProgressiveIndex(root);
  return `${staticRules}\n\n${catalogBlock}`;
}

const server = new McpServer(
  {
    name: "bricks-mcp",
    version: "0.1.7"
  },
  {
    instructions: buildServerInstructions(BRICKS_ROOT)
  }
);

server.registerTool(
  "bricks_status",
  {
    title: "Bricks & Knowledge Base Status",
    description:
      "Check connection status, repository root path, Git status, total reusable bricks, total knowledge-base notes, and progressive disclosure mode.",
    inputSchema: {}
  },
  async () => {
    try {
      ensureRepoInitialized(BRICKS_ROOT);
      ensureNotesInitialized(BRICKS_ROOT);
      const brickStatus = getStatus(BRICKS_ROOT);
      const noteStatus = getNotesStats(BRICKS_ROOT);
      const totalAssets = brickStatus.totalBricks + noteStatus.totalNotes;
      return okJson({
        ...brickStatus,
        ...noteStatus,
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
      "Search or list reusable code bricks in the local library (lightweight metadata only; no file contents). Supports multilingual multi-keyword matching across title, aliases, tags, stack, and summary. Call this before writing any reusable component or utility.",
    inputSchema: {
      query: z
        .string()
        .optional()
        .describe(
          "Space- or comma-separated keywords in English or the user's language (e.g. 'chat streaming', 'uploader', or localized phrases)"
        ),
      category: z
        .string()
        .optional()
        .describe(
          "Filter by ASCII category directory or localized categoryLabel (e.g. 'react-ui', 'uniapp', 'hooks')"
        )
    }
  },
  async ({ query, category }) => {
    try {
      ensureRepoInitialized(BRICKS_ROOT);
      const bricks = listBricks(BRICKS_ROOT, { query, category });
      return okJson({
        root: BRICKS_ROOT,
        count: bricks.length,
        bricks
      });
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
      "Fetch a brick's metadata, BRICK.md integration manual, and optional source files. Accepts either the ASCII ID (<category>/<name>) or a localized title/alias.",
    inputSchema: {
      id: z
        .string()
        .describe("ASCII brick ID (e.g. 'uniapp/chat-window') or localized display title/alias"),
      includeFiles: z
        .boolean()
        .optional()
        .default(true)
        .describe("Whether to include source file contents (set false first to evaluate BRICK.md cheaply)")
    }
  },
  async ({ id, includeFiles }) => {
    try {
      const brick = getBrick(BRICKS_ROOT, id, { includeFiles });
      return okJson(brick);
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
      "Publish or update a decoupled, desensitized reusable code brick (along with BRICK.md and source files) into the local library, automatically refreshing BRICKS_CATALOG.md and committing to Git. Blocks leaked secrets/keys and returns soft warnings for project-coupled imports or localhost URLs.",
    inputSchema: {
      id: z
        .string()
        .describe(
          "Pure lowercase ASCII disk ID in '<category>/<name>' format using [a-z0-9-] only (e.g. 'uniapp/chat-window')"
        ),
      title: z
        .string()
        .optional()
        .describe("Human-readable display title in the user's language for easy search"),
      aliases: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Colloquial aliases or synonyms in the user's language"),
      categoryLabel: z
        .string()
        .optional()
        .describe("Human-readable category label in the user's language"),
      summary: z.string().describe("Concise one-sentence summary shown in BRICKS_CATALOG.md"),
      stack: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Tech stack tags (e.g. ['React 19', 'Tailwind v4'])"),
      tags: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Multilingual search tags (e.g. ['chat', 'streaming', 'markdown'])"),
      brickMd: z
        .string()
        .describe(
          "Complete BRICK.md integration manual covering scope/boundaries, dependencies, adapter/props contract, minimal example, and known pitfalls"
        ),
      files: z
        .array(
          z.object({
            path: z
              .string()
              .describe("Relative path inside the brick's files directory (e.g. 'components/ChatWindow.tsx')"),
            content: z.string().describe("Full desensitized source file content")
          })
        )
        .describe("List of decoupled source files to store"),
      version: z
        .string()
        .optional()
        .describe("SemVer string (e.g. '1.0.0'); defaults to '1.0.0' for new bricks or auto-bumps patch on update"),
      commitMessage: z.string().optional().describe("Optional custom Git commit message")
    }
  },
  async (args) => {
    try {
      const result = publishBrick(BRICKS_ROOT, args);
      return okJson(result);
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "delete_brick",
  {
    title: "Delete Brick",
    description:
      "Delete a brick from the local library by ASCII ID or localized title/alias and refresh BRICKS_CATALOG.md.",
    inputSchema: {
      id: z.string().describe("ASCII brick ID (e.g. 'uniapp/chat-window') or localized title/alias")
    }
  },
  async ({ id }) => {
    try {
      const result = deleteBrick(BRICKS_ROOT, id);
      return okJson(result);
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "list_notes",
  {
    title: "List Pitfall & Experience Notes",
    description:
      "Search or list pitfall and engineering experience Markdown notes (lightweight metadata only). Matches multilingual keywords, error symptoms, stack, and topics. Call this before coding platform-sensitive features or when debugging errors.",
    inputSchema: {
      query: z
        .string()
        .optional()
        .describe("Space- or comma-separated keywords or error symptoms (e.g. 'rich-text style', 'TextDecoder', 'SSE chunk')"),
      topic: z
        .string()
        .optional()
        .describe("Filter by canonical topic ('prefs', 'pitfalls', 'patterns', 'refs') or localized topicLabel")
    }
  },
  async ({ query, topic }) => {
    try {
      ensureNotesInitialized(BRICKS_ROOT);
      const notes = listNotes(BRICKS_ROOT, { query, topic });
      return okJson({
        root: BRICKS_ROOT,
        count: notes.length,
        notes
      });
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "get_note",
  {
    title: "Get Pitfall Note Markdown",
    description:
      "Read the full Markdown body and metadata of a pitfall/experience note. Accepts either ASCII ID (<topic>/<slug>) or localized title/alias/symptom.",
    inputSchema: {
      id: z
        .string()
        .describe("ASCII note ID (e.g. 'uniapp/wx-markdown-pitfalls') or localized title/alias/symptom")
    }
  },
  async ({ id }) => {
    try {
      const note = getNote(BRICKS_ROOT, id);
      return okJson(note);
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "save_note",
  {
    title: "Save or Append Pitfall Note",
    description:
      "Create, overwrite, or append (append=true) an LLM pitfall / engineering experience Markdown note, automatically refreshing NOTES_CATALOG.md and committing to Git. Blocks leaked secrets/keys and returns soft warnings for hardcoded local URLs.",
    inputSchema: {
      id: z
        .string()
        .describe(
          "Pure lowercase ASCII disk ID in '<topic>/<slug>' format using [a-z0-9-] only. Prefer canonical topics: 'prefs/<slug>' (user taste/UX/product/writing habits), 'pitfalls/<slug>' (technical/LLM pitfalls), 'patterns/<slug>' (reusable business/doc blueprints), or 'refs/<slug>' (verified personal facts, career history, static reference materials)"
        ),
      title: z
        .string()
        .optional()
        .describe("Human-readable title in the user's language (recommended when creating; optional when append=true)"),
      aliases: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Alternative search aliases in the user's language"),
      topicLabel: z
        .string()
        .optional()
        .describe("Human-readable topic label in the user's language (auto-filled for prefs/pitfalls/patterns/refs when omitted)"),
      summary: z
        .string()
        .optional()
        .describe("Concise one-sentence summary shown in NOTES_CATALOG.md (required for new notes; optional when append=true)"),
      stack: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Relevant tech stack tags"),
      tags: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Multilingual search tags"),
      symptoms: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Exact error strings or observable symptom phrases for high-recall debugging lookup"),
      relatedBricks: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Related brick IDs (e.g. ['uniapp/chat-window'])"),
      content: z
        .string()
        .describe(
          "Markdown body formatted for its category (prefs: Core Principles/Don't/Do/Scope; pitfalls: Symptom/Common LLM Mistake/Root Cause/Verified Fix/Checklist; patterns: Scenario/Core Design/Model or State Machine/Constraints; refs: Overview & Freshness/Verified Facts & Metrics/Reusable Snippets/Boundaries)"
        ),
      append: z
        .boolean()
        .optional()
        .default(false)
        .describe("When true and the target note exists, appends content to NOTE.md and merges tags/symptoms/aliases"),
      commitMessage: z.string().optional().describe("Optional custom Git commit message")
    }
  },
  async (args) => {
    try {
      const result = saveNote(BRICKS_ROOT, args);
      return okJson(result);
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "delete_note",
  {
    title: "Delete Pitfall Note",
    description:
      "Delete a pitfall/experience note by ASCII ID or localized title/alias and refresh NOTES_CATALOG.md.",
    inputSchema: {
      id: z.string().describe("ASCII note ID (e.g. 'uniapp/wx-markdown-pitfalls') or localized title/alias")
    }
  },
  async ({ id }) => {
    try {
      const result = deleteNote(BRICKS_ROOT, id);
      return okJson(result);
    } catch (err) {
      return errText(err);
    }
  }
);

server.registerTool(
  "recall_context",
  {
    title: "Recall Relevant Bricks & Pitfall Notes",
    description:
      "Single-call compact lookup across both reusable bricks and pitfall notes. Automatically detects workspace tech stack from cwd to prioritize matching frameworks and returns ultra-short one-line summaries to minimize tokens.",
    inputSchema: {
      intent: z
        .string()
        .describe("User goal, feature description, or error symptom in any language"),
      cwd: z
        .string()
        .optional()
        .describe("Optional workspace root path used to detect package.json/pages.json tech stack"),
      stack: z
        .array(z.string())
        .optional()
        .default([])
        .describe("Optional explicit tech stack hints (e.g. ['uniapp', 'vue'])"),
      maxBricks: z
        .number()
        .int()
        .min(0)
        .max(10)
        .optional()
        .default(3)
        .describe("Maximum number of brick summaries to return (default 3)"),
      maxNotes: z
        .number()
        .int()
        .min(0)
        .max(10)
        .optional()
        .default(3)
        .describe("Maximum number of pitfall note summaries to return (default 3)")
    }
  },
  async ({ intent, cwd, stack, maxBricks, maxNotes }) => {
    try {
      ensureRepoInitialized(BRICKS_ROOT);
      ensureNotesInitialized(BRICKS_ROOT);
      const res = recallContext(BRICKS_ROOT, {
        query: intent,
        cwd,
        stack,
        maxBricks,
        maxNotes
      });
      if (!res.compactText) {
        return {
          content: [
            {
              type: "text",
              text: "No relevant bricks or pitfall notes found."
            }
          ]
        };
      }
      const stackHeader =
        res.detectedStack.length > 0 ? `Detected stack: ${res.detectedStack.join(", ")}\n` : "";
      return {
        content: [
          {
            type: "text",
            text: `${stackHeader}${res.compactText}`
          }
        ]
      };
    } catch (err) {
      return errText(err);
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[bricks-mcp] running on stdio (BRICKS_ROOT=${BRICKS_ROOT})`);
}

main().catch((err) => {
  console.error("[bricks-mcp] fatal:", err);
  process.exit(1);
});
