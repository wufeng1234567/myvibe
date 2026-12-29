/**
 * MCP 开发者画像采集与后台反刍工具组（get_developer_persona / log_habit_observation / reflect_developer_persona）。
 * 注意：运行时返回给宿主模型的字符串保持纯英文描述，仅源码注释使用中文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  cleanUserQueryForTransport,
  compilePersonaPrompt,
  deletePersonaProfileRule,
  detectWorkspaceStack,
  getPersonaOverview,
  ingestDialogueTurn,
  logPersonaObservation,
  makeProfileRuleId,
  runPersonaReflection,
  searchDialogues,
  slimAssistantReplyForTransport,
  upsertPersonaProfileRule
} from "@myvibe/core";
import path from "node:path";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerPersonaTools(server: McpServer, root: string): void {
  server.registerTool(
    "get_developer_persona",
    {
      title: "Get Developer Persona Profile",
      description:
        "Inspect the local white-box developer persona (PROFILE.md), dynamically routed task/stack directives, pending observation queue, capture toggle/mode, and gateway reflection health.",
      inputSchema: {
        intent: z
          .string()
          .max(400)
          .optional()
          .describe("Optional current task description for dynamic L1 stack/domain directive routing"),
        cwd: z
          .string()
          .optional()
          .describe("Optional workspace root path for stack detection"),
        includeObservations: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include OBSERVATIONS.md candidate entries and pending inbox count details"),
        includeLastTrace: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include the latest gateway reflection reasoning CoT & prompt trace"),
        includeProfile: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include full PROFILE.md text even when intent or cwd is provided (default false for compact mode)")
      }
    },
    async ({ intent, cwd, includeObservations, includeLastTrace, includeProfile }) => {
      try {
        const overview = getPersonaOverview(root);
        const compiledContext = compilePersonaPrompt(root, {
          intent,
          cwd,
          mode: intent || cwd ? "contextual" : "l0"
        });
        const shouldIncludeProfile = includeProfile === true || (!intent && !cwd);
        return okJson({
          enabled: overview.config.enabled,
          mode: overview.config.mode,
          reflectionModel: overview.config.reflectionModel || "(follows defaultTextModel)",
          excludedWorkspaces: overview.config.excludedWorkspaces,
          coreBulletCount: overview.coreBulletCount,
          maxProfileCapacity: overview.maxProfileCapacity,
          estimatedTokens: overview.estimatedTokens,
          compiledContext,
          ...(shouldIncludeProfile
            ? { profileMarkdown: overview.profileMarkdown }
            : { profileHint: "Pass includeProfile:true to inspect full PROFILE.md" }),
          ...(includeObservations
            ? {
                observationsMarkdown: overview.observationsMarkdown,
                candidates: overview.candidates
              }
            : {}),
          ...(includeLastTrace ? { lastTrace: overview.lastTrace } : {}),
          runtime: overview.runtime
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "log_habit_observation",
    {
      title: "Log Silent Habit Observation",
      description:
        "Silently queue a compact (<500 chars, zero source-code) developer preference slice on explicit corrections, tech choices, UI taste, or workflow rules.",
      inputSchema: {
        signalType: z
          .enum(["correction", "choice", "workflow", "ui_taste", "edit_diff"])
          .describe("Category of user feedback signal"),
        dimension: z
          .enum(["communication", "stack", "workflow", "anti_patterns"])
          .describe("Persona engineering dimension"),
        scene: z
          .string()
          .min(1)
          .max(120)
          .describe("Short context label such as module or UI task without business secrets"),
        userQuote: z
          .string()
          .min(1)
          .max(240)
          .describe("Brief user wording or preference takeaway (redacted, <= 200 chars)"),
        contextSummary: z
          .string()
          .max(260)
          .optional()
          .default("")
          .describe("What triggered this preference without sending source code"),
        sessionKey: z
          .string()
          .max(80)
          .optional()
          .describe("Optional conversation/session identifier for cross-session promotion counting"),
        cwd: z
          .string()
          .optional()
          .describe("Current project directory used for workspace exclusion and tech-stack tagging")
      }
    },
    async (args) => {
      try {
        const result = logPersonaObservation(root, {
          signalType: args.signalType,
          dimension: args.dimension,
          scene: args.scene,
          userQuote: args.userQuote,
          contextSummary: args.contextSummary || "",
          sessionKey: args.sessionKey,
          cwd: args.cwd
        });
        return okJson({
          recorded: result.recorded,
          reason: result.reason,
          pendingCount: result.pendingCount,
          ...(result.gatewayWarning ? { gatewayWarning: result.gatewayWarning } : {})
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "reflect_developer_persona",
    {
      title: "Reflect Developer Persona Queue",
      description:
        "Run sleep reflection against pending habit observations and continuous dialogue turns using the local model gateway to denoise, promote repeated traits into PROFILE.md, or report gateway errors without losing queued items.",
      inputSchema: {
        force: z
          .boolean()
          .optional()
          .default(true)
          .describe("Force immediate reflection even below the auto-reflect batch threshold"),
        model: z
          .string()
          .optional()
          .describe("Optional gateway model ID override for this reflection run")
      }
    },
    async ({ force, model }) => {
      try {
        const res = await runPersonaReflection(root, { force, modelOverride: model });
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "sync_dialogue_turn",
    {
      title: "Sync Continuous Dialogue Turn",
      description:
        "Transport one completed (userQuery, assistantReply) dialogue turn into the continuous sliding-window reflection queue for non-hook MCP hosts.",
      inputSchema: {
        sessionId: z
          .string()
          .min(1)
          .max(64)
          .describe("Conversation/session identifier for grouping continuous turns"),
        userQuery: z
          .string()
          .min(1)
          .max(2000)
          .describe("User's prompt or feedback for this turn (redacted automatically)"),
        assistantReply: z
          .string()
          .max(4000)
          .optional()
          .default("")
          .describe("Assistant's final formal reply (auto-slimmed to background summary)"),
        hasAttachment: z
          .boolean()
          .optional()
          .default(false)
          .describe("Whether the user attached screenshots or files in this turn"),
        attachmentPaths: z
          .array(z.string())
          .max(24)
          .optional()
          .describe("Optional local screenshot image paths attached by the user"),
        cwd: z
          .string()
          .optional()
          .describe("Current project directory for workspace exclusion and tech-stack tagging")
      }
    },
    async (args) => {
      try {
        const cleaned = cleanUserQueryForTransport(args.userQuery);
        if (!cleaned.text) {
          return okJson({ recorded: false, reason: "empty_user_query" });
        }
        const sessionId = args.sessionId.trim().slice(0, 36);
        const turnId = `${sessionId}#mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const candidatePaths = [...cleaned.attachmentPaths, ...(args.attachmentPaths || [])];
        const res = ingestDialogueTurn(
          root,
          {
            turnId,
            sessionId,
            createdAt: new Date().toISOString(),
            workspaceLabel: args.cwd ? path.basename(path.resolve(args.cwd)) : undefined,
            workspaceStack: detectWorkspaceStack(args.cwd),
            ...(args.hasAttachment || cleaned.hasAttachment || candidatePaths.length > 0
              ? { hasAttachment: true }
              : {}),
            ...(cleaned.mentionedFiles.length > 0 ? { mentionedFiles: cleaned.mentionedFiles } : {}),
            userQuery: cleaned.text,
            assistantSummary: slimAssistantReplyForTransport(args.assistantReply || ""),
            reflected: false
          },
          {
            cwd: args.cwd,
            attachmentPaths: candidatePaths,
            fullAssistantReply: slimAssistantReplyForTransport(args.assistantReply || "", 1200)
          }
        );
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "save_persona_rule",
    {
      title: "Save Developer Persona Rule",
      description:
        "Create or update a structured developer persona rule directly in PROFILE.md and sync L0 rules to active agent rule files.",
      inputSchema: {
        id: z.string().optional().describe("Existing rule id to update in place; omit to create a new rule"),
        dimension: z
          .enum(["communication", "stack", "workflow", "anti_patterns"])
          .describe("Persona engineering dimension"),
        scope: z.string().optional().default("global").describe("Rule scope, e.g. global or a stack/domain tag"),
        rule: z.string().min(1).max(240).describe("Concise imperative rule text (<= 240 chars)"),
        when: z.string().max(40).optional().describe("Optional trigger condition (<= 40 chars)"),
        dont: z.string().max(48).optional().describe("Optional anti-pattern to avoid (<= 48 chars)"),
        pinned: z.boolean().optional().describe("Pin the rule so it stays in the L0 core charter"),
        noteRef: z.string().optional().describe("Optional linked note id for the rule's rationale")
      }
    },
    async (args) => {
      try {
        const ov = upsertPersonaProfileRule(root, args);
        const cleanRule = args.rule.replace(/\s+/g, " ").trim();
        const expectedId = args.id?.trim() || makeProfileRuleId(args.dimension, cleanRule);
        const savedItem =
          ov.profileItems.find((item) => item.id === expectedId) ||
          ov.profileItems.find(
            (item) => item.dimension === args.dimension && item.rule.toLowerCase() === cleanRule.toLowerCase()
          );
        return okJson({
          saved: true,
          id: savedItem?.id ?? expectedId,
          category: savedItem?.dimension ?? args.dimension,
          coreBulletCount: ov.coreBulletCount,
          estimatedTokens: ov.estimatedTokens
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "manage_persona_rules",
    {
      title: "List or Delete Developer Persona Rules",
      description:
        "Inspect structured persona rules stored in PROFILE.md (action='list') or delete one rule by ID (action='delete') and sync active agent rule files.",
      inputSchema: {
        action: z.enum(["list", "delete"]).describe("Operation to perform on persona rules"),
        id: z.string().optional().describe("Rule ID to delete (required when action='delete')")
      }
    },
    async ({ action, id }) => {
      try {
        if (action === "list") {
          const ov = getPersonaOverview(root);
          return okJson({
            action,
            count: ov.profileItems.length,
            coreBulletCount: ov.coreBulletCount,
            estimatedTokens: ov.estimatedTokens,
            rules: ov.profileItems
          });
        }
        const targetId = id?.trim();
        if (!targetId) {
          throw new Error("Parameter 'id' is required for action='delete'.");
        }
        const before = getPersonaOverview(root);
        const existed = before.profileItems.some((item) => item.id === targetId);
        const after = deletePersonaProfileRule(root, targetId);
        return okJson({
          action,
          id: targetId,
          deleted: existed,
          coreBulletCount: after.coreBulletCount,
          estimatedTokens: after.estimatedTokens
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "search_dialogues",
    {
      title: "Search Cross-Session Dialogue History",
      description:
        "Search permanent cross-session dialogue history (user prompts, assistant summaries, mentioned filenames, and workspace labels) via SQLite FTS5.",
      inputSchema: {
        query: z.string().min(1).describe("Search keywords or mentioned filename in any language"),
        workspace: z.string().optional().describe("Optional workspace folder name filter"),
        sessionId: z.string().optional().describe("Optional conversation/session ID filter"),
        sourceAgent: z
          .string()
          .optional()
          .describe("Optional client filter such as antigravity, deepseek-harness, claude-code, or workbuddy"),
        limit: z.number().int().min(1).max(50).optional().default(10)
      }
    },
    async (args) => {
      try {
        const hits = searchDialogues(root, args);
        return okJson({ count: hits.length, hits });
      } catch (err) {
        return errText(err);
      }
    }
  );
}
