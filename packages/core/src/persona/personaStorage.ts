/**
 * 开发者画像白盒 Markdown 真相源（`persona/PROFILE.md`、`persona/OBSERVATIONS.md`）与收件箱队列（`persona-inbox.jsonl`）存储底座：
 * - 统一采用 `writeFileAtomicSync` 原子落盘，消除多进程并发写冲突
 * - 序列化 HTML 注释内嵌元数据 JSON 时自动转义 `-->` 为 `--\u003e` 并折叠单条规则内换行符，防止截断注释破坏 Markdown 结构
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type {
  PersonaCandidateItem,
  PersonaDimension,
  PersonaObservationItem,
  PersonaProfileItem,
  PersonaReflectionTrace
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import {
  clearAllPendingDialogueTurns,
  countAllPendingDialogueTurns,
  getPersonaStreamsDir
} from "./dialogueStreamStore.js";
import {
  notifyPersonaProfileWritten,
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

export type ProfileEntry = PersonaProfileItem;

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
  writeFileAtomicSync(fp, `${JSON.stringify(trace, null, 2)}\n`);
}

export function ensurePersonaInitialized(root: string): void {
  ensureDataRepoGitignore(root);
  const dir = getPersonaDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(getPersonaStreamsDir(root), { recursive: true });
  const profilePath = getPersonaProfilePath(root);
  const obsPath = getPersonaObservationsPath(root);
  if (!fs.existsSync(profilePath)) {
    writeFileAtomicSync(profilePath, DEFAULT_PROFILE_MD);
  }
  if (!fs.existsSync(obsPath)) {
    writeFileAtomicSync(obsPath, DEFAULT_OBSERVATIONS_MD);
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
    if (fs.existsSync(inboxPath)) writeFileAtomicSync(inboxPath, "");
  } else {
    const content = `${items.map((x) => JSON.stringify(x)).join("\n")}\n`;
    writeFileAtomicSync(inboxPath, content);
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

/** 将 JSON 序列化为安全嵌入 HTML 注释 `<!-- ... -->` 的单行字符串（转义 `-->` 防止注释提前闭合） */
function stringifyHtmlCommentJson(payload: unknown): string {
  return JSON.stringify(payload).replace(/-->/g, "--\\u003e");
}

const PROFILE_RULE_META_RE = /^<!--\s*persona-rule:(\{.*\})\s*-->$/;

/** 规范化画像规则的 `when` 条件，剥离外层或重复包裹的 `【...】` 避免往返序列化堆叠括号 */
export function normalizeProfileWhen(raw: string | undefined): string | undefined {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  while (s.startsWith("【") && s.endsWith("】") && s.length >= 2) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return undefined;
    s = inner;
  }
  s = s.replace(/^[【】\s]+|[【】\s]+$/g, "").trim();
  return s || undefined;
}

/** 规范化画像规则的 `dont` 禁忌项，剥离重复包裹的 `（禁：...）` 外壳 */
export function normalizeProfileDont(raw: string | undefined): string | undefined {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  const outerDontRe = /^（\s*禁[:：]\s*(.*?)\s*）$/;
  while (outerDontRe.test(s)) {
    const m = s.match(outerDontRe);
    if (!m) break;
    s = m[1].trim();
  }
  return s || undefined;
}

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

    let when = normalizeProfileWhen(typeof pendingMeta?.when === "string" ? pendingMeta.when : undefined);
    // 兼容历史已损坏行：剥离前置重复的 `【...】` 或残留的 `】`
    while (body.startsWith("【")) {
      const endBracket = body.indexOf("】");
      if (endBracket <= 0) break;
      const inner = normalizeProfileWhen(body.slice(1, endBracket));
      if (!when && inner) when = inner;
      else if (when && inner && inner !== when) break;
      body = body.slice(endBracket + 1).trim();
    }
    if (when) {
      while (body.startsWith("】")) {
        body = body.slice(1).trim();
      }
    }

    let dont = normalizeProfileDont(typeof pendingMeta?.dont === "string" ? pendingMeta.dont : undefined);
    // 剥离末尾单次或历史重复堆叠的 `（禁：...）` 后缀
    while (true) {
      const dontMatch = body.match(/^(.*?)（\s*禁[:：]\s*([^）]+)\s*）$/);
      if (!dontMatch) break;
      const candidateDont = normalizeProfileDont(dontMatch[2]);
      if (!dont && candidateDont) dont = candidateDont;
      else if (dont && candidateDont && candidateDont !== dont) break;
      body = dontMatch[1].trim();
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
      const cleanRule = String(item.rule || "").replace(/\s+/g, " ").trim();
      if (!cleanRule) continue;
      const cleanWhen = normalizeProfileWhen(item.when);
      const cleanDont = normalizeProfileDont(item.dont);
      const metaJson = stringifyHtmlCommentJson({
        id: item.id || makeProfileRuleId(item.dimension, cleanRule),
        hits: Math.max(1, Number(item.hits || 1)),
        ...(item.pinned ? { pinned: true } : {}),
        ...(cleanWhen ? { when: cleanWhen } : {}),
        ...(cleanDont ? { dont: cleanDont } : {}),
        ...(item.noteRef ? { noteRef: item.noteRef } : {}),
        ...(item.updatedAt ? { updatedAt: item.updatedAt } : {})
      });
      lines.push(`<!-- persona-rule:${metaJson} -->`);
      const prefix = item.scope && item.scope !== "global" ? `\`[${item.scope}]\` ` : "";
      const whenPrefix = cleanWhen ? `【${cleanWhen}】` : "";
      const dontSuffix = cleanDont ? `（禁：${cleanDont}）` : "";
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
      const cleanRule = String(item.rule || "").replace(/\s+/g, " ").trim();
      if (!cleanRule) continue;
      const metaJson = stringifyHtmlCommentJson({
        id: item.id,
        dimension: item.dimension,
        scope: item.scope,
        hits: item.hits,
        sessions: item.sessions.slice(-6),
        lastSeenAt: item.lastSeenAt,
        evidence: item.evidence
      });
      lines.push(`<!-- persona:${metaJson} -->`);
      lines.push(`- \`[${item.scope}]\` ${cleanRule} （命中: ${item.hits}）`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function writeProfileEntries(
  root: string,
  entries: ProfileEntry[],
  opts: { notifySync?: boolean } = {}
): string {
  ensurePersonaInitialized(root);
  const md = serializeProfileEntries(entries);
  writeFileAtomicSync(getPersonaProfilePath(root), md);
  if (opts.notifySync !== false) {
    notifyPersonaProfileWritten(root);
  }
  return md;
}

export function writeObservationCandidates(root: string, candidates: PersonaCandidateItem[]): string {
  ensurePersonaInitialized(root);
  const md = serializeObservationsMarkdown(candidates);
  writeFileAtomicSync(getPersonaObservationsPath(root), md);
  return md;
}
