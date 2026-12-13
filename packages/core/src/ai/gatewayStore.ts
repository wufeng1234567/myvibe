/**
 * 统一 AI 模型网关配置存储：
 * - 默认开箱直连本机 Magpie 网关（http://127.0.0.1:3425/v1，API Key = "magpie"）
 * - 支持切换任意 OpenAI 兼容网关或自建代理地址，持久化于数据仓 `ai-gateway.json`（不随对外分享包导出）
 */
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type { AiGatewayConfig } from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";

export const DEFAULT_MAGPIE_BASE_URL = "http://127.0.0.1:3425/v1";
export const DEFAULT_MAGPIE_API_KEY = "magpie";
export const DEFAULT_MAGPIE_MODEL = "workbuddy/deepseek-v4.1-flash";
export const DEFAULT_REASONING_EFFORT = "high";

const GATEWAY_CONFIG_FILENAME = "ai-gateway.json";

export function normalizeGatewayBaseUrl(raw: string): string {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_MAGPIE_BASE_URL;
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    if (!pathname || pathname === "/") {
      parsed.pathname = "/v1";
    } else {
      parsed.pathname = pathname;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return trimmed;
  }
}

export function getGatewayConfigPath(root: string): string {
  return path.join(path.resolve(root), GATEWAY_CONFIG_FILENAME);
}

function parseReasoningEffortsMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k || "").trim();
    const val = typeof v === "string" ? v.trim() : "";
    if (key && val) out[key] = val;
  }
  return out;
}

export function getAiGatewayConfig(root: string): AiGatewayConfig {
  const envBase = process.env.MYVIBE_AI_BASE_URL || process.env.OPENAI_BASE_URL || DEFAULT_MAGPIE_BASE_URL;
  const envKey = process.env.MYVIBE_AI_API_KEY || process.env.OPENAI_API_KEY || DEFAULT_MAGPIE_API_KEY;
  const defaults: AiGatewayConfig = {
    preset: "magpie",
    baseUrl: normalizeGatewayBaseUrl(envBase),
    apiKey: envKey,
    defaultTextModel: DEFAULT_MAGPIE_MODEL,
    defaultVisionModel: DEFAULT_MAGPIE_MODEL,
    quickNoteModel: "",
    defaultReasoningEffort: DEFAULT_REASONING_EFFORT,
    modelReasoningEfforts: {},
    timeoutMs: 90_000,
    updatedAt: ""
  };

  const filePath = getGatewayConfigPath(root);
  if (!fs.existsSync(filePath)) return defaults;

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<AiGatewayConfig>;
    return {
      preset: parsed.preset === "openai-compatible" ? "openai-compatible" : "magpie",
      baseUrl: parsed.baseUrl ? normalizeGatewayBaseUrl(parsed.baseUrl) : defaults.baseUrl,
      apiKey: typeof parsed.apiKey === "string" && parsed.apiKey.trim() ? parsed.apiKey.trim() : defaults.apiKey,
      defaultTextModel:
        typeof parsed.defaultTextModel === "string" && parsed.defaultTextModel.trim()
          ? parsed.defaultTextModel.trim()
          : defaults.defaultTextModel,
      defaultVisionModel:
        typeof parsed.defaultVisionModel === "string" && parsed.defaultVisionModel.trim()
          ? parsed.defaultVisionModel.trim()
          : defaults.defaultVisionModel,
      quickNoteModel:
        typeof parsed.quickNoteModel === "string" ? parsed.quickNoteModel.trim() : defaults.quickNoteModel,
      defaultReasoningEffort:
        typeof parsed.defaultReasoningEffort === "string" && parsed.defaultReasoningEffort.trim()
          ? parsed.defaultReasoningEffort.trim()
          : defaults.defaultReasoningEffort,
      modelReasoningEfforts: parseReasoningEffortsMap(parsed.modelReasoningEfforts),
      timeoutMs:
        typeof parsed.timeoutMs === "number" && Number.isFinite(parsed.timeoutMs)
          ? Math.min(300_000, Math.max(5_000, Math.round(parsed.timeoutMs)))
          : defaults.timeoutMs,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : ""
    };
  } catch {
    return defaults;
  }
}

export function saveAiGatewayConfig(root: string, patch: Partial<AiGatewayConfig>): AiGatewayConfig {
  const resolvedRoot = path.resolve(root);
  ensureDataRepoGitignore(resolvedRoot);
  const prev = getAiGatewayConfig(resolvedRoot);
  const nextBase = patch.baseUrl !== undefined ? normalizeGatewayBaseUrl(patch.baseUrl) : prev.baseUrl;
  const mergedEfforts: Record<string, string> = { ...(prev.modelReasoningEfforts || {}) };
  if (patch.modelReasoningEfforts && typeof patch.modelReasoningEfforts === "object") {
    for (const [k, v] of Object.entries(patch.modelReasoningEfforts)) {
      const key = String(k || "").trim();
      if (!key) continue;
      const val = typeof v === "string" ? v.trim() : "";
      if (val) mergedEfforts[key] = val;
      else delete mergedEfforts[key];
    }
  }
  const next: AiGatewayConfig = {
    preset: patch.preset ?? (nextBase.includes(":3425") ? "magpie" : prev.preset),
    baseUrl: nextBase,
    apiKey:
      patch.apiKey !== undefined
        ? patch.apiKey.trim() || DEFAULT_MAGPIE_API_KEY
        : prev.apiKey,
    defaultTextModel:
      patch.defaultTextModel !== undefined
        ? patch.defaultTextModel.trim() || prev.defaultTextModel
        : prev.defaultTextModel,
    defaultVisionModel:
      patch.defaultVisionModel !== undefined
        ? patch.defaultVisionModel.trim() || prev.defaultVisionModel
        : prev.defaultVisionModel,
    quickNoteModel:
      patch.quickNoteModel !== undefined ? patch.quickNoteModel.trim() : prev.quickNoteModel || "",
    defaultReasoningEffort:
      patch.defaultReasoningEffort !== undefined
        ? patch.defaultReasoningEffort.trim() || DEFAULT_REASONING_EFFORT
        : prev.defaultReasoningEffort,
    modelReasoningEfforts: mergedEfforts,
    timeoutMs:
      patch.timeoutMs !== undefined && Number.isFinite(patch.timeoutMs)
        ? Math.min(300_000, Math.max(5_000, Math.round(patch.timeoutMs)))
        : prev.timeoutMs,
    updatedAt: new Date().toISOString()
  };

  writeFileAtomicSync(getGatewayConfigPath(resolvedRoot), JSON.stringify(next, null, 2));
  return next;
}
