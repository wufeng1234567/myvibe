/**
 * 开发者画像开关配置、运行健康状态、错误分级与隐私脱敏模块（全本机隔离存储，不进入版本追踪）。
 */
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type {
  PersonaCaptureMode,
  PersonaConfig,
  PersonaGatewayErrorCode,
  PersonaRuleSyncTargetStatus,
  PersonaRuntimeState
} from "../schemas/index.js";
import { scanSensitivePatterns } from "../security/scanner.js";

const configSyncHooks: Array<(root: string) => void> = [];
let profileSyncHook: ((root: string) => void) | null = null;
let profileInspectHook: ((root: string) => PersonaRuleSyncTargetStatus[]) | null = null;

export function registerPersonaConfigSyncHook(fn: (root: string) => void): void {
  if (!configSyncHooks.includes(fn)) configSyncHooks.push(fn);
}

export function registerPersonaProfileSyncHooks(hooks: {
  onProfileWrite?: (root: string) => void;
  onInspectTargets?: (root: string) => PersonaRuleSyncTargetStatus[];
}): void {
  if (hooks.onProfileWrite) profileSyncHook = hooks.onProfileWrite;
  if (hooks.onInspectTargets) profileInspectHook = hooks.onInspectTargets;
}

export function notifyPersonaProfileWritten(root: string): void {
  try {
    profileSyncHook?.(root);
  } catch {
    // 规则文件同步异常绝不阻断核心画像写入
  }
}

export function runPersonaInspectTargetsHook(root: string): PersonaRuleSyncTargetStatus[] {
  try {
    return profileInspectHook ? profileInspectHook(root) : [];
  } catch {
    return [];
  }
}

const PERSONA_CONFIG_FILE = "persona-config.json";
const PERSONA_RUNTIME_FILE = "persona-runtime.json";
const PERSONA_LOCK_FILE = "persona.lock";
const LOCK_STALE_MS = 8000;
const SLEEP_BUF = typeof SharedArrayBuffer === "function" ? new Int32Array(new SharedArrayBuffer(4)) : null;

const VALID_MODES = new Set<PersonaCaptureMode>(["auto", "review", "off"]);

export function getPersonaConfigPath(root: string): string {
  return path.join(path.resolve(root), PERSONA_CONFIG_FILE);
}

export function getPersonaRuntimePath(root: string): string {
  return path.join(path.resolve(root), PERSONA_RUNTIME_FILE);
}

/**
 * 跨进程文件互斥锁（`wx` 原子创建 + 过期陈旧锁自动清理），
 * 避免多个 IDE 窗口的 MCP / Hook / 桌面端并发读写队列或白盒画像时相互覆盖。
 */
export function withPersonaLock<T>(root: string, fn: () => T, maxWaitMs = 260): T {
  const absRoot = path.resolve(root);
  fs.mkdirSync(absRoot, { recursive: true });
  const lockPath = path.join(absRoot, PERSONA_LOCK_FILE);
  let acquired = false;
  const deadline = Date.now() + maxWaitMs;

  for (let i = 0; i < 32; i += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeSync(fd, `${process.pid}:${Date.now()}\n`);
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== "EEXIST") break;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          fs.rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        // 锁已释放，立即重试
        continue;
      }
      if (Date.now() >= deadline) break;
      if (SLEEP_BUF) {
        try {
          Atomics.wait(SLEEP_BUF, 0, 0, 8);
        } catch {
          // 忽略中断
        }
      }
    }
  }

  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        fs.rmSync(lockPath, { force: true });
      } catch {
        // 忽略释放锁清理异常
      }
    }
  }
}

function defaultPersonaConfig(): PersonaConfig {
  return {
    enabled: true,
    mode: "auto",
    reflectionModel: "",
    autoReflectThreshold: 4,
    excludedWorkspaces: [],
    updatedAt: new Date().toISOString()
  };
}

function defaultRuntimeState(): PersonaRuntimeState {
  return {
    pendingCount: 0,
    lastReflectedAt: "",
    lastModelUsed: "",
    lastLatencyMs: 0,
    consecutiveFailures: 0,
    circuitOpen: false,
    lastErrorCode: "NONE",
    lastErrorMessage: "",
    lastErrorAt: "",
    lastWarnedAt: ""
  };
}

function normalizeWorkspacePrefix(rawPath: string): string {
  const cleaned = String(rawPath || "").trim().replace(/^["']|["']$/g, "");
  if (!cleaned) return "";
  try {
    return path.resolve(cleaned);
  } catch {
    return cleaned;
  }
}

export function getPersonaConfig(root: string): PersonaConfig {
  const defaults = defaultPersonaConfig();
  const cfgPath = getPersonaConfigPath(root);
  if (!fs.existsSync(cfgPath)) return defaults;

  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as Partial<PersonaConfig>;
    const mode: PersonaCaptureMode =
      parsed.mode && VALID_MODES.has(parsed.mode) ? parsed.mode : defaults.mode;
    const enabled = mode === "off" ? false : Boolean(parsed.enabled ?? defaults.enabled);
    const threshold =
      typeof parsed.autoReflectThreshold === "number" && Number.isFinite(parsed.autoReflectThreshold)
        ? Math.max(0, Math.min(50, Math.round(parsed.autoReflectThreshold)))
        : defaults.autoReflectThreshold;
    const excluded = Array.isArray(parsed.excludedWorkspaces)
      ? [...new Set(parsed.excludedWorkspaces.map(normalizeWorkspacePrefix).filter(Boolean))]
      : [];
    const syncRuleTargets = Array.isArray(parsed.syncRuleTargets)
      ? [...new Set(parsed.syncRuleTargets.map(normalizeWorkspacePrefix).filter(Boolean))]
      : undefined;

    return {
      enabled,
      mode: enabled ? (mode === "off" ? "auto" : mode) : "off",
      reflectionModel: String(parsed.reflectionModel || "").trim(),
      autoReflectThreshold: threshold,
      excludedWorkspaces: excluded,
      ...(syncRuleTargets !== undefined ? { syncRuleTargets } : {}),
      updatedAt: String(parsed.updatedAt || defaults.updatedAt)
    };
  } catch {
    return defaults;
  }
}

export function savePersonaConfig(root: string, patch: Partial<PersonaConfig>): PersonaConfig {
  ensureDataRepoGitignore(root);
  const current = getPersonaConfig(root);

  let nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled;
  let nextMode: PersonaCaptureMode =
    patch.mode && VALID_MODES.has(patch.mode) ? patch.mode : current.mode;

  if (patch.mode === "off") {
    nextEnabled = false;
  } else if (patch.enabled === false) {
    nextMode = "off";
  } else if (patch.enabled === true && nextMode === "off") {
    nextMode = "auto";
  } else if (patch.mode && patch.enabled === undefined) {
    nextEnabled = true;
  }

  const nextThreshold =
    typeof patch.autoReflectThreshold === "number" && Number.isFinite(patch.autoReflectThreshold)
      ? Math.max(0, Math.min(50, Math.round(patch.autoReflectThreshold)))
      : current.autoReflectThreshold;

  const nextExcluded =
    patch.excludedWorkspaces !== undefined
      ? [...new Set(patch.excludedWorkspaces.map(normalizeWorkspacePrefix).filter(Boolean))]
      : current.excludedWorkspaces;

  const nextSyncTargets =
    patch.syncRuleTargets !== undefined
      ? [...new Set(patch.syncRuleTargets.map(normalizeWorkspacePrefix).filter(Boolean))]
      : current.syncRuleTargets;

  const next: PersonaConfig = {
    enabled: nextEnabled,
    mode: nextMode,
    reflectionModel:
      patch.reflectionModel !== undefined
        ? String(patch.reflectionModel || "").trim()
        : current.reflectionModel,
    autoReflectThreshold: nextThreshold,
    excludedWorkspaces: nextExcluded,
    ...(nextSyncTargets !== undefined ? { syncRuleTargets: nextSyncTargets } : {}),
    updatedAt: new Date().toISOString()
  };

  fs.writeFileSync(getPersonaConfigPath(root), `${JSON.stringify(next, null, 2)}\n`, "utf8");
  for (const hook of configSyncHooks) {
    try {
      hook(root);
    } catch {
      // 忽略热同步回调异常，确保配置持久化不受影响
    }
  }
  return next;
}

export function isWorkspaceExcluded(cfg: PersonaConfig, cwd?: string): boolean {
  if (!cwd || cfg.excludedWorkspaces.length === 0) return false;
  const resolved = normalizeWorkspacePrefix(cwd).toLowerCase();
  if (!resolved) return false;
  return cfg.excludedWorkspaces.some((ex) => {
    const target = ex.toLowerCase();
    return resolved === target || resolved.startsWith(`${target}${path.sep}`);
  });
}

export function getPersonaRuntimeState(root: string): PersonaRuntimeState {
  const defaults = defaultRuntimeState();
  const statePath = getPersonaRuntimePath(root);
  if (!fs.existsSync(statePath)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<PersonaRuntimeState>;
    return {
      ...defaults,
      ...parsed,
      pendingCount: Math.max(0, Number(parsed.pendingCount || 0)),
      consecutiveFailures: Math.max(0, Number(parsed.consecutiveFailures || 0)),
      circuitOpen: Boolean(parsed.circuitOpen),
      lastErrorCode: parsed.lastErrorCode || "NONE"
    };
  } catch {
    return defaults;
  }
}

export function savePersonaRuntimeState(
  root: string,
  patch: Partial<PersonaRuntimeState>
): PersonaRuntimeState {
  ensureDataRepoGitignore(root);
  const next: PersonaRuntimeState = {
    ...getPersonaRuntimeState(root),
    ...patch
  };
  fs.writeFileSync(getPersonaRuntimePath(root), `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

export function resetPersonaCircuit(root: string): PersonaRuntimeState {
  return savePersonaRuntimeState(root, {
    consecutiveFailures: 0,
    circuitOpen: false,
    lastErrorCode: "NONE",
    lastErrorMessage: "",
    lastErrorAt: ""
  });
}

/**
 * 将底层网络/网关/解析异常精准映射为可读中文故障原因与分级错误码。
 */
export function classifyGatewayError(err: unknown): {
  code: PersonaGatewayErrorCode;
  zhMessage: string;
} {
  const raw = err instanceof Error ? err.message : String(err || "");
  const lower = raw.toLowerCase();

  if (
    lower.includes("402") ||
    lower.includes("429") ||
    lower.includes("insufficient_quota") ||
    lower.includes("quota") ||
    lower.includes("balance") ||
    lower.includes("credit") ||
    lower.includes("rate limit") ||
    lower.includes("rate_limit") ||
    raw.includes("额度") ||
    raw.includes("余额") ||
    raw.includes("限流")
  ) {
    return {
      code: "QUOTA_EXCEEDED",
      zhMessage: "所选画像提炼模型额度不足或触发限流，请切换其他可用模型后重试（原始记录未丢失）"
    };
  }

  if (
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("unauthorized") ||
    lower.includes("invalid_api_key") ||
    raw.includes("鉴权")
  ) {
    return {
      code: "AUTH_INVALID",
      zhMessage: "本地模型网关鉴权失败（API Key 无效或权限不足），请检查「模型网关」配置后重试"
    };
  }

  if (
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("timeout") ||
    lower.includes("aborted") ||
    lower.includes("fetch failed") ||
    lower.includes("socket") ||
    raw.includes("无法连接模型网关")
  ) {
    return {
      code: "CONNECTION_FAILED",
      zhMessage: "无法连接本地模型网关（请确认 Magpie 网关已启动且端口可达），待处理记录已安全暂存"
    };
  }

  if (
    lower.includes("404") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("model_not_found") ||
    raw.includes("未指定目标模型") ||
    raw.includes("返回结果为空")
  ) {
    return {
      code: "MODEL_UNAVAILABLE",
      zhMessage: "绑定的画像提炼模型当前不可用或渠道离线，请在上方下拉框切换模型后重试"
    };
  }

  if (lower.includes("json") || lower.includes("zod") || raw.includes("结构化反刍格式")) {
    return {
      code: "PARSE_ERROR",
      zhMessage: "所选模型返回的反刍 JSON 格式异常，建议切换指令遵循更好的模型后重试（原始记录未丢失）"
    };
  }

  return {
    code: "UNKNOWN_ERROR",
    zhMessage: raw ? `画像提炼失败：${raw.slice(0, 180)}` : "画像提炼失败，请检查模型网关状态"
  };
}

const CREDENTIAL_PHRASE_SOURCE =
  "(?:密码|口令|passwd|password)\\s*(?:[:：=]|是|为)?\\s*[^\\s,，;；。\"'`<>()（）]{3,64}";

/** 全文抹除明文「密码 xxx / password: xxx」类口令短语（不截断、不折叠空白）。 */
export function redactCredentialPhrases(text: string): string {
  return String(text ?? "").replace(new RegExp(CREDENTIAL_PHRASE_SOURCE, "gi"), "密码 <redacted-secret>");
}

/**
 * 在切片落盘前先抹除本地用户名路径、敏感凭据模式与邮箱，避免把隐私或密钥写进画像。
 */
export function redactObservationText(input: string, maxLen = 220): string {
  let cleaned = redactCredentialPhrases(String(input || "")).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  const hits = scanSensitivePatterns([{ label: "slice", content: cleaned }]);
  if (hits.length > 0) {
    cleaned = cleaned.replace(/[A-Za-z0-9_=-]{18,}/g, "<redacted-secret>");
  }

  cleaned = cleaned
    .replace(/(?:[a-zA-Z]:\\|\/Users\/|\/home\/)[^\s"'`<>|]{4,}/g, "<local-path>")
    .replace(/https?:\/\/[^\s]*?(?:token|key|secret|auth)=[^\s&]+/gi, "<redacted-url>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");

  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}
