/**
 * 「模拟面试」(`interview`) MCP 工具注册：
 * 暴露 5 个精简工具覆盖桌面端全部 11 项能力（列表筛选、按需详情、多轮追问、四维评估及统一管理入口）。
 * 注意：供宿主模型读取的所有运行时字段（title / description / describe / 报错文本）严格保持纯英文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  deleteCustomInterviewQuestion,
  deleteInterviewSession,
  evaluateInterviewSession,
  exportInterviewPitfall,
  generateInterviewQuestion,
  getInterviewQuestionDetail,
  getInterviewSettings,
  listInterviewQuestions,
  saveCustomInterviewQuestion,
  saveInterviewSettings,
  submitInterviewTurn,
  updateInterviewMastery
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

const InterviewCategoryEnum = z.enum([
  "engineering_boundary",
  "ai_engineering",
  "fullstack_core",
  "observability_security",
  "data_collection",
  "nestjs",
  "algo_handwrite",
  "system_design"
]);
const InterviewDifficultyEnum = z.enum(["easy", "medium", "hard"]);
const InterviewMasteryEnum = z.enum(["unseen", "drilling", "needs_review", "mastered"]);
const InterviewStrictnessEnum = z.enum(["guided", "standard", "pressure"]);

const CustomInterviewQuestionInputSchema = z.object({
  id: z.string().min(2).max(80).describe("Lowercase ASCII slug matching /^[a-z0-9][a-z0-9-]{1,79}$/"),
  title: z.string().min(4).max(160).describe("Question title"),
  category: InterviewCategoryEnum,
  difficulty: InterviewDifficultyEnum,
  tags: z.array(z.string().min(1).max(32)).max(8).optional().default([]),
  prompt: z.string().min(10).max(2000).describe("Interviewer opening scenario"),
  targetAbility: z.string().min(4).max(400).describe("Core engineering capability evaluated"),
  answerSkeleton: z.array(z.string().min(2).max(400)).min(2).max(8).describe("Key reference answer steps"),
  followUpAngles: z.array(z.string().min(2).max(400)).min(2).max(6).describe("Follow-up drill angles"),
  pitfalls: z.array(z.string().min(2).max(400)).min(1).max(6).describe("Common candidate pitfalls"),
  plainGuide: z
    .object({
      whatIsIt: z.string().min(6).max(400),
      whyCare: z.string().min(6).max(400),
      glossary: z
        .array(z.object({ term: z.string().min(1).max(60), explain: z.string().min(2).max(240) }))
        .max(8)
        .optional()
        .default([]),
      stepByStep: z.array(z.string().min(4).max(300)).max(6).optional().default([])
    })
    .optional()
});

export function registerInterviewTools(server: McpServer, root: string): void {
  server.registerTool(
    "interview_list_questions",
    {
      title: "List Mock Interview Questions",
      description:
        "List and filter mock interview questions with mastery status, attempt counts, and best scores. Supports pagination via offset and limit.",
      inputSchema: {
        category: z
          .union([z.literal("all"), InterviewCategoryEnum])
          .optional()
          .default("all")
          .describe("Filter by interview category or 'all'"),
        difficulty: z
          .union([z.literal("all"), InterviewDifficultyEnum])
          .optional()
          .default("all")
          .describe("Filter by difficulty or 'all'"),
        status: z
          .union([z.literal("all"), InterviewMasteryEnum])
          .optional()
          .default("all")
          .describe("Filter by mastery status or 'all'"),
        tag: z.string().optional().describe("Optional case-insensitive tag filter"),
        query: z.string().optional().describe("Optional keyword search across title, target ability, and tags"),
        limit: z.number().int().min(1).max(100).optional().default(30).describe("Page size (default 30, max 100)"),
        offset: z.number().int().min(0).optional().default(0).describe("Pagination offset (default 0)")
      }
    },
    async ({ category, difficulty, status, tag, query, limit, offset }) => {
      try {
        let filtered = listInterviewQuestions(root, { category, difficulty, status, query });
        const cleanTag = tag?.trim().toLowerCase();
        if (cleanTag) {
          filtered = filtered.filter((item) => item.tags.some((t) => t.toLowerCase().includes(cleanTag)));
        }
        return okJson({
          total: filtered.length,
          offset,
          limit,
          items: filtered.slice(offset, offset + limit)
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "interview_get_detail",
    {
      title: "Get Interview Question Detail",
      description:
        "Fetch full question spec (including plainGuide when available), mastery progress, and bounded recent interview sessions.",
      inputSchema: {
        questionId: z.string().min(1).describe("Interview question ID"),
        includeSessions: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include recent interview sessions (default true)"),
        maxSessions: z
          .number()
          .int()
          .min(0)
          .max(50)
          .optional()
          .default(5)
          .describe("Maximum recent sessions returned when includeSessions is true (default 5)")
      }
    },
    async ({ questionId, includeSessions, maxSessions }) => {
      try {
        const detail = getInterviewQuestionDetail(root, questionId);
        if (!detail) return errText(new Error(`Interview question not found: ${questionId}`));
        return okJson({
          question: detail.question,
          progress: detail.progress,
          totalSessions: detail.sessions.length,
          sessions: includeSessions ? detail.sessions.slice(0, maxSessions) : []
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "interview_submit_turn",
    {
      title: "Submit Interview Answer Turn",
      description:
        "Submit a candidate answer turn for a mock interview question (starting a new session when sessionId is omitted) and receive the AI interviewer's follow-up.",
      inputSchema: {
        questionId: z.string().min(1).describe("Interview question ID"),
        sessionId: z.string().min(1).optional().describe("Existing session ID to continue; omit to start a new session"),
        answer: z.string().min(1).max(8000).describe("Candidate answer text"),
        strictness: InterviewStrictnessEnum.optional().describe("Interviewer mode: guided, standard, or pressure"),
        model: z.string().optional().describe("Optional gateway model ID override"),
        reasoningEffort: z.string().optional().describe("Optional reasoning effort override"),
        elapsedSeconds: z.number().int().min(0).optional().describe("Elapsed interview timer seconds")
      }
    },
    async (args) => {
      try {
        const res = await submitInterviewTurn(root, args);
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "interview_evaluate_session",
    {
      title: "Evaluate Interview Session",
      description:
        "Grade a completed or active mock interview session across fundamentals, boundaries, tradeoffs, and clarity; optionally export blind spots to notes/pitfalls.",
      inputSchema: {
        sessionId: z.string().min(1).describe("Interview session ID to evaluate"),
        model: z.string().optional().describe("Optional gateway model ID override"),
        reasoningEffort: z.string().optional().describe("Optional reasoning effort override"),
        elapsedSeconds: z.number().int().min(0).optional().describe("Final elapsed seconds"),
        exportPitfall: z
          .boolean()
          .optional()
          .default(false)
          .describe("Also export blind spots and reference skeleton into notes/pitfalls"),
        reflection: z.string().optional().describe("Optional personal reflection appended when exportPitfall is true")
      }
    },
    async ({ sessionId, model, reasoningEffort, elapsedSeconds, exportPitfall, reflection }) => {
      try {
        const evaluated = await evaluateInterviewSession(root, {
          sessionId,
          model,
          reasoningEffort,
          elapsedSeconds
        });
        const pitfallNote = exportPitfall ? exportInterviewPitfall(root, { sessionId, reflection }) : undefined;
        return okJson({
          session: evaluated.session,
          evaluation: evaluated.evaluation,
          model: evaluated.model,
          ...(pitfallNote ? { pitfallNote } : {})
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "interview_manage",
    {
      title: "Manage Interview Questions, Mastery, Sessions & Settings",
      description:
        "Consolidated interview management tool supporting create_question, generate_question, delete_question, update_mastery, delete_session, export_pitfall, get_settings, and save_settings.",
      inputSchema: {
        action: z
          .enum([
            "create_question",
            "generate_question",
            "delete_question",
            "update_mastery",
            "delete_session",
            "export_pitfall",
            "get_settings",
            "save_settings"
          ])
          .describe("Management action to perform"),
        question: CustomInterviewQuestionInputSchema.optional().describe(
          "Question definition (required for action='create_question')"
        ),
        topic: z.string().min(2).max(400).optional().describe("Topic to generate (required for action='generate_question')"),
        category: InterviewCategoryEnum.optional().describe("Optional category hint for action='generate_question'"),
        difficulty: InterviewDifficultyEnum.optional().describe("Optional difficulty hint for action='generate_question'"),
        model: z.string().optional().describe("Optional gateway model override for action='generate_question'"),
        reasoningEffort: z.string().optional().describe("Optional reasoning effort for action='generate_question'"),
        questionId: z
          .string()
          .min(1)
          .optional()
          .describe("Target question ID (required for delete_question / update_mastery)"),
        status: InterviewMasteryEnum.optional().describe("Mastery status (required for action='update_mastery')"),
        sessionId: z
          .string()
          .min(1)
          .optional()
          .describe("Target session ID (required for delete_session / export_pitfall)"),
        reflection: z.string().optional().describe("Optional reflection note for action='export_pitfall'"),
        settings: z
          .object({
            defaultModel: z.string().max(160).optional(),
            reasoningEffort: z.string().max(32).optional(),
            strictness: InterviewStrictnessEnum.optional(),
            timerMinutes: z.number().int().min(1).max(20).optional()
          })
          .optional()
          .describe("Settings patch (required for action='save_settings')")
      }
    },
    async (args) => {
      try {
        switch (args.action) {
          case "create_question": {
            if (!args.question) throw new Error("Parameter 'question' is required for action='create_question'.");
            const saved = saveCustomInterviewQuestion(root, {
              ...args.question,
              sourceType: "ai_generated"
            });
            return okJson({ action: args.action, question: saved });
          }
          case "generate_question": {
            if (!args.topic?.trim()) throw new Error("Parameter 'topic' is required for action='generate_question'.");
            const generated = await generateInterviewQuestion(root, {
              topic: args.topic,
              category: args.category,
              difficulty: args.difficulty,
              model: args.model,
              reasoningEffort: args.reasoningEffort
            });
            return okJson({ action: args.action, ...generated });
          }
          case "delete_question": {
            if (!args.questionId?.trim()) {
              throw new Error("Parameter 'questionId' is required for action='delete_question'.");
            }
            const res = deleteCustomInterviewQuestion(root, args.questionId.trim());
            return okJson({ action: args.action, questionId: args.questionId.trim(), ...res });
          }
          case "update_mastery": {
            if (!args.questionId?.trim() || !args.status) {
              throw new Error("Parameters 'questionId' and 'status' are required for action='update_mastery'.");
            }
            const progress = updateInterviewMastery(root, args.questionId.trim(), args.status);
            return okJson({ action: args.action, progress });
          }
          case "delete_session": {
            if (!args.sessionId?.trim()) {
              throw new Error("Parameter 'sessionId' is required for action='delete_session'.");
            }
            const res = deleteInterviewSession(root, args.sessionId.trim());
            return okJson({ action: args.action, sessionId: args.sessionId.trim(), ...res });
          }
          case "export_pitfall": {
            if (!args.sessionId?.trim()) {
              throw new Error("Parameter 'sessionId' is required for action='export_pitfall'.");
            }
            const pitfallNote = exportInterviewPitfall(root, {
              sessionId: args.sessionId.trim(),
              reflection: args.reflection
            });
            return okJson({ action: args.action, pitfallNote });
          }
          case "get_settings": {
            return okJson({ action: args.action, settings: getInterviewSettings(root) });
          }
          case "save_settings": {
            if (!args.settings) throw new Error("Parameter 'settings' is required for action='save_settings'.");
            return okJson({ action: args.action, settings: saveInterviewSettings(root, args.settings) });
          }
        }
      } catch (err) {
        return errText(err);
      }
    }
  );
}
