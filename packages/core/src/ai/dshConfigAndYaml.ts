/**
 * DeepSeek Harness (`dsh` CLI) 运行时探测、委派配置存储与 `--dump-config` YAML 解析子模块：
 * - 兼容 Windows `dsh.cmd` / `.bat` 包装脚本与 `pnpm add -g` (`PNPM_HOME/global/5`) 全局目录，自动解包为 `node .../bin.js` 杜绝 Node 20.12+/22 `shell: false` 下的 `EINVAL`
 * - 解析 `dsh --dump-config` 插件树（自动剥离 API Key 等敏感字段）并生成临时 `--patch` YAML 与防画像污染任务提示词
 */
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type {
  DshDelegateConfig,
  DshModelEntry,
  DshPermissionMode,
  DshProviderCatalog
} from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import { isFlashTierModel } from "./magpieGateway.js";

export const DEFAULT_DSH_PROVIDER = "magpie";
export const DEFAULT_DSH_MODEL = "workbuddy/deepseek-v4.1-flash";
export const DEFAULT_DSH_PROFILE = "headless";
export const DEFAULT_DSH_MAX_CONCURRENCY = 4;
export const DEFAULT_DSH_TIMEOUT_MS = 300_000;

const DSH_CONFIG_FILENAME = "dsh-delegate.json";
export const SAFE_PROFILE_RE = /^[a-zA-Z0-9._-]+$/;
export const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]+$/;
const SECRET_YAML_KEY_RE =
  /^(?:apiKey|api_key|token|secret|password|authorization|headers|privateKey|clientSecret)$/i;
export const VALID_PERMISSION_MODES = new Set<DshPermissionMode>([
  "read-only",
  "workspace-write",
  "danger-full-access"
]);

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

export function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function truncateText(text: string, maxChars: number): string {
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
    return fs.statSync(fp).isFile();
  } catch {
    return false;
  }
}

function resolveNodeForDir(dir: string): string {
  const siblingNode = path.join(dir, process.platform === "win32" ? "node.exe" : "node");
  return isExecutableFile(siblingNode) ? siblingNode : process.execPath;
}

/**
 * 从 Windows `.cmd` / `.bat` 包装脚本（npm / pnpm / yarn / fnm）中提取底层 Node JS 入口；
 * 若为纯批处理脚本无 JS 入口，则在 Windows 下退化为 `cmd.exe /d /s /c` 安全调用以避免 `shell: false` 抛 `EINVAL`。
 */
function resolveWindowsWrapperRuntime(
  wrapperPath: string,
  allowCmdFallback: boolean
): ResolvedDshRuntime | null {
  const wrapperDir = path.dirname(wrapperPath);
  const directCandidates = [
    path.join(wrapperDir, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
    path.join(wrapperDir, "global", "5", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js")
  ];
  for (const binJs of directCandidates) {
    if (isExecutableFile(binJs)) {
      return {
        command: resolveNodeForDir(wrapperDir),
        argsPrefix: [binJs],
        resolvedBinPath: binJs
      };
    }
  }

  try {
    const raw = fs.readFileSync(wrapperPath, "utf8").slice(0, 16_384);
    const expanded = raw
      .replace(/%~dp0/gi, `${wrapperDir}${path.sep}`)
      .replace(/%dp0%/gi, `${wrapperDir}${path.sep}`);
    const jsPathRe = /["']([^"'\r\n]+?\.(?:mjs|cjs|js))["']|([^\s"'\r\n]+?\.(?:mjs|cjs|js))/gi;
    let match: RegExpExecArray | null;
    while ((match = jsPathRe.exec(expanded)) !== null) {
      const candidateRaw = (match[1] || match[2] || "").trim();
      if (!candidateRaw) continue;
      const resolvedJs = path.resolve(wrapperDir, candidateRaw);
      if (isExecutableFile(resolvedJs)) {
        return {
          command: resolveNodeForDir(wrapperDir),
          argsPrefix: [resolvedJs],
          resolvedBinPath: resolvedJs
        };
      }
    }
  } catch {
    // 忽略包装脚本读取失败
  }

  if (allowCmdFallback && process.platform === "win32") {
    const comSpec = process.env.ComSpec || "cmd.exe";
    // 不传 /s，避免含空格路径（如 D:\deepseek harness\...）被 cmd.exe 剥掉外层引号导致报错
    return {
      command: comSpec,
      argsPrefix: ["/d", "/c", wrapperPath],
      resolvedBinPath: wrapperPath
    };
  }
  return null;
}

export function getDshDelegateConfigPath(root: string): string {
  return path.join(path.resolve(root), DSH_CONFIG_FILENAME);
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

  writeFileAtomicSync(getDshDelegateConfigPath(absRoot), JSON.stringify(next, null, 2));
  return next;
}

/**
 * 解析本地 DeepSeek Harness (`dsh`) 可执行入口：
 * 优先直连 `@deepseek-ai/dsh/lib/bin.js` 由 `node` 执行，避免 Windows `.cmd` 包装器引入 `EINVAL` 与窗口闪烁。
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
    if (/\.(?:cmd|bat)$/i.test(absBin)) {
      return resolveWindowsWrapperRuntime(absBin, true);
    }
    return {
      command: absBin,
      argsPrefix: [],
      resolvedBinPath: absBin
    };
  }

  const candidateDirs: string[] = [];
  const seen = new Set<string>();
  const addDir = (dir?: string) => {
    const trimmed = String(dir || "").trim();
    if (!trimmed) return;
    const norm = normalizePathKey(trimmed);
    if (seen.has(norm)) return;
    seen.add(norm);
    candidateDirs.push(path.resolve(trimmed));
  };

  addDir(path.dirname(process.execPath));
  addDir(process.env.PNPM_HOME);
  for (const part of (process.env.PATH || "").split(path.delimiter)) {
    addDir(part);
  }
  if (process.platform === "win32") {
    addDir("C:\\Program Files\\nodejs");
    if (process.env.APPDATA) addDir(path.join(process.env.APPDATA, "npm"));
    if (process.env.LOCALAPPDATA) {
      addDir(path.join(process.env.LOCALAPPDATA, "pnpm"));
      addDir(path.join(process.env.LOCALAPPDATA, "Programs", "DeepSeek Harness", "resources", "runtime", "cli", "bin"));
    }
    if (process.env.ProgramFiles) {
      addDir(path.join(process.env.ProgramFiles, "DeepSeek Harness", "resources", "runtime", "cli", "bin"));
    }
    addDir("D:\\deepseek harness\\resources\\runtime\\cli\\bin");
  } else if (process.env.HOME) {
    addDir(path.join(process.env.HOME, ".local", "share", "pnpm"));
    addDir(path.join(process.env.HOME, "Library", "pnpm"));
  }

  for (const dir of candidateDirs) {
    const jsLocations = [
      path.join(dir, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
      path.join(dir, "global", "5", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js")
    ];
    for (const binJs of jsLocations) {
      if (isExecutableFile(binJs)) {
        return {
          command: resolveNodeForDir(dir),
          argsPrefix: [binJs],
          resolvedBinPath: binJs
        };
      }
    }
    if (process.platform === "win32") {
      for (const wrapperName of ["dsh.cmd", "dsh.bat"]) {
        const wrapperPath = path.join(dir, wrapperName);
        if (isExecutableFile(wrapperPath)) {
          const unwrapped = resolveWindowsWrapperRuntime(wrapperPath, false);
          if (unwrapped) return unwrapped;
        }
      }
    }
  }

  for (const dir of candidateDirs) {
    if (process.platform === "win32") {
      const exePath = path.join(dir, "dsh.exe");
      if (isExecutableFile(exePath)) {
        return { command: exePath, argsPrefix: [], resolvedBinPath: exePath };
      }
      const cmdPath = path.join(dir, "dsh.cmd");
      if (isExecutableFile(cmdPath)) {
        const fallback = resolveWindowsWrapperRuntime(cmdPath, true);
        if (fallback) return fallback;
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
