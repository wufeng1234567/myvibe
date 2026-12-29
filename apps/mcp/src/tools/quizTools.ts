/**
 * 「题库刷题」(`quiz`) MCP 工具注册：
 * 面向大肥鱼 / 反重力等宿主 Agent：Agent 负责读取用户上传的 Word / PDF 并抽取题目与图片，
 * 再调用 quiz_import_bank 入库；用户可在 MyVibe 刷题页签作答，也可由 Agent 用
 * quiz_start_round / quiz_submit_answer 领着刷。
 * 注意：供模型读取的运行时字段（title / description）严格保持纯英文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  appendQuizQuestions,
  deleteQuizBank,
  getQuizBankDetail,
  getQuizProgressSummary,
  listQuizBanks,
  resetQuizProgress,
  importQuizBank,
  selfAssessQuizShortAnswer,
  startQuizRound,
  submitQuizAnswer,
  submitQuizShortAnswer,
  updateQuizQuestion
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

const QUIZ_QUESTION_DRAFT_HINT =
  'Array of question objects. Each object: {"type"?: "single"|"multiple"|"judge"|"fill"|"short" (Chinese type labels also accepted, e.g. 单选题/多选题/判断题/填空题/简答题), "stem": string (question text), "options"?: string[] (e.g. ["A. text","B. text"]) | {key,text,image?,explain?}[] | Record<string,string>, "answer"?: string|string[]|number (option letters like "C" or "AC"; for fill: accepted text, where "|" separates spellings of the SAME blank such as "北京|北京市"; omit or leave empty ONLY when allowMissingAnswer=true, then the question is stored with answer:[] as a pending-answer item and reported in issues as "待补答案"), "fillBlanks"?: number (only for multi-blank fill: 2..16, then answer[i] is the accepted text for blank i with "|" separating its spellings, and responses are submitted as string[]), "explanation"?: string (overall summary/mnemonic without bare A/B/C/D option letters; place option-specific analysis in each option\'s explain field so it moves automatically when shuffled and renders with current screen letters), "images"?: string[] (absolute local file paths or data:image/...;base64 URLs), "source"?: string, "tags"?: string[]}. For judge questions, ALWAYS use canonical T/F format: {"type":"judge","stem":"...","options":[{"key":"T","text":"对"},{"key":"F","text":"错"}],"answer":"T"|"F","explanation":"..."} (options may be omitted; judge options are always normalized to T/F = 对/错). Subjective questions MUST use type "short" (简答/计算/设计题), with the reference answer in "answer" or "explanation" and recommended tags ["简答题"] | ["计算题"] | ["设计题"]. Cleaning (numbering, full-width chars, bracket answers) is applied automatically.';

const QUIZ_AGENT_IMPORT_PLAYBOOK =
  "Agent extraction speed-up & parallel subagent playbook: " +
  "(1) Filter out small formula/icon images (e.g. <100px or <5KB) before calling vision OCR; NEVER scan every formula image one-by-one. " +
  "(2) Convert math/phasor/fraction formulas into inline/block LaTeX ($...$ / $$...$$); only crop/attach numbered figures (e.g. Fig 1..N) in images. " +
  "(3) For >=5-page or image-heavy exams, split pages across parallel subagents (2-3 pages each). Subagents MUST return JSON drafts + cropped image paths ONLY — NEVER call quiz_append_questions concurrently on the same bank (risk of lost writes). The parent agent merges drafts and calls quiz_import_bank once. " +
  "(4) For exams without an answer key, pass allowMissingAnswer: true to import immediately in seconds; optionally solve answers in parallel afterwards and backfill via quiz_update_question.";

export function registerQuizTools(server: McpServer, root: string): void {
  server.registerTool(
    "quiz_list_banks",
    {
      title: "List Quiz Question Banks",
      description:
        "List locally stored quiz question banks with question counts and drill progress (answered / correct / wrong / accuracy).",
      inputSchema: {}
    },
    async () => {
      try {
        const banks = listQuizBanks(root);
        return okJson({ count: banks.length, banks });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_import_bank",
    {
      title: "Import a Quiz Question Bank",
      description:
        "Create or replace a quiz question bank from question drafts extracted by the agent from uploaded Word/PDF files. " +
        QUIZ_QUESTION_DRAFT_HINT +
        " " +
        QUIZ_AGENT_IMPORT_PLAYBOOK +
        " Images (absolute local paths or data URLs) are copied into MyVibe's quiz asset folder automatically; a bad image is reported in issues, not fatal. " +
        "Returns imported/dropped/duplicate counts plus per-question issues.",
      inputSchema: {
        bankId: z.string().optional().describe("Optional lowercase ascii bank id (e.g. 'xingce-2026'). Generated when omitted."),
        name: z.string().describe("Human-readable bank name"),
        description: z.string().optional(),
        sourceFile: z.string().optional().describe("Original file name/path for provenance"),
        tags: z.array(z.string()).optional(),
        replace: z.boolean().optional().describe("Overwrite an existing bank with the same bankId"),
        allowMissingAnswer: z
          .boolean()
          .optional()
          .describe(
            "Default false: questions without an answer are dropped. Set true for exams without an answer key so missing-answer questions are imported with answer:[] (reported as pending in issues) instead of being dropped; invalid answers are still rejected."
          ),
        questions: z.array(z.record(z.string(), z.unknown())).describe(QUIZ_QUESTION_DRAFT_HINT)
      }
    },
    async (args) => {
      try {
        const res = importQuizBank(root, {
          id: args.bankId,
          name: args.name,
          description: args.description,
          sourceFile: args.sourceFile,
          tags: args.tags,
          replace: args.replace,
          allowMissingAnswer: args.allowMissingAnswer,
          questions: args.questions
        });
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_get_bank",
    {
      title: "Get Quiz Bank Detail",
      description:
        "Read one quiz bank's metadata and questions (option, answer, explanation, images path, source, tags). Set includeAnswers=false to hide answers.",
      inputSchema: {
        bankId: z.string(),
        includeAnswers: z.boolean().optional().default(true)
      }
    },
    async ({ bankId, includeAnswers }) => {
      try {
        const detail = getQuizBankDetail(root, bankId);
        if (!detail) return errText(new Error(`Quiz bank not found: ${bankId}`));
        if (includeAnswers === false) {
          return okJson({
            meta: detail.meta,
            questions: detail.questions.map((q) => ({ ...q, answer: undefined, explanation: undefined }))
          });
        }
        return okJson(detail);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_start_round",
    {
      title: "Start a Quiz Round",
      description:
        "Build one drill round: returns questionIds in the order to answer and optionKeys (per-question display order after option shuffle). " +
        "mode='random' shuffles (default), 'ordered' follows original order. Use wrongOnly=true to drill only last-wrong questions, favoriteOnly=true for starred questions, untouchedOnly=true for never-answered questions, missingAnswerOnly=true for pending-answer questions, and types/tags to filter by question type or tag. Same seed reproduces the same round.",
      inputSchema: {
        bankId: z.string(),
        mode: z.enum(["random", "ordered"]).optional(),
        limit: z.number().int().min(1).max(500).optional(),
        wrongOnly: z.boolean().optional(),
        types: z
          .array(z.enum(["single", "multiple", "judge", "fill", "short"]))
          .optional()
          .describe("Only include these question types"),
        tags: z.array(z.string()).optional().describe("Only include questions having any of these tags"),
        favoriteOnly: z.boolean().optional().describe("Only starred (favorite) questions"),
        untouchedOnly: z.boolean().optional().describe("Only questions with no attempt yet"),
        missingAnswerOnly: z
          .boolean()
          .optional()
          .describe("Only questions with empty answer waiting to be backfilled"),
        seed: z.number().int().min(0).max(2147483647).optional(),
        shuffleOptions: z.boolean().optional()
      }
    },
    async (args) => {
      try {
        const round = startQuizRound(root, {
          bankId: args.bankId,
          mode: args.mode,
          limit: args.limit,
          wrongOnly: args.wrongOnly,
          types: args.types,
          tags: args.tags,
          favoriteOnly: args.favoriteOnly,
          untouchedOnly: args.untouchedOnly,
          missingAnswerOnly: args.missingAnswerOnly,
          seed: args.seed,
          shuffleOptions: args.shuffleOptions
        });
        return okJson(round);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_submit_answer",
    {
      title: "Submit a Quiz Answer",
      description:
        "Grade one answer (choice letters such as 'C' or ['A','C']; fill text; judge 'T'/'F' or 对/错) and persist the question's progress. Returns correct / expected / explanation / progress. For pending-answer questions (answer:[]), nothing is graded: returns correct:false and expected:[], keeps progress.lastCorrect=null and does NOT add the question to the wrong list — backfill the answer via quiz_update_question first.",
      inputSchema: {
        bankId: z.string(),
        questionId: z.string(),
        response: z.union([z.string(), z.array(z.string())])
      }
    },
    async (args) => {
      try {
        const outcome = submitQuizAnswer(root, {
          bankId: args.bankId,
          questionId: args.questionId,
          response: args.response
        });
        return okJson(outcome);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_get_progress",
    {
      title: "Get Quiz Drill Progress",
      description:
        "Read drill progress: all banks summary when bankId is omitted; otherwise that bank's summary plus wrongQuestionIds (persistent wrong book: added on wrong answer, stays until explicitly cleared in the desktop UI — re-answering correctly does not auto-remove it).",
      inputSchema: {
        bankId: z.string().optional()
      }
    },
    async ({ bankId }) => {
      try {
        if (bankId) {
          const summary = getQuizProgressSummary(root, bankId);
          if (!summary) return errText(new Error(`Quiz bank not found: ${bankId}`));
          return okJson(summary);
        }
        return okJson({ banks: listQuizBanks(root) });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_submit_short_answer",
    {
      title: "Submit a Short-Answer Response",
      description:
        "Record a subjective (short) answer's text for one question. It is NOT auto-graded: lastCorrect stays null until the user self-assesses via quiz_self_assess_short. Returns the stored response plus the reference answer.",
      inputSchema: {
        bankId: z.string(),
        questionId: z.string(),
        response: z.string()
      }
    },
    async (args) => {
      try {
        return okJson(
          submitQuizShortAnswer(root, {
            bankId: args.bankId,
            questionId: args.questionId,
            response: args.response
          })
        );
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_self_assess_short",
    {
      title: "Self-Assess a Short-Answer Question",
      description:
        "Set or change the self-assessment verdict of a previously submitted subjective answer. Does not add attempts, keeps the user's original response text, and rebalances correctCount when the verdict is flipped back and forth.",
      inputSchema: {
        bankId: z.string(),
        questionId: z.string(),
        correct: z.boolean()
      }
    },
    async (args) => {
      try {
        return okJson(
          selfAssessQuizShortAnswer(root, {
            bankId: args.bankId,
            questionId: args.questionId,
            correct: args.correct
          })
        );
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_append_questions",
    {
      title: "Append Questions to a Quiz Bank",
      description:
        "Append new question drafts to an existing bank while keeping existing questions and their drill progress. Fingerprint duplicates are skipped. " +
        QUIZ_QUESTION_DRAFT_HINT +
        " " +
        QUIZ_AGENT_IMPORT_PLAYBOOK +
        " Returns imported/dropped/duplicate counts plus per-question issues.",
      inputSchema: {
        bankId: z.string(),
        allowMissingAnswer: z
          .boolean()
          .optional()
          .describe(
            "Default false: questions without an answer are dropped. Set true to append missing-answer questions with answer:[] (reported as pending in issues)."
          ),
        questions: z.array(z.record(z.string(), z.unknown())).describe(QUIZ_QUESTION_DRAFT_HINT)
      }
    },
    async (args) => {
      try {
        return okJson(
          appendQuizQuestions(root, {
            bankId: args.bankId,
            questions: args.questions,
            allowMissingAnswer: args.allowMissingAnswer
          })
        );
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_update_question",
    {
      title: "Update One Quiz Question",
      description:
        "Patch a single question in place: only the fields you pass (stem, options, answer, explanation, tags, source) change, and existing drill progress is kept. Changing options without answer fails when stored answer keys no longer exist. Use patch.answer to backfill answers on pending-answer questions (answer:[]) imported with allowMissingAnswer=true.",
      inputSchema: {
        bankId: z.string(),
        questionId: z.string(),
        patch: z.object({
          stem: z.string().optional(),
          options: z.unknown().optional(),
          answer: z.unknown().optional(),
          explanation: z.string().optional(),
          tags: z.array(z.string()).optional(),
          source: z.string().optional()
        })
      }
    },
    async (args) => {
      try {
        return okJson(
          updateQuizQuestion(root, { bankId: args.bankId, questionId: args.questionId, patch: args.patch })
        );
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_reset_progress",
    {
      title: "Reset Quiz Progress",
      description: "Clear drill progress for one bank (optionally a single question). Returns how many progress records were cleared.",
      inputSchema: {
        bankId: z.string().optional(),
        questionId: z.string().optional()
      }
    },
    async (args) => {
      try {
        return okJson(resetQuizProgress(root, { bankId: args.bankId, questionId: args.questionId }));
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "quiz_delete_bank",
    {
      title: "Delete a Quiz Bank",
      description: "Delete a quiz bank (metadata, questions, image assets and its progress) by bankId.",
      inputSchema: { bankId: z.string() }
    },
    async ({ bankId }) => {
      try {
        return okJson(deleteQuizBank(root, bankId));
      } catch (err) {
        return errText(err);
      }
    }
  );
}
