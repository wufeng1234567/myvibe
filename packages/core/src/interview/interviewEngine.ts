/**
 * 「模拟面试」(`interview`) AI 面试官核心调度引擎：
 * - 优先自动选用高性价比 Flash 档模型（严禁默认路由高价旗舰），支持多轮压力追问、结构化四维评估与自定义出题
 * - 全程通过 `onProgress` 节流广播流式思考与正文内容，避免前端黑盒干等
 */
import crypto from "node:crypto";
import { DEFAULT_MAGPIE_MODEL, getAiGatewayConfig } from "../ai/gatewayStore.js";
import { createAbortedError, fetchGatewayModels, invokeGatewayChat, isFlashTierModel } from "../ai/magpieGateway.js";
import { extractJsonObject } from "../persona/personaReflectPrompt.js";
import {
  InterviewEvaluationSchema,
  InterviewEvaluatePayloadSchema,
  InterviewGenerateQuestionPayloadSchema,
  InterviewQuestionSchema,
  InterviewSubmitTurnPayloadSchema,
  type GatewayChatMessage,
  type InterviewCategory,
  type InterviewDifficulty,
  type InterviewEvaluation,
  type InterviewEvaluatePayload,
  type InterviewGenerateQuestionPayload,
  type InterviewQuestion,
  type InterviewSession,
  type InterviewStreamProgress,
  type InterviewStrictness,
  type InterviewSubmitTurnPayload
} from "../schemas/index.js";
import {
  createInterviewSessionId,
  createInterviewTurnId,
  getInterviewQuestionById,
  getInterviewSession,
  getInterviewSettings,
  saveCustomInterviewQuestion,
  upsertInterviewSession
} from "./interviewStore.js";

const STREAM_EMIT_INTERVAL_MS = 80;
const INTERVIEW_MAX_TOKENS = 8192;

/** 按性价比优先级解析面试模型：显式入参 > 用户持久设置 > 在线 Flash(DeepSeek 优先) > 网关默认文本模型 */
export async function resolveInterviewModel(root: string, explicitModel?: string): Promise<string> {
  const explicit = explicitModel?.trim();
  if (explicit) return explicit;

  const settings = getInterviewSettings(root);
  if (settings.defaultModel.trim()) return settings.defaultModel.trim();

  try {
    const catalog = await fetchGatewayModels(root);
    if (catalog.ok && catalog.models.length > 0) {
      const flashModels = catalog.models.filter((m) => isFlashTierModel(m));
      const deepseekFlash = flashModels.find((m) => /deepseek/i.test(m.id));
      if (deepseekFlash) return deepseekFlash.id;
      if (flashModels[0]) return flashModels[0].id;
    }
  } catch {
    // 网关离线时回退本地默认模型
  }

  const cfg = getAiGatewayConfig(root);
  const fallback = cfg.defaultTextModel?.trim() || DEFAULT_MAGPIE_MODEL;
  return /glm-5\.4/i.test(fallback) ? DEFAULT_MAGPIE_MODEL : fallback;
}

function buildInterviewerSystemPrompt(question: InterviewQuestion, strictness: InterviewStrictness, round: number): string {
  if (strictness === "guided") {
    return [
      "You are a patient, down-to-earth senior full-stack mentor coaching a beginner who has only heard of basic concepts.",
      "Reply in warm, plain everyday Chinese (<= 260 Chinese characters). Use concrete real-life analogies.",
      "CRITICAL RULES:",
      "1) NEVER dump unexplained jargon. If you mention any technical term (e.g. HTTP status code, index, cursor, token), immediately explain it in plain Chinese inside parentheses.",
      "2) If the user says they don't know or only gives a rough intuition, NEVER judge or pressure them. Affirm whatever makes sense, explain ONE small core idea clearly in 2-3 short lines, and ask ONE tiny, easy guiding question to help them take the next step.",
      "3) Keep formatting super clean with short lines so a beginner can read effortlessly.",
      "",
      `[Question] ${question.title}`,
      `[Plain Explanation] ${question.plainGuide?.whatIsIt || question.targetAbility}`,
      `[Key Steps] ${(question.plainGuide?.stepByStep?.length ? question.plainGuide.stepByStep : question.answerSkeleton).join(" | ")}`
    ].join("\n");
  }

  const tone =
    strictness === "pressure"
      ? "Be a sharp, skeptical senior staff engineer conducting an anti-vibecoding technical interview. Do not flatter or repeat the candidate's answer. Spot hand-waving, missing bounds, race conditions, or buzzword stuffing immediately."
      : "Be a practical, direct senior technical interviewer. Acknowledge what is solid in 1 short sentence, then drill into the concrete engineering gap.";

  return [
    tone,
    "Reply in crisp, natural Chinese (<= 220 Chinese characters). Never lecture at length.",
    "Structure your reply in 2 short parts:",
    "1) One-line sharpest critique of the candidate's last answer (what is missing, vague, or breaks at scale).",
    "2) One concrete follow-up question forcing the candidate to reason about bounds, failure modes, or tradeoffs.",
    `Current round: ${round}. Escalate naturally: round 1 -> scale/resource bounds, round 2 -> failure/concurrency/edge case, round 3+ -> tradeoff/monitoring/observability.`,
    "",
    `[Question] ${question.title}`,
    `[Target Ability] ${question.targetAbility}`,
    `[Suggested Follow-up Angles] ${question.followUpAngles.join(" | ")}`,
    `[Common Pitfalls to Catch] ${question.pitfalls.join(" | ")}`
  ].join("\n");
}

function buildEvaluationSystemPrompt(question: InterviewQuestion): string {
  return [
    "You are a strict AI Full-Stack technical interviewer grading a mock interview transcript.",
    "Output ONLY ONE valid JSON object (no markdown outside JSON) with this exact schema:",
    "{",
    '  "overallScore": integer 0..100,',
    '  "verdict": "pass" | "borderline" | "fail",',
    '  "scores": { "fundamentals": 0..5, "boundaries": 0..5, "tradeoffs": 0..5, "clarity": 0..5 },',
    '  "strengths": ["1 to 4 concise Chinese bullets grounded in what candidate actually said"],',
    '  "blindSpots": ["1 to 5 concrete Chinese bullets pointing out missing mechanisms, edge cases, or shallow hand-waving"],',
    '  "modelAnswer": "concise, structured Chinese reference answer (300..700 chars) covering pain point, step-by-step design, failure fallback, and tradeoff/metrics"',
    "}",
    "Grading rule: score >= 80 & verdict='pass' ONLY when candidate demonstrates real engineering depth beyond buzzwords.",
    `[Question] ${question.title}`,
    `[Target Ability] ${question.targetAbility}`,
    `[Reference Skeleton] ${question.answerSkeleton.join(" | ")}`,
    `[Known Pitfalls] ${question.pitfalls.join(" | ")}`
  ].join("\n");
}

function buildGenerateQuestionSystemPrompt(
  category?: InterviewCategory,
  difficulty?: InterviewDifficulty
): string {
  return [
    "You are an AI Full-Stack staff engineer authoring ONE sharp, anti-vibecoding interview question.",
    "Output ONLY ONE valid JSON object (no markdown outside JSON):",
    "{",
    '  "slug": "lowercase-ascii-slug-with-hyphens",',
    '  "title": "concise Chinese question title (10..80 chars)",',
    `  "category": ${category ? `"${category}"` : '"engineering_boundary" | "ai_engineering" | "fullstack_core" | "observability_security" | "data_collection" | "nestjs" | "algo_handwrite" | "system_design"'},`,
    `  "difficulty": ${difficulty ? `"${difficulty}"` : '"medium" | "hard"'},`,
    '  "tags": ["2 to 5 concise tags"],',
    '  "prompt": "realistic Chinese interviewer opening scenario (2-4 sentences, concrete numbers/constraints)",',
    '  "targetAbility": "one concise Chinese sentence stating the core underlying ability tested",',
    '  "answerSkeleton": ["3 to 5 concise Chinese steps: pain point, core design, boundary fallback, tradeoff"],',
    '  "followUpAngles": ["3 concrete Chinese follow-up drills: scale, failure mode, tradeoff"],',
    '  "pitfalls": ["2 to 4 common Chinese mistakes candidates make"]',
    "}",
    "Avoid textbook trivia; focus on real production constraints, failure modes, and underlying mechanisms."
  ].join("\n");
}

/** 提交一轮面试回答并流式获取 AI 面试官追问 */
export async function submitInterviewTurn(
  root: string,
  rawPayload: InterviewSubmitTurnPayload,
  onProgress?: (progress: InterviewStreamProgress) => void,
  signal?: AbortSignal
): Promise<{ session: InterviewSession; model: string }> {
  if (signal?.aborted) throw createAbortedError();
  const startedAt = performance.now();
  const payload = InterviewSubmitTurnPayloadSchema.parse(rawPayload);
  const question = getInterviewQuestionById(root, payload.questionId);
  if (!question) throw new Error(`未找到面试题：${payload.questionId}`);

  const settings = getInterviewSettings(root);
  const strictness = payload.strictness ?? settings.strictness;
  const reasoningEffort = payload.reasoningEffort?.trim() || settings.reasoningEffort.trim() || undefined;
  const model = await resolveInterviewModel(root, payload.model);
  const nowIso = new Date().toISOString();

  let session = payload.sessionId ? getInterviewSession(root, payload.sessionId) : null;
  if (!session) {
    session = {
      id: createInterviewSessionId(),
      questionId: question.id,
      status: "in_progress",
      strictness,
      turns: [
        {
          id: createInterviewTurnId(),
          role: "interviewer",
          content: question.prompt,
          createdAt: nowIso
        }
      ],
      startedAt: nowIso,
      updatedAt: nowIso,
      elapsedSeconds: payload.elapsedSeconds ?? 0
    };
  }

  const candidateTurn = {
    id: createInterviewTurnId(),
    role: "candidate" as const,
    content: payload.answer,
    createdAt: nowIso
  };
  // 重生成上一条追问：仅当末尾是「候选人 + 面试官」两轮时裁掉，避免 sessions.json 留存重复轮次
  const prevTurns = session.turns;
  const canReplaceLast =
    payload.replaceLastTurn === true &&
    prevTurns.length >= 2 &&
    prevTurns[prevTurns.length - 1]?.role === "interviewer" &&
    prevTurns[prevTurns.length - 2]?.role === "candidate";
  const baseTurns = canReplaceLast ? prevTurns.slice(0, -2) : prevTurns;
  session = {
    ...session,
    strictness,
    turns: [...baseTurns, candidateTurn],
    updatedAt: nowIso,
    elapsedSeconds: Math.max(session.elapsedSeconds, payload.elapsedSeconds ?? 0)
  };

  // 轮次按裁掉旧问答后的真实轮次计算，避免同轮重复追问
  const candidateRounds = session.turns.filter((t) => t.role === "candidate").length;
  // 完整记录持久化上限放宽到 200 条，但发给模型的上下文只保留首轮题面 + 最近 30 条，避免超长对话拖慢响应与推高成本
  const firstTurn = session.turns[0];
  const contextTurns =
    session.turns.length > 31 && firstTurn
      ? [firstTurn, ...session.turns.slice(-30)]
      : session.turns;
  const messages: GatewayChatMessage[] = [
    { role: "system", content: buildInterviewerSystemPrompt(question, strictness, candidateRounds) },
    ...contextTurns.map((t) => ({
      role: (t.role === "interviewer" ? "assistant" : "user") as "assistant" | "user",
      content: t.content
    }))
  ];

  const emit = (patch: Omit<InterviewStreamProgress, "kind" | "model" | "elapsedMs" | "requestId">) => {
    if (!onProgress || signal?.aborted) return;
    onProgress({
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
      kind: "reply",
      model,
      elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
      ...patch
    });
  };

  let lastEmitAt = -STREAM_EMIT_INTERVAL_MS;
  let lastPhase: "thinking" | "streaming" | "" = "";

  try {
    emit({ phase: "thinking", partialContent: "", reasoningContent: "" });
    const res = await invokeGatewayChat(root, {
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      messages,
      temperature: 0.4,
      maxTokens: INTERVIEW_MAX_TOKENS,
      ...(signal ? { signal } : {}),
      onStream: (stream) => {
        const now = performance.now();
        const phase: "thinking" | "streaming" = stream.phase === "thinking" ? "thinking" : "streaming";
        if (phase === lastPhase && now - lastEmitAt < STREAM_EMIT_INTERVAL_MS) return;
        lastPhase = phase;
        lastEmitAt = now;
        emit({ phase, partialContent: stream.content, reasoningContent: stream.reasoningContent });
      }
    });
    if (signal?.aborted) throw createAbortedError();

    const replyText = res.content.trim() || "请进一步说明你在数据量扩大 100 倍或下游超时时的具体兜底方案。";
    const replyAt = new Date().toISOString();
    const updatedSession: InterviewSession = {
      ...session,
      turns: [
        ...session.turns,
        {
          id: createInterviewTurnId(),
          role: "interviewer",
          content: replyText,
          createdAt: replyAt
        }
      ],
      updatedAt: replyAt
    };
    upsertInterviewSession(root, updatedSession);
    emit({ phase: "done", partialContent: replyText, reasoningContent: res.reasoningContent ?? "" });
    return { session: updatedSession, model };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", partialContent: "", reasoningContent: "", errorMessage: msg });
    throw err;
  }
}

/** 结束本场模拟面试并生成四维评分与复盘报告 */
export async function evaluateInterviewSession(
  root: string,
  rawPayload: InterviewEvaluatePayload,
  onProgress?: (progress: InterviewStreamProgress) => void,
  signal?: AbortSignal
): Promise<{ session: InterviewSession; evaluation: InterviewEvaluation; model: string }> {
  if (signal?.aborted) throw createAbortedError();
  const startedAt = performance.now();
  const payload = InterviewEvaluatePayloadSchema.parse(rawPayload);
  const session = getInterviewSession(root, payload.sessionId);
  if (!session) throw new Error(`未找到面试会话：${payload.sessionId}`);
  const question = getInterviewQuestionById(root, session.questionId);
  if (!question) throw new Error(`未找到面试题：${session.questionId}`);

  const candidateCount = session.turns.filter((t) => t.role === "candidate").length;
  if (candidateCount === 0) {
    throw new Error("请至少回答一轮后再生成面试评估报告");
  }

  const reasoningEffort =
    payload.reasoningEffort?.trim() || getInterviewSettings(root).reasoningEffort.trim() || undefined;
  const model = await resolveInterviewModel(root, payload.model);
  const transcript = session.turns
    .map((t) => `${t.role === "interviewer" ? "面试官" : "候选人"}：${t.content}`)
    .join("\n\n");

  const emit = (patch: Omit<InterviewStreamProgress, "kind" | "model" | "elapsedMs" | "requestId">) => {
    if (!onProgress || signal?.aborted) return;
    onProgress({
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
      kind: "evaluate",
      model,
      elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
      ...patch
    });
  };

  let lastEmitAt = -STREAM_EMIT_INTERVAL_MS;
  try {
    emit({ phase: "thinking", partialContent: "", reasoningContent: "" });
    const res = await invokeGatewayChat(root, {
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      messages: [
        { role: "system", content: buildEvaluationSystemPrompt(question) },
        { role: "user", content: `Evaluate this interview transcript:\n\n${transcript}` }
      ],
      temperature: 0.2,
      maxTokens: INTERVIEW_MAX_TOKENS,
      ...(signal ? { signal } : {}),
      onStream: (stream) => {
        const now = performance.now();
        if (now - lastEmitAt < STREAM_EMIT_INTERVAL_MS) return;
        lastEmitAt = now;
        emit({
          phase: stream.phase === "thinking" ? "thinking" : "streaming",
          partialContent: stream.content,
          reasoningContent: stream.reasoningContent
        });
      }
    });
    if (signal?.aborted) throw createAbortedError();

    const parsedRaw = extractJsonObject(res.content, "模型未返回合法 JSON 对象") as Record<string, unknown>;
    const evaluation = InterviewEvaluationSchema.parse({
      ...parsedRaw,
      evaluatedAt: new Date().toISOString(),
      model
    });
    if (signal?.aborted) throw createAbortedError();

    const completed: InterviewSession = {
      ...session,
      status: "completed",
      evaluation,
      updatedAt: evaluation.evaluatedAt,
      elapsedSeconds: Math.max(session.elapsedSeconds, payload.elapsedSeconds ?? 0)
    };
    upsertInterviewSession(root, completed);
    emit({ phase: "done", partialContent: "", reasoningContent: res.reasoningContent ?? "" });
    return { session: completed, evaluation, model };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", partialContent: "", reasoningContent: "", errorMessage: msg });
    throw err;
  }
}

/** AI 按指定主题生成 1 道自定义反 vibecoding 面试题并落盘 */
export async function generateInterviewQuestion(
  root: string,
  rawPayload: InterviewGenerateQuestionPayload,
  onProgress?: (progress: InterviewStreamProgress) => void,
  signal?: AbortSignal
): Promise<{ question: InterviewQuestion; model: string }> {
  if (signal?.aborted) throw createAbortedError();
  const startedAt = performance.now();
  const payload = InterviewGenerateQuestionPayloadSchema.parse(rawPayload);
  const reasoningEffort =
    payload.reasoningEffort?.trim() || getInterviewSettings(root).reasoningEffort.trim() || undefined;
  const model = await resolveInterviewModel(root, payload.model);

  const emit = (patch: Omit<InterviewStreamProgress, "kind" | "model" | "elapsedMs" | "requestId">) => {
    if (!onProgress || signal?.aborted) return;
    onProgress({
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
      kind: "generate",
      model,
      elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
      ...patch
    });
  };

  let lastEmitAt = -STREAM_EMIT_INTERVAL_MS;
  try {
    emit({ phase: "thinking", partialContent: "", reasoningContent: "" });
    const res = await invokeGatewayChat(root, {
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      messages: [
        { role: "system", content: buildGenerateQuestionSystemPrompt(payload.category, payload.difficulty) },
        { role: "user", content: `Topic / weak area to drill: ${payload.topic}` }
      ],
      temperature: 0.4,
      maxTokens: INTERVIEW_MAX_TOKENS,
      ...(signal ? { signal } : {}),
      onStream: (stream) => {
        const now = performance.now();
        if (now - lastEmitAt < STREAM_EMIT_INTERVAL_MS) return;
        lastEmitAt = now;
        emit({
          phase: stream.phase === "thinking" ? "thinking" : "streaming",
          partialContent: stream.content,
          reasoningContent: stream.reasoningContent
        });
      }
    });
    if (signal?.aborted) throw createAbortedError();

    const rawObj = extractJsonObject(res.content, "模型未返回合法 JSON 对象") as Record<string, unknown>;
    const rawSlug = String(rawObj.slug || "custom-topic")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
    const id = `custom-${rawSlug || "drill"}-${crypto.randomBytes(2).toString("hex")}`;

    const question = InterviewQuestionSchema.parse({
      id,
      title: rawObj.title,
      category: payload.category ?? rawObj.category ?? "engineering_boundary",
      difficulty: payload.difficulty ?? rawObj.difficulty ?? "medium",
      sourceType: "ai_generated",
      tags: Array.isArray(rawObj.tags) ? rawObj.tags : [],
      prompt: rawObj.prompt,
      targetAbility: rawObj.targetAbility,
      answerSkeleton: rawObj.answerSkeleton,
      followUpAngles: rawObj.followUpAngles,
      pitfalls: rawObj.pitfalls,
      createdAt: new Date().toISOString()
    });

    if (signal?.aborted) throw createAbortedError();
    const saved = saveCustomInterviewQuestion(root, question);
    emit({ phase: "done", partialContent: saved.title, reasoningContent: res.reasoningContent ?? "" });
    return { question: saved, model };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", partialContent: "", reasoningContent: "", errorMessage: msg });
    throw err;
  }
}
