/**
 * 多编码 Agent 全局/项目规则文件内置规格定义、启发式自动发现与同步目标列表统一解析子模块：
 * - 收敛统一的 `getEffectiveSyncTargets` 与 `applyRuleSyncTargetToggle`，防止项目级开关清空默认插件全局同步
 * - 对齐 Windsurf 多目录安装形态（`~/.codeium/windsurf` 与 `~/.windsurf`）的规则文件路径
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PersonaConfig, ProjectRuleFileKey } from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import { getPersonaConfig, savePersonaConfig } from "./personaConfig.js";
import {
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  stripPersonaBlockFromMarkdown,
  syncPersonaToRuleFiles
} from "./personaSync.js";
import { MAX_RULE_FILE_BYTES, snapshotRuleFileBeforeChange } from "./ruleSnapshotStore.js";

export const PROJECT_RULE_SPECS: ReadonlyArray<{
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

export interface RawAgentSpec {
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
      filePath: path.join(windsurfDir, "memories", "global_rules.md"),
      editable: true,
      syncSupported: true,
      detectedForms: fs.existsSync(windsurfDir) ? ["桌面端"] : [],
      extraInstalledDirs: [codeiumWindsurfDir, dotWindsurfDir],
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
      scopeNote:
        "Cursor 全局 User Rules 存于客户端内部 state.vscdb 数据库，项目级规则位于 <项目>/.cursor/rules/*.mdc"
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

export function buildAllSpecs(opts: AgentRuleCatalogOptions = {}): RawAgentSpec[] {
  const home = path.resolve(opts.homeDir || os.homedir());
  const builtin = buildBuiltinSpecs(opts);
  const discovered = discoverUnlistedAgentRuleSpecs(home, builtin);
  return [...builtin, ...discovered];
}

export function getDefaultAntigravityPluginRulePath(homeDir?: string): string {
  const home = path.resolve(homeDir || os.homedir());
  return path.join(home, ".gemini", "config", "plugins", "myvibe", "rules", "AGENTS.md");
}

/**
 * 统一计算当前生效的规则同步目标列表：
 * 当用户尚未显式定制 `cfg.syncRuleTargets` 时，自动保留已存在的默认 Antigravity 插件全局规则文件，
 * 确保首次开启任意全局或项目级同步开关时不会静默丢弃默认插件同步。
 */
export function getEffectiveSyncTargets(cfg: PersonaConfig, homeDir?: string): string[] {
  if (Array.isArray(cfg.syncRuleTargets)) {
    return cfg.syncRuleTargets;
  }
  const defaultPluginPath = getDefaultAntigravityPluginRulePath(homeDir);
  return fs.existsSync(defaultPluginPath) ? [defaultPluginPath] : [];
}

/** 检查规则文件体积与是否已嵌入 `myvibe-persona-l0` 同步锚点区块 */
export function inspectRuleFileSyncBlock(
  filePath: string,
  editable = true
): { fileExists: boolean; sizeBytes: number; hasSyncedBlock: boolean } {
  const fileExists = fs.existsSync(filePath);
  if (!fileExists) {
    return { fileExists: false, sizeBytes: 0, hasSyncedBlock: false };
  }
  let sizeBytes = 0;
  let hasSyncedBlock = false;
  try {
    const st = fs.statSync(filePath);
    sizeBytes = st.size;
    if (editable && st.isFile() && st.size <= MAX_RULE_FILE_BYTES) {
      const raw = fs.readFileSync(filePath, "utf8");
      const beginIdx = raw.indexOf(PERSONA_SYNC_BEGIN);
      const endIdx = raw.indexOf(PERSONA_SYNC_END);
      hasSyncedBlock = beginIdx >= 0 && endIdx > beginIdx;
    }
  } catch {
    // 忽略单个文件状态读取异常
  }
  return { fileExists, sizeBytes, hasSyncedBlock };
}

/**
 * 统一执行全局或项目级单个规则文件的同步开关切换、历史快照留存与区块注入/剥离。
 */
export function applyRuleSyncTargetToggle(
  root: string,
  targetFilePath: string,
  enabled: boolean,
  opts: AgentRuleCatalogOptions = {}
): void {
  const cfg = getPersonaConfig(root);
  const baseTargets = getEffectiveSyncTargets(cfg, opts.homeDir);
  const targetAbs = path.resolve(targetFilePath);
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
      writeFileAtomicSync(targetAbs, stripped);
    }
  }
}
