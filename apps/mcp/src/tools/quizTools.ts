/**
 * 「题库刷题」(`quiz`) MCP 工具注册：
 * 面向大肥鱼 / 反重力等宿主 Agent：Agent 负责读取用户上传的 Word / PDF 并抽取题目与图片，
 * 再调用 quiz_import_bank 入库；用户可在 MyVibe 刷题页签作答，也可由 Agent 用
 * quiz_start_round / quiz_submit_answer 领着刷。
 * 注意：供模型读取的运行时字段（title / description）严格保持纯英文。
 */
import fs from "node:fs";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  appendQuizQuestions,
  clearQuizWrongBook,
  deleteQuizBank,
  deleteQuizQuestion,
  exportQuizBankJson,
  exportQuizDocument,
  getQuizBankDetail,
  getQuizProgressSummary,
  getQuizSettings,
  listQuizBanks,
  resetQuizProgress,
  importQuizBank,
  saveQuizSettings,
  selfAssessQuizShortAnswer,
  startQuizRound,
  submitQuizAnswer,
  submitQuizShortAnswer,
  toggleQuizFavorite,
  updateQuizBankMeta,
  updateQuizQuestion
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

const QUIZ_QUESTION_DRAFT_HINT =
  'Question drafts: {type?: "single"|"multiple"|"judge"|"fill"|"short", stem, options?, answer?, fillBlanks?, explanation?, images?, source?, tags?, groupId?, groupTitle?, groupContext?}. Keep type to the 5 primitives; for short subjective items attach ONE standard subtype tag in tags ("简答题"|"编程题"|"计算题"|"设计题"|"论述题"|"案例分析"|"作图题"|"翻译题"|"写作题"). Do NOT put "单选题"|"多选题"|"判断题"|"填空题" or bank-wide provenance (e.g. teacher/source labels) in per-question tags—use bank-level tags/sourceFile instead. For composite/passage-based problems, flatten each sub-question into its own item sharing groupId (plus groupTitle/groupContext) so grading, wrong-book, and grouped shuffling stay accurate. Judge normalizes to T/F; multi-blank fill uses fillBlanks (2..16) with "|" per-blank synonyms; omit answer only when allowMissingAnswer=true.';

const QUIZ_AGENT_IMPORT_PLAYBOOK =
  "Import tips: convert formulas to LaTeX ($...$/$$...$$) and attach only numbered figures in images; for large exams split extraction across subagents returning JSON drafts and call quiz_import_bank once (never call quiz_append_questions concurrently); set allowMissingAnswer=true for keyless exams and backfill via quiz_update_question.";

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
        "Create or replace a quiz question bank from extracted question drafts (images copied into quiz assets automatically). " +
        QUIZ_AGENT_IMPORT_PLAYBOOK +
        " Returns imported/dropped/duplicate counts plus per-question issues.",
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
            "Default false: drops unanswered items. Set true to store pending-answer items with answer:[] for later backfill."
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
        "Read one quiz bank's metadata and paginated questions (default offset=0, limit=50, max 200). Set includeQuestions=false for metadata + totalQuestions only, or includeAnswers=false to hide answers.",
      inputSchema: {
        bankId: z.string().describe("Quiz bank ID"),
        includeAnswers: z.boolean().optional().default(true).describe("Include answers and explanations (default true)"),
        includeQuestions: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include paginated questions array; set false for metadata + totalQuestions only"),
        offset: z.number().int().min(0).optional().default(0).describe("Pagination offset (default 0)"),
        limit: z.number().int().min(1).max(200).optional().default(50).describe("Page size (default 50, max 200)")
      }
    },
    async ({ bankId, includeAnswers, includeQuestions, offset, limit }) => {
      try {
        const detail = getQuizBankDetail(root, bankId);
        if (!detail) return errText(new Error(`Quiz bank not found: ${bankId}`));
        const totalQuestions = detail.questions.length;
        if (includeQuestions === false) {
          return okJson({ meta: detail.meta, totalQuestions });
        }
        const sliced = detail.questions.slice(offset, offset + limit);
        const hasMore = offset + sliced.length < totalQuestions;
        const questions =
          includeAnswers === false
            ? sliced.map((q) => ({ ...q, answer: undefined, explanation: undefined }))
            : sliced;
        return okJson({
          meta: detail.meta,
          totalQuestions,
          offset,
          limit,
          hasMore,
          questions
        });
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
        "Append new question drafts to an existing bank while keeping existing questions and drill progress (fingerprint duplicates skipped). Never call concurrently on the same bank. Returns imported/dropped/duplicate counts plus issues.",
      inputSchema: {
        bankId: z.string(),
        allowMissingAnswer: z
          .boolean()
          .optional()
          .describe("Default false: drops unanswered items. Set true to append pending-answer items with answer:[]."),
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

  server.registerTool(
    "quiz_manage_bank",
    {
      title: "Manage Quiz Bank Metadata, Questions, Favorites, Wrong Book, Export & Settings",
      description:
        "Consolidated quiz management tool supporting update_meta, delete_question, toggle_favorite, clear_wrong_book, export_bank (json/docx/pdf), get_settings, and save_settings.",
      inputSchema: {
        action: z
          .enum([
            "update_meta",
            "delete_question",
            "toggle_favorite",
            "clear_wrong_book",
            "export_bank",
            "get_settings",
            "save_settings"
          ])
          .describe("Quiz management action to execute"),
        bankId: z
          .string()
          .optional()
          .describe("Target quiz bank ID (required for all actions except get_settings / save_settings)"),
        questionId: z
          .string()
          .optional()
          .describe("Target question ID (required for delete_question / toggle_favorite; optional for clear_wrong_book)"),
        name: z.string().optional().describe("Updated bank name for action='update_meta'"),
        description: z.string().optional().describe("Updated bank description for action='update_meta'"),
        tags: z.array(z.string()).optional().describe("Updated bank tags for action='update_meta'"),
        favorite: z.boolean().optional().describe("Explicit star state for action='toggle_favorite'; omit to toggle"),
        format: z
          .enum(["json", "docx", "pdf"])
          .optional()
          .default("json")
          .describe("Export format for action='export_bank' (default 'json')"),
        variant: z
          .enum(["blank", "with-answers", "answer-only"])
          .optional()
          .default("with-answers")
          .describe("Document variant for docx/pdf export (default 'with-answers')"),
        embedImages: z
          .boolean()
          .optional()
          .default(true)
          .describe("Embed local images as data URLs for JSON export (default true)"),
        outputPath: z
          .string()
          .optional()
          .describe("Destination file path for export_bank (required for docx/pdf; optional for json)"),
        overwrite: z
          .boolean()
          .optional()
          .default(false)
          .describe("Allow overwriting an existing file at outputPath (default false)"),
        settings: z
          .object({
            shuffleQuestions: z.boolean().optional(),
            shuffleOptions: z.boolean().optional(),
            answerMode: z.enum(["practice", "exam", "review"]).optional(),
            viewMode: z.enum(["waterfall", "single"]).optional(),
            roundLimit: z.number().int().min(0).max(500).optional(),
            selectedTypes: z.array(z.string()).optional(),
            lastBankId: z.string().max(64).optional()
          })
          .optional()
          .describe("Settings patch for action='save_settings'")
      }
    },
    async (args) => {
      try {
        switch (args.action) {
          case "update_meta": {
            if (!args.bankId?.trim()) throw new Error("Parameter 'bankId' is required for action='update_meta'.");
            const meta = updateQuizBankMeta(root, {
              bankId: args.bankId.trim(),
              name: args.name,
              description: args.description,
              tags: args.tags
            });
            return okJson({ action: args.action, meta });
          }
          case "delete_question": {
            if (!args.bankId?.trim() || !args.questionId?.trim()) {
              throw new Error("Parameters 'bankId' and 'questionId' are required for action='delete_question'.");
            }
            const res = deleteQuizQuestion(root, {
              bankId: args.bankId.trim(),
              questionId: args.questionId.trim()
            });
            return okJson({ action: args.action, bankId: args.bankId.trim(), questionId: args.questionId.trim(), ...res });
          }
          case "toggle_favorite": {
            if (!args.bankId?.trim() || !args.questionId?.trim()) {
              throw new Error("Parameters 'bankId' and 'questionId' are required for action='toggle_favorite'.");
            }
            const res = toggleQuizFavorite(root, {
              bankId: args.bankId.trim(),
              questionId: args.questionId.trim(),
              favorite: args.favorite
            });
            return okJson({ action: args.action, ...res });
          }
          case "clear_wrong_book": {
            if (!args.bankId?.trim()) throw new Error("Parameter 'bankId' is required for action='clear_wrong_book'.");
            const res = clearQuizWrongBook(root, {
              bankId: args.bankId.trim(),
              ...(args.questionId !== undefined ? { questionId: args.questionId } : {})
            });
            return okJson({ action: args.action, bankId: args.bankId.trim(), ...res });
          }
          case "export_bank": {
            if (!args.bankId?.trim()) throw new Error("Parameter 'bankId' is required for action='export_bank'.");
            const bankId = args.bankId.trim();
            if (args.format === "docx" || args.format === "pdf") {
              if (!args.outputPath?.trim()) {
                throw new Error("Parameter 'outputPath' is required when exporting docx/pdf.");
              }
              const doc = await exportQuizDocument(root, { bankId, format: args.format, variant: args.variant });
              const outAbs = path.resolve(args.outputPath.trim());
              if (fs.existsSync(outAbs) && !args.overwrite) {
                throw new Error(`Destination file already exists: ${outAbs}. Pass overwrite=true to replace it.`);
              }
              fs.mkdirSync(path.dirname(outAbs), { recursive: true });
              fs.writeFileSync(outAbs, doc.buffer);
              return okJson({
                action: args.action,
                format: doc.format,
                variant: doc.variant,
                outputPath: outAbs,
                filename: doc.filename,
                sizeBytes: doc.buffer.length,
                questionCount: doc.questionCount,
                imageCount: doc.imageCount,
                warnings: doc.warnings
              });
            }
            const exported = exportQuizBankJson(root, bankId, { embedImages: args.embedImages });
            if (args.outputPath?.trim()) {
              const outAbs = path.resolve(args.outputPath.trim());
              if (fs.existsSync(outAbs) && !args.overwrite) {
                throw new Error(`Destination file already exists: ${outAbs}. Pass overwrite=true to replace it.`);
              }
              fs.mkdirSync(path.dirname(outAbs), { recursive: true });
              fs.writeFileSync(outAbs, `${JSON.stringify(exported.data, null, 2)}\n`, "utf8");
              return okJson({
                action: args.action,
                format: "json",
                outputPath: outAbs,
                filename: exported.filename,
                questionCount: exported.data.questions.length,
                imageCount: exported.imageCount,
                warnings: exported.warnings
              });
            }
            return okJson({ action: args.action, format: "json", ...exported });
          }
          case "get_settings": {
            return okJson({ action: args.action, settings: getQuizSettings(root) });
          }
          case "save_settings": {
            if (!args.settings) throw new Error("Parameter 'settings' is required for action='save_settings'.");
            return okJson({ action: args.action, settings: saveQuizSettings(root, args.settings) });
          }
        }
      } catch (err) {
        return errText(err);
      }
    }
  );
}
