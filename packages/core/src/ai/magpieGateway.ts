/**
 * Magpie & OpenAI 兼容统一多模态大模型网关基座：
 * - 实时拉取网关 `/v1/models` 目录并精准识别 `modalities.input`（区分 text / image / video / pdf 多模态能力）
 * - 自动按 `provider/model`（如 auto / workbuddy）分组与排序，支持多模态路由与纯文本门禁拦截
 * - 统一封装 `/v1/chat/completions` 多模态报文（text / image_url / file pdf_data / reasoning_effort）
 */
import crypto from "node:crypto";
import type {
  AiGatewayConfig,
  GatewayCatalogResult,
  GatewayChatRequest,
  GatewayChatResponse,
  GatewayModelInfo,
  GatewayModelPricing,
  ModelInputModality
} from "../schemas/index.js";
import {
  DEFAULT_MAGPIE_API_KEY,
  getAiGatewayConfig,
  normalizeGatewayBaseUrl,
  saveAiGatewayConfig
} from "./gatewayStore.js";

const CATALOG_CACHE_TTL_MS = 60_000;
const catalogCache = new Map<string, { ts: number; result: GatewayCatalogResult }>();

const VALID_INPUT_MODALITIES = new Set<ModelInputModality>(["text", "image", "video", "pdf", "audio"]);
const REASONING_LEVEL_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

function resolveClosestReasoningLevel(
  desired: string | undefined,
  supported: string[]
): string | undefined {
  if (!desired || supported.length === 0) return undefined;
  if (supported.includes(desired)) return desired;
  const targetIdx = REASONING_LEVEL_ORDER.indexOf(desired.toLowerCase());
  if (targetIdx < 0) return supported[0];

  let best = supported[0];
  let bestDist = Infinity;
  for (const lv of supported) {
    const idx = REASONING_LEVEL_ORDER.indexOf(lv.toLowerCase());
    const dist = idx < 0 ? REASONING_LEVEL_ORDER.length : Math.abs(idx - targetIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = lv;
    }
  }
  return best;
}

/** 判断是否为高性价比轻量 Flash/Lite/Mini 档模型（排除 Pro/Opus/GLM-5.4 等高价旗舰） */
export function isFlashTierModel(m: Pick<GatewayModelInfo, "id" | "displayName">): boolean {
  const hay = `${m.id} ${m.displayName}`.toLowerCase();
  if (/glm-5\.4|\b(pro|opus|ultra)\b/.test(hay) && !hay.includes("flash")) return false;
  return /flash|\blite\b|\bmini\b/.test(hay);
}

export function clearGatewayCatalogCache(): void {
  catalogCache.clear();
}

function normalizeModalityToken(raw: unknown): ModelInputModality | null {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "file" || s === "document" || s === "pdf") return "pdf";
  if (s === "vision" || s === "image") return "image";
  if (VALID_INPUT_MODALITIES.has(s as ModelInputModality)) return s as ModelInputModality;
  return null;
}

function parsePerMillionPrice(rawVal: unknown): number | undefined {
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.round(num * 1_000_000 * 1000) / 1000;
}

/** 解析网关模型返回的按 token 计费元数据并折算为百万 token 美元单价 */
export function parseModelPricing(rawPricing: unknown): GatewayModelPricing | undefined {
  if (!rawPricing || typeof rawPricing !== "object") return undefined;
  const obj = rawPricing as Record<string, unknown>;
  const promptPerMillion = parsePerMillionPrice(obj.prompt ?? obj.input);
  const completionPerMillion = parsePerMillionPrice(obj.completion ?? obj.output);
  const cacheReadPerMillion = parsePerMillionPrice(obj.input_cache_read ?? obj.cache_read);
  if (
    promptPerMillion === undefined &&
    completionPerMillion === undefined &&
    cacheReadPerMillion === undefined
  ) {
    return undefined;
  }
  return {
    ...(promptPerMillion !== undefined ? { promptPerMillion } : {}),
    ...(completionPerMillion !== undefined ? { completionPerMillion } : {}),
    ...(cacheReadPerMillion !== undefined ? { cacheReadPerMillion } : {})
  };
}

/** 解析 Magpie / OpenRouter / OpenAI 兼容网关返回的单条模型元数据并判定多模态能力 */
export function parseGatewayModelEntry(raw: Record<string, unknown>): GatewayModelInfo {
  const id = String(raw.id || "").trim();
  const slashIdx = id.indexOf("/");
  const ownedBy = String(raw.owned_by || (slashIdx > 0 ? id.slice(0, slashIdx) : "default")).trim();
  const providerGroup = slashIdx > 0 ? id.slice(0, slashIdx) : ownedBy || "default";
  const displayName = String(raw.display_name || raw.name || id).trim() || id;
  const magpieLabel = typeof raw.magpie_label === "string" ? raw.magpie_label.trim() : undefined;

  const modalitiesObj = (raw.modalities && typeof raw.modalities === "object"
    ? raw.modalities
    : null) as { input?: unknown[]; output?: unknown[] } | null;
  const archObj = (raw.architecture && typeof raw.architecture === "object"
    ? raw.architecture
    : null) as { input_modalities?: unknown[]; output_modalities?: unknown[] } | null;

  const rawInputs: unknown[] = [];
  if (Array.isArray(modalitiesObj?.input)) rawInputs.push(...modalitiesObj.input);
  if (Array.isArray(archObj?.input_modalities)) rawInputs.push(...archObj.input_modalities);
  if (Array.isArray(raw.input_modalities)) rawInputs.push(...raw.input_modalities);
  if (raw.vision === true || raw.multimodal === true) rawInputs.push("image");

  const inputSet = new Set<ModelInputModality>();
  for (const item of rawInputs) {
    const norm = normalizeModalityToken(item);
    if (norm) inputSet.add(norm);
  }
  if (inputSet.size === 0) {
    inputSet.add("text");
  }
  const inputModalities = [...inputSet];
  const supportsImage = inputSet.has("image");
  const supportsVideo = inputSet.has("video");
  const supportsPdf = inputSet.has("pdf");
  const supportsAudio = inputSet.has("audio");
  const isMultimodal = supportsImage || supportsVideo || supportsPdf || supportsAudio;

  const rawOutputs = Array.isArray(modalitiesObj?.output)
    ? modalitiesObj.output
    : Array.isArray(archObj?.output_modalities)
      ? archObj.output_modalities
      : ["text"];
  const outputModalities = rawOutputs.map((x) => String(x || "text").trim().toLowerCase()).filter(Boolean);

  const reasoningLevels = Array.isArray(raw.reasoning_levels)
    ? raw.reasoning_levels.map((x) => String(x).trim()).filter(Boolean)
    : Array.isArray(raw.supported_reasoning_levels)
      ? raw.supported_reasoning_levels
          .map((x) => (x && typeof x === "object" ? String((x as { effort?: unknown }).effort || "") : String(x || "")))
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

  const nativeEndpoints = Array.isArray(raw.native_endpoints)
    ? raw.native_endpoints.map((x) => String(x).trim()).filter(Boolean)
    : [];

  const ctxRaw = Number(raw.context_window ?? raw.context_length ?? raw.max_input_tokens ?? 0);
  const maxOutRaw = Number(raw.max_output_tokens ?? 0);

  return {
    id,
    providerGroup,
    displayName,
    magpieLabel,
    ownedBy,
    inputModalities,
    outputModalities: outputModalities.length > 0 ? outputModalities : ["text"],
    isMultimodal,
    supportsImage,
    supportsVideo,
    supportsPdf,
    supportsAudio,
    supportsReasoning: Boolean(raw.reasoning || reasoningLevels.length > 0),
    reasoningLevels,
    supportsToolCall: Boolean(raw.tool_call),
    contextWindow: Number.isFinite(ctxRaw) && ctxRaw > 0 ? ctxRaw : undefined,
    maxOutputTokens: Number.isFinite(maxOutRaw) && maxOutRaw > 0 ? maxOutRaw : undefined,
    nativeEndpoints,
    pricing: parseModelPricing(raw.pricing)
  };
}

/**
 * 获取网关全部模型目录并自动区分多模态/纯文本，优先同步并持久化合理的默认多模态/文本模型。
 */
export async function fetchGatewayModels(
  root: string,
  opts: { forceRefresh?: boolean; timeoutMs?: number; overrideConfig?: Partial<AiGatewayConfig> } = {}
): Promise<GatewayCatalogResult> {
  const stored = getAiGatewayConfig(root);
  const baseUrl = opts.overrideConfig?.baseUrl
    ? normalizeGatewayBaseUrl(opts.overrideConfig.baseUrl)
    : stored.baseUrl;
  const apiKey = opts.overrideConfig?.apiKey?.trim() || stored.apiKey || DEFAULT_MAGPIE_API_KEY;
  const keyHash = crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
  const cacheKey = `${baseUrl}::${keyHash}`;
  const timeoutMs = Math.min(30_000, Math.max(400, Math.round(opts.timeoutMs ?? 10_000)));

  if (!opts.forceRefresh) {
    const hit = catalogCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < CATALOG_CACHE_TTL_MS) {
      return hit.result;
    }
  }

  const start = performance.now();
  try {
    const resp = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(timeoutMs)
    });

    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    if (!resp.ok) {
      const errTxt = (await resp.text().catch(() => "")).slice(0, 240);
      return {
        ok: false,
        baseUrl,
        latencyMs,
        fetchedAt: new Date().toISOString(),
        totalCount: 0,
        multimodalCount: 0,
        textOnlyCount: 0,
        providerGroups: [],
        models: [],
        errorMessage: `网关响应异常 (HTTP ${resp.status})${errTxt ? `: ${errTxt}` : ""}`
      };
    }

    const json = (await resp.json()) as { data?: unknown[] };
    const rawList = Array.isArray(json.data) ? json.data : Array.isArray(json) ? json : [];
    const models = rawList
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && (x as { id?: unknown }).id))
      .map(parseGatewayModelEntry);

    const providerGroups = [...new Set(models.map((m) => m.providerGroup))].sort((a, b) => a.localeCompare(b));
    const multimodalModels = models.filter((m) => m.isMultimodal);
    const result: GatewayCatalogResult = {
      ok: true,
      baseUrl,
      latencyMs,
      fetchedAt: new Date().toISOString(),
      totalCount: models.length,
      multimodalCount: multimodalModels.length,
      textOnlyCount: models.length - multimodalModels.length,
      providerGroups,
      models
    };

    if (catalogCache.size >= 16) catalogCache.clear();
    catalogCache.set(cacheKey, { ts: Date.now(), result });

    // 若未手动锁定，自动校准默认视觉/文本模型以匹配真实在线清单
    if (!opts.overrideConfig && models.length > 0) {
      const hasVision = models.some((m) => m.id === stored.defaultVisionModel && m.isMultimodal);
      const hasText = models.some((m) => m.id === stored.defaultTextModel);
      if (!hasVision || !hasText) {
        const bestVision =
          multimodalModels.find(
            (m) => m.supportsImage && isFlashTierModel(m) && m.id.toLowerCase().includes("deepseek")
          ) ||
          multimodalModels.find((m) => m.supportsImage && isFlashTierModel(m)) ||
          multimodalModels.find((m) => m.supportsImage) ||
          multimodalModels[0] ||
          models[0];
        const bestText =
          models.find((m) => isFlashTierModel(m) && m.id.toLowerCase().includes("deepseek")) ||
          models.find((m) => isFlashTierModel(m)) ||
          models.find((m) => m.isMultimodal) ||
          models[0];
        saveAiGatewayConfig(root, {
          ...(hasVision ? {} : { defaultVisionModel: bestVision.id }),
          ...(hasText ? {} : { defaultTextModel: bestText.id })
        });
      }
    }

    return result;
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      baseUrl,
      latencyMs,
      fetchedAt: new Date().toISOString(),
      totalCount: 0,
      multimodalCount: 0,
      textOnlyCount: 0,
      providerGroups: [],
      models: [],
      errorMessage: `无法连接模型网关 (${baseUrl})：${msg}`
    };
  }
}

function serializeChatContent(content: GatewayChatRequest["messages"][number]["content"]): unknown {
  if (typeof content === "string") return content;
  return content.map((part) => {
    if (part.type === "image_url") {
      return {
        type: "image_url",
        image_url: {
          url: part.dataUrl,
          ...(part.detail ? { detail: part.detail } : {})
        }
      };
    }
    if (part.type === "pdf_data") {
      return {
        type: "file",
        file: {
          filename: part.filename,
          file_data: part.dataUrl
        }
      };
    }
    return { type: "text", text: part.text };
  });
}

function extractMessageTextAndReasoning(msg: Record<string, unknown> | undefined): {
  content: string;
  reasoningContent?: string;
} {
  if (!msg) return { content: "" };
  let content = "";
  const rawContent = msg.content;
  if (typeof rawContent === "string") {
    content = rawContent;
  } else if (Array.isArray(rawContent)) {
    content = rawContent
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string") {
          return String((item as { text: string }).text);
        }
        return "";
      })
      .join("");
  }
  const reasoningContent =
    typeof msg.reasoning_content === "string" && msg.reasoning_content.trim()
      ? msg.reasoning_content.trim()
      : undefined;
  return { content: content.trim(), reasoningContent };
}

function splitInlineThinkTag(
  content: string,
  reasoning: string
): { content: string; reasoning: string } {
  let finalContent = content.trim();
  let finalReasoning = reasoning.trim();
  const thinkMatch = finalContent.match(/^<think>([\s\S]*?)<\/think>\s*/i);
  if (thinkMatch) {
    if (!finalReasoning) finalReasoning = thinkMatch[1].trim();
    finalContent = finalContent.slice(thinkMatch[0].length).trim();
  } else if (/^<think>/i.test(finalContent) && !/<\/think>/i.test(finalContent)) {
    // 兼容被 max_tokens 截断、未闭合的 <think> 草稿，避免直接泄漏进正式回复
    if (!finalReasoning) finalReasoning = finalContent.replace(/^<think>\s*/i, "").trim();
    finalContent = "";
  }
  return { content: finalContent, reasoning: finalReasoning };
}

function assertFinalContentPresent(
  finalContent: string,
  finalReasoning: string,
  finishReason: string
): void {
  if (!finalContent && !finalReasoning) {
    throw new Error("模型返回结果为空，请检查网关渠道或更换模型重试");
  }
  if (!finalContent && finalReasoning) {
    if (finishReason === "length") {
      throw new Error("模型思考耗尽输出上限（max_tokens），未生成正式回复；请提高输出上限或调低思考强度后重试");
    }
    throw new Error("模型仅返回了思考过程，未生成正式回复内容；请重试或调低思考强度");
  }
}

/** 网关对话调用参数：在标准请求体上增加可选外部取消信号 */
export type GatewayChatOptions = GatewayChatRequest & {
  /** 可选外部 AbortSignal：用户停止生成或切换请求时中止底层 fetch 与流式读取 */
  signal?: AbortSignal;
};

/** 构造统一的取消错误（调用方可通过 `err.name === "AbortError"` 识别） */
export function createAbortedError(): Error {
  const err = new Error("已取消当前生成");
  err.name = "AbortError";
  return err;
}

/**
 * 统一多模态大模型对话/推理调用入口：
 * - 自动检测报文是否包含图片/PDF 多模态片段并做模型能力校验
 * - 兼容文本直传、图片 DataURL 及推理模型的 `reasoning_content` 与 token 用量统计
 * - 支持通过 `options.signal` 取消生成并抛出 `AbortError`
 */
export async function invokeGatewayChat(
  root: string,
  options: GatewayChatOptions
): Promise<GatewayChatResponse> {
  const { signal: externalSignal, ...req } = options;
  if (externalSignal?.aborted) throw createAbortedError();
  const cfg = getAiGatewayConfig(root);
  const hasImagePart = req.messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url")
  );
  const hasPdfPart = req.messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "pdf_data")
  );
  const hasMultimodal = hasImagePart || hasPdfPart;

  const catalog = await fetchGatewayModels(root);
  if (externalSignal?.aborted) throw createAbortedError();
  const modelId = (req.model || (hasMultimodal ? cfg.defaultVisionModel : cfg.defaultTextModel)).trim();
  if (!modelId) {
    throw new Error("未指定目标模型，请先在「模型网关」中同步并选择默认模型");
  }

  const matchedModel = catalog.ok ? catalog.models.find((m) => m.id === modelId) : undefined;
  if (matchedModel && hasMultimodal) {
    if (!matchedModel.isMultimodal) {
      throw new Error(
        `所选模型「${matchedModel.displayName} (${matchedModel.id})」仅支持纯文本，请切换带「多模态」标识的模型`
      );
    }
    if (hasImagePart && !matchedModel.supportsImage) {
      throw new Error(
        `所选模型「${matchedModel.displayName} (${matchedModel.id})」暂不支持图片输入（仅支持 ${matchedModel.inputModalities.join("/")}）`
      );
    }
    if (hasPdfPart && !matchedModel.supportsPdf && !hasImagePart) {
      throw new Error(
        `所选模型「${matchedModel.displayName} (${matchedModel.id})」暂不支持原生 PDF 直传`
      );
    }
  }

  let effectiveReasoningEffort: string | undefined;
  const explicitEffort = req.reasoningEffort?.trim() || "";
  if (explicitEffort) {
    if (matchedModel) {
      if (matchedModel.reasoningLevels.length === 0) {
        effectiveReasoningEffort = undefined;
      } else if (!matchedModel.reasoningLevels.includes(explicitEffort)) {
        throw new Error(
          `所选模型「${matchedModel.displayName}」不支持推理强度「${explicitEffort}」（可选：${matchedModel.reasoningLevels.join(" / ")}）`
        );
      } else {
        effectiveReasoningEffort = explicitEffort;
      }
    } else {
      effectiveReasoningEffort = explicitEffort;
    }
  } else if (matchedModel && matchedModel.reasoningLevels.length > 0) {
    const savedPerModel = cfg.modelReasoningEfforts?.[modelId]?.trim();
    if (savedPerModel && matchedModel.reasoningLevels.includes(savedPerModel)) {
      effectiveReasoningEffort = savedPerModel;
    } else {
      effectiveReasoningEffort = resolveClosestReasoningLevel(
        cfg.defaultReasoningEffort,
        matchedModel.reasoningLevels
      );
    }
  } else if (!matchedModel) {
    effectiveReasoningEffort = cfg.modelReasoningEfforts?.[modelId]?.trim() || undefined;
  }

  const useStream = typeof req.onStream === "function";
  const payload: Record<string, unknown> = {
    model: modelId,
    messages: req.messages.map((m) => ({
      role: m.role,
      content: serializeChatContent(m.content)
    })),
    ...(useStream ? { stream: true } : {}),
    ...(typeof req.temperature === "number" ? { temperature: req.temperature } : {}),
    ...(typeof req.maxTokens === "number" ? { max_tokens: req.maxTokens } : {}),
    ...(effectiveReasoningEffort ? { reasoning_effort: effectiveReasoningEffort } : {})
  };

  const start = performance.now();
  const controller = new AbortController();
  let abortedByCaller = false;
  const handleExternalAbort = () => {
    abortedByCaller = true;
    controller.abort(createAbortedError());
  };
  const isAborted = () => abortedByCaller || Boolean(externalSignal?.aborted);
  const idleTimeoutMs = Math.max(5_000, cfg.timeoutMs);
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      controller.abort(new Error(`模型网关空闲超时（超过 ${Math.round(idleTimeoutMs / 1000)}s 无新数据）`));
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };
  const clearIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  if (externalSignal) {
    if (externalSignal.aborted) throw createAbortedError();
    externalSignal.addEventListener("abort", handleExternalAbort, { once: true });
  }

  try {
    resetIdleTimer();
    let resp: Response;
    try {
      resp = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey || DEFAULT_MAGPIE_API_KEY}`
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } catch (err) {
      // 调用方主动取消时抛出明确 AbortError；其余网关重启/断连仍失效旧目录缓存，避免后续探活复用过期快照
      if (isAborted()) throw createAbortedError();
      clearGatewayCatalogCache();
      throw err;
    }

    if (!resp.ok) {
      const errText = (await resp.text().catch(() => "")).slice(0, 400);
      if (isAborted()) throw createAbortedError();
      throw new Error(`模型网关调用失败 (HTTP ${resp.status})${errText ? `：${errText}` : ""}`);
    }

    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/event-stream") && resp.body) {
      resetIdleTimer();
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = "";
      let reasoningAcc = "";
      let contentAcc = "";
      let finishReason = "";
      let resolvedModel = modelId;
      let streamUsage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
      let lastEmitAt = 0;
      let lastPhase: "thinking" | "generating" | "" = "";

      const emitStream = (force = false) => {
        if (!req.onStream || isAborted()) return;
        const phase: "thinking" | "generating" = contentAcc.length > 0 ? "generating" : "thinking";
        const now = performance.now();
        if (!force && phase === lastPhase && now - lastEmitAt < 80) return;
        lastPhase = phase;
        lastEmitAt = now;
        req.onStream({
          phase,
          reasoningContent: reasoningAcc,
          content: contentAcc,
          elapsedMs: Math.max(1, Math.round(now - start)),
          model: resolvedModel
        });
      };

      const consumeLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("data:")) return;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === "[DONE]") return;
        try {
          const parsed = JSON.parse(dataStr) as {
            model?: string;
            choices?: Array<{
              delta?: Record<string, unknown>;
              message?: Record<string, unknown>;
              finish_reason?: string | null;
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          };
          if (parsed.model) resolvedModel = String(parsed.model);
          if (parsed.usage) streamUsage = parsed.usage;
          const choice0 = parsed.choices?.[0];
          if (typeof choice0?.finish_reason === "string" && choice0.finish_reason) {
            finishReason = choice0.finish_reason;
          }
          const delta = choice0?.delta;
          if (delta && typeof delta === "object") {
            const prevHadContent = contentAcc.length > 0;
            if (typeof delta.reasoning_content === "string") reasoningAcc += delta.reasoning_content;
            if (typeof delta.reasoning === "string") reasoningAcc += delta.reasoning;
            if (typeof delta.content === "string") contentAcc += delta.content;
            emitStream(!prevHadContent && contentAcc.length > 0);
          } else if (choice0?.message) {
            const msgExtracted = extractMessageTextAndReasoning(choice0.message);
            if (msgExtracted.reasoningContent) reasoningAcc += msgExtracted.reasoningContent;
            if (msgExtracted.content) contentAcc += msgExtracted.content;
            emitStream(true);
          }
        } catch {
          // 忽略偶发非 JSON 心跳行
        }
      };

      let streamDone = false;
      try {
        while (true) {
          const chunk = await reader.read().catch((err: unknown) => {
            if (isAborted()) throw createAbortedError();
            throw err;
          });
          if (chunk.done) break;
          resetIdleTimer();
          if (isAborted()) throw createAbortedError();
          sseBuf += decoder.decode(chunk.value, { stream: true });
          const lines = sseBuf.split(/\r?\n/);
          sseBuf = lines.pop() || "";
          for (const line of lines) consumeLine(line);
        }
        streamDone = true;
        sseBuf += decoder.decode();
        if (sseBuf.trim()) {
          for (const line of sseBuf.split(/\r?\n/)) consumeLine(line);
        }
      } finally {
        clearIdleTimer();
        // 取消或异常时及时释放底层流读取器，避免连接悬挂
        if (!streamDone) void reader.cancel().catch(() => undefined);
      }
      if (isAborted()) throw createAbortedError();

      // 兼容将 <think>...</think> 内联在正文首部的网关模型，并严禁把纯思考草稿冒充正式回复
      const { content: finalContent, reasoning: finalReasoning } = splitInlineThinkTag(contentAcc, reasoningAcc);

      emitStream(true);
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      assertFinalContentPresent(finalContent, finalReasoning, finishReason);

      return {
        model: resolvedModel,
        content: finalContent,
        ...(finalReasoning ? { reasoningContent: finalReasoning } : {}),
        usage: streamUsage
          ? {
              promptTokens: Number(streamUsage.prompt_tokens || 0),
              completionTokens: Number(streamUsage.completion_tokens || 0),
              totalTokens: Number(streamUsage.total_tokens || 0)
            }
          : undefined,
        latencyMs
      };
    }

    let data: {
      model?: string;
      choices?: Array<{ message?: Record<string, unknown>; finish_reason?: string | null }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    try {
      data = (await resp.json()) as typeof data;
    } catch (err) {
      if (isAborted()) throw createAbortedError();
      throw err;
    }
    if (isAborted()) throw createAbortedError();
    const latencyMs = Math.max(1, Math.round(performance.now() - start));

    const choice0 = data.choices?.[0];
    const finishReason = typeof choice0?.finish_reason === "string" ? choice0.finish_reason : "";
    const extracted = extractMessageTextAndReasoning(choice0?.message);
    const { content: finalContent, reasoning: finalReasoning } = splitInlineThinkTag(
      extracted.content,
      extracted.reasoningContent || ""
    );
    assertFinalContentPresent(finalContent, finalReasoning, finishReason);

    return {
      model: String(data.model || modelId),
      content: finalContent,
      ...(finalReasoning ? { reasoningContent: finalReasoning } : {}),
      usage: data.usage
        ? {
            promptTokens: Number(data.usage.prompt_tokens || 0),
            completionTokens: Number(data.usage.completion_tokens || 0),
            totalTokens: Number(data.usage.total_tokens || 0)
          }
        : undefined,
      latencyMs
    };
  } finally {
    clearIdleTimer();
    externalSignal?.removeEventListener("abort", handleExternalAbort);
  }
}
