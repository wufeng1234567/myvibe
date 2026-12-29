/**
 * 「古法编程」(`practice`) MCP 工具注册：
 * 暴露 3 个精简工具覆盖题库检索、防剧透渐进详情、隔离沙箱判题/草稿运行、自定义题管理与错题复盘沉淀。
 * 注意：供宿主模型读取的所有运行时字段（title / description / describe / 报错文本）严格保持纯英文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  deleteCustomPracticeProblem,
  exportPracticePitfallNote,
  getPracticeProblem,
  getPracticeProblemDetail,
  judgeAndRecordPractice,
  listPracticeProblems,
  markPracticeSolutionViewed,
  runPracticeScratchpad,
  saveCustomPracticeProblem
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

const PracticeCategoryEnum = z.enum(["ts_basics", "node_engineering", "algorithm"]);
const PracticeDifficultyEnum = z.enum(["easy", "medium", "hard"]);
const PracticeStatusEnum = z.enum(["unsolved", "solved", "solution_viewed", "blind_mastered"]);
const PracticeJudgeModeEnum = z.enum(["function_cases", "node_script"]);

const PracticeTestCaseInputSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(160),
  args: z.array(z.unknown()).optional(),
  stdin: z.string().max(20_000).optional(),
  evalCode: z.string().max(20_000).optional(),
  expected: z.unknown().optional(),
  expectedStdout: z.string().max(20_000).optional(),
  hidden: z.boolean().optional(),
  explanation: z.string().max(800).optional()
});

const CustomPracticeProblemInputSchema = z.object({
  id: z.string().min(2).max(80).describe("Lowercase ASCII slug matching /^[a-z0-9][a-z0-9-]{1,79}$/"),
  title: z.string().min(2).max(160),
  category: PracticeCategoryEnum,
  difficulty: PracticeDifficultyEnum,
  judgeMode: PracticeJudgeModeEnum,
  summary: z.string().min(1).max(400),
  promptMarkdown: z.string().min(10).max(24_000),
  hints: z.array(z.string().min(1).max(600)).max(6).optional().default([]),
  tags: z.array(z.string().min(1).max(40)).max(12).optional().default([]),
  starterCode: z.string().min(1).max(24_000),
  entryExport: z.string().max(80).optional().describe("Exported function name (required when judgeMode='function_cases')"),
  forbidAny: z.boolean().optional().default(true),
  timeoutMs: z.number().int().min(500).max(15_000).optional(),
  testCases: z.array(PracticeTestCaseInputSchema).min(1).max(20),
  referenceSolution: z.string().min(1).max(24_000),
  solutionNotes: z.string().max(12_000).optional().default("")
});

export function registerPracticeTools(server: McpServer, root: string): void {
  server.registerTool(
    "practice_list_problems",
    {
      title: "List Coding Practice Problems",
      description:
        "List and filter hand-coding practice problems (ts_basics, node_engineering, algorithm) with solve status and draft indicators. Supports pagination.",
      inputSchema: {
        category: PracticeCategoryEnum.optional().describe("Filter by problem category"),
        difficulty: PracticeDifficultyEnum.optional().describe("Filter by difficulty"),
        status: PracticeStatusEnum.optional().describe("Filter by progress status"),
        query: z.string().optional().describe("Optional keyword filter across id, title, summary, and tags"),
        limit: z.number().int().min(1).max(100).optional().default(30).describe("Page size (default 30, max 100)"),
        offset: z.number().int().min(0).optional().default(0).describe("Pagination offset (default 0)")
      }
    },
    async ({ category, difficulty, status, query, limit, offset }) => {
      try {
        const all = listPracticeProblems(root, { category, difficulty, status, query });
        return okJson({
          total: all.length,
          offset,
          limit,
          items: all.slice(offset, offset + limit)
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "practice_get_problem",
    {
      title: "Get Practice Problem Detail",
      description:
        "Fetch one practice problem's spec, starter code, visible test cases (hidden cases redacted), and progress. Omits referenceSolution by default for progressive disclosure; set includeSolution=true to inspect the solution.",
      inputSchema: {
        problemId: z.string().min(1).describe("Practice problem ID"),
        includeSolution: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include referenceSolution and solutionNotes (default false; setting true marks solutionViewed)"),
        includeSubmissions: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include recent submission history (default false)"),
        maxSubmissions: z
          .number()
          .int()
          .min(0)
          .max(20)
          .optional()
          .default(5)
          .describe("Maximum recent submissions returned when includeSubmissions is true (default 5)")
      }
    },
    async ({ problemId, includeSolution, includeSubmissions, maxSubmissions }) => {
      try {
        if (!getPracticeProblem(root, problemId)) {
          return errText(new Error(`Practice problem not found: ${problemId}`));
        }
        if (includeSolution) {
          markPracticeSolutionViewed(root, problemId);
        }
        const detail = getPracticeProblemDetail(root, problemId);
        if (!detail) {
          return errText(new Error(`Practice problem not found: ${problemId}`));
        }
        const problem = includeSolution
          ? detail.problem
          : (() => {
              const { referenceSolution: _ref, solutionNotes: _notes, ...rest } = detail.problem;
              return rest;
            })();
        return okJson({
          problem,
          progress: detail.progress,
          solutionLocked: includeSolution ? false : detail.solutionLocked,
          totalSubmissions: detail.submissions.length,
          submissions: includeSubmissions ? detail.submissions.slice(0, maxSubmissions) : [],
          ...(!includeSolution
            ? { solutionHint: "Pass includeSolution:true to inspect referenceSolution and solutionNotes" }
            : {})
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "practice_manage_and_run",
    {
      title: "Run Practice Judge/Scratchpad or Manage Problems",
      description:
        "Consolidated practice tool supporting sandbox judging (judge), free TS/JS sandbox execution (scratchpad), custom problem CRUD (create_problem, delete_problem), and pitfall note export (export_pitfall).",
      inputSchema: {
        action: z
          .enum(["judge", "scratchpad", "create_problem", "delete_problem", "export_pitfall"])
          .describe("Operation to execute"),
        problemId: z
          .string()
          .min(1)
          .optional()
          .describe("Target problem ID (required for judge, delete_problem, export_pitfall)"),
        code: z.string().optional().describe("TypeScript or JavaScript source code (required for judge / scratchpad)"),
        language: z
          .enum(["ts", "js"])
          .optional()
          .default("ts")
          .describe("Language for action='scratchpad' (default 'ts')"),
        dryRun: z
          .boolean()
          .optional()
          .default(false)
          .describe("For action='judge': run visible test cases only without recording a submission"),
        elapsedSeconds: z.number().int().min(0).optional().describe("Elapsed coding seconds for action='judge'"),
        strictTypeCheck: z.boolean().optional().describe("Override TypeScript strict type checking for judge / scratchpad"),
        timeoutMs: z
          .number()
          .int()
          .min(100)
          .max(30_000)
          .optional()
          .describe("Sandbox execution timeout in milliseconds"),
        problem: CustomPracticeProblemInputSchema.optional().describe(
          "Custom problem definition (required for action='create_problem')"
        ),
        submissionId: z.string().optional().describe("Optional submission ID for action='export_pitfall'"),
        reflection: z.string().optional().describe("Optional personal reflection for action='export_pitfall'"),
        failedCode: z.string().optional().describe("Optional failed code snippet for action='export_pitfall'"),
        diagnosticSummary: z.string().optional().describe("Optional diagnostic summary for action='export_pitfall'"),
        append: z.boolean().optional().describe("Append to existing pitfall note for action='export_pitfall'")
      }
    },
    async (args) => {
      try {
        switch (args.action) {
          case "judge": {
            if (!args.problemId?.trim()) {
              throw new Error("Parameter 'problemId' is required for action='judge'.");
            }
            if (typeof args.code !== "string") {
              throw new Error("Parameter 'code' is required for action='judge'.");
            }
            const res = await judgeAndRecordPractice(root, {
              problemId: args.problemId.trim(),
              code: args.code,
              dryRun: args.dryRun,
              elapsedSeconds: args.elapsedSeconds,
              strictTypeCheck: args.strictTypeCheck,
              timeoutMs: args.timeoutMs
            });
            return okJson({ action: args.action, ...res });
          }
          case "scratchpad": {
            if (typeof args.code !== "string") {
              throw new Error("Parameter 'code' is required for action='scratchpad'.");
            }
            const res = await runPracticeScratchpad(root, {
              language: args.language,
              code: args.code,
              strictTypeCheck: args.strictTypeCheck,
              timeoutMs: args.timeoutMs
            });
            return okJson({ action: args.action, ...res });
          }
          case "create_problem": {
            if (!args.problem) {
              throw new Error("Parameter 'problem' is required for action='create_problem'.");
            }
            const saved = saveCustomPracticeProblem(root, {
              ...args.problem,
              sourceType: "ai_generated"
            });
            return okJson({ action: args.action, problem: saved });
          }
          case "delete_problem": {
            if (!args.problemId?.trim()) {
              throw new Error("Parameter 'problemId' is required for action='delete_problem'.");
            }
            const res = deleteCustomPracticeProblem(root, args.problemId.trim());
            return okJson({ action: args.action, problemId: args.problemId.trim(), ...res });
          }
          case "export_pitfall": {
            if (!args.problemId?.trim()) {
              throw new Error("Parameter 'problemId' is required for action='export_pitfall'.");
            }
            const pitfallNote = exportPracticePitfallNote(root, {
              problemId: args.problemId.trim(),
              submissionId: args.submissionId,
              reflection: args.reflection,
              failedCode: args.failedCode,
              diagnosticSummary: args.diagnosticSummary,
              append: args.append
            });
            return okJson({ action: args.action, pitfallNote });
          }
        }
      } catch (err) {
        return errText(err);
      }
    }
  );
}
