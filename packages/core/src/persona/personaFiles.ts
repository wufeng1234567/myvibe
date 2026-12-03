/**
 * 开发者画像白盒 Markdown 真相源（`persona/PROFILE.md`、`persona/OBSERVATIONS.md`）
 * 与本地待反刍收件箱队列（`persona-inbox.jsonl`）管理模块。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore, tryAutoCommit } from "../bricks/repoCommon.js";
import type {
  PersonaCandidateItem,
  PersonaDimension,
  PersonaObservationItem,
  PersonaOverview,
  PersonaReflectionTrace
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
  savePersonaRuntimeState,
  withPersonaLock
} from "./personaConfig.js";

export const MAX_CORE_PROFILE_BULLETS = 15;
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

export interface ProfileEntry {
  dimension: PersonaDimension;
  scope: string;
  rule: string;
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

/** 解析 `PROFILE.md` 中的结构化规则条 */
export function parseProfileEntries(markdown: string): ProfileEntry[] {
  const entries: ProfileEntry[] = [];
  let activeDim: PersonaDimension | null = null;
  for (const rawLine of String(markdown || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("## ")) {
      activeDim = matchSectionDimension(trimmed);
      continue;
    }
    if (!activeDim || !trimmed.startsWith("- ")) continue;
    let body = trimmed.slice(2).trim();
    if (!body) continue;
    let scope = "global";
    const scopeMatch = body.match(/^`\[([^\]]+)\]`\s*(.+)$/) || body.match(/^\[([^\]]+)\]\s*(.+)$/);
    if (scopeMatch) {
      scope = scopeMatch[1].trim() || "global";
      body = scopeMatch[2].trim();
    }
    if (body) {
      entries.push({ dimension: activeDim, scope, rule: body });
    }
  }
  return entries;
}

export function serializeProfileEntries(entries: ProfileEntry[]): string {
  const lines: string[] = [
    "# 开发者核心画像（PROFILE）",
    "",
    "> 由拾叶 · 双核反刍引擎维护的白盒档案；你可直接编辑任意一条或删除误判，保存后立即生效。",
    ""
  ];
  for (const dim of PERSONA_DIMENSIONS) {
    lines.push(dim.heading);
    const items = entries.filter((e) => e.dimension === dim.key);
    for (const item of items) {
      const prefix = item.scope && item.scope !== "global" ? `\`[${item.scope}]\` ` : "";
      lines.push(`- ${prefix}${item.rule.trim()}`);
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
  return md;
}

export function writeObservationCandidates(root: string, candidates: PersonaCandidateItem[]): string {
  ensurePersonaInitialized(root);
  const md = serializeObservationsMarkdown(candidates);
  fs.writeFileSync(getPersonaObservationsPath(root), md, "utf8");
  return md;
}

/**
 * 编译紧凑型常驻开发者画像块（严格控在 15 条 / ~350 tokens 内），供 MCP Server instructions 注入。
 */
export function buildCompactPersonaPromptBlock(root: string): string {
  const cfg = getPersonaConfig(root);
  if (!cfg.enabled || cfg.mode === "off") return "";

  const profilePath = getPersonaProfilePath(root);
  if (!fs.existsSync(profilePath)) return "";

  const rawMd = fs.readFileSync(profilePath, "utf8");
  const entries = parseProfileEntries(rawMd).slice(0, MAX_CORE_PROFILE_BULLETS);
  if (entries.length === 0) return "";

  const lines: string[] = ["[Developer Persona — Active Habits (user-editable PROFILE.md)]"];
  let usedTokens = estimatePersonaTokens(lines[0]);

  for (const dim of PERSONA_DIMENSIONS) {
    const items = entries.filter((e) => e.dimension === dim.key);
    if (items.length === 0) continue;
    const sectionLine = `${dim.label}: ${items
      .map((i) => (i.scope !== "global" ? `[${i.scope}] ${i.rule}` : i.rule))
      .join("; ")}`;
    const nextTokens = estimatePersonaTokens(sectionLine);
    if (usedTokens + nextTokens > MAX_INJECTED_PROMPT_TOKENS && lines.length > 1) break;
    lines.push(`- ${sectionLine}`);
    usedTokens += nextTokens;
  }

  return lines.length > 1 ? lines.join("\n") : "";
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
  const compactBlock = buildCompactPersonaPromptBlock(root);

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
    estimatedTokens: estimatePersonaTokens(compactBlock),
    profilePath,
    observationsPath,
    lastTrace: readPersonaLastTrace(root)
  };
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
      dimension: target.dimension,
      scope: target.scope,
      rule: target.rule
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
