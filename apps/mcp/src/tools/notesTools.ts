/**
 * 模块一四层经验知识库（prefs / pitfalls / patterns / refs）与精准召回（recall_context）MCP 工具注册。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  deleteNote,
  ensureNotesInitialized,
  ensureRepoInitialized,
  getNote,
  listNotes,
  recallContext,
  saveNote
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerNotesTools(server: McpServer, root: string): void {
  server.registerTool(
    "list_notes",
    {
      title: "List Knowledge Base Notes",
      description:
        "Search or list knowledge notes across prefs, pitfalls, patterns, and refs with optional engineering domain and project scope filtering (metadata only).",
      inputSchema: {
        query: z.string().optional().describe("Search keywords or error symptoms"),
        topic: z.string().optional().describe("Filter by topic ('prefs', 'pitfalls', 'patterns', 'refs') or label"),
        domain: z
          .string()
          .optional()
          .describe(
            "Filter by engineering domain ('frontend', 'backend', 'fullstack', 'mobile', 'desktop', 'ai', 'engineering', 'personal')"
          ),
        project: z
          .string()
          .optional()
          .describe("Filter by dedicated project slug, or '__global__' for cross-project general notes")
      }
    },
    async ({ query, topic, domain, project }) => {
      try {
        ensureNotesInitialized(root);
        const notes = listNotes(root, { query, topic, domain, project });
        return okJson({ root, count: notes.length, notes });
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
        return okJson(getNote(root, id));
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
        domain: z
          .string()
          .optional()
          .describe(
            "Primary engineering domain: frontend, backend, fullstack, mobile, desktop, ai, engineering, or personal"
          ),
        projects: z
          .array(z.string())
          .optional()
          .describe("Project slugs this note belongs to; pass empty array [] for cross-project universal notes"),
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
        return okJson(saveNote(root, args));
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
        return okJson(deleteNote(root, id));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "recall_context",
    {
      title: "Precision Recall Across Bricks, Notes, Vault & Dialogues",
      description:
        "Precision lookup across bricks and knowledge notes with workspace tech-stack tie-breaking and optional Document Vault + cross-session dialogue fallback. Returns compact IDs and one-line summaries.",
      inputSchema: {
        intent: z.string().describe("User goal, feature description, or error symptom"),
        cwd: z.string().optional().describe("Optional workspace path for tech-stack detection"),
        stack: z.array(z.string()).optional().default([]).describe("Explicit tech stack hints"),
        maxBricks: z.number().int().min(0).max(10).optional().default(3),
        maxNotes: z.number().int().min(0).max(10).optional().default(3),
        includeVault: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include high-confidence Document Vault matches as fallback/context"),
        includeDialogues: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include high-confidence cross-session dialogue history matches")
      }
    },
    async ({ intent, cwd, stack, maxBricks, maxNotes, includeVault, includeDialogues }) => {
      try {
        ensureRepoInitialized(root);
        ensureNotesInitialized(root);
        const res = recallContext(root, {
          query: intent,
          cwd,
          stack,
          maxBricks,
          maxNotes,
          includeVault,
          includeDialogues
        });
        if (!res.compactText) {
          return {
            content: [{ type: "text" as const, text: "No relevant bricks, notes, vault files, or past dialogues found." }]
          };
        }
        const stackHeader =
          res.detectedStack.length > 0 ? `Detected stack: ${res.detectedStack.join(", ")}\n` : "";
        return { content: [{ type: "text" as const, text: `${stackHeader}${res.compactText}` }] };
      } catch (err) {
        return errText(err);
      }
    }
  );
}
