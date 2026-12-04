/**
 * 多编码 Agent 客户端全局规则文件自动检测与目录管理（`AGENTS.md` / `CLAUDE.md` / `USER.md` 等）：
 * - 内置 16 家主流海内外客户端（含 DeepSeek Harness CLI/Web/桌面端 多形态探测）+ 本机隐藏目录启发式自动发现
 * - 统一收口按注册 `agentId` 的安全读取、创建编辑与按端独立启停画像同步，绝不向渲染层暴露任意路径读写能力
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AgentGlobalRuleDetail,
  AgentGlobalRuleEntry,
  AgentRuleBackupEntry,
  PersonaOverview,
  ProjectAgentRuleDetail,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey,
  RuleBackupDetail,
  RuleSyncPreviewResult
} from "../schemas/index.js";
import { getPersonaStreamsDir } from "./dialogueStream.js";
import { assertAllowedLocalProjectDir } from "./localRepoGuard.js";
import { getPersonaConfig, savePersonaConfig } from "./personaConfig.js";
import { getPersonaOverview } from "./personaFiles.js";
import { discoverLocalGitRepos } from "./personaSignals.js";
import {
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  buildPersonaSyncedRuleBlock,
  stripPersonaBlockFromMarkdown,
  syncPersonaBlockIntoMarkdown,
  syncPersonaToRuleFiles
} from "./personaSync.js";

const MAX_RULE_FILE_BYTES = 512 * 1024;
const MAX_BACKUPS_PER_RULE_FILE = 8;

const PROJECT_RULE_SPECS: ReadonlyArray<{
  fileKey: ProjectRuleFileKey;
  relPath: string;
  clientHint: string;
}> = [
  { fileKey: "AGENTS.md", relPath: "AGENTS.md", clientHint: "Antigravity · DSH · Codex · OpenCode 通用标准" },
  { fileKey: "CLAUDE.md", relPath: "CLAUDE.md", clientHint: "Claude Code 项目级记忆" },
  { fileKey: ".cursorrules", relPath: ".cursorrules", clientHint: "Cursor 项目级规则" },
  { fileKey: "CODEBUDDY.md", relPath: "CODEBUDDY.md", clientHint: "CodeBuddy / WorkBuddy 项目指令" }
];

const IGNORED_DOT_DIRS = new Set([
  ".ssh",
  ".gnupg",
  ".git",
  ".npm",
  ".pnpm",
  ".pnpm-store",
  ".yarn",
  ".bun",
  ".cargo",
  ".rustup",
  ".m2",
  ".gradle",
  ".cache",
  ".local",
  ".config",
  ".vscode",
  ".vscode-shared",
  ".docker",
  ".android",
  ".eclipse",
  ".ipython",
  ".jupyter",
  ".keras",
  ".matplotlib",
  ".modelscope",
  ".p2",
  ".postman",
  ".tooling",
  ".agents",
  ".thumbnails",
  ".Trash"
]);

const DISCOVERY_CANDIDATE_FILES = [
  "AGENTS.md",
  path.join("rules", "AGENTS.md"),
  "CLAUDE.md",
  "USER.md",
  path.join("memory", "user_profile.md"),
  "global_rules.md"
];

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
  detectedForms: string[];
  autoDiscovered?: boolean;
  extraInstalledDirs?: string[];
  extInstalled?: boolean;
}

const IDE_EXTENSION_ROOTS = (home: string): string[] => [
  path.join(home, ".vscode", "extensions"),
  path.join(home, ".cursor", "extensions"),
  path.join(home, ".trae-cn", "extensions"),
  path.join(home, ".trae", "extensions"),
  path.join(home, ".qoder-cn", "extensions"),
  path.join(home, ".qoder", "extensions"),
  path.join(home, ".windsurf", "extensions"),
  path.join(home, ".gemini", "antigravity", "extensions")
];

/** 单次汇总所有主流 IDE 扩展目录中已安装的文件夹名（小写），避免对每家 Agent 重复 readdirSync */
function collectInstalledExtensionFolderNames(home: string): string[] {
  const out: string[] = [];
  for (const rootDir of IDE_EXTENSION_ROOTS(home)) {
    if (!fs.existsSync(rootDir)) continue;
    try {
      const items = fs.readdirSync(rootDir, { withFileTypes: true });
      for (const item of items) {
        if (item.isDirectory()) out.push(item.name.toLowerCase());
      }
    } catch {
      // 忽略权限受限扩展目录
    }
  }
  return out;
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

function collectExisting(candidates: Array<{ exists: boolean; label: string }>): string[] {
  const out: string[] = [];
  for (const c of candidates) {
    if (c.exists && !out.includes(c.label)) out.push(c.label);
  }
  return out;
}

function buildBuiltinSpecs(opts: AgentRuleCatalogOptions = {}): RawAgentSpec[] {
  const home = path.resolve(opts.homeDir || os.homedir());
  const appData = path.resolve(
    opts.appDataDir || process.env.APPDATA || path.join(home, "AppData", "Roaming")
  );
  const installedExtNames = collectInstalledExtensionFolderNames(home);
  const matchExt = (prefixes: string[]): boolean => {
    const lower = prefixes.map((p) => p.toLowerCase());
    return installedExtNames.some((n) => lower.some((p) => n.startsWith(p)));
  };

  // 1. DeepSeek Harness (dsh CLI + dsh web + DSH 桌面端)
  const dshDir = path.join(home, ".dsh");
  const dshDesktopDataDir = path.join(appData, "@deepseek-ai", "dsh-desktop");
  const dshForms = collectExisting([
    { exists: fs.existsSync(dshDir), label: "CLI" },
    { exists: fs.existsSync(path.join(dshDir, "profiles", "web")), label: "Web" },
    {
      exists: fs.existsSync(path.join(dshDir, "profiles", "desktop")) || fs.existsSync(dshDesktopDataDir),
      label: "桌面端"
    }
  ]);

  // 2. Antigravity
  const agyPluginDir = path.join(home, ".gemini", "config", "plugins", "myvibe");
  const agyForms = collectExisting([
    { exists: fs.existsSync(path.join(home, ".gemini", "antigravity")), label: "IDE" },
    { exists: fs.existsSync(agyPluginDir), label: "插件" }
  ]);
  const geminiForms = collectExisting([
    { exists: fs.existsSync(path.join(home, ".gemini", "antigravity")), label: "IDE" },
    { exists: fs.existsSync(path.join(home, ".gemini", "antigravity-cli")), label: "CLI" }
  ]);

  // 3. Trae / Qoder / Cline / Windsurf / CodeArts Doer 多路径兼容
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

  const codeArtsDir = path.join(home, ".codeartsdoer");
  const codeArtsIdeDir = path.join(home, ".codearts-doer-for-coding");
  const codeArtsForms = collectExisting([
    { exists: fs.existsSync(codeArtsDir), label: "CLI" },
    { exists: fs.existsSync(codeArtsIdeDir), label: "IDE" }
  ]);

  const opencodeDir = path.join(home, ".config", "opencode");
  const rooDir = path.join(home, ".roo");
  const cursorDir = path.join(home, ".cursor");
  const cursorDb = resolveCursorGlobalDb(home, appData);

  return [
    {
      id: "antigravity-plugin",
      name: "Antigravity · 插件全局",
      clientDir: agyPluginDir,
      filePath: path.join(agyPluginDir, "rules", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: agyForms,
      scopeNote: "MyVibe 插件启用时对所有 Antigravity 会话全局生效（默认同步）"
    },
    {
      id: "deepseek-harness",
      name: "DeepSeek Harness",
      clientDir: dshDir,
      filePath: path.join(dshDir, "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: dshForms,
      extraInstalledDirs: [dshDesktopDataDir],
      scopeNote: "DSH CLI、dsh web 与 DSH 桌面端共享 ~/.dsh/AGENTS.md 全局规则"
    },
    {
      id: "gemini-global",
      name: "Gemini CLI · 全局",
      clientDir: path.join(home, ".gemini"),
      filePath: path.join(home, ".gemini", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: geminiForms,
      scopeNote: "~/.gemini/AGENTS.md 用户级全局指令（如需在 AGY 顶栏全局规则面板同步显示，可开启此项同步）"
    },
    {
      id: "claude-code",
      name: "Claude Code",
      clientDir: path.join(home, ".claude"),
      filePath: path.join(home, ".claude", "CLAUDE.md"),
      editable: true,
      syncSupported: true,
      extInstalled: matchExt(["anthropic.claude-code-"]),
      detectedForms: collectExisting([
        { exists: fs.existsSync(path.join(home, ".claude")), label: "CLI" },
        { exists: matchExt(["anthropic.claude-code-"]), label: "插件" }
      ]),
      scopeNote: "Claude Code CLI 与 IDE 插件用户级全局记忆文件"
    },
    {
      id: "codebuddy",
      name: "CodeBuddy",
      clientDir: path.join(home, ".codebuddy"),
      filePath: path.join(home, ".codebuddy", "CODEBUDDY.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(path.join(home, ".codebuddy")) ? ["CLI"] : [],
      scopeNote: "CodeBuddy 用户级全局指令文件"
    },
    {
      id: "workbuddy",
      name: "WorkBuddy",
      clientDir: path.join(home, ".workbuddy"),
      filePath: path.join(home, ".workbuddy", "USER.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(path.join(home, ".workbuddy")) ? ["桌面端"] : [],
      scopeNote: "WorkBuddy 全局用户档案文件（同目录含 MEMORY.md）"
    },
    {
      id: "trae",
      name: "Trae",
      clientDir: traeDir,
      filePath: path.join(traeDir, "memory", "user_profile.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(traeDir) ? ["桌面端"] : [],
      scopeNote: "Trae 全局用户偏好画像文件"
    },
    {
      id: "qoder",
      name: "Qoder",
      clientDir: qoderDir,
      filePath: path.join(qoderDir, "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(qoderDir) ? ["桌面端"] : [],
      scopeNote: "Qoder 用户级全局 AGENTS.md 规则文件"
    },
    {
      id: "codearts",
      name: "CodeArts Doer",
      clientDir: fs.existsSync(codeArtsDir) || !fs.existsSync(codeArtsIdeDir) ? codeArtsDir : codeArtsIdeDir,
      filePath: path.join(codeArtsDir, "rule", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: codeArtsForms,
      extraInstalledDirs: [codeArtsIdeDir],
      scopeNote: "CodeArts Doer 全局规则目录 ~/.codeartsdoer/rule/AGENTS.md"
    },
    {
      id: "cline",
      name: "Cline",
      clientDir: clineDir,
      filePath: path.join(docsClineDir, "Rules", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      extInstalled: matchExt(["saoudrizwan.claude-dev-"]),
      detectedForms:
        fs.existsSync(docsClineDir) ||
        fs.existsSync(dotClineDir) ||
        matchExt(["saoudrizwan.claude-dev-"])
          ? ["插件"]
          : [],
      extraInstalledDirs: [dotClineDir],
      scopeNote: "Cline 自动加载 ~/Documents/Cline/Rules/ 下全部 Markdown 规则"
    },
    {
      id: "copilot",
      name: "GitHub Copilot",
      clientDir: path.join(home, ".copilot"),
      filePath: path.join(home, ".copilot", "copilot-instructions.md"),
      editable: true,
      syncSupported: true,
      extInstalled: matchExt(["github.copilot-", "github.copilot-chat-"]),
      detectedForms: collectExisting([
        { exists: fs.existsSync(path.join(home, ".copilot")), label: "CLI" },
        { exists: matchExt(["github.copilot-", "github.copilot-chat-"]), label: "插件" }
      ]),
      scopeNote: "GitHub Copilot CLI 与插件用户级全局指令文件"
    },
    {
      id: "codex",
      name: "OpenAI Codex",
      clientDir: path.join(home, ".codex"),
      filePath: path.join(home, ".codex", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(path.join(home, ".codex")) ? ["CLI"] : [],
      scopeNote: "Codex CLI 用户级全局 AGENTS.md 指令文件"
    },
    {
      id: "windsurf",
      name: "Windsurf",
      clientDir: windsurfDir,
      filePath: path.join(codeiumWindsurfDir, "memories", "global_rules.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(windsurfDir) ? ["桌面端"] : [],
      scopeNote: "Windsurf Cascade 全局规则文件"
    },
    {
      id: "opencode",
      name: "OpenCode",
      clientDir: opencodeDir,
      filePath: path.join(opencodeDir, "AGENTS.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(opencodeDir) ? ["CLI"] : [],
      scopeNote: "OpenCode CLI 全局 AGENTS.md 指令文件"
    },
    {
      id: "roo-code",
      name: "Roo Code",
      clientDir: rooDir,
      filePath: path.join(rooDir, "rules", "AGENTS.md"),
      editable: true,
      syncSupported: true,
      extInstalled: matchExt(["rooveterinaryinc.roo-cline-"]),
      detectedForms:
        fs.existsSync(rooDir) || matchExt(["rooveterinaryinc.roo-cline-"]) ? ["插件"] : [],
      scopeNote: "Roo Code 全局规则目录 ~/.roo/rules/AGENTS.md"
    },
    {
      id: "cursor",
      name: "Cursor",
      clientDir: cursorDir,
      filePath: cursorDb,
      editable: false,
      syncSupported: false,
      detectedForms: fs.existsSync(cursorDir) || fs.existsSync(cursorDb) ? ["桌面端"] : [],
      scopeNote: "Cursor 全局 User Rules 存于客户端内部 state.vscdb 数据库，项目级规则位于 <项目>/.cursor/rules/*.mdc"
    }
  ];
}

/**
 * 启发式扫描用户主目录下未在内置名单中的 `.agent/` 隐藏目录，自动发现实际存在的全局规则文件。
 */
function discoverUnlistedAgentRuleSpecs(home: string, builtinSpecs: RawAgentSpec[]): RawAgentSpec[] {
  if (!fs.existsSync(home)) return [];

  const knownFileKeys = new Set(builtinSpecs.map((s) => normalizePathKey(s.filePath)));
  const knownDirKeys = new Set<string>();
  for (const s of builtinSpecs) {
    knownDirKeys.add(normalizePathKey(s.clientDir));
    if (s.extraInstalledDirs) {
      for (const extra of s.extraInstalledDirs) knownDirKeys.add(normalizePathKey(extra));
    }
  }

  const discovered: RawAgentSpec[] = [];
  let dirEntries: fs.Dirent[] = [];
  try {
    dirEntries = fs.readdirSync(home, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const dirent of dirEntries) {
    if (!dirent.isDirectory()) continue;
    const dirName = dirent.name;
    if (!dirName.startsWith(".") || IGNORED_DOT_DIRS.has(dirName)) continue;

    const fullDir = path.join(home, dirName);
    const dirKey = normalizePathKey(fullDir);
    if (knownDirKeys.has(dirKey)) continue;

    for (const relCandidate of DISCOVERY_CANDIDATE_FILES) {
      const candidatePath = path.join(fullDir, relCandidate);
      const fileKey = normalizePathKey(candidatePath);
      if (knownFileKeys.has(fileKey)) continue;

      try {
        if (!fs.existsSync(candidatePath)) continue;
        const st = fs.statSync(candidatePath);
        if (!st.isFile() || st.size > MAX_RULE_FILE_BYTES) continue;

        knownFileKeys.add(fileKey);
        const slugDir = dirName.replace(/^\.+/, "").toLowerCase() || "agent";
        const slugFile = relCandidate.replace(/[/\\]/g, "-").toLowerCase();
        const displayFile = relCandidate.replace(/\\/g, "/");
        discovered.push({
          id: `discovered:${slugDir}:${slugFile}`,
          name: `${dirName.replace(/^\.+/, "")}（自动发现）`,
          clientDir: fullDir,
          filePath: candidatePath,
          editable: true,
          syncSupported: true,
          detectedForms: ["自动发现"],
          autoDiscovered: true,
          scopeNote: `自动扫描发现的本机全局规则文件 (${dirName}/${displayFile})`
        });
        break;
      } catch {
        // 忽略权限受限文件
      }
    }
  }

  return discovered;
}

function buildAllSpecs(opts: AgentRuleCatalogOptions = {}): RawAgentSpec[] {
  const home = path.resolve(opts.homeDir || os.homedir());
  const builtin = buildBuiltinSpecs(opts);
  const discovered = discoverUnlistedAgentRuleSpecs(home, builtin);
  return [...builtin, ...discovered];
}

function writeAtomicUtf8(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * 列出所有本机检测到的（及内置可查的）AI 客户端全局规则文件路径、形态、存在状态与同步开关状态。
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

  const specs = buildAllSpecs(opts);
  const entries = specs.map((spec, order): { entry: AgentGlobalRuleEntry; order: number } => {
    const fileExists = fs.existsSync(spec.filePath);
    const hasExtraDir = Boolean(spec.extraInstalledDirs?.some((d) => fs.existsSync(d)));
    const clientInstalled =
      fs.existsSync(spec.clientDir) || fileExists || hasExtraDir || Boolean(spec.extInstalled);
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
        scopeNote: spec.scopeNote,
        detectedForms: spec.detectedForms,
        ...(spec.autoDiscovered ? { autoDiscovered: true } : {})
      }
    };
  });

  entries.sort(
    (a, b) =>
      Number(b.entry.syncEnabled) - Number(a.entry.syncEnabled) ||
      Number(b.entry.fileExists && b.entry.sizeBytes > 0) -
        Number(a.entry.fileExists && a.entry.sizeBytes > 0) ||
      Number(b.entry.fileExists) - Number(a.entry.fileExists) ||
      Number(b.entry.clientInstalled) - Number(a.entry.clientInstalled) ||
      a.order - b.order
  );

  return entries.map((x) => x.entry);
}

/**
 * 按注册或自动发现的 `agentId` 安全解析目标客户端条目，拒绝任意未登记路径。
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
 * 保存编辑后的 AI 客户端全局规则文件（不存在时自动创建父目录与文件，修改前自动留存历史快照）。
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
  snapshotRuleFileBeforeChange(root, entry.filePath, normalized, "save");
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

  if (fs.existsSync(targetAbs)) {
    snapshotRuleFileBeforeChange(root, targetAbs, null, "sync");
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

interface StoredRuleBackup {
  backupId: string;
  filePath: string;
  createdAt: string;
  sizeBytes: number;
  reason: "save" | "sync" | "restore";
  content: string;
}

function getRuleBackupBucketDir(root: string, filePath: string): string {
  const hash = crypto.createHash("sha1").update(normalizePathKey(filePath)).digest("hex").slice(0, 16);
  return path.join(getPersonaStreamsDir(root), "rule-backups", hash);
}

/** 修改已有规则文件前自动留存一份不可变快照，供一键历史回滚（保留最近 8 份） */
function snapshotRuleFileBeforeChange(
  root: string,
  filePath: string,
  incomingNormalized: string | null,
  reason: "save" | "sync" | "restore"
): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size === 0 || st.size > MAX_RULE_FILE_BYTES) return;
    const prevRaw = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
    if (!prevRaw.trim()) return;
    if (incomingNormalized !== null && prevRaw === incomingNormalized) return;

    const bucketDir = getRuleBackupBucketDir(root, filePath);
    fs.mkdirSync(bucketDir, { recursive: true });
    const now = new Date();
    const backupId = `${now.toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(2).toString("hex")}`;
    const record: StoredRuleBackup = {
      backupId,
      filePath: path.resolve(filePath),
      createdAt: now.toISOString(),
      sizeBytes: Buffer.byteLength(prevRaw, "utf8"),
      reason,
      content: prevRaw
    };
    const dest = path.join(bucketDir, `${backupId}.json`);
    const tmp = `${dest}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(record), "utf8");
    fs.renameSync(tmp, dest);

    const files = fs
      .readdirSync(bucketDir)
      .filter((n) => n.endsWith(".json"))
      .sort()
      .reverse();
    for (const stale of files.slice(MAX_BACKUPS_PER_RULE_FILE)) {
      fs.rmSync(path.join(bucketDir, stale), { force: true });
    }
  } catch {
    // 快照写入异常不阻断正常保存流程
  }
}

function resolveRuleFilePathByTarget(
  root: string,
  target: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): string {
  if (target.agentId) {
    const entry = resolveAgentRuleEntry(root, target.agentId, opts);
    if (!entry.editable) {
      throw new Error(`${entry.name} 不支持外部文本快照回滚`);
    }
    return entry.filePath;
  }
  if (target.repoPath && target.fileKey) {
    return resolveProjectRuleSpec(root, target.repoPath, target.fileKey).filePath;
  }
  throw new Error("请指定有效的规则目标（agentId 或项目规则文件）");
}

function makeBackupSnippet(content: string): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("<!--"));
  if (!firstLine) return "（空白快照）";
  return firstLine.length > 56 ? `${firstLine.slice(0, 56)}…` : firstLine;
}

/** 列出指定规则文件的历史快照（按时间倒序） */
export function listRuleFileBackups(
  root: string,
  target: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): AgentRuleBackupEntry[] {
  const filePath = resolveRuleFilePathByTarget(root, target, opts);
  const bucketDir = getRuleBackupBucketDir(root, filePath);
  if (!fs.existsSync(bucketDir)) return [];
  const entries: AgentRuleBackupEntry[] = [];
  for (const name of fs.readdirSync(bucketDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(
        fs.readFileSync(path.join(bucketDir, name), "utf8")
      ) as StoredRuleBackup;
      if (!parsed.backupId || typeof parsed.content !== "string") continue;
      entries.push({
        backupId: parsed.backupId,
        createdAt: parsed.createdAt,
        sizeBytes: parsed.sizeBytes,
        reason: parsed.reason || "save",
        previewSnippet: makeBackupSnippet(parsed.content)
      });
    } catch {
      // 忽略损坏快照文件
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 一键恢复指定历史备份快照（恢复前自动先留存当前版本快照） */
export function restoreRuleFileBackup(
  root: string,
  payload: { backupId: string; agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): { content: string; backups: AgentRuleBackupEntry[] } {
  const cleanId = String(payload.backupId || "").trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
    throw new Error("无效的快照标识");
  }
  const filePath = resolveRuleFilePathByTarget(root, payload, opts);
  const bucketDir = getRuleBackupBucketDir(root, filePath);
  const snapshotPath = path.resolve(bucketDir, `${cleanId}.json`);
  if (!snapshotPath.startsWith(path.resolve(bucketDir) + path.sep) || !fs.existsSync(snapshotPath)) {
    throw new Error(`未找到历史快照：${cleanId}`);
  }
  const record = JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as StoredRuleBackup;
  const restored = String(record.content ?? "").replace(/\r\n/g, "\n");
  snapshotRuleFileBeforeChange(root, filePath, restored, "restore");
  writeAtomicUtf8(filePath, restored);
  return {
    content: restored,
    backups: listRuleFileBackups(root, payload, opts)
  };
}

/** 只读查看单份历史快照的完整正文（不改动任何磁盘文件） */
export function readRuleFileBackup(
  root: string,
  payload: { backupId: string; agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): RuleBackupDetail {
  const cleanId = String(payload.backupId || "").trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
    throw new Error("无效的快照标识");
  }
  const filePath = resolveRuleFilePathByTarget(root, payload, opts);
  const bucketDir = getRuleBackupBucketDir(root, filePath);
  const snapshotPath = path.resolve(bucketDir, `${cleanId}.json`);
  if (!snapshotPath.startsWith(path.resolve(bucketDir) + path.sep) || !fs.existsSync(snapshotPath)) {
    throw new Error(`未找到历史快照：${cleanId}`);
  }
  const record = JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as StoredRuleBackup;
  const content = String(record.content ?? "").replace(/\r\n/g, "\n");
  return {
    backupId: record.backupId || cleanId,
    createdAt: record.createdAt,
    sizeBytes: Number.isFinite(record.sizeBytes) ? record.sizeBytes : Buffer.byteLength(content, "utf8"),
    reason: record.reason || "save",
    content
  };
}

/** 预演开关画像同步后目标规则文件的文本变化：全程只读，零磁盘写入 */
export function previewPersonaSyncForRule(
  root: string,
  payload: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey; enabled: boolean },
  opts: AgentRuleCatalogOptions = {}
): RuleSyncPreviewResult {
  let filePath: string;
  if (payload.agentId) {
    const entry = resolveAgentRuleEntry(root, payload.agentId, opts);
    if (!entry.editable || !entry.syncSupported) {
      throw new Error(`${entry.name} 不支持外部 Markdown 规则文件热同步，无法预览`);
    }
    filePath = entry.filePath;
  } else if (payload.repoPath && payload.fileKey) {
    filePath = resolveProjectRuleSpec(root, payload.repoPath, payload.fileKey).filePath;
  } else {
    throw new Error("请指定有效的规则目标（agentId 或项目规则文件）");
  }

  let currentContent = "";
  if (fs.existsSync(filePath)) {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size > MAX_RULE_FILE_BYTES) {
      throw new Error(`规则文件不可读取或超过 512 KB 上限：${path.basename(filePath)}`);
    }
    currentContent = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  }
  const nextContent = payload.enabled
    ? syncPersonaBlockIntoMarkdown(currentContent, buildPersonaSyncedRuleBlock(root).block)
    : stripPersonaBlockFromMarkdown(currentContent);
  return { currentContent, nextContent, changed: currentContent !== nextContent };
}

/** 汇总所有已发现本地 Git 仓库中实际存在的项目级规则文件（单仓异常不影响整体） */
export function listAllDiscoveredProjectRuleFiles(root: string): ProjectAgentRuleEntry[] {
  const out: ProjectAgentRuleEntry[] = [];
  for (const repo of discoverLocalGitRepos(root)) {
    try {
      for (const entry of listProjectAgentRuleFiles(root, repo.path)) {
        if (entry.fileExists === true) out.push(entry);
      }
    } catch {
      // 单个仓库不可访问时跳过
    }
  }
  return out.sort(
    (a, b) => a.repoName.localeCompare(b.repoName) || a.fileKey.localeCompare(b.fileKey)
  );
}

function resolveProjectRuleSpec(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey
): { absRepo: string; filePath: string; fileName: string; clientHint: string } {
  const absRepo = assertAllowedLocalProjectDir(root, repoPath);
  const spec = PROJECT_RULE_SPECS.find((s) => s.fileKey === fileKey);
  if (!spec) {
    throw new Error(`不支持的项目级规则文件名：${String(fileKey)}`);
  }
  const filePath = path.resolve(absRepo, spec.relPath);
  if (!filePath.startsWith(absRepo + path.sep)) {
    throw new Error(`项目规则路径越界：${filePath}`);
  }
  return { absRepo, filePath, fileName: spec.fileKey, clientHint: spec.clientHint };
}

/** 列出指定本地项目仓库下的 4 类 Agent 项目级规则文件状态 */
export function listProjectAgentRuleFiles(
  root: string,
  repoPath: string
): ProjectAgentRuleEntry[] {
  const absRepo = assertAllowedLocalProjectDir(root, repoPath);
  const repoName = path.basename(absRepo);
  const cfg = getPersonaConfig(root);
  const activeSyncSet = new Set((cfg.syncRuleTargets || []).map((p) => normalizePathKey(p)));

  return PROJECT_RULE_SPECS.map((spec) => {
    const filePath = path.resolve(absRepo, spec.relPath);
    const fileExists = fs.existsSync(filePath);
    let sizeBytes = 0;
    let hasSyncedBlock = false;
    if (fileExists) {
      try {
        const st = fs.statSync(filePath);
        sizeBytes = st.size;
        if (st.isFile() && st.size <= MAX_RULE_FILE_BYTES) {
          const raw = fs.readFileSync(filePath, "utf8");
          const bIdx = raw.indexOf(PERSONA_SYNC_BEGIN);
          const eIdx = raw.indexOf(PERSONA_SYNC_END);
          hasSyncedBlock = bIdx >= 0 && eIdx > bIdx;
        }
      } catch {
        // 忽略单文件读取异常
      }
    }
    return {
      fileKey: spec.fileKey,
      fileName: spec.fileKey,
      filePath,
      repoName,
      repoPath: absRepo,
      fileExists,
      sizeBytes,
      hasSyncedBlock,
      syncEnabled: activeSyncSet.has(normalizePathKey(filePath)),
      clientHint: spec.clientHint
    };
  });
}

export function readProjectAgentRuleFile(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey
): ProjectAgentRuleDetail {
  const list = listProjectAgentRuleFiles(root, repoPath);
  const entry = list.find((item) => item.fileKey === fileKey);
  if (!entry) {
    throw new Error(`未识别的项目规则文件：${String(fileKey)}`);
  }
  if (!entry.fileExists) {
    return { entry, content: "" };
  }
  if (entry.sizeBytes > MAX_RULE_FILE_BYTES) {
    throw new Error(`项目规则文件超过 512 KB 上限，无法直接打开：${entry.fileName}`);
  }
  return {
    entry,
    content: fs.readFileSync(entry.filePath, "utf8")
  };
}

export function saveProjectAgentRuleFile(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey,
  content: string
): ProjectAgentRuleDetail {
  const spec = resolveProjectRuleSpec(root, repoPath, fileKey);
  const normalized = String(content ?? "").replace(/\r\n/g, "\n");
  snapshotRuleFileBeforeChange(root, spec.filePath, normalized, "save");
  writeAtomicUtf8(spec.filePath, normalized);
  return readProjectAgentRuleFile(root, spec.absRepo, fileKey);
}

export function toggleProjectRuleSync(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey,
  enabled: boolean
): {
  entries: ProjectAgentRuleEntry[];
  detail: ProjectAgentRuleDetail;
  overview: PersonaOverview;
} {
  const spec = resolveProjectRuleSpec(root, repoPath, fileKey);
  const targetAbs = path.resolve(spec.filePath);
  const targetKey = normalizePathKey(targetAbs);
  const cfg = getPersonaConfig(root);
  const baseTargets = Array.isArray(cfg.syncRuleTargets) ? cfg.syncRuleTargets : [];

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

  if (fs.existsSync(targetAbs)) {
    snapshotRuleFileBeforeChange(root, targetAbs, null, "sync");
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
    entries: listProjectAgentRuleFiles(root, spec.absRepo),
    detail: readProjectAgentRuleFile(root, spec.absRepo, fileKey),
    overview: getPersonaOverview(root)
  };
}
