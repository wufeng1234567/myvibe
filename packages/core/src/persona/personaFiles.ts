/**
 * 开发者画像白盒 Markdown 真相源（`persona/PROFILE.md`、`persona/OBSERVATIONS.md`）
 * 与本地待反刍收件箱队列（`persona-inbox.jsonl`）管理模块。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { detectWorkspaceStack } from "../bricks/recall.js";
import { ensureDataRepoGitignore, tryAutoCommit } from "../bricks/repoCommon.js";
import type {
  CompiledPersonaContext,
  PersonaCandidateItem,
  PersonaDimension,
  PersonaDomainTag,
  PersonaObservationItem,
  PersonaOverview,
  PersonaProfileItem,
  PersonaReflectionTrace,
  UpsertPersonaRulePayload
} from "../schemas/index.js";
import {
  clearAllPendingDialogueTurns,
  countAllPendingDialogueTurns,
  getPersonaStreamsDir,
  listAllPendingDialogueTurns
} from "./dialogueStream.js";
import {
  getPersonaConfig,
  getPersonaRuntimeState,
  notifyPersonaProfileWritten,
  runPersonaInspectTargetsHook,
  savePersonaRuntimeState,
  withPersonaLock
} from "./personaConfig.js";

export const MAX_CORE_PROFILE_BULLETS = 12;
export const MAX_TOTAL_PROFILE_ENTRIES = 48;
export const MAX_INJECTED_PROMPT_TOKENS = 350;

export const PERSONA_DIMENSIONS: ReadonlyArray<{
  key: PersonaDimension;
  heading: string;
  label: string;
}> = [
  { key: "communication", heading: "## 沟通与输出风格", label: "沟通与输出风格" },
  { key: "stack", heading: "## 技术与工具栈", label: "技术与工具栈" },
  { key: "workflow", heading: "## 工作流与工程习惯", label: "工作流与工程习惯" },
  { key: "anti_patterns", heading: "## 高频雷区与禁忌", label: "高频雷区与禁忌" }
];

const DEFAULT_PROFILE_MD = [
  "# 开发者核心画像（PROFILE）",
  "",
  "> 由拾叶 · 双核反刍引擎维护的白盒档案；你可直接编辑任意一条或删除误判，保存后立即生效。",
  "",
  "## 沟通与输出风格",
  "",
  "## 技术与工具栈",
  "",
  "## 工作流与工程习惯",
  "",
  "## 高频雷区与禁忌",
  ""
].join("\n");

const DEFAULT_OBSERVATIONS_MD = [
  "# 开发者习惯观察候选池（OBSERVATIONS）",
  "",
  "> 单次信号先在此观察验证，跨会话复现（hits ≥ 2）或手动确认后晋升至核心画像；不注入全局 Prompt。",
  ""
].join("\n");

const INBOX_FILENAME = "persona-inbox.jsonl";
const LAST_TRACE_FILENAME = "persona-last-trace.json";

export function getPersonaDir(root: string): string {
  return path.join(path.resolve(root), "persona");
}

export function getPersonaProfilePath(root: string): string {
  return path.join(getPersonaDir(root), "PROFILE.md");
}

export function getPersonaObservationsPath(root: string): string {
  return path.join(getPersonaDir(root), "OBSERVATIONS.md");
}

export function getPersonaInboxPath(root: string): string {
  return path.join(path.resolve(root), INBOX_FILENAME);
}

export function getPersonaLastTracePath(root: string): string {
  return path.join(path.resolve(root), LAST_TRACE_FILENAME);
}

export function readPersonaLastTrace(root: string): PersonaReflectionTrace | null {
  const fp = getPersonaLastTracePath(root);
  if (!fs.existsSync(fp)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as PersonaReflectionTrace;
    return parsed && typeof parsed === "object" && parsed.startedAt ? parsed : null;
  } catch {
    return null;
  }
}

export function writePersonaLastTrace(root: string, trace: PersonaReflectionTrace): void {
  ensureDataRepoGitignore(root);
  const fp = getPersonaLastTracePath(root);
  const tmpPath = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(trace, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, fp);
}

export function ensurePersonaInitialized(root: string): void {
  ensureDataRepoGitignore(root);
  const dir = getPersonaDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(getPersonaStreamsDir(root), { recursive: true });
  const profilePath = getPersonaProfilePath(root);
  const obsPath = getPersonaObservationsPath(root);
  if (!fs.existsSync(profilePath)) {
    fs.writeFileSync(profilePath, DEFAULT_PROFILE_MD, "utf8");
  }
  if (!fs.existsSync(obsPath)) {
    fs.writeFileSync(obsPath, DEFAULT_OBSERVATIONS_MD, "utf8");
  }
}

export function readPersonaInbox(root: string): PersonaObservationItem[] {
  const inboxPath = getPersonaInboxPath(root);
  if (!fs.existsSync(inboxPath)) return [];
  const raw = fs.readFileSync(inboxPath, "utf8");
  const out: PersonaObservationItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as PersonaObservationItem;
      if (parsed && parsed.id && parsed.dimension) {
        out.push(parsed);
      }
    } catch {
      // 跳过损坏行
    }
  }
  return out;
}

function writePersonaInboxUnlocked(root: string, items: PersonaObservationItem[]): void {
  ensureDataRepoGitignore(root);
  const inboxPath = getPersonaInboxPath(root);
  if (items.length === 0) {
    if (fs.existsSync(inboxPath)) fs.writeFileSync(inboxPath, "", "utf8");
  } else {
    const content = `${items.map((x) => JSON.stringify(x)).join("\n")}\n`;
    fs.writeFileSync(inboxPath, content, "utf8");
  }
  savePersonaRuntimeState(root, {
    pendingCount: items.length + countAllPendingDialogueTurns(root)
  });
}

export function appendPersonaInbox(root: string, item: PersonaObservationItem): PersonaObservationItem[] {
  return withPersonaLock(root, () => {
    const existing = readPersonaInbox(root);
    const next = [...existing, item];
    writePersonaInboxUnlocked(root, next);
    return next;
  });
}

export function removePersonaInboxItems(root: string, idsToRemove: Set<string>): number {
  return withPersonaLock(root, () => {
    const existing = readPersonaInbox(root);
    const remaining = existing.filter((item) => !idsToRemove.has(item.id));
    writePersonaInboxUnlocked(root, remaining);
    return remaining.length + countAllPendingDialogueTurns(root);
  });
}

export function deletePersonaInboxItem(root: string, itemId: string): number {
  return removePersonaInboxItems(root, new Set([itemId]));
}

export function clearPersonaInbox(root: string): void {
  clearAllPendingDialogueTurns(root);
  withPersonaLock(root, () => {
    writePersonaInboxUnlocked(root, []);
  });
}

export type ProfileEntry = PersonaProfileItem;

export function makeProfileRuleId(dimension: PersonaDimension, rule: string): string {
  return `rule-${crypto.createHash("sha1").update(`${dimension}:${rule}`).digest("hex").slice(0, 8)}`;
}

export function computeProfileImportance(entry: PersonaProfileItem): number {
  return (
    (entry.pinned ? 1000 : 0) +
    (entry.scope === "global" ? 25 : 0) +
    (entry.dimension === "anti_patterns" ? 15 : 0) +
    Math.min(Math.max(1, Number(entry.hits || 1)), 20) * 10
  );
}

/** 根据任务描述识别动态画像域标签（零模型开销） */
export function detectIntentDomains(intent?: string): PersonaDomainTag[] {
  const s = String(intent || "").toLowerCase();
  if (!s.trim()) return [];
  const domains: PersonaDomainTag[] = [];
  if (/界面|页面|按钮|样式|弹窗|侧边栏|折叠|滚动条|图标|布局|灯箱|预览|截图|悬停|tooltip|css|vue|ui|ux|component|modal/i.test(s)) {
    domains.push("ui");
  }
  if (/提交|推送|分支|合并|git|commit|push|merge|rebase|cherry-pick|changelog|\bpr\b/i.test(s)) {
    domains.push("git");
  }
  if (/测试|单测|走查|验收|夹具|脱敏|模拟密钥|实测|压测|跑分|对比测试|fixture|mock|assert|test|qa|e2e|benchmark/i.test(s)) {
    domains.push("test");
  }
  if (/文档|简历|笔记|导出|word|excel|docx|pdf|xlsx|markdown|ppt/i.test(s)) {
    domains.push("docs");
  }
  if (/架构|解耦|模块|网关|数据库|迁移|协议|模型|大模型|多模态|提炼|选型|成本|计费|蜂群|schema|ipc|mcp|sqlite|security|llm|flash|glm|deepseek|openai|magpie|agent|swarm/i.test(s)) {
    domains.push("arch");
  }
  if (/函数|类型|注释|重构|接口|脚本|代码|typescript|python|java|rust|golang|refactor/i.test(s)) {
    domains.push("code");
  }
  return domains;
}

/** 从提问意图识别技术栈关键字，避免通用环境或新项目初始化时漏掉 stack:* 规则 */
export function detectIntentStacks(intent?: string): string[] {
  const s = String(intent || "").toLowerCase();
  if (!s.trim()) return [];
  const hits: Array<[RegExp, string]> = [
    [/uni-?app|小程序|switchtab|tabbar/i, "uniapp"],
    [/\bvue\b|vue3|nuxt|element-plus/i, "vue"],
    [/\breact\b|nextjs|next\.js/i, "react"],
    [/electron/i, "electron"],
    [/typescript|\bts\b/i, "typescript"],
    [/\bpython\b|fastapi|sqlalchemy|flask/i, "python"],
    [/\bjava\b|springboot|spring boot/i, "java"],
    [/flutter|dart/i, "flutter"],
    [/\bpnpm\b/i, "pnpm"],
    [/sqlite|fts5/i, "sqlite"],
    [/tailwind/i, "tailwind"]
  ];
  const out: string[] = [];
  for (const [re, name] of hits) {
    if (re.test(s)) out.push(name);
  }
  return out;
}

/** 粗略估算中英混排 Prompt 的 Token 消耗（中文约 1.5 字/tok，英文约 4 字符/tok） */
export function estimatePersonaTokens(text: string): number {
  const s = String(text || "").trim();
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of s) {
    if (/[\u4e00-\u9fff]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return Math.max(1, Math.ceil(cjk * 0.72 + other * 0.28));
}

function matchSectionDimension(line: string): PersonaDimension | null {
  const trimmed = line.trim();
  for (const dim of PERSONA_DIMENSIONS) {
    if (trimmed === dim.heading || trimmed.includes(dim.label)) {
      return dim.key;
    }
  }
  return null;
}

const PROFILE_RULE_META_RE = /^<!--\s*persona-rule:(\{.*\})\s*-->$/;

/** 解析 `PROFILE.md` 中的结构化规则条（兼容纯手写 `-` 行与 `<!-- persona-rule:... -->` 增强元数据） */
export function parseProfileEntries(markdown: string): PersonaProfileItem[] {
  const entries: PersonaProfileItem[] = [];
  let activeDim: PersonaDimension | null = null;
  let pendingMeta: Partial<PersonaProfileItem> | null = null;

  for (const rawLine of String(markdown || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("## ")) {
      activeDim = matchSectionDimension(trimmed);
      pendingMeta = null;
      continue;
    }
    const metaMatch = trimmed.match(PROFILE_RULE_META_RE);
    if (metaMatch) {
      try {
        pendingMeta = JSON.parse(metaMatch[1]) as Partial<PersonaProfileItem>;
      } catch {
        pendingMeta = null;
      }
      continue;
    }
    if (!activeDim || !trimmed.startsWith("- ")) continue;
    let body = trimmed.slice(2).trim();
    if (!body) continue;

    let scope = String(pendingMeta?.scope || "global");
    const scopeMatch = body.match(/^`\[([^\]]+)\]`\s*(.+)$/) || body.match(/^\[([^\]]+)\]\s*(.+)$/);
    if (scopeMatch) {
      scope = scopeMatch[1].trim() || scope;
      body = scopeMatch[2].trim();
    }

    let when = typeof pendingMeta?.when === "string" ? pendingMeta.when : undefined;
    if (body.startsWith("【")) {
      const endBracket = body.indexOf("】");
      if (endBracket > 1) {
        if (!when) when = body.slice(1, endBracket).trim() || undefined;
        body = body.slice(endBracket + 1).trim();
      }
    }

    let dont = typeof pendingMeta?.dont === "string" ? pendingMeta.dont : undefined;
    const dontMatch = body.match(/^(.*?)（禁[:：]\s*([^）]+)）$/);
    if (dontMatch) {
      body = dontMatch[1].trim();
      if (!dont) dont = dontMatch[2].trim() || undefined;
    }

    if (body) {
      entries.push({
        id: pendingMeta?.id || makeProfileRuleId(activeDim, body),
        dimension: pendingMeta?.dimension || activeDim,
        scope,
        rule: body,
        ...(when ? { when } : {}),
        ...(dont ? { dont } : {}),
        hits: Math.max(1, Number(pendingMeta?.hits || 1)),
        ...(pendingMeta?.pinned ? { pinned: true } : {}),
        ...(typeof pendingMeta?.updatedAt === "string" && pendingMeta.updatedAt
          ? { updatedAt: pendingMeta.updatedAt }
          : {}),
        ...(typeof pendingMeta?.noteRef === "string" && pendingMeta.noteRef
          ? { noteRef: pendingMeta.noteRef }
          : {})
      });
    }
    pendingMeta = null;
  }
  return entries;
}

export function serializeProfileEntries(entries: PersonaProfileItem[]): string {
  const lines: string[] = [
    "# 开发者核心画像（PROFILE）",
    "",
    "> 由拾叶 · 双核引擎维护的白盒档案；你可直接编辑、置顶或删除任意条目，保存后立即生效。",
    ""
  ];
  for (const dim of PERSONA_DIMENSIONS) {
    lines.push(dim.heading);
    const items = entries.filter((e) => e.dimension === dim.key);
    for (const item of items) {
      const cleanRule = item.rule.trim();
      const metaJson = JSON.stringify({
        id: item.id || makeProfileRuleId(item.dimension, cleanRule),
        hits: Math.max(1, Number(item.hits || 1)),
        ...(item.pinned ? { pinned: true } : {}),
        ...(item.when ? { when: item.when } : {}),
        ...(item.dont ? { dont: item.dont } : {}),
        ...(item.noteRef ? { noteRef: item.noteRef } : {}),
        ...(item.updatedAt ? { updatedAt: item.updatedAt } : {})
      });
      lines.push(`<!-- persona-rule:${metaJson} -->`);
      const prefix = item.scope && item.scope !== "global" ? `\`[${item.scope}]\` ` : "";
      const whenPrefix = item.when ? `【${item.when}】` : "";
      const dontSuffix = item.dont ? `（禁：${item.dont}）` : "";
      lines.push(`- ${prefix}${whenPrefix}${cleanRule}${dontSuffix}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

const OBS_META_RE = /^<!--\s*persona:(\{.*\})\s*-->$/;

/** 解析 `OBSERVATIONS.md` 中的观察候选条目（兼容人手增删 `-` 行） */
export function parseObservationsMarkdown(markdown: string): PersonaCandidateItem[] {
  const candidates: PersonaCandidateItem[] = [];
  let activeDim: PersonaDimension = "workflow";
  let pendingMeta: Partial<PersonaCandidateItem> | null = null;

  for (const rawLine of String(markdown || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("## ")) {
      const matched = matchSectionDimension(trimmed);
      if (matched) activeDim = matched;
      pendingMeta = null;
      continue;
    }
    const metaMatch = trimmed.match(OBS_META_RE);
    if (metaMatch) {
      try {
        pendingMeta = JSON.parse(metaMatch[1]) as Partial<PersonaCandidateItem>;
      } catch {
        pendingMeta = null;
      }
      continue;
    }
    if (!trimmed.startsWith("- ")) continue;
    const content = trimmed.slice(2).trim();
    if (!content) continue;

    let scope = String(pendingMeta?.scope || "global");
    let hits = Math.max(1, Number(pendingMeta?.hits || 1));
    let rule = content;

    const tagMatch = rule.match(/^`\[([^\]]+)\]`\s*(.+)$/);
    if (tagMatch) {
      scope = tagMatch[1].trim() || scope;
      rule = tagMatch[2].trim();
    }
    const hitsMatch = rule.match(/^(.*?)\s*（(?:命中|hits)[:：]\s*(\d+)[^）]*）$/i);
    if (hitsMatch) {
      rule = hitsMatch[1].trim();
      hits = Math.max(hits, Number(hitsMatch[2] || 1));
    }

    const id =
      pendingMeta?.id ||
      `obs-${crypto.createHash("sha1").update(`${activeDim}:${rule}`).digest("hex").slice(0, 8)}`;

    candidates.push({
      id,
      dimension: pendingMeta?.dimension || activeDim,
      scope,
      rule,
      hits,
      sessions: Array.isArray(pendingMeta?.sessions) ? pendingMeta.sessions : [],
      lastSeenAt: String(pendingMeta?.lastSeenAt || new Date().toISOString()),
      evidence: String(pendingMeta?.evidence || "")
    });
    pendingMeta = null;
  }

  return candidates;
}

export function serializeObservationsMarkdown(candidates: PersonaCandidateItem[]): string {
  const lines: string[] = [
    "# 开发者习惯观察候选池（OBSERVATIONS）",
    "",
    "> 单次信号先在此观察验证，跨会话复现（hits ≥ 2）或手动确认后晋升至核心画像；不注入全局 Prompt。",
    ""
  ];
  for (const dim of PERSONA_DIMENSIONS) {
    const items = candidates.filter((c) => c.dimension === dim.key);
    if (items.length === 0) continue;
    lines.push(dim.heading);
    for (const item of items) {
      const metaJson = JSON.stringify({
        id: item.id,
        dimension: item.dimension,
        scope: item.scope,
        hits: item.hits,
        sessions: item.sessions.slice(-6),
        lastSeenAt: item.lastSeenAt,
        evidence: item.evidence
      });
      lines.push(`<!-- persona:${metaJson} -->`);
      lines.push(`- \`[${item.scope}]\` ${item.rule} （命中: ${item.hits}）`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function writeProfileEntries(root: string, entries: ProfileEntry[]): string {
  ensurePersonaInitialized(root);
  const md = serializeProfileEntries(entries);
  fs.writeFileSync(getPersonaProfilePath(root), md, "utf8");
  notifyPersonaProfileWritten(root);
  return md;
}

export function writeObservationCandidates(root: string, candidates: PersonaCandidateItem[]): string {
  ensurePersonaInitialized(root);
  const md = serializeObservationsMarkdown(candidates);
  fs.writeFileSync(getPersonaObservationsPath(root), md, "utf8");
  return md;
}

function formatRuleDirective(item: PersonaProfileItem, includeScope = true): string {
  const scopePrefix = includeScope && item.scope && item.scope !== "global" ? `[${item.scope}] ` : "";
  const whenPart = item.when ? `【${item.when}】` : "";
  const dontPart = item.dont ? `（禁：${item.dont}）` : "";
  return `${scopePrefix}${whenPart}${item.rule}${dontPart}`;
}

function itemMatchesContext(
  item: PersonaProfileItem,
  stackSet: Set<string>,
  domainSet: Set<PersonaDomainTag>,
  intentLower: string
): boolean {
  const sc = (item.scope || "global").toLowerCase();
  if (sc.startsWith("stack:")) {
    const val = sc.slice(6).trim();
    if (stackSet.has(val)) return true;
  }
  if (sc.startsWith("domain:")) {
    const val = sc.slice(7).trim() as PersonaDomainTag;
    if (domainSet.has(val)) return true;
  }
  if (sc === "global" && (domainSet.size > 0 || intentLower.length >= 2)) {
    const combined = `${item.when || ""} ${item.rule} ${item.dont || ""}`.toLowerCase();
    for (const dom of domainSet) {
      const domKeywords: Record<PersonaDomainTag, RegExp> = {
        ui: /界面|按钮|悬停|微提示|弹窗|展开|吸顶|滚动条|灯箱|截图|目录|表单/,
        git: /git|commit|push|提交|推送|分支/,
        test: /测试|单测|实测|压测|密钥|mock|sk-|验证|浏览器|benchmark/,
        docs: /文档|简历|笔记|docx|pdf|xlsx|链接/,
        arch: /架构|网关|模型|大模型|flash|glm|成本|多模态|提炼|解耦|协议|配置|持久化|代理|proxy/,
        code: /注释|类型|代码|重构|模块/
      };
      if (domKeywords[dom].test(combined)) return true;
    }
  }
  return false;
}

/**
 * 按置顶、维度与命中重要度筛选并递增装桶 L0 常驻底线层，返回格式化分组行与入选规则 ID 集合。
 */
export function selectL0CharterBuckets(
  allEntries: PersonaProfileItem[],
  maxTokens = 360
): {
  headerLine: string;
  bucketLines: string[];
  l0Candidates: PersonaProfileItem[];
  keptIds: Set<string>;
  estimatedTokens: number;
} {
  const sortedAll = [...allEntries].sort(
    (a, b) => computeProfileImportance(b) - computeProfileImportance(a)
  );
  const l0Candidates = sortedAll
    .filter((e) => e.pinned || !e.scope || e.scope === "global")
    .slice(0, MAX_CORE_PROFILE_BULLETS);

  const headerLine = "[Developer Persona — Core Charter]";
  const bucketLines: string[] = [];
  const keptIds = new Set<string>();
  let usedTokens = estimatePersonaTokens(headerLine);

  const addBucket = (label: string, bucket: PersonaProfileItem[]) => {
    if (bucket.length === 0) return;
    const picked: string[] = [];
    const pickedItems: PersonaProfileItem[] = [];
    for (const item of bucket) {
      const directive = formatRuleDirective(item, true);
      const candidate = [...picked, directive];
      const candidateLine = `- ${label}: ${candidate.join(" | ")}`;
      const candidateTok = estimatePersonaTokens(candidateLine);
      if (usedTokens + candidateTok > maxTokens && (bucketLines.length > 0 || picked.length > 0)) {
        break;
      }
      picked.push(directive);
      pickedItems.push(item);
    }
    if (picked.length === 0) return;
    const finalLine = `- ${label}: ${picked.join(" | ")}`;
    bucketLines.push(finalLine);
    usedTokens += estimatePersonaTokens(finalLine);
    for (const item of pickedItems) {
      keptIds.add(item.id);
    }
  };

  addBucket(
    "NEVER (Hard Red Lines)",
    l0Candidates.filter((e) => e.dimension === "anti_patterns")
  );
  addBucket(
    "Communication & UX",
    l0Candidates.filter((e) => e.dimension === "communication")
  );
  addBucket(
    "Workflow & Stack",
    l0Candidates.filter((e) => e.dimension === "workflow" || e.dimension === "stack")
  );

  return {
    headerLine,
    bucketLines,
    l0Candidates,
    keptIds,
    estimatedTokens: usedTokens
  };
}

/**
 * 分层编译开发者画像上下文（Persona 2.0）：
 * - `l0`：全局常驻底线（按置顶 > 维度 > 命中重要度筛选 ≤ 12 条），反例红线置顶提升遵从率
 * - `contextual`：L0 核心 + 按 `cwd` 技术栈与 `intent` 任务域精准动态路由的 L1 规则 + L2 笔记指针
 * - `full`：全量视图（供界面诊断预览）
 */
export function compilePersonaPrompt(
  root: string,
  opts: {
    intent?: string;
    cwd?: string;
    mode?: "l0" | "contextual" | "full";
    maxTokens?: number;
  } = {}
): CompiledPersonaContext {
  const mode = opts.mode || "l0";
  const maxTokens = opts.maxTokens ?? (mode === "full" ? 1200 : mode === "contextual" ? 280 : 360);
  const empty: CompiledPersonaContext = {
    mode,
    promptBlock: "",
    estimatedTokens: 0,
    l0Count: 0,
    l1Count: 0,
    totalProfileCount: 0,
    matchedStacks: [],
    matchedDomains: [],
    linkedNotes: []
  };

  const cfg = getPersonaConfig(root);
  if (!cfg.enabled || cfg.mode === "off") return empty;

  const profilePath = getPersonaProfilePath(root);
  if (!fs.existsSync(profilePath)) return empty;

  const allEntries = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
  if (allEntries.length === 0) return empty;

  const matchedStacks = [...new Set([...detectWorkspaceStack(opts.cwd), ...detectIntentStacks(opts.intent)])];
  const stackSet = new Set(matchedStacks.map((s) => s.toLowerCase()));
  const matchedDomains = detectIntentDomains(opts.intent);
  const domainSet = new Set(matchedDomains);
  const intentLower = String(opts.intent || "").toLowerCase();

  const sortedAll = [...allEntries].sort(
    (a, b) => computeProfileImportance(b) - computeProfileImportance(a)
  );
  const l0Selection = selectL0CharterBuckets(allEntries, maxTokens);
  const l0Candidates = l0Selection.l0Candidates;

  if (mode === "l0") {
    const lines: string[] = [l0Selection.headerLine, ...l0Selection.bucketLines];
    const keptCount = l0Selection.keptIds.size;

    const hiddenFacetCount = Math.max(0, allEntries.length - keptCount);
    if (hiddenFacetCount > 0) {
      const hint = `- (Extended Facets: +${hiddenFacetCount} stack/domain rules auto-routed via recall_context(intent, cwd) or get_developer_persona)`;
      lines.push(hint);
    }

    const promptBlock = lines.length > 1 ? lines.join("\n") : "";
    const linkedNotes = [...new Set(l0Candidates.map((e) => e.noteRef).filter((x): x is string => Boolean(x)))];
    return {
      mode,
      promptBlock,
      estimatedTokens: estimatePersonaTokens(promptBlock),
      l0Count: keptCount,
      l1Count: 0,
      totalProfileCount: allEntries.length,
      matchedStacks,
      matchedDomains,
      linkedNotes
    };
  }

  // contextual 或 full 模式：按任务域与工作区技术栈精准过滤并优先排前专项规则（stack:* > domain:* > global）
  const contextualRank = (e: PersonaProfileItem) => {
    const sc = (e.scope || "global").toLowerCase();
    let boost = 0;
    if (sc.startsWith("stack:") && stackSet.has(sc.slice(6).trim())) boost = 5000;
    else if (sc.startsWith("domain:") && domainSet.has(sc.slice(7).trim() as PersonaDomainTag)) boost = 3000;
    return boost + Math.min(Math.max(1, Number(e.hits || 1)), 20) * 10 + (e.dimension === "anti_patterns" ? 15 : 0);
  };

  const l1Matched =
    mode === "full"
      ? sortedAll
      : sortedAll
          .filter((e) => itemMatchesContext(e, stackSet, domainSet, intentLower))
          .sort((a, b) => contextualRank(b) - contextualRank(a));

  const lines: string[] = [
    mode === "full"
      ? "[Developer Persona — Full Compiled Context]"
      : "[Matched Persona Directives (stack/task routed)]"
  ];
  let usedTokens = estimatePersonaTokens(lines[0]);
  let l1Count = 0;
  const linkedNoteSet = new Set<string>();

  const targetList = l1Matched.length > 0 ? l1Matched : l0Candidates;
  for (const item of targetList) {
    const bullet = `- ${formatRuleDirective(item, true)}`;
    const tok = estimatePersonaTokens(bullet);
    if (usedTokens + tok > maxTokens && lines.length > 1) break;
    lines.push(bullet);
    usedTokens += tok;
    l1Count += 1;
    if (item.noteRef) linkedNoteSet.add(item.noteRef);
  }

  const linkedNotes = [...linkedNoteSet];
  if (linkedNotes.length > 0) {
    const noteLine = `- Linked Notes (call get_note if detailed spec needed): ${linkedNotes.join(", ")}`;
    if (usedTokens + estimatePersonaTokens(noteLine) <= maxTokens + 40) {
      lines.push(noteLine);
    }
  }

  const promptBlock = lines.length > 1 ? lines.join("\n") : "";
  return {
    mode,
    promptBlock,
    estimatedTokens: estimatePersonaTokens(promptBlock),
    l0Count: l0Candidates.length,
    l1Count,
    totalProfileCount: allEntries.length,
    matchedStacks,
    matchedDomains,
    linkedNotes
  };
}

/**
 * 编译紧凑型常驻开发者画像块（L0 底线层，严格控在 ~320 tokens 内），供 MCP Server instructions 注入。
 */
export function buildCompactPersonaPromptBlock(root: string): string {
  return compilePersonaPrompt(root, { mode: "l0" }).promptBlock;
}

export function getPersonaOverview(root: string): PersonaOverview {
  ensurePersonaInitialized(root);
  const profilePath = getPersonaProfilePath(root);
  const observationsPath = getPersonaObservationsPath(root);
  const profileMarkdown = fs.readFileSync(profilePath, "utf8");
  const observationsMarkdown = fs.readFileSync(observationsPath, "utf8");
  const candidates = parseObservationsMarkdown(observationsMarkdown);
  const inboxItems = readPersonaInbox(root);
  const dialogueTurns = listAllPendingDialogueTurns(root);
  const totalPendingCount = inboxItems.length + dialogueTurns.length;
  const runtime = {
    ...getPersonaRuntimeState(root),
    pendingCount: totalPendingCount
  };
  const coreEntries = parseProfileEntries(profileMarkdown);
  const l0Selection = selectL0CharterBuckets(coreEntries, 360);
  const l0Compiled = compilePersonaPrompt(root, { mode: "l0" });
  let syncedRuleFiles = runPersonaInspectTargetsHook(root);
  if (syncedRuleFiles.some((t) => t.changed)) {
    notifyPersonaProfileWritten(root);
    syncedRuleFiles = runPersonaInspectTargetsHook(root);
  }

  return {
    config: getPersonaConfig(root),
    runtime,
    profileMarkdown,
    observationsMarkdown,
    candidates,
    inboxItems,
    dialogueTurns,
    totalPendingCount,
    coreBulletCount: coreEntries.length,
    maxProfileCapacity: MAX_TOTAL_PROFILE_ENTRIES,
    profileItems: coreEntries.map((item) => ({
      ...item,
      inL0: l0Selection.keptIds.has(item.id)
    })),
    estimatedTokens: l0Compiled.estimatedTokens,
    profilePath,
    observationsPath,
    lastTrace: readPersonaLastTrace(root),
    syncedRuleFiles
  };
}

export function deletePersonaProfileRule(root: string, itemId: string): PersonaOverview {
  return withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const entries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    const next = entries.filter((e) => e.id !== itemId);
    if (next.length !== entries.length) {
      writeProfileEntries(root, next);
      tryAutoCommit(root, `persona(delete): 移除单条核心画像规则`);
    }
    return getPersonaOverview(root);
  });
}

export function togglePersonaRulePin(root: string, itemId: string): PersonaOverview {
  return withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const entries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    let changed = false;
    const next = entries.map((e) => {
      if (e.id === itemId) {
        changed = true;
        return { ...e, pinned: !e.pinned };
      }
      return e;
    });
    if (changed) {
      writeProfileEntries(root, next);
      tryAutoCommit(root, `persona(pin): 切换画像规则置顶状态`);
    }
    return getPersonaOverview(root);
  });
}

export function savePersonaMarkdown(
  root: string,
  target: "profile" | "observations",
  markdown: string
): PersonaOverview {
  ensurePersonaInitialized(root);
  const filePath =
    target === "profile" ? getPersonaProfilePath(root) : getPersonaObservationsPath(root);
  const normalized = markdown.endsWith("\n") ? markdown : `${markdown}\n`;
  fs.writeFileSync(filePath, normalized, "utf8");
  if (target === "profile") {
    notifyPersonaProfileWritten(root);
  }
  tryAutoCommit(
    root,
    target === "profile"
      ? "persona(profile): 手动编辑核心开发者画像"
      : "persona(observations): 手动调整开发者观察候选池"
  );
  return getPersonaOverview(root);
}

export function promoteCandidateToProfile(root: string, candidateId: string): PersonaOverview {
  ensurePersonaInitialized(root);
  const profileEntries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
  const candidates = parseObservationsMarkdown(
    fs.readFileSync(getPersonaObservationsPath(root), "utf8")
  );
  const target = candidates.find((c) => c.id === candidateId);
  if (!target) {
    throw new Error(`未找到观察候选条目：${candidateId}`);
  }

  const dup = profileEntries.some(
    (p) => p.dimension === target.dimension && p.rule.toLowerCase() === target.rule.toLowerCase()
  );
  if (!dup) {
    profileEntries.push({
      id: makeProfileRuleId(target.dimension, target.rule),
      dimension: target.dimension,
      scope: target.scope,
      rule: target.rule,
      hits: Math.max(1, target.hits || 1),
      updatedAt: new Date().toISOString()
    });
  }
  const remainingCandidates = candidates.filter((c) => c.id !== candidateId);
  writeProfileEntries(root, profileEntries);
  writeObservationCandidates(root, remainingCandidates);
  tryAutoCommit(root, `persona(promote): 确认固化开发习惯「${target.rule.slice(0, 24)}」`);
  return getPersonaOverview(root);
}

export function deletePersonaCandidate(root: string, candidateId: string): PersonaOverview {
  ensurePersonaInitialized(root);
  const candidates = parseObservationsMarkdown(
    fs.readFileSync(getPersonaObservationsPath(root), "utf8")
  );
  const remaining = candidates.filter((c) => c.id !== candidateId);
  writeObservationCandidates(root, remaining);
  tryAutoCommit(root, `persona(clean): 移除误判习惯候选条目`);
  return getPersonaOverview(root);
}

const VALID_UPSERT_DIMS = new Set<PersonaDimension>([
  "communication",
  "stack",
  "workflow",
  "anti_patterns"
]);

/** 新增或就地更新单条结构化画像规则，写回 `PROFILE.md` 并立即同步至已启用的 Agent 规则文件 */
export function upsertPersonaProfileRule(
  root: string,
  payload: UpsertPersonaRulePayload
): PersonaOverview {
  const cleanRule = String(payload?.rule || "").replace(/\s+/g, " ").trim();
  if (!cleanRule) {
    throw new Error("习惯规则正文不能为空");
  }
  if (cleanRule.length > 240) {
    throw new Error("习惯规则正文请控制在 240 字以内");
  }

  const dimension: PersonaDimension = VALID_UPSERT_DIMS.has(payload.dimension)
    ? payload.dimension
    : "workflow";
  const scope = String(payload.scope || "global").trim() || "global";
  const cleanWhen = payload.when ? String(payload.when).replace(/\s+/g, " ").trim().slice(0, 40) : "";
  const cleanDont = payload.dont ? String(payload.dont).replace(/\s+/g, " ").trim().slice(0, 48) : "";
  const cleanNoteRef = payload.noteRef ? String(payload.noteRef).trim() : "";

  return withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const entries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    const nowIso = new Date().toISOString();
    const editIdx = payload.id ? entries.findIndex((e) => e.id === payload.id) : -1;

    let next: PersonaProfileItem[];
    if (editIdx >= 0) {
      const prev = entries[editIdx];
      const updatedItem: PersonaProfileItem = {
        id: prev.id,
        dimension,
        scope,
        rule: cleanRule,
        ...(cleanWhen ? { when: cleanWhen } : {}),
        ...(cleanDont ? { dont: cleanDont } : {}),
        hits: Math.max(1, prev.hits || 1),
        ...(payload.pinned !== undefined ? (payload.pinned ? { pinned: true } : {}) : prev.pinned ? { pinned: true } : {}),
        ...(cleanNoteRef ? { noteRef: cleanNoteRef } : prev.noteRef ? { noteRef: prev.noteRef } : {}),
        updatedAt: nowIso
      };
      next = entries.map((e, i) => (i === editIdx ? updatedItem : e));
    } else {
      const dupIdx = entries.findIndex(
        (e) => e.dimension === dimension && e.rule.toLowerCase() === cleanRule.toLowerCase()
      );
      if (dupIdx >= 0) {
        const prev = entries[dupIdx];
        next = entries.map((e, i) =>
          i === dupIdx
            ? {
                ...prev,
                scope,
                ...(cleanWhen ? { when: cleanWhen } : {}),
                ...(cleanDont ? { dont: cleanDont } : {}),
                hits: Math.max(2, (prev.hits || 1) + 1),
                ...(payload.pinned ? { pinned: true } : prev.pinned ? { pinned: true } : {}),
                updatedAt: nowIso
              }
            : e
        );
      } else {
        const newId = makeProfileRuleId(dimension, cleanRule);
        const createdItem: PersonaProfileItem = {
          id: newId,
          dimension,
          scope,
          rule: cleanRule,
          ...(cleanWhen ? { when: cleanWhen } : {}),
          ...(cleanDont ? { dont: cleanDont } : {}),
          hits: 2,
          ...(payload.pinned ? { pinned: true } : {}),
          ...(cleanNoteRef ? { noteRef: cleanNoteRef } : {}),
          updatedAt: nowIso
        };
        next = [...entries, createdItem];
      }
    }

    writeProfileEntries(root, next);
    tryAutoCommit(
      root,
      editIdx >= 0
        ? `persona(edit): 更新画像规则「${cleanRule.slice(0, 20)}」`
        : `persona(add): 新增画像规则「${cleanRule.slice(0, 20)}」`
    );
    return getPersonaOverview(root);
  });
}
