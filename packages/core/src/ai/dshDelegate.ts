/**
 * DeepSeek Harness (`dsh` CLI) 跨 Agent 空闲算力委派引擎：
 * - 优先直接通过 Node 执行 `@deepseek-ai/dsh/lib/bin.js` 并以 `windowsHide: true` + `shell: false` 静默后台拉起，杜绝 Windows 黑框闪烁
 * - 默认路由至 `magpie` 渠道的 `workbuddy/deepseek-v4.1-flash`（持久化于 `<MYVIBE_HOME>/dsh-delegate.json`），支持按任务动态 `--patch` 覆盖模型与推理强度
 * - 支持同步等待、真异步后台并行（`background: true` + `getDshTask` 轮询/取消）与 `--session-id` 多轮续跑复核
 * - 内置递归防护（`MYVIBE_DSH_DELEGATE_DEPTH` + 禁用子进程内 `myvibe` MCP）、防画像污染标签及 `--dump-config` 密钥脱敏解析
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DelegateToDshRequest,
  DshDelegateConfig,
  DshJobSnapshot,
  DshJobStatus,
  DshJobSummary,
  DshModelEntry,
  DshPermissionMode,
  DshProviderCatalog,
  DshStatusResult,
  DshToolCallTrace,
  DshUsageSummary
} from "../schemas/index.js";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import { redactCredentialPhrases } from "../persona/personaConfig.js";
import { isFlashTierModel } from "./magpieGateway.js";

export const DEFAULT_DSH_PROVIDER = "magpie";
export const DEFAULT_DSH_MODEL = "workbuddy/deepseek-v4.1-flash";
export const DEFAULT_DSH_PROFILE = "headless";
export const DEFAULT_DSH_MAX_CONCURRENCY = 4;
export const DEFAULT_DSH_TIMEOUT_MS = 300_000;

const DSH_CONFIG_FILENAME = "dsh-delegate.json";
const DSH_JOBS_DIRNAME = "dsh-jobs";
const STATUS_CACHE_TTL_MS = 60_000;
const MAX_PERSISTED_JOB_FILES = 40;
const MAX_TOOL_TRACE_ITEMS = 60;
const MAX_THINKING_BLOCKS = 12;
const MAX_STDERR_TAIL_BYTES = 4096;
const SAFE_PROFILE_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]+$/;
const SECRET_YAML_KEY_RE = /^(?:apiKey|api_key|token|secret|password|authorization|headers|privateKey|clientSecret)$/i;
const VALID_PERMISSION_MODES = new Set<DshPermissionMode>(["read-only", "workspace-write", "danger-full-access"]);

export interface ResolvedDshRuntime {
  command: string;
  argsPrefix: string[];
  resolvedBinPath: string;
}

export interface ParsedDshDumpConfig {
  configuredDefault?: {
    provider: string;
    model: string;
    reasoningEffort?: string;
  };
  providers: DshProviderCatalog[];
  myvibeMcpEntryIds: string[];
  winSandboxEntryIds: string[];
}

interface LiveDshJob {
  snapshot: DshJobSnapshot;
  child: ChildProcess | null;
  patchPath: string;
  timeoutTimer: NodeJS.Timeout | null;
  cancelRequested: boolean;
  timedOut: boolean;
  stdoutBuffer: string;
  donePromise: Promise<DshJobSnapshot>;
  resolveDone: (snap: DshJobSnapshot) => void;
}

interface CachedDumpState {
  ts: number;
  runtimeKey: string;
  profile: string;
  version?: string;
  parsed: ParsedDshDumpConfig;
}

const liveJobs = new Map<string, LiveDshJob>();
const dumpCache = new Map<string, CachedDumpState>();

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function truncateText(text: string, maxChars: number): string {
  const clean = String(text || "");
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 3))}...`;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function splitTopLevelYamlKv(text: string): { key: string; value: string } | null {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && text[i - 1] !== "\\") {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === ":") {
      const next = text[i + 1];
      if (next === undefined || next === " " || next === "\t") {
        const key = unquoteYamlScalar(text.slice(0, i).trim());
        const value = text.slice(i + 1).trim();
        return key ? { key, value } : null;
      }
    }
  }
  return null;
}

function parseInlineYamlList(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(",")
    .map((part) => unquoteYamlScalar(part))
    .filter(Boolean);
}

function isExecutableFile(fp: string): boolean {
  try {
    const st = fs.statSync(fp);
    return st.isFile();
  } catch {
    return false;
  }
}

function getDshJobsDir(root: string): string {
  return path.join(path.resolve(root), DSH_JOBS_DIRNAME);
}

export function getDshDelegateConfigPath(root: string): string {
  return path.join(path.resolve(root), DSH_CONFIG_FILENAME);
}

export function clearDshStatusCache(): void {
  dumpCache.clear();
}

export function getDshDelegateConfig(root: string): DshDelegateConfig {
  const defaults: DshDelegateConfig = {
    defaultProvider: DEFAULT_DSH_PROVIDER,
    defaultModel: DEFAULT_DSH_MODEL,
    defaultReasoningEffort: "",
    defaultProfile: DEFAULT_DSH_PROFILE,
    maxConcurrency: clampInt(process.env.MYVIBE_DSH_MAX_CONCURRENCY, DEFAULT_DSH_MAX_CONCURRENCY, 1, 16),
    defaultTimeoutMs: DEFAULT_DSH_TIMEOUT_MS,
    updatedAt: ""
  };

  const filePath = getDshDelegateConfigPath(root);
  if (!fs.existsSync(filePath)) return defaults;

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<DshDelegateConfig>;
    const profileRaw = typeof parsed.defaultProfile === "string" ? parsed.defaultProfile.trim() : "";
    return {
      defaultProvider:
        typeof parsed.defaultProvider === "string" && parsed.defaultProvider.trim()
          ? parsed.defaultProvider.trim()
          : defaults.defaultProvider,
      defaultModel:
        typeof parsed.defaultModel === "string" && parsed.defaultModel.trim()
          ? parsed.defaultModel.trim()
          : defaults.defaultModel,
      defaultReasoningEffort:
        typeof parsed.defaultReasoningEffort === "string" ? parsed.defaultReasoningEffort.trim() : "",
      defaultProfile: SAFE_PROFILE_RE.test(profileRaw) ? profileRaw : defaults.defaultProfile,
      maxConcurrency: clampInt(parsed.maxConcurrency, defaults.maxConcurrency, 1, 16),
      defaultTimeoutMs: clampInt(parsed.defaultTimeoutMs, defaults.defaultTimeoutMs, 5_000, 600_000),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : ""
    };
  } catch {
    return defaults;
  }
}

export function saveDshDelegateConfig(root: string, patch: Partial<DshDelegateConfig>): DshDelegateConfig {
  const absRoot = path.resolve(root);
  ensureDataRepoGitignore(absRoot);
  const prev = getDshDelegateConfig(absRoot);
  const nextProfile =
    patch.defaultProfile !== undefined && SAFE_PROFILE_RE.test(patch.defaultProfile.trim())
      ? patch.defaultProfile.trim()
      : prev.defaultProfile;
  const next: DshDelegateConfig = {
    defaultProvider:
      patch.defaultProvider !== undefined
        ? patch.defaultProvider.trim() || prev.defaultProvider
        : prev.defaultProvider,
    defaultModel:
      patch.defaultModel !== undefined ? patch.defaultModel.trim() || prev.defaultModel : prev.defaultModel,
    defaultReasoningEffort:
      patch.defaultReasoningEffort !== undefined
        ? patch.defaultReasoningEffort.trim()
        : prev.defaultReasoningEffort,
    defaultProfile: nextProfile,
    maxConcurrency: clampInt(patch.maxConcurrency, prev.maxConcurrency, 1, 16),
    defaultTimeoutMs: clampInt(patch.defaultTimeoutMs, prev.defaultTimeoutMs, 5_000, 600_000),
    updatedAt: new Date().toISOString()
  };

  const target = getDshDelegateConfigPath(absRoot);
  const tmpPath = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmpPath, target);
  return next;
}

/**
 * 解析本地 DeepSeek Harness (`dsh`) 可执行入口：
 * 优先直连 `@deepseek-ai/dsh/lib/bin.js` 由 `node` 执行，避免 Windows `.cmd` 包装器引入引号与窗口问题。
 */
export function resolveDshRuntime(): ResolvedDshRuntime | null {
  const envBin = (process.env.MYVIBE_DSH_BIN || "").trim();
  if (envBin) {
    const absBin = path.resolve(envBin);
    if (!isExecutableFile(absBin)) return null;
    if (/\.(?:mjs|cjs|js)$/i.test(absBin)) {
      return {
        command: process.execPath,
        argsPrefix: [absBin],
        resolvedBinPath: absBin
      };
    }
    return {
      command: absBin,
      argsPrefix: [],
      resolvedBinPath: absBin
    };
  }

  const candidateDirs: string[] = [];
  const seen = new Set<string>();
  const addDir = (dir: string) => {
    const trimmed = String(dir || "").trim();
    if (!trimmed) return;
    const norm = process.platform === "win32" ? path.resolve(trimmed).toLowerCase() : path.resolve(trimmed);
    if (seen.has(norm)) return;
    seen.add(norm);
    candidateDirs.push(path.resolve(trimmed));
  };

  addDir(path.dirname(process.execPath));
  for (const part of (process.env.PATH || "").split(path.delimiter)) {
    addDir(part);
  }
  if (process.platform === "win32") {
    addDir("C:\\Program Files\\nodejs");
    if (process.env.APPDATA) addDir(path.join(process.env.APPDATA, "npm"));
  }

  for (const dir of candidateDirs) {
    const binJs = path.join(dir, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
    if (isExecutableFile(binJs)) {
      const siblingNode = path.join(dir, process.platform === "win32" ? "node.exe" : "node");
      const nodeCmd = isExecutableFile(siblingNode) ? siblingNode : process.execPath;
      return {
        command: nodeCmd,
        argsPrefix: [binJs],
        resolvedBinPath: binJs
      };
    }
  }

  for (const dir of candidateDirs) {
    if (process.platform === "win32") {
      const exePath = path.join(dir, "dsh.exe");
      if (isExecutableFile(exePath)) {
        return { command: exePath, argsPrefix: [], resolvedBinPath: exePath };
      }
    } else {
      const unixBin = path.join(dir, "dsh");
      if (isExecutableFile(unixBin)) {
        return { command: unixBin, argsPrefix: [], resolvedBinPath: unixBin };
      }
    }
  }

  return null;
}

/**
 * 解析 `dsh --dump-config` 导出的组合插件树 YAML：
 * 提取当前默认模型、多渠道模型清单（剥离密钥字段）及已挂载的 `myvibe` MCP 客户端 ID。
 */
export function parseDshDumpConfigYaml(yamlText: string): ParsedDshDumpConfig {
  interface TopEntry {
    id: string;
    name: string;
    disabled: boolean;
    lines: Array<{ indent: number; trimmed: string }>;
  }

  const topEntries: TopEntry[] = [];
  let currentTop: TopEntry | null = null;

  for (const rawLine of String(yamlText || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    if (indent === 0 && (trimmed === "-" || trimmed.startsWith("- "))) {
      currentTop = { id: "", name: "", disabled: false, lines: [] };
      topEntries.push(currentTop);
      const rest = trimmed.slice(1).trim();
      if (rest) {
        const kv = splitTopLevelYamlKv(rest);
        if (kv) {
          if (kv.key === "id") currentTop.id = unquoteYamlScalar(kv.value);
          else if (kv.key === "name") currentTop.name = unquoteYamlScalar(kv.value);
          else if (kv.key === "disabled") currentTop.disabled = unquoteYamlScalar(kv.value) === "true";
        }
      }
      continue;
    }

    if (!currentTop) continue;
    if (indent <= 2) {
      const kv = splitTopLevelYamlKv(trimmed);
      if (kv) {
        if (kv.key === "id" && !currentTop.id) currentTop.id = unquoteYamlScalar(kv.value);
        else if (kv.key === "name" && !currentTop.name) currentTop.name = unquoteYamlScalar(kv.value);
        else if (kv.key === "disabled") currentTop.disabled = unquoteYamlScalar(kv.value) === "true";
      }
    }
    currentTop.lines.push({ indent, trimmed });
  }

  let configuredDefault: ParsedDshDumpConfig["configuredDefault"];
  const providers: DshProviderCatalog[] = [];
  const myvibeMcpEntryIds: string[] = [];
  const winSandboxEntryIds: string[] = [];

  for (const entry of topEntries) {
    if (entry.disabled) continue;

    if (
      entry.id &&
      (entry.id === "tool-pwsh" ||
        entry.id === "pwsh-sandbox" ||
        entry.name.includes("dsh-tool-pwsh") ||
        entry.name.includes("dsh-pwsh-sandbox"))
    ) {
      if (!winSandboxEntryIds.includes(entry.id)) {
        winSandboxEntryIds.push(entry.id);
      }
      continue;
    }

    if (entry.id === "agent-default-model" || entry.name.includes("dsh-agent-default-model")) {
      let provider = "";
      let model = "";
      let reasoningEffort = "";
      let inConfig = false;
      let configIndent = 0;

      for (const line of entry.lines) {
        if (!inConfig) {
          const kv = splitTopLevelYamlKv(line.trimmed);
          if (kv?.key === "config") {
            inConfig = true;
            configIndent = line.indent;
          }
          continue;
        }
        if (line.indent <= configIndent) {
          inConfig = false;
          continue;
        }
        const kv = splitTopLevelYamlKv(line.trimmed);
        if (!kv) continue;
        if (kv.key === "provider") provider = unquoteYamlScalar(kv.value);
        else if (kv.key === "model") model = unquoteYamlScalar(kv.value);
        else if (kv.key === "reasoningEffort") reasoningEffort = unquoteYamlScalar(kv.value);
      }

      if (provider && model) {
        configuredDefault = {
          provider,
          model,
          ...(reasoningEffort ? { reasoningEffort } : {})
        };
      }
      continue;
    }

    if (entry.name.includes("dsh-mcp-client") && entry.id) {
      const body = entry.lines.map((l) => l.trimmed).join("\n");
      if (/\bserverName\s*:\s*['"]?myvibe['"]?/i.test(body) || /\bmyvibe\b/i.test(entry.id)) {
        if (!myvibeMcpEntryIds.includes(entry.id)) {
          myvibeMcpEntryIds.push(entry.id);
        }
      }
      continue;
    }

    if (entry.id === "llm-pi-ai" || entry.name.includes("dsh-llm-pi-ai")) {
      parseProvidersFromEntryLines(entry.lines, providers);
    }
  }

  return {
    ...(configuredDefault ? { configuredDefault } : {}),
    providers,
    myvibeMcpEntryIds,
    winSandboxEntryIds
  };
}

function parseProvidersFromEntryLines(
  lines: Array<{ indent: number; trimmed: string }>,
  outProviders: DshProviderCatalog[]
): void {
  let providersIndent: number | null = null;
  let providerIdIndent: number | null = null;
  let currentProvider: DshProviderCatalog | null = null;
  let secretSkipIndent: number | null = null;

  let modelsFieldIndent: number | null = null;
  let modelItemIndent: number | null = null;
  let modelPropsIndent: number | null = null;
  let currentModel: DshModelEntry | null = null;
  let subSection: "input" | "reasoningEfforts" | null = null;
  let subSectionIndent = 0;

  const flushModel = () => {
    if (!currentProvider || !currentModel) return;
    if (currentModel.id) {
      const name = currentModel.name || currentModel.id;
      const inputModalities =
        currentModel.inputModalities.length > 0 ? [...new Set(currentModel.inputModalities)] : ["text"];
      const reasoningEfforts = [...new Set(currentModel.reasoningEfforts)];
      currentProvider.models.push({
        id: currentModel.id,
        name,
        ...(currentModel.contextWindow !== undefined ? { contextWindow: currentModel.contextWindow } : {}),
        inputModalities,
        reasoningEfforts,
        isFlashTier: isFlashTierModel({ id: currentModel.id, displayName: name })
      });
    }
    currentModel = null;
    subSection = null;
  };

  const flushProvider = () => {
    flushModel();
    if (currentProvider) {
      if (!currentProvider.displayName) currentProvider.displayName = currentProvider.id;
      outProviders.push(currentProvider);
    }
    currentProvider = null;
    modelsFieldIndent = null;
    modelItemIndent = null;
    modelPropsIndent = null;
  };

  const applyModelProperty = (key: string, value: string, indent: number) => {
    if (!currentModel) return;
    if (SECRET_YAML_KEY_RE.test(key)) {
      secretSkipIndent = indent;
      return;
    }
    if (key === "id") {
      currentModel.id = unquoteYamlScalar(value);
    } else if (key === "name") {
      currentModel.name = unquoteYamlScalar(value);
    } else if (key === "contextWindow") {
      const n = Number(unquoteYamlScalar(value));
      if (Number.isFinite(n) && n > 0) currentModel.contextWindow = Math.round(n);
    } else if (key === "input") {
      if (value.startsWith("[") && value.endsWith("]")) {
        currentModel.inputModalities.push(...parseInlineYamlList(value));
      } else if (!value) {
        subSection = "input";
        subSectionIndent = indent;
      }
    } else if (key === "reasoningEfforts") {
      if (value && value !== "false" && value !== "null" && value.startsWith("{") && value.endsWith("}")) {
        const inner = value.slice(1, -1).trim();
        for (const pair of inner.split(",")) {
          const kv = splitTopLevelYamlKv(pair.trim());
          if (kv?.key) currentModel.reasoningEfforts.push(kv.key);
        }
      } else if (!value) {
        subSection = "reasoningEfforts";
        subSectionIndent = indent;
      }
    }
  };

  for (const { indent, trimmed } of lines) {
    if (secretSkipIndent !== null) {
      if (indent > secretSkipIndent) continue;
      secretSkipIndent = null;
    }

    if (providersIndent === null) {
      const kv = splitTopLevelYamlKv(trimmed);
      if (kv?.key === "providers" && !kv.value) {
        providersIndent = indent;
      }
      continue;
    }

    if (indent <= providersIndent) {
      flushProvider();
      break;
    }

    if (providerIdIndent === null) {
      providerIdIndent = indent;
    }

    if (indent === providerIdIndent && !trimmed.startsWith("-")) {
      const kv = splitTopLevelYamlKv(trimmed);
      if (kv && !SECRET_YAML_KEY_RE.test(kv.key)) {
        flushProvider();
        currentProvider = { id: kv.key, displayName: "", models: [] };
      }
      continue;
    }

    if (!currentProvider) continue;

    if (modelsFieldIndent !== null) {
      if (indent <= modelsFieldIndent) {
        flushModel();
        modelsFieldIndent = null;
        modelItemIndent = null;
        modelPropsIndent = null;
      } else {
        const isDashItem = trimmed === "-" || trimmed.startsWith("- ");
        if (isDashItem && (modelItemIndent === null || indent === modelItemIndent)) {
          flushModel();
          modelItemIndent = indent;
          modelPropsIndent = indent + 2;
          currentModel = {
            id: "",
            name: "",
            inputModalities: [],
            reasoningEfforts: [],
            isFlashTier: false
          };
          const rest = trimmed.slice(1).trim();
          if (rest) {
            const kv = splitTopLevelYamlKv(rest);
            if (kv) applyModelProperty(kv.key, kv.value, indent + 2);
          }
          continue;
        }

        if (currentModel) {
          if (subSection !== null && indent > subSectionIndent) {
            if (subSection === "input" && trimmed.startsWith("- ")) {
              const mod = unquoteYamlScalar(trimmed.slice(1).trim());
              if (mod) currentModel.inputModalities.push(mod);
            } else if (subSection === "reasoningEfforts") {
              const kv = splitTopLevelYamlKv(trimmed);
              if (kv?.key) currentModel.reasoningEfforts.push(kv.key);
            }
            continue;
          }
          if (subSection !== null && indent <= subSectionIndent) {
            subSection = null;
          }
          if (modelPropsIndent === null || indent === modelPropsIndent) {
            const kv = splitTopLevelYamlKv(trimmed);
            if (kv) applyModelProperty(kv.key, kv.value, indent);
          }
          continue;
        }
      }
    }

    const kv = splitTopLevelYamlKv(trimmed);
    if (!kv) continue;
    if (SECRET_YAML_KEY_RE.test(kv.key)) {
      secretSkipIndent = indent;
      continue;
    }
    if (kv.key === "displayName") {
      currentProvider.displayName = unquoteYamlScalar(kv.value);
    } else if (kv.key === "api") {
      currentProvider.api = unquoteYamlScalar(kv.value);
    } else if (kv.key === "models" && !kv.value) {
      modelsFieldIndent = indent;
      modelItemIndent = null;
      modelPropsIndent = null;
    }
  }

  flushProvider();
}

export function buildDshPatchYaml(opts: {
  provider: string;
  model: string;
  reasoningEffort?: string;
  disableEntryIds?: string[];
}): string {
  const lines: string[] = [
    "- id: agent-default-model",
    "  config:",
    `    provider: ${JSON.stringify(opts.provider)}`,
    `    model: ${JSON.stringify(opts.model)}`
  ];
  if (opts.reasoningEffort && opts.reasoningEffort.trim()) {
    lines.push(`    reasoningEffort: ${JSON.stringify(opts.reasoningEffort.trim())}`);
  }
  for (const id of opts.disableEntryIds || []) {
    const cleanId = String(id || "").trim();
    if (!cleanId) continue;
    lines.push(`- id: ${JSON.stringify(cleanId)}`, "  disabled: true");
  }
  return `${lines.join("\n")}\n`;
}

/**
 * 组装送往 `dsh headless` 的任务前置约定：
 * - 带 `[MYVIBE_DELEGATE ...]` 前缀，保证会被对话流搬运器过滤而不污染开发者个人画像
 * - 针对 Windows `workspace-write` 禁用 `pwsh` 沙箱与 `danger-full-access` 给出清晰工作区边界约束
 */
export function buildDelegatedTaskPrompt(
  task: string,
  opts: { permissionMode: DshPermissionMode; cwd: string; platform?: NodeJS.Platform }
): string {
  const platform = opts.platform ?? process.platform;
  const lines: string[] = [
    `[MYVIBE_DELEGATE mode=${opts.permissionMode} cwd=${JSON.stringify(opts.cwd)}]`,
    "You are executing a self-contained delegated subtask for a parent coding agent. Work strictly within the requested scope."
  ];
  if (opts.permissionMode === "workspace-write" && platform === "win32") {
    lines.push(
      "Windows workspace-write note: `pwsh` is disabled in this mode to avoid Windows Low-IL ACL changes; use filesystem tools (`read`, `write`, `edit`, `glob`, `grep`) directly and do NOT call `pwsh`."
    );
  } else if (opts.permissionMode === "danger-full-access") {
    lines.push(
      "Workspace guardrail: Restrict all file edits and shell commands strictly inside `cwd`. Never run `git push`, `dsh`, or destructive deletes outside the requested files."
    );
  }
  lines.push(
    "Finish with a concise summary of findings, modified files (if any), and checks run.",
    "",
    String(task || "").trim()
  );
  return lines.join("\n");
}

function execRuntimeText(
  runtime: ResolvedDshRuntime,
  args: string[],
  timeoutMs = 15_000
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      runtime.command,
      [...runtime.argsPrefix, ...args],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024
      },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(error);
          return;
        }
        const exitCode =
          error && typeof (error as { code?: unknown }).code === "number"
            ? Number((error as { code: number }).code)
            : error
              ? 1
              : 0;
        resolve({
          code: exitCode,
          stdout: String(stdout || ""),
          stderr: String(stderr || "")
        });
      }
    );
  });
}

async function loadDshConfigSnapshot(
  runtime: ResolvedDshRuntime,
  profile: string,
  forceRefresh = false
): Promise<CachedDumpState> {
  const cacheKey = `${runtime.resolvedBinPath}::${profile}`;
  if (!forceRefresh) {
    const hit = dumpCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < STATUS_CACHE_TTL_MS) {
      return hit;
    }
  }

  const [verRes, dumpRes] = await Promise.all([
    execRuntimeText(runtime, ["--version"], 10_000).catch(() => ({ code: 1, stdout: "", stderr: "" })),
    execRuntimeText(runtime, ["--profile", profile, "--dump-config"], 15_000)
  ]);

  if (dumpRes.code !== 0 && !dumpRes.stdout.trim()) {
    throw new Error(
      `Failed to inspect dsh profile "${profile}": ${truncateText(dumpRes.stderr.trim() || "unknown error", 300)}`
    );
  }

  const version = verRes.code === 0 ? verRes.stdout.trim().split(/\r?\n/)[0]?.trim() : undefined;
  const parsed = parseDshDumpConfigYaml(dumpRes.stdout);
  const entry: CachedDumpState = {
    ts: Date.now(),
    runtimeKey: runtime.resolvedBinPath,
    profile,
    ...(version ? { version } : {}),
    parsed
  };
  if (dumpCache.size >= 8) dumpCache.clear();
  dumpCache.set(cacheKey, entry);
  return entry;
}

function persistJobSnapshot(root: string, snap: DshJobSnapshot): void {
  try {
    const absRoot = path.resolve(root);
    ensureDataRepoGitignore(absRoot);
    const dir = getDshJobsDir(absRoot);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${snap.jobId}.json`);
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snap, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);

    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => {
        const full = path.join(dir, name);
        try {
          return { name, full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { name: string; full: string; mtimeMs: number } => Boolean(x))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of files.slice(MAX_PERSISTED_JOB_FILES)) {
      fs.rmSync(stale.full, { force: true });
    }
  } catch {
    // 持久化单次日志失败不阻断任务状态返回
  }
}

function readPersistedJobSnapshot(root: string, jobId: string): DshJobSnapshot | null {
  if (!SAFE_JOB_ID_RE.test(jobId)) return null;
  const fp = path.join(getDshJobsDir(root), `${jobId}.json`);
  if (!fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, "utf8")) as DshJobSnapshot;
  } catch {
    return null;
  }
}

function listAllPersistedJobs(root: string): DshJobSnapshot[] {
  const dir = getDshJobsDir(root);
  if (!fs.existsSync(dir)) return [];
  const out: DshJobSnapshot[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as DshJobSnapshot;
      if (parsed && typeof parsed.jobId === "string") out.push(parsed);
    } catch {
      // 忽略损坏的任务记录文件
    }
  }
  return out;
}

function toJobSummary(snap: DshJobSnapshot): DshJobSummary {
  const elapsedMs =
    snap.status === "running"
      ? Math.max(1, Date.now() - Date.parse(snap.startedAt))
      : snap.elapsedMs;
  return {
    jobId: snap.jobId,
    label: snap.label,
    status: snap.status,
    provider: snap.provider,
    model: snap.model,
    ...(snap.reasoningEffort ? { reasoningEffort: snap.reasoningEffort } : {}),
    permissionMode: snap.permissionMode,
    cwd: snap.cwd,
    ...(snap.sessionId ? { sessionId: snap.sessionId } : {}),
    startedAt: snap.startedAt,
    ...(snap.finishedAt ? { finishedAt: snap.finishedAt } : {}),
    elapsedMs,
    stepCount: snap.stepCount,
    toolCallsCount: snap.toolCallsCount,
    ...(snap.error ? { error: snap.error } : {})
  };
}

function cloneJobSnapshot(snap: DshJobSnapshot, includeTrace = true): DshJobSnapshot {
  const elapsedMs =
    snap.status === "running"
      ? Math.max(1, Date.now() - Date.parse(snap.startedAt))
      : snap.elapsedMs;
  const base: DshJobSnapshot = {
    jobId: snap.jobId,
    label: snap.label,
    status: snap.status,
    provider: snap.provider,
    model: snap.model,
    ...(snap.reasoningEffort ? { reasoningEffort: snap.reasoningEffort } : {}),
    permissionMode: snap.permissionMode,
    cwd: snap.cwd,
    profile: snap.profile,
    ...(snap.resumedFromSessionId ? { resumedFromSessionId: snap.resumedFromSessionId } : {}),
    ...(snap.sessionId ? { sessionId: snap.sessionId } : {}),
    startedAt: snap.startedAt,
    ...(snap.finishedAt ? { finishedAt: snap.finishedAt } : {}),
    elapsedMs,
    exitCode: snap.exitCode,
    stepCount: snap.stepCount,
    toolCallsCount: snap.toolCallsCount,
    ...(snap.usage ? { usage: { ...snap.usage } } : {}),
    ...(snap.latestThinking ? { latestThinking: snap.latestThinking } : {}),
    ...(snap.latestText ? { latestText: snap.latestText } : {}),
    ...(snap.finalText !== undefined ? { finalText: snap.finalText } : {}),
    ...(snap.stderrTail ? { stderrTail: snap.stderrTail } : {}),
    ...(snap.error ? { error: snap.error } : {})
  };
  if (includeTrace) {
    base.toolCalls = (snap.toolCalls || []).map((tc) => ({ ...tc }));
    base.thinkingBlocks = [...(snap.thinkingBlocks || [])];
  }
  return base;
}

function killChildProcessTree(child: ChildProcess | null): void {
  if (!child || child.exitCode !== null || child.killed) return;
  const pid = child.pid;
  if (process.platform === "win32" && typeof pid === "number" && pid > 0) {
    try {
      const killer = execFile(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true, timeout: 5_000 },
        () => {}
      );
      killer.unref?.();
    } catch {
      // 忽略 taskkill 异常并继续调用 kill
    }
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // 进程已退出时静默忽略
  }
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
}

function accumulateUsage(prev: DshUsageSummary | undefined, raw: unknown): DshUsageSummary | undefined {
  if (!raw || typeof raw !== "object") return prev;
  const u = raw as Record<string, unknown>;
  const inTok = Number(u.inputTokens || 0);
  const outTok = Number(u.outputTokens || 0);
  const totTok = Number(u.totalTokens || 0);
  const cacheTok = u.cacheReadTokens !== undefined ? Number(u.cacheReadTokens) : undefined;
  const reasonTok = u.reasoningTokens !== undefined ? Number(u.reasoningTokens) : undefined;

  const base: DshUsageSummary = prev || { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const next: DshUsageSummary = {
    inputTokens: base.inputTokens + (Number.isFinite(inTok) ? inTok : 0),
    outputTokens: base.outputTokens + (Number.isFinite(outTok) ? outTok : 0),
    totalTokens: base.totalTokens + (Number.isFinite(totTok) ? totTok : 0)
  };
  if (base.cacheReadTokens !== undefined || (cacheTok !== undefined && Number.isFinite(cacheTok))) {
    next.cacheReadTokens = (base.cacheReadTokens || 0) + (Number.isFinite(cacheTok || 0) ? cacheTok || 0 : 0);
  }
  if (base.reasoningTokens !== undefined || (reasonTok !== undefined && Number.isFinite(reasonTok))) {
    next.reasoningTokens = (base.reasoningTokens || 0) + (Number.isFinite(reasonTok || 0) ? reasonTok || 0 : 0);
  }
  return next;
}

function consumeNdjsonEvent(job: LiveDshJob, line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  let ev: Record<string, unknown>;
  try {
    ev = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return;
  }

  const snap = job.snapshot;
  const type = String(ev.type || "");

  if (type === "session") {
    if (typeof ev.sessionId === "string" && ev.sessionId.trim()) {
      snap.sessionId = ev.sessionId.trim();
    }
    return;
  }

  if (type === "status") {
    const phase = String(ev.phase || "");
    if (phase === "step_start") {
      snap.stepCount += 1;
    } else if (phase === "step_end" && ev.usage) {
      snap.usage = accumulateUsage(snap.usage, ev.usage);
    } else if (phase === "turn_end" && ev.reason && typeof ev.reason === "object") {
      const reason = ev.reason as { kind?: unknown; error?: { code?: unknown; message?: unknown } };
      if (reason.kind === "error") {
        const msg = reason.error?.message ? String(reason.error.message) : "DSH turn ended with error";
        snap.error = snap.error || msg;
      }
    }
    return;
  }

  if (type === "thinking" && typeof ev.text === "string" && ev.text.trim()) {
    const clean = truncateText(ev.text.trim(), 1200);
    snap.latestThinking = clean;
    if (!snap.thinkingBlocks) snap.thinkingBlocks = [];
    if (snap.thinkingBlocks.length < MAX_THINKING_BLOCKS) {
      snap.thinkingBlocks.push(truncateText(ev.text.trim(), 600));
    }
    return;
  }

  if (type === "text" && typeof ev.text === "string") {
    snap.latestText = ev.text;
    return;
  }

  if (type === "tool_call") {
    snap.toolCallsCount += 1;
    if (!snap.toolCalls) snap.toolCalls = [];
    if (snap.toolCalls.length < MAX_TOOL_TRACE_ITEMS) {
      const rawInput = typeof ev.input === "string" ? ev.input : JSON.stringify(ev.input ?? {});
      snap.toolCalls.push({
        callId: String(ev.callId || ""),
        tool: String(ev.tool || "unknown"),
        inputPreview: redactCredentialPhrases(truncateText(rawInput, 220))
      });
    }
    return;
  }

  if (type === "tool_result") {
    const callId = String(ev.callId || "");
    const target = snap.toolCalls?.find((item) => item.callId === callId);
    if (target) {
      target.status = String(ev.status || "completed");
      target.resultPreview = redactCredentialPhrases(truncateText(String(ev.result || ""), 280));
    }
    return;
  }

  if (type === "final" && typeof ev.text === "string") {
    snap.finalText = ev.text;
    return;
  }

  if (type === "error" && typeof ev.message === "string") {
    snap.error = ev.message;
  }
}

function collectOrderedJobs(root: string, includeTrace = false): DshJobSnapshot[] {
  const merged = new Map<string, DshJobSnapshot>();
  for (const diskSnap of listAllPersistedJobs(root)) {
    merged.set(diskSnap.jobId, diskSnap);
  }
  for (const [id, live] of liveJobs.entries()) {
    merged.set(id, cloneJobSnapshot(live.snapshot, includeTrace));
  }
  return [...merged.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

function countRunningJobs(): number {
  let count = 0;
  for (const job of liveJobs.values()) {
    if (job.snapshot.status === "running") count += 1;
  }
  return count;
}

/**
 * 查询本机 `dsh` CLI 可用性、可用渠道模型清单、当前生效默认配置及任务队列状态。
 */
export async function inspectDshStatus(
  root: string,
  opts: {
    forceRefresh?: boolean;
    provider?: string;
    profile?: string;
    setDefault?: {
      provider?: string;
      model?: string;
      reasoningEffort?: string;
    };
  } = {}
): Promise<DshStatusResult> {
  if (opts.setDefault) {
    saveDshDelegateConfig(root, {
      ...(opts.setDefault.provider !== undefined ? { defaultProvider: opts.setDefault.provider } : {}),
      ...(opts.setDefault.model !== undefined ? { defaultModel: opts.setDefault.model } : {}),
      ...(opts.setDefault.reasoningEffort !== undefined
        ? { defaultReasoningEffort: opts.setDefault.reasoningEffort }
        : {})
    });
  }

  const cfg = getDshDelegateConfig(root);
  const profile =
    opts.profile && SAFE_PROFILE_RE.test(opts.profile.trim()) ? opts.profile.trim() : cfg.defaultProfile;
  const runtime = resolveDshRuntime();
  const allJobs = collectOrderedJobs(root, false);
  const activeJobs = allJobs.filter((j) => j.status === "running").map(toJobSummary);
  const recentJobs = allJobs.slice(0, 10).map(toJobSummary);

  const effectiveDefault = {
    provider: cfg.defaultProvider,
    model: cfg.defaultModel,
    ...(cfg.defaultReasoningEffort ? { reasoningEffort: cfg.defaultReasoningEffort } : {})
  };

  if (!runtime) {
    return {
      installed: false,
      profile,
      effectiveDefault,
      maxConcurrency: cfg.maxConcurrency,
      runningJobsCount: countRunningJobs(),
      providers: [],
      activeJobs,
      recentJobs,
      errorMessage: "DeepSeek Harness (`dsh`) CLI was not found on PATH or MYVIBE_DSH_BIN."
    };
  }

  try {
    const dumpState = await loadDshConfigSnapshot(runtime, profile, opts.forceRefresh === true);
    const providerFilter = opts.provider?.trim().toLowerCase();
    const providers = providerFilter
      ? dumpState.parsed.providers.filter((p) => p.id.toLowerCase() === providerFilter)
      : dumpState.parsed.providers;

    return {
      installed: true,
      ...(dumpState.version ? { version: dumpState.version } : {}),
      runtimeCommand: runtime.command,
      runtimeArgsPrefix: runtime.argsPrefix,
      profile,
      ...(dumpState.parsed.configuredDefault ? { configuredDefault: dumpState.parsed.configuredDefault } : {}),
      effectiveDefault,
      maxConcurrency: cfg.maxConcurrency,
      runningJobsCount: countRunningJobs(),
      providers,
      activeJobs,
      recentJobs
    };
  } catch (err) {
    return {
      installed: true,
      runtimeCommand: runtime.command,
      runtimeArgsPrefix: runtime.argsPrefix,
      profile,
      effectiveDefault,
      maxConcurrency: cfg.maxConcurrency,
      runningJobsCount: countRunningJobs(),
      providers: [],
      activeJobs,
      recentJobs,
      errorMessage: err instanceof Error ? err.message : String(err)
    };
  }
}

function resolveModelSelection(
  cfg: DshDelegateConfig,
  providers: DshProviderCatalog[],
  req: DelegateToDshRequest
): { provider: string; model: string; reasoningEffort?: string } {
  const reqProvider = req.provider?.trim() || "";
  const reqModel = req.model?.trim() || "";
  const reqEffort = req.reasoningEffort?.trim() || "";

  let provider = reqProvider || cfg.defaultProvider;
  const model = reqModel || cfg.defaultModel;

  // 仅传 `model` 未传 `provider` 时，自动按模型所属渠道唯一匹配，防止跨渠道错配
  if (!reqProvider && reqModel && providers.length > 0) {
    const defaultProv = providers.find((p) => p.id === cfg.defaultProvider);
    const inDefault = defaultProv?.models.some((m) => m.id === model);
    if (!inDefault) {
      const owners = providers.filter((p) => p.models.some((m) => m.id === model));
      if (owners.length === 1) {
        provider = owners[0].id;
      }
    }
  }

  const isUsingDefaultModelPair = provider === cfg.defaultProvider && model === cfg.defaultModel;
  const reasoningEffort = reqEffort || (isUsingDefaultModelPair ? cfg.defaultReasoningEffort : "") || undefined;

  if (providers.length > 0) {
    const matchedProvider = providers.find((p) => p.id === provider);
    if (!matchedProvider) {
      const validIds = providers.map((p) => p.id).join(", ");
      throw new Error(`Unknown dsh provider "${provider}". Available providers: ${validIds}`);
    }
    const matchedModel = matchedProvider.models.find((m) => m.id === model);
    if (!matchedModel && matchedProvider.models.length > 0) {
      const sample = matchedProvider.models
        .slice(0, 12)
        .map((m) => m.id)
        .join(", ");
      throw new Error(
        `Model "${model}" is not configured under provider "${provider}". Call dsh_status to list available models (examples: ${sample}).`
      );
    }
    if (
      reasoningEffort &&
      matchedModel &&
      matchedModel.reasoningEfforts.length > 0 &&
      !matchedModel.reasoningEfforts.includes(reasoningEffort)
    ) {
      throw new Error(
        `Model "${model}" does not support reasoningEffort "${reasoningEffort}". Supported values: ${matchedModel.reasoningEfforts.join(", ")}`
      );
    }
  }

  return { provider, model, reasoningEffort };
}

async function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<void> {
  if (ms <= 0) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise.then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
        timer.unref?.();
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 将独立或可并行子任务委派给空闲 `dsh`（默认 `magpie` / `workbuddy/deepseek-v4.1-flash`）：
 * 支持同步等结果、`background: true` 立即返回供主智能体并行干活，以及 `sessionId` 续跑返工。
 */
export async function delegateToDsh(root: string, req: DelegateToDshRequest): Promise<DshJobSnapshot> {
  const depth = Number(process.env.MYVIBE_DSH_DELEGATE_DEPTH || "0");
  if (Number.isFinite(depth) && depth >= 1) {
    throw new Error("Nested DSH delegation is blocked (MYVIBE_DSH_DELEGATE_DEPTH >= 1) to prevent recursive agent loops.");
  }

  const task = String(req.task || "").trim();
  if (!task) {
    throw new Error("Task description cannot be empty.");
  }

  const rawCwd = String(req.cwd || "").trim();
  if (!rawCwd) {
    throw new Error("Working directory `cwd` is required.");
  }
  const absCwd = path.resolve(rawCwd);
  if (!fs.existsSync(absCwd) || !fs.statSync(absCwd).isDirectory()) {
    throw new Error(`Working directory does not exist or is not a directory: ${absCwd}`);
  }

  const permissionMode: DshPermissionMode = req.permissionMode ?? "workspace-write";
  if (!VALID_PERMISSION_MODES.has(permissionMode)) {
    throw new Error(`Invalid permissionMode "${String(req.permissionMode)}".`);
  }

  const cfg = getDshDelegateConfig(root);
  const profile = (req.profile || cfg.defaultProfile).trim();
  if (!SAFE_PROFILE_RE.test(profile)) {
    throw new Error(`Invalid dsh profile name "${profile}".`);
  }

  if (countRunningJobs() >= cfg.maxConcurrency) {
    throw new Error(
      `DSH concurrency limit reached (${cfg.maxConcurrency} running jobs). Inspect or wait for active tasks via get_dsh_task.`
    );
  }

  const runtime = resolveDshRuntime();
  if (!runtime) {
    throw new Error("DeepSeek Harness (`dsh`) CLI was not found on PATH or MYVIBE_DSH_BIN.");
  }

  let dumpState: CachedDumpState | null = null;
  try {
    dumpState = await loadDshConfigSnapshot(runtime, profile, false);
  } catch {
    // 配置预检异常不阻断显式参数执行（继续按已有参数直呼 dsh）
  }

  const selection = resolveModelSelection(cfg, dumpState?.parsed.providers || [], req);
  const timeoutMs = clampInt(req.timeoutMs, cfg.defaultTimeoutMs, 500, 600_000);
  const jobId = `dsh_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const label = truncateText(String(req.label || task.replace(/\s+/g, " ")).trim(), 72) || jobId;
  const sessionIdArg = req.sessionId?.trim() || "";
  const includeTrace = req.includeTrace !== false;

  const winSandboxDisableIds =
    process.platform === "win32" && permissionMode !== "danger-full-access"
      ? dumpState
        ? dumpState.parsed.winSandboxEntryIds
        : ["tool-pwsh", "pwsh-sandbox"]
      : [];
  const disableEntryIds = [...new Set([...(dumpState?.parsed.myvibeMcpEntryIds || []), ...winSandboxDisableIds])];

  const patchPath = path.join(os.tmpdir(), `myvibe-dsh-patch-${jobId}.yml`);
  const patchYaml = buildDshPatchYaml({
    provider: selection.provider,
    model: selection.model,
    reasoningEffort: selection.reasoningEffort,
    disableEntryIds
  });
  fs.writeFileSync(patchPath, patchYaml, "utf8");

  const args = [
    ...runtime.argsPrefix,
    "--profile",
    profile,
    "--patch",
    patchPath,
    "--json",
    ...(sessionIdArg ? ["--session-id", sessionIdArg] : []),
    "-"
  ];

  const startedAtMs = Date.now();
  const snapshot: DshJobSnapshot = {
    jobId,
    label,
    status: "running",
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
    permissionMode,
    cwd: absCwd,
    profile,
    ...(sessionIdArg ? { resumedFromSessionId: sessionIdArg, sessionId: sessionIdArg } : {}),
    startedAt: new Date(startedAtMs).toISOString(),
    elapsedMs: 0,
    stepCount: 0,
    toolCallsCount: 0,
    toolCalls: [],
    thinkingBlocks: []
  };

  let resolveDone!: (snap: DshJobSnapshot) => void;
  const donePromise = new Promise<DshJobSnapshot>((resolve) => {
    resolveDone = resolve;
  });

  const job: LiveDshJob = {
    snapshot,
    child: null,
    patchPath,
    timeoutTimer: null,
    cancelRequested: false,
    timedOut: false,
    stdoutBuffer: "",
    donePromise,
    resolveDone
  };
  liveJobs.set(jobId, job);

  let settled = false;
  const finalizeJob = (status: DshJobStatus, exitCode: number | null, errMsg?: string) => {
    if (settled) return;
    settled = true;
    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }
    try {
      fs.rmSync(job.patchPath, { force: true });
    } catch {
      // 忽略临时 patch 文件清理异常
    }
    if (job.stdoutBuffer.trim()) {
      consumeNdjsonEvent(job, job.stdoutBuffer);
      job.stdoutBuffer = "";
    }
    const snap = job.snapshot;
    snap.status = status;
    snap.exitCode = exitCode;
    snap.finishedAt = new Date().toISOString();
    snap.elapsedMs = Math.max(1, Date.now() - startedAtMs);
    if (errMsg && !snap.error) {
      snap.error = errMsg;
    }
    persistJobSnapshot(root, snap);
    liveJobs.delete(jobId);
    job.resolveDone(snap);
  };

  try {
    const child = spawn(runtime.command, args, {
      cwd: absCwd,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        DSH_PERMISSION_MODE: permissionMode,
        MYVIBE_DSH_DELEGATE_DEPTH: String((Number.isFinite(depth) ? depth : 0) + 1)
      }
    });
    job.child = child;

    job.timeoutTimer = setTimeout(() => {
      if (settled) return;
      job.timedOut = true;
      killChildProcessTree(child);
      finalizeJob("timeout", child.exitCode, `DSH task timed out after ${timeoutMs}ms.`);
    }, timeoutMs);
    job.timeoutTimer.unref?.();

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      job.stdoutBuffer += chunk;
      const lines = job.stdoutBuffer.split(/\r?\n/);
      job.stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        consumeNdjsonEvent(job, line);
      }
    });

    let stderrAcc = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrAcc += chunk;
      if (stderrAcc.length > MAX_STDERR_TAIL_BYTES * 2) {
        stderrAcc = stderrAcc.slice(-MAX_STDERR_TAIL_BYTES);
      }
      job.snapshot.stderrTail = redactCredentialPhrases(stderrAcc.slice(-MAX_STDERR_TAIL_BYTES).trim());
    });

    child.on("error", (err) => {
      finalizeJob("failed", null, err.message);
    });

    child.on("close", (code) => {
      if (settled) return;
      if (job.cancelRequested) {
        finalizeJob("cancelled", code, "DSH task cancelled by caller.");
      } else if (job.timedOut) {
        finalizeJob("timeout", code, `DSH task timed out after ${timeoutMs}ms.`);
      } else if (code === 0) {
        finalizeJob("completed", code);
      } else {
        const msg =
          job.snapshot.error ||
          (job.snapshot.stderrTail ? truncateText(job.snapshot.stderrTail, 400) : `dsh exited with code ${code}`);
        finalizeJob("failed", code, msg);
      }
    });

    const promptText = buildDelegatedTaskPrompt(task, { permissionMode, cwd: absCwd });
    child.stdin?.on("error", () => {});
    child.stdin?.end(promptText, "utf8");
  } catch (err) {
    finalizeJob("failed", null, err instanceof Error ? err.message : String(err));
  }

  if (req.background) {
    await raceWithTimeout(donePromise, 40);
    return cloneJobSnapshot(job.snapshot, includeTrace);
  }

  const waitMs =
    req.waitSeconds !== undefined ? clampInt(req.waitSeconds * 1000, timeoutMs, 0, timeoutMs + 5_000) : timeoutMs;
  if (waitMs > 0) {
    await raceWithTimeout(donePromise, waitMs);
  }
  return cloneJobSnapshot(job.snapshot, includeTrace);
}

/**
 * 查询单个（支持长轮询等待与强制取消）或列出最近的 `dsh` 委派任务状态。
 */
export async function getDshTask(
  root: string,
  opts: {
    jobId?: string;
    waitSeconds?: number;
    cancel?: boolean;
    includeTrace?: boolean;
    limit?: number;
  } = {}
): Promise<
  | DshJobSnapshot
  | {
      runningCount: number;
      maxConcurrency: number;
      jobs: DshJobSummary[];
    }
> {
  const includeTrace = opts.includeTrace !== false;
  const targetId = opts.jobId?.trim();

  if (!targetId) {
    const cfg = getDshDelegateConfig(root);
    const limit = clampInt(opts.limit, 15, 1, 50);
    const all = collectOrderedJobs(root, false);
    return {
      runningCount: all.filter((j) => j.status === "running").length,
      maxConcurrency: cfg.maxConcurrency,
      jobs: all.slice(0, limit).map(toJobSummary)
    };
  }

  const live = liveJobs.get(targetId);
  if (!live) {
    const fromDisk = readPersistedJobSnapshot(root, targetId);
    if (!fromDisk) {
      throw new Error(`Unknown DSH jobId "${targetId}".`);
    }
    return cloneJobSnapshot(fromDisk, includeTrace);
  }

  if (opts.cancel && live.snapshot.status === "running") {
    live.cancelRequested = true;
    killChildProcessTree(live.child);
    await raceWithTimeout(live.donePromise, 2_000);
    return cloneJobSnapshot(live.snapshot, includeTrace);
  }

  if (opts.waitSeconds !== undefined && opts.waitSeconds > 0 && live.snapshot.status === "running") {
    const waitMs = clampInt(opts.waitSeconds * 1000, 10_000, 100, 120_000);
    await raceWithTimeout(live.donePromise, waitMs);
  }

  return cloneJobSnapshot(live.snapshot, includeTrace);
}

/**
 * MCP 进程退出前清理全部仍在运行的 `dsh` 子进程及其临时 `--patch` 文件。
 */
export function shutdownAllDshJobs(): void {
  for (const job of liveJobs.values()) {
    job.cancelRequested = true;
    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }
    killChildProcessTree(job.child);
    try {
      fs.rmSync(job.patchPath, { force: true });
    } catch {
      // 忽略清理异常
    }
    if (job.snapshot.status === "running") {
      job.snapshot.status = "cancelled";
      job.snapshot.finishedAt = new Date().toISOString();
      job.resolveDone(job.snapshot);
    }
  }
  liveJobs.clear();
}
