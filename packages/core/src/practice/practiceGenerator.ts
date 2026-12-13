/**
 * 「古法编程」(`practice`) AI 文档出题生成器主调度模块：
 * - 基于 Vault 文档 / 四层知识笔记与主题提示词，优先选用 Flash 档低成本模型流式生成结构化练习题
 * - 每题均经过 `AiGeneratedPracticeProblemSchema` 校验与真实 `judgePracticeCode` 沙箱验题（含 1 轮精确反馈自动修复）
 * - 验题全过方可写入 `custom-problems.json`，不通过则发 `error` 事件并抛错且不污染本地题库
 */
import { invokeGatewayChat } from "../ai/magpieGateway.js";
import {
  GeneratePracticePayloadSchema,
  PracticeProblemSchema,
  type GatewayChatMessage,
  type GeneratePracticePayload,
  type GeneratePracticePhase,
  type GeneratePracticeProgress,
  type PracticeProblem
} from "../schemas/index.js";
import {
  PRACTICE_GEN_SYSTEM_PROMPT,
  buildGenerationUserPrompt,
  buildRepairMessages,
  buildUniquePracticeId,
  collectSourceDigest,
  resolveGenerationModel,
  verifyPracticeCandidate,
  type VerifyConstraints
} from "./practiceGeneratorHelpers.js";
import {
  deleteCustomPracticeProblem,
  getPracticeSettings,
  listPracticeProblems,
  saveCustomPracticeProblem
} from "./practiceStore.js";

const STREAM_EMIT_INTERVAL_MS = 80;

/** AI 批量出题最终汇总结果 */
export interface GeneratePracticeResult {
  problems: PracticeProblem[];
  model: string;
  repairedCount: number;
  durationMs: number;
  warnings: string[];
}

/**
 * 基于已选 Vault 文档、四层笔记与/或主题提示词，流式调用 AI 网关生成并沙箱验题后落盘「古法编程」自定义练习题。
 * 批量出题（`count > 1`）先逐题完成生成、通过 `usedTitles` 约束后题去重并跑通沙箱验题，全部通过后再原子写盘，确保中途失败不留半成品残留。
 */
export async function generatePracticeFromSources(
  root: string,
  payload: GeneratePracticePayload,
  onProgress?: (progress: GeneratePracticeProgress) => void
): Promise<GeneratePracticeResult> {
  const startedAt = performance.now();
  const input = GeneratePracticePayloadSchema.parse(payload);
  const sourceRefsInput = input.sourceRefs ?? [];
  const focusTopic = input.focusTopic?.trim() ?? "";
  const topicPrompt = input.topicPrompt?.trim() ?? "";
  if (sourceRefsInput.length === 0 && !focusTopic && !topicPrompt) {
    throw new Error("请至少选择一篇知识文档或填写练习主题/出题要求（focusTopic / topicPrompt）。");
  }

  const settings = getPracticeSettings(root);
  const count = Math.min(3, Math.max(1, input.count ?? settings.defaultCount ?? 1));
  const requestId = input.requestId?.trim() || undefined;
  const reasoningEffort = input.reasoningEffort?.trim() || settings.generationReasoningEffort.trim() || undefined;
  const targetDifficulty = input.difficulty ?? settings.defaultDifficulty;
  const model = await resolveGenerationModel(root, input.model, settings);

  const emitProgress = (patch: {
    phase: GeneratePracticePhase;
    currentIndex?: number;
    totalCount?: number;
    partialContent?: string;
    reasoningContent?: string;
    problemIds?: string[];
    errorMessage?: string;
  }): void => {
    if (!onProgress) return;
    onProgress({
      ...(requestId ? { requestId } : {}),
      phase: patch.phase,
      model,
      ...(patch.currentIndex !== undefined ? { currentIndex: patch.currentIndex } : {}),
      ...(patch.totalCount !== undefined ? { totalCount: patch.totalCount } : {}),
      partialContent: patch.partialContent ?? "",
      reasoningContent: patch.reasoningContent ?? "",
      elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
      ...(patch.problemIds ? { problemIds: patch.problemIds } : {}),
      ...(patch.errorMessage ? { errorMessage: patch.errorMessage } : {})
    });
  };

  let progressStarted = false;
  const savedProblems: PracticeProblem[] = [];
  try {
    progressStarted = true;
    emitProgress({ phase: "reading_docs", currentIndex: 0, totalCount: count });

    const { digestText, resolvedRefs, warnings } = await collectSourceDigest(
      root,
      sourceRefsInput,
      Boolean(focusTopic || topicPrompt)
    );

    const existingProblems = listPracticeProblems(root);
    const existingIds = new Set(existingProblems.map((p) => p.id));
    const verifiedProblems: PracticeProblem[] = [];
    // 将同分类与现有题目标题纳入防重种子（上限 20 条），同时保留批内新生成标题不被裁掉
    const prioritizedExisting = input.category
      ? [
          ...existingProblems.filter((p) => p.category === input.category),
          ...existingProblems.filter((p) => p.category !== input.category)
        ]
      : existingProblems;
    const seededExistingTitles = Array.from(new Set(prioritizedExisting.map((p) => p.title))).slice(0, 20);
    const batchTitles: string[] = [];
    let repairedCount = 0;

    for (let idx = 0; idx < count; idx += 1) {
      const usedTitles = Array.from(new Set([...batchTitles, ...seededExistingTitles]));
      const baseMessages: GatewayChatMessage[] = [
        { role: "system", content: PRACTICE_GEN_SYSTEM_PROMPT },
        {
          role: "user",
          content: buildGenerationUserPrompt({
            idx,
            count,
            focusTopic,
            topicPrompt,
            category: input.category,
            difficulty: targetDifficulty,
            judgeMode: input.judgeMode,
            digestText,
            usedTitles
          })
        }
      ];

      const streamState: {
        lastAt: number;
        lastPhase: "thinking" | "generating" | "";
        sawStream: boolean;
      } = { lastAt: -STREAM_EMIT_INTERVAL_MS, lastPhase: "", sawStream: false };

      const chatRes = await invokeGatewayChat(root, {
        model,
        ...(reasoningEffort ? { reasoningEffort } : {}),
        messages: baseMessages,
        temperature: 0.3,
        maxTokens: 6144,
        onStream: (stream) => {
          streamState.sawStream = true;
          const now = performance.now();
          const phase: "thinking" | "generating" = stream.phase === "thinking" ? "thinking" : "generating";
          if (phase === streamState.lastPhase && now - streamState.lastAt < STREAM_EMIT_INTERVAL_MS) return;
          streamState.lastPhase = phase;
          streamState.lastAt = now;
          emitProgress({
            phase,
            currentIndex: idx + 1,
            totalCount: count,
            partialContent: stream.content,
            reasoningContent: stream.reasoningContent
          });
        }
      });

      if (!streamState.sawStream || streamState.lastPhase !== "generating") {
        emitProgress({
          phase: "generating",
          currentIndex: idx + 1,
          totalCount: count,
          partialContent: chatRes.content,
          reasoningContent: chatRes.reasoningContent ?? ""
        });
      }

      emitProgress({ phase: "verifying", currentIndex: idx + 1, totalCount: count });
      const constraints: VerifyConstraints = {
        category: input.category,
        difficulty: targetDifficulty,
        judgeMode: input.judgeMode
      };
      let verify = await verifyPracticeCandidate(root, chatRes.content, resolvedRefs, constraints);

      if (!verify.ok) {
        repairedCount += 1;
        emitProgress({ phase: "repairing", currentIndex: idx + 1, totalCount: count });

        let lastRepairAt = -STREAM_EMIT_INTERVAL_MS;
        const repairRes = await invokeGatewayChat(root, {
          model,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          messages: buildRepairMessages(baseMessages, chatRes.content, verify.feedback),
          temperature: 0.2,
          maxTokens: 6144,
          onStream: (stream) => {
            const now = performance.now();
            if (now - lastRepairAt < STREAM_EMIT_INTERVAL_MS) return;
            lastRepairAt = now;
            emitProgress({
              phase: "repairing",
              currentIndex: idx + 1,
              totalCount: count,
              partialContent: stream.content,
              reasoningContent: stream.reasoningContent
            });
          }
        });

        emitProgress({ phase: "verifying", currentIndex: idx + 1, totalCount: count });
        verify = await verifyPracticeCandidate(root, repairRes.content, resolvedRefs, constraints);
        if (!verify.ok) {
          throw new Error(`AI 生成题目验题失败（经 1 次自动修复仍未通过）：${verify.feedback}`);
        }
      }

      const verified = verify.problem;
      const nowIso = new Date().toISOString();
      const finalProblem = PracticeProblemSchema.parse({
        id: buildUniquePracticeId(verified.slugHint, verified.title, existingIds),
        title: verified.title,
        category: verified.category,
        difficulty: verified.difficulty,
        judgeMode: verified.judgeMode,
        sourceType: "ai_generated",
        sourceRefs: resolvedRefs,
        summary: verified.summary,
        promptMarkdown: verified.promptMarkdown,
        hints: verified.hints,
        tags: verified.tags,
        starterCode: verified.starterCode,
        ...(verified.entryExport ? { entryExport: verified.entryExport } : {}),
        forbidAny: true,
        ...(verified.timeoutMs !== undefined ? { timeoutMs: verified.timeoutMs } : {}),
        testCases: verified.testCases,
        referenceSolution: verified.referenceSolution,
        solutionNotes: verified.solutionNotes,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      verifiedProblems.push(finalProblem);
      batchTitles.push(finalProblem.title);
    }

    for (let i = 0; i < verifiedProblems.length; i += 1) {
      emitProgress({ phase: "saving", currentIndex: i + 1, totalCount: count });
      const saved = saveCustomPracticeProblem(root, verifiedProblems[i]!);
      savedProblems.push(saved);
    }

    emitProgress({
      phase: "done",
      currentIndex: count,
      totalCount: count,
      problemIds: savedProblems.map((p) => p.id)
    });

    return {
      problems: savedProblems,
      model,
      repairedCount,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      warnings
    };
  } catch (err) {
    // 若落盘阶段中途异常，回滚同批次已写盘题目，避免留下半成品残余
    for (const saved of savedProblems) {
      try {
        deleteCustomPracticeProblem(root, saved.id);
      } catch {
        // 回滚异常不掩盖原始错误
      }
    }
    const errorMessage = err instanceof Error ? err.message : String(err);
    if (progressStarted) {
      emitProgress({ phase: "error", errorMessage });
    }
    throw err;
  }
}
