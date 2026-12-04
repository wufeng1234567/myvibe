/**
 * 多编码 Agent 客户端全局规则文件目录（`AGENTS.md` / `CLAUDE.md` / `USER.md` 等）：
 * - 统一收口白名单路径解析、安装/存在探测、按 ID 安全读写与按端独立启停画像同步
 * - 严禁向渲染层暴露任意宿主机路径读写接口，所有操作仅接受已注册的 `agentId`
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AgentGlobalRuleDetail,
  AgentGlobalRuleEntry,
  PersonaOverview
} from "../schemas/index.js";
import { getPersonaConfig, savePersonaConfig } from "./personaConfig.js";
import { getPersonaOverview } from "./personaFiles.js";
import {
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  stripPersonaBlockFromMarkdown,
  syncPersonaToRuleFiles
} from "./personaSync.js";

const MAX_RULE_FILE_BYTES = 512 * 1024;

export interface AgentRuleCatalogOptions {
  homeDir?: string;
  appDataDir?: string;
}

interface RawAgentSpec {
  id: string;
  name: string;
  clientDir: string;
  filePath: string;
  editable: boolean;
  syncSupported: boolean;
  scopeNote: string;
}

function normalizePathKey(fp: string): string {
  const abs = path.resolve(fp);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function resolveCursorGlobalDb(home: string, appData: string): string {
  if (process.platform === "win32") {
    return path.join(appData, "Cursor", "User", "globalStorage", "state.vscdb");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Cursor", "User", "globalStorage", "state.vscdb");
  }
  return path.join(home, ".config", "Cursor", "User", "globalStorage", "state.vscdb");
}

function buildCatalogSpecs(opts: AgentRuleCatalogOptions = {}): RawAgentSpec[] {
  const home = path.resolve(opts.homeDir || os.homedir());
  const appData = path.resolve(
    opts.appDataDir || process.env.APPDATA || path.join(home, "AppData", "Roaming")
  );

  const traeCnDir = path.join(home, ".trae-cn");
  const traeGlobalDir = path.join(home, ".trae");
  const traeDir = fs.existsSync(traeCnDir) || !fs.existsSync(traeGlobalDir) ? traeCnDir : traeGlobalDir;

  const qoderCnDir = path.join(home, ".qoder-cn");
  const qoderGlobalDir = path.join(home, ".qoder");
  const qoderDir = fs.existsSync(qoderCnDir) || !fs.existsSync(qoderGlobalDir) ? qoderCnDir : qoderGlobalDir;

  const docsClineDir = path.join(home, "Documents", "Cline");
  const dotClineDir = path.join(home, ".cline");
  const clineDir = fs.existsSync(docsClineDir) ? docsClineDir : fs.existsSync(dotClineDir) ? dotClineDir : docsClineDir;

  const codeiumWindsurfDir = path.join(home, ".codeium", "windsurf");
  const dotWindsurfDir = path.join(home, ".windsurf");
  const windsurfDir =
    fs.existsSync(codeiumWindsurfDir) || !fs.existsSync(dotWindsurfDir)
      ? codeiumWindsurfDir
      : dotWindsurfDir;

  return [
    {
      id: "antigravity-plugin",
      name: "Antigravity · 插件全局",
      clientDir: path.join(home, ".gemini", "config", "plugins", "myvibe"),
      filePath: path.join(home, ".gemini", "config", "plugins", "myvibe", "rules", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "MyVibe 插件启用时对所有 Antigravity 会话全局生效（默认同步）"
    },
    {
      id: "gemini-global",
      name: "Antigravity / Gemini CLI",
      clientDir: path.join(home, ".gemini"),
      filePath: path.join(home, ".gemini", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "~/.gemini 用户级全局 AGENTS.md（与 GEMINI.md 同级）"
    },
    {
      id: "claude-code",
      name: "Claude Code",
      clientDir: path.join(home, ".claude"),
      filePath: path.join(home, ".claude", "CLAUDE.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "Claude Code CLI 与 IDE 插件用户级全局记忆文件"
    },
    {
      id: "codebuddy",
      name: "CodeBuddy",
      clientDir: path.join(home, ".codebuddy"),
      filePath: path.join(home, ".codebuddy", "CODEBUDDY.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "CodeBuddy 用户级全局指令文件"
    },
    {
      id: "workbuddy",
      name: "WorkBuddy",
      clientDir: path.join(home, ".workbuddy"),
      filePath: path.join(home, ".workbuddy", "USER.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "WorkBuddy 全局用户档案文件（同目录含 MEMORY.md）"
    },
    {
      id: "trae",
      name: "Trae",
      clientDir: traeDir,
      filePath: path.join(traeDir, "memory", "user_profile.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "Trae 全局用户偏好画像文件"
    },
    {
      id: "qoder",
      name: "Qoder",
      clientDir: qoderDir,
      filePath: path.join(qoderDir, "AGENTS.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "Qoder 用户级全局 AGENTS.md 规则文件"
    },
    {
      id: "cline",
      name: "Cline",
      clientDir: clineDir,
      filePath: path.join(docsClineDir, "Rules", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "Cline 自动加载 ~/Documents/Cline/Rules/ 下全部 Markdown 规则"
    },
    {
      id: "copilot",
      name: "GitHub Copilot",
      clientDir: path.join(home, ".copilot"),
      filePath: path.join(home, ".copilot", "copilot-instructions.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "GitHub Copilot CLI 用户级全局指令文件"
    },
    {
      id: "codex",
      name: "OpenAI Codex",
      clientDir: path.join(home, ".codex"),
      filePath: path.join(home, ".codex", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "Codex CLI 用户级全局 AGENTS.md 指令文件"
    },
    {
      id: "windsurf",
      name: "Windsurf",
      clientDir: windsurfDir,
      filePath: path.join(codeiumWindsurfDir, "memories", "global_rules.md"),
      editable: true,
      syncSupported: true,
      scopeNote: "Windsurf Cascade 全局规则文件"
    },
    {
      id: "cursor",
      name: "Cursor",
      clientDir: path.join(home, ".cursor"),
      filePath: resolveCursorGlobalDb(home, appData),
      editable: false,
      syncSupported: false,
      scopeNote: "Cursor 全局 User Rules 存于客户端内部 state.vscdb 数据库，项目级规则位于 <项目>/.cursor/rules/*.mdc"
    }
  ];
}

function writeAtomicUtf8(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * 列出所有主流 AI 客户端的全局规则文件路径、存在状态与画像热同步开关状态。
 */
export function listAgentGlobalRuleFiles(
  root: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleEntry[] {
  const home = path.resolve(opts.homeDir || os.homedir());
  const cfg = getPersonaConfig(root);
  const defaultPluginPath = path.join(
    home,
    ".gemini",
    "config",
    "plugins",
    "myvibe",
    "rules",
    "AGENTS.md"
  );
  const activeTargets = Array.isArray(cfg.syncRuleTargets)
    ? cfg.syncRuleTargets
    : [defaultPluginPath];
  const activeSyncSet = new Set(activeTargets.map((p) => normalizePathKey(p)));

  const specs = buildCatalogSpecs(opts);
  const entries = specs.map((spec, order): { entry: AgentGlobalRuleEntry; order: number } => {
    const fileExists = fs.existsSync(spec.filePath);
    const clientInstalled = fs.existsSync(spec.clientDir) || fileExists;
    let sizeBytes = 0;
    let hasSyncedBlock = false;

    if (fileExists) {
      try {
        const st = fs.statSync(spec.filePath);
        sizeBytes = st.size;
        if (spec.editable && st.isFile() && st.size <= MAX_RULE_FILE_BYTES) {
          const raw = fs.readFileSync(spec.filePath, "utf8");
          const beginIdx = raw.indexOf(PERSONA_SYNC_BEGIN);
          const endIdx = raw.indexOf(PERSONA_SYNC_END);
          hasSyncedBlock = beginIdx >= 0 && endIdx > beginIdx;
        }
      } catch {
        // 忽略单个文件的状态读取异常
      }
    }

    const syncEnabled =
      spec.syncSupported && activeSyncSet.has(normalizePathKey(spec.filePath));

    return {
      order,
      entry: {
        id: spec.id,
        name: spec.name,
        fileName: path.basename(spec.filePath),
        filePath: spec.filePath,
        clientDir: spec.clientDir,
        clientInstalled,
        fileExists,
        editable: spec.editable,
        syncSupported: spec.syncSupported,
        syncEnabled,
        hasSyncedBlock,
        sizeBytes,
        scopeNote: spec.scopeNote
      }
    };
  });

  entries.sort(
    (a, b) =>
      Number(b.entry.syncEnabled) - Number(a.entry.syncEnabled) ||
      Number(b.entry.fileExists) - Number(a.entry.fileExists) ||
      Number(b.entry.clientInstalled) - Number(a.entry.clientInstalled) ||
      a.order - b.order
  );

  return entries.map((x) => x.entry);
}

/**
 * 按注册 ID 安全解析目标客户端条目，拒绝任意未登记路径。
 */
export function resolveAgentRuleEntry(
  root: string,
  agentId: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleEntry {
  const found = listAgentGlobalRuleFiles(root, opts).find((e) => e.id === agentId);
  if (!found) {
    throw new Error(`未登记的 AI 客户端规则标识：${agentId}`);
  }
  return found;
}

/**
 * 读取指定 AI 客户端的全局规则文本与实时元信息。
 */
export function readAgentGlobalRuleFile(
  root: string,
  agentId: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleDetail {
  const entry = resolveAgentRuleEntry(root, agentId, opts);
  if (!entry.editable || !entry.fileExists) {
    return { entry, content: "" };
  }
  if (entry.sizeBytes > MAX_RULE_FILE_BYTES) {
    throw new Error(`规则文件超过 512 KB 上限，无法在编辑器内直接打开：${entry.fileName}`);
  }
  const content = fs.readFileSync(entry.filePath, "utf8");
  return { entry, content };
}

/**
 * 保存编辑后的 AI 客户端全局规则文件（不存在时自动创建父目录与文件，原子替换写入）。
 */
export function saveAgentGlobalRuleFile(
  root: string,
  agentId: string,
  content: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleDetail {
  const entry = resolveAgentRuleEntry(root, agentId, opts);
  if (!entry.editable) {
    throw new Error(`${entry.name} 将全局规则保存在客户端内置数据库中，不支持直接文本写入`);
  }
  const normalized = String(content ?? "").replace(/\r\n/g, "\n");
  writeAtomicUtf8(entry.filePath, normalized);
  return readAgentGlobalRuleFile(root, agentId, opts);
}

/**
 * 切换指定 AI 客户端是否开启拾叶 L0 常驻画像热同步；
 * 开启时保留原内容并立即写入同步区块，关闭时干净剥离同步区块而不触碰原内容。
 */
export function toggleAgentRuleSync(
  root: string,
  agentId: string,
  enabled: boolean,
  opts: AgentRuleCatalogOptions = {}
): {
  entries: AgentGlobalRuleEntry[];
  detail: AgentGlobalRuleDetail;
  overview: PersonaOverview;
} {
  const entry = resolveAgentRuleEntry(root, agentId, opts);
  if (!entry.syncSupported) {
    throw new Error(`${entry.name} 不支持外部 Markdown 规则文件热同步`);
  }

  const home = path.resolve(opts.homeDir || os.homedir());
  const defaultPluginPath = path.join(
    home,
    ".gemini",
    "config",
    "plugins",
    "myvibe",
    "rules",
    "AGENTS.md"
  );
  const cfg = getPersonaConfig(root);
  const baseTargets = Array.isArray(cfg.syncRuleTargets)
    ? cfg.syncRuleTargets
    : fs.existsSync(defaultPluginPath)
      ? [defaultPluginPath]
      : [];

  const targetAbs = path.resolve(entry.filePath);
  const targetKey = normalizePathKey(targetAbs);
  const seen = new Set<string>();
  const nextTargets: string[] = [];

  for (const rawPath of baseTargets) {
    const abs = path.resolve(rawPath);
    const key = normalizePathKey(abs);
    if (seen.has(key)) continue;
    if (!enabled && key === targetKey) continue;
    seen.add(key);
    nextTargets.push(abs);
  }

  if (enabled && !seen.has(targetKey)) {
    nextTargets.push(targetAbs);
  }

  savePersonaConfig(root, { syncRuleTargets: nextTargets });

  if (enabled) {
    syncPersonaToRuleFiles(root, { targetFiles: [targetAbs] });
  } else if (fs.existsSync(targetAbs)) {
    const raw = fs.readFileSync(targetAbs, "utf8");
    const stripped = stripPersonaBlockFromMarkdown(raw);
    if (stripped !== raw.replace(/\r\n/g, "\n")) {
      writeAtomicUtf8(targetAbs, stripped);
    }
  }

  return {
    entries: listAgentGlobalRuleFiles(root, opts),
    detail: readAgentGlobalRuleFile(root, agentId, opts),
    overview: getPersonaOverview(root)
  };
}
