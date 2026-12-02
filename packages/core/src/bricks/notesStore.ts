import fs from "node:fs";
import path from "node:path";
import { getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import type { NoteMeta, SensitiveWarning } from "../schemas/index.js";
import { scanCouplingWarnings, scanSensitivePatterns } from "../security/scanner.js";
import {
  BRICK_ID_RE,
  escapeTableCell,
  normalizeStringArray,
  tryAutoCommit
} from "./bricksStore.js";
import { rankByQuery } from "./queryUtils.js";

const NOTES_DIR_NAME = "notes";
const NOTES_CATALOG_NAME = "NOTES_CATALOG.md";
const DEFAULT_TOPIC_LABELS: Record<string, string> = {
  prefs: "用户偏好与原则",
  pitfalls: "开发常见坑",
  patterns: "通用业务方案",
  refs: "个人素材与参考资料"
};

export function validateNoteId(id: string): { id: string; topic: string; slug: string } {
  if (typeof id !== "string" || !BRICK_ID_RE.test(id)) {
    throw new Error(
      `Invalid note id "${String(id)}". Expected lowercase "<topic>/<slug>" using [a-z0-9-] (e.g. "pitfalls/wx-markdown").`
    );
  }
  const [topic, slug] = id.split("/");
  return { id, topic, slug };
}

export function getNotesRoot(root: string): string {
  return path.join(root, NOTES_DIR_NAME);
}

function resolveNoteDir(root: string, id: string): { noteDir: string; topic: string; slug: string } {
  const { topic, slug } = validateNoteId(id);
  const notesRoot = path.resolve(getNotesRoot(root));
  const noteDir = path.resolve(notesRoot, topic, slug);
  if (!noteDir.startsWith(notesRoot + path.sep)) {
    throw new Error(`Note path escapes notes directory: ${id}`);
  }
  return { noteDir, topic, slug };
}

function readJsonIfExists(filePath: string): NoteMeta | null {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as NoteMeta;
}

export function readAllNotes(root: string): NoteMeta[] {
  const notesRoot = getNotesRoot(root);
  if (!fs.existsSync(notesRoot)) return [];

  const results: NoteMeta[] = [];
  for (const topicEntry of fs.readdirSync(notesRoot, { withFileTypes: true })) {
    if (!topicEntry.isDirectory() || topicEntry.name.startsWith(".")) continue;
    const topicDir = path.join(notesRoot, topicEntry.name);
    for (const noteEntry of fs.readdirSync(topicDir, { withFileTypes: true })) {
      if (!noteEntry.isDirectory() || noteEntry.name.startsWith(".")) continue;
      const metaPath = path.join(topicDir, noteEntry.name, "note.meta.json");
      const meta = readJsonIfExists(metaPath);
      if (meta) results.push(meta);
    }
  }
  results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return results;
}

export function ensureNotesInitialized(root: string): void {
  fs.mkdirSync(getNotesRoot(root), { recursive: true });
  const catalogPath = path.join(root, NOTES_CATALOG_NAME);
  if (!fs.existsSync(catalogPath)) {
    regenerateNotesCatalog(root);
  }
}

export function scoreNoteToken(meta: NoteMeta, bodyLower: string, token: string): number {
  const titleLower = String(meta.title || "").toLowerCase();
  const aliasesLower = (Array.isArray(meta.aliases) ? meta.aliases : []).map((a) => String(a).toLowerCase());
  const symptomsLower = (Array.isArray(meta.symptoms) ? meta.symptoms : []).map((s) =>
    String(s).toLowerCase()
  );
  const tagsLower = (Array.isArray(meta.tags) ? meta.tags : []).map((t) => String(t).toLowerCase());
  const stackLower = (Array.isArray(meta.stack) ? meta.stack : []).map((s) => String(s).toLowerCase());
  const relatedLower = (Array.isArray(meta.relatedBricks) ? meta.relatedBricks : []).map((r) =>
    String(r).toLowerCase()
  );
  const topicLabelLower = String(meta.topicLabel || "").toLowerCase();
  const topicLower = String(meta.topic || "").toLowerCase();
  const slugLower = String(meta.slug || "").toLowerCase();
  const summaryLower = String(meta.summary || "").toLowerCase();
  const idLower = String(meta.id || "").toLowerCase();

  let score = 0;
  if (
    titleLower === token ||
    aliasesLower.some((a) => a === token) ||
    symptomsLower.some((s) => s === token)
  ) {
    score += 100;
  } else if (
    titleLower.includes(token) ||
    aliasesLower.some((a) => a.includes(token)) ||
    symptomsLower.some((s) => s.includes(token))
  ) {
    score += 35;
  }

  if (
    tagsLower.some((t) => t.includes(token)) ||
    stackLower.some((s) => s.includes(token)) ||
    topicLabelLower.includes(token) ||
    relatedLower.some((r) => r.includes(token))
  ) {
    score += 15;
  }

  if (
    summaryLower.includes(token) ||
    idLower.includes(token) ||
    topicLower.includes(token) ||
    slugLower.includes(token)
  ) {
    score += 10;
  }

  if (bodyLower && bodyLower.includes(token)) {
    score += 6;
  }

  return score;
}

export function listNotes(root: string, { query, topic }: { query?: string; topic?: string } = {}): NoteMeta[] {
  const all = readAllNotes(root);
  const topicFilter = topic ? topic.trim().toLowerCase() : "";

  const topicFiltered = topicFilter
    ? all.filter((meta) => {
        const t = String(meta.topic || "").toLowerCase();
        const tLabel = String(meta.topicLabel || "").toLowerCase();
        return t === topicFilter || tLabel === topicFilter || t.includes(topicFilter) || tLabel.includes(topicFilter);
      })
    : all;

  const rawQuery = query ? query.trim() : "";
  if (!rawQuery) {
    return topicFiltered;
  }

  const notesRoot = getNotesRoot(root);
  const candidates = topicFiltered.map((meta) => {
    const noteMdPath = path.join(notesRoot, meta.topic, meta.slug, "NOTE.md");
    const bodyLower = fs.existsSync(noteMdPath) ? fs.readFileSync(noteMdPath, "utf8").toLowerCase() : "";
    return { id: meta.id, meta, bodyLower };
  });

  return rankByQuery(candidates, rawQuery, (item, term) =>
    scoreNoteToken(item.meta, item.bodyLower, term)
  ).map((item) => item.meta);
}

export function resolveNoteId(root: string, idOrName: string): string {
  if (typeof idOrName !== "string") {
    throw new Error("经验文档标识必须是非空字符串。");
  }
  const trimmed = idOrName.trim();
  if (!trimmed) {
    throw new Error("经验文档标识不能为空。");
  }
  if (
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.includes(":") ||
    trimmed.startsWith("/") ||
    trimmed.includes("\0")
  ) {
    throw new Error(`Invalid note id "${trimmed}": path traversal or disallowed characters.`);
  }

  if (BRICK_ID_RE.test(trimmed)) {
    return trimmed;
  }

  const targetLower = trimmed.toLowerCase();
  const notes = readAllNotes(root);

  const exactMatches = notes.filter((n) => {
    const title = String(n.title || "").toLowerCase();
    const slug = String(n.slug || "").toLowerCase();
    const aliases = (Array.isArray(n.aliases) ? n.aliases : []).map((a) => String(a).toLowerCase());
    return title === targetLower || slug === targetLower || aliases.includes(targetLower);
  });

  if (exactMatches.length === 1) return exactMatches[0].id;
  if (exactMatches.length > 1) {
    const list = exactMatches.map((n) => `${n.title || n.slug} (${n.id})`).join("、");
    throw new Error(`找到多篇匹配的经验文档，请指定更准确的名称或 ID: ${list}`);
  }

  const fuzzyMatches = notes.filter((n) => {
    const title = String(n.title || "").toLowerCase();
    const aliases = (Array.isArray(n.aliases) ? n.aliases : []).map((a) => String(a).toLowerCase());
    const symptoms = (Array.isArray(n.symptoms) ? n.symptoms : []).map((s) => String(s).toLowerCase());
    return (
      title.includes(targetLower) ||
      aliases.some((a) => a.includes(targetLower)) ||
      symptoms.some((s) => s.includes(targetLower))
    );
  });

  if (fuzzyMatches.length === 1) return fuzzyMatches[0].id;
  if (fuzzyMatches.length > 1) {
    const list = fuzzyMatches.map((n) => `${n.title || n.slug} (${n.id})`).join("、");
    throw new Error(`找到多篇匹配的经验文档，请指定更准确的名称或 ID: ${list}`);
  }

  throw new Error(`未找到名为 "${trimmed}" 的经验文档`);
}

export function regenerateNotesCatalog(root: string): void {
  fs.mkdirSync(root, { recursive: true });
  const notes = readAllNotes(root);
  const now = new Date().toISOString();

  const lines = [
    "# Pitfalls & Experience Knowledge Base",
    "",
    `> 共沉淀 **${notes.length}** 篇踩坑与经验文档（最后更新: ${now}）`,
    "",
    "| 标题 | 专题 | ID | 技术栈 | 典型症状/关键词 | 关联轮子 | 更新时间 |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |"
  ];

  for (const n of notes) {
    const displayTitle = n.title || n.slug || n.id;
    const displayTopic = n.topicLabel || n.topic || "-";
    const stack = Array.isArray(n.stack) && n.stack.length > 0 ? n.stack.join(", ") : "-";
    const symptomAndTags = normalizeStringArray([
      ...(Array.isArray(n.symptoms) ? n.symptoms : []),
      ...(Array.isArray(n.tags) ? n.tags : []),
      ...(Array.isArray(n.aliases) ? n.aliases : [])
    ]);
    const kwText = symptomAndTags.length > 0 ? symptomAndTags.join(", ") : "-";
    const related =
      Array.isArray(n.relatedBricks) && n.relatedBricks.length > 0
        ? n.relatedBricks.map((r) => `\`${r}\``).join(", ")
        : "-";
    const updatedDate = n.updatedAt ? String(n.updatedAt).slice(0, 10) : "-";

    lines.push(
      `| ${escapeTableCell(displayTitle)} | ${escapeTableCell(displayTopic)} | \`${escapeTableCell(n.id)}\` | ${escapeTableCell(stack)} | ${escapeTableCell(kwText)} | ${escapeTableCell(related)} | ${escapeTableCell(updatedDate)} |`
    );
  }

  lines.push("");
  fs.writeFileSync(path.join(root, NOTES_CATALOG_NAME), lines.join("\n"), "utf8");
}

export function getNote(root: string, idOrName: string): { meta: NoteMeta; content: string; filePath: string } {
  const id = resolveNoteId(root, idOrName);
  const { noteDir } = resolveNoteDir(root, id);
  const metaPath = path.join(noteDir, "note.meta.json");
  const noteMdPath = path.join(noteDir, "NOTE.md");

  if (!fs.existsSync(noteDir) || !fs.existsSync(metaPath)) {
    throw new Error(`未找到经验文档 "${id}"（仓库路径: "${root}"）。`);
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as NoteMeta;
  const content = fs.existsSync(noteMdPath) ? fs.readFileSync(noteMdPath, "utf8") : "";
  return { meta, content, filePath: noteMdPath };
}

export function syncNoteToDb(root: string, meta: NoteMeta, bodyText: string): void {
  const db = getDatabase(root);
  const assetId = `note:${meta.id}`;
  const relPath = `notes/${meta.topic}/${meta.slug}/NOTE.md`;
  const tags = normalizeStringArray([
    ...(meta.tags || []),
    ...(meta.aliases || []),
    ...(meta.stack || []),
    ...(meta.symptoms || [])
  ]);
  const existing = db.prepare("SELECT created_at FROM assets WHERE id = ?").get(assetId) as
    | { created_at: string }
    | undefined;
  const now = meta.updatedAt || new Date().toISOString();

  db.prepare(
    `INSERT INTO assets (
      id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
      companion_note_path, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
      index_status, created_at, updated_at
    ) VALUES (?, 'note', ?, ?, ?, 'managed', 'inline_edit', ?, '.md', NULL, ?, 0, 0, '', 'ready', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      sub_kind = excluded.sub_kind,
      title = excluded.title,
      summary = excluded.summary,
      file_path = excluded.file_path,
      has_sensitive_hint = excluded.has_sensitive_hint,
      updated_at = excluded.updated_at`
  ).run(
    assetId,
    meta.topic,
    meta.title || meta.slug,
    meta.summary || "",
    relPath,
    meta.hasSensitiveHint ? 1 : 0,
    existing?.created_at || now,
    now
  );

  replaceAssetTags(db, assetId, tags);
  upsertFtsEntry(db, assetId, {
    title: meta.title || meta.slug,
    tags,
    companion: meta.summary || "",
    body: bodyText
  });
}

export interface SaveNotePayload {
  id: string;
  title?: string;
  aliases?: string[];
  topicLabel?: string;
  summary?: string;
  stack?: string[];
  tags?: string[];
  symptoms?: string[];
  triggers?: string[];
  relatedBricks?: string[];
  content: string;
  append?: boolean;
  commitMessage?: string;
  allowSensitive?: boolean;
}

export interface SaveNoteResult extends Partial<NoteMeta> {
  saved: boolean;
  requiresConfirmation: boolean;
  appended?: boolean;
  filePath?: string;
  securityWarnings: SensitiveWarning[];
  warnings: string[];
  gitCommitted?: boolean;
  gitNote?: string;
}

export function saveNote(root: string, payload: SaveNotePayload): SaveNoteResult {
  const {
    id,
    title,
    aliases = [],
    topicLabel,
    summary,
    stack = [],
    tags = [],
    symptoms = [],
    triggers = [],
    relatedBricks = [],
    content,
    append = false,
    commitMessage,
    allowSensitive = true
  } = payload;

  if (typeof content !== "string" || !content.trim()) {
    throw new Error("content must be a non-empty Markdown string.");
  }

  const { noteDir, topic, slug } = resolveNoteDir(root, id);
  const metaPath = path.join(noteDir, "note.meta.json");
  const noteMdPath = path.join(noteDir, "NOTE.md");
  const prevMeta = readJsonIfExists(metaPath);

  const isAppend = Boolean(append && prevMeta && fs.existsSync(noteMdPath));
  const resolvedSummary = summary?.trim() || prevMeta?.summary || "";
  if (!resolvedSummary) {
    throw new Error("summary must be a non-empty string when creating a new note.");
  }

  const securityWarnings = scanSensitivePatterns([{ label: "NOTE.md", content }]);
  const warnings = scanCouplingWarnings([{ label: "NOTE.md", content }], {
    checkProjectImports: false
  });

  if (!allowSensitive && securityWarnings.length > 0) {
    return {
      id,
      saved: false,
      requiresConfirmation: true,
      securityWarnings,
      warnings
    };
  }

  ensureNotesInitialized(root);

  const resolvedTitle = title?.trim() || prevMeta?.title || slug;
  const resolvedTopicLabel =
    topicLabel?.trim() || prevMeta?.topicLabel || DEFAULT_TOPIC_LABELS[topic] || topic;

  const mergeOrReplace = (nextArr: string[], prevArr?: string[]) => {
    const cleanNext = normalizeStringArray(nextArr);
    if (isAppend) {
      return normalizeStringArray([...(Array.isArray(prevArr) ? prevArr : []), ...cleanNext]);
    }
    return cleanNext.length > 0 ? cleanNext : normalizeStringArray(prevArr || []);
  };

  let finalContent: string;
  if (isAppend) {
    const existingBody = fs.readFileSync(noteMdPath, "utf8").trimEnd();
    finalContent = `${existingBody}\n\n---\n\n${content.trim()}\n`;
  } else {
    finalContent = `${content.trimEnd()}\n`;
  }

  const mergedTriggers = mergeOrReplace(triggers, prevMeta?.triggers);
  const meta: NoteMeta = {
    id,
    title: resolvedTitle,
    aliases: mergeOrReplace(aliases, prevMeta?.aliases),
    topic,
    topicLabel: resolvedTopicLabel,
    slug,
    summary: resolvedSummary,
    stack: mergeOrReplace(stack, prevMeta?.stack),
    tags: mergeOrReplace(tags, prevMeta?.tags),
    symptoms: mergeOrReplace(symptoms, prevMeta?.symptoms),
    ...(mergedTriggers.length > 0 ? { triggers: mergedTriggers } : {}),
    relatedBricks: mergeOrReplace(relatedBricks, prevMeta?.relatedBricks),
    hasSensitiveHint: securityWarnings.length > 0 || (isAppend && Boolean(prevMeta?.hasSensitiveHint)),
    updatedAt: new Date().toISOString()
  };

  fs.mkdirSync(noteDir, { recursive: true });
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
  fs.writeFileSync(noteMdPath, finalContent, "utf8");

  syncNoteToDb(root, meta, finalContent);
  regenerateNotesCatalog(root);
  const actionWord = isAppend ? "append" : "save";
  const gitResult = tryAutoCommit(root, commitMessage?.trim() || `note: ${actionWord} ${id}`);

  return {
    saved: true,
    requiresConfirmation: false,
    ...meta,
    appended: isAppend,
    filePath: noteMdPath,
    securityWarnings,
    warnings,
    ...gitResult
  };
}

export function deleteNote(
  root: string,
  idOrName: string
): { deleted: string; gitCommitted: boolean; gitNote: string } {
  const id = resolveNoteId(root, idOrName);
  const { noteDir, topic } = resolveNoteDir(root, id);
  if (!fs.existsSync(noteDir)) {
    throw new Error(`未找到经验文档 "${id}"（仓库路径: "${root}"）。`);
  }

  fs.rmSync(noteDir, { recursive: true, force: true });
  const topicDir = path.join(getNotesRoot(root), topic);
  if (fs.existsSync(topicDir) && fs.readdirSync(topicDir).length === 0) {
    fs.rmdirSync(topicDir);
  }

  const db = getDatabase(root);
  db.prepare("DELETE FROM assets WHERE id = ?").run(`note:${id}`);
  db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(`note:${id}`);

  regenerateNotesCatalog(root);
  const gitResult = tryAutoCommit(root, `note: delete ${id}`);
  return { deleted: id, ...gitResult };
}

export function getNotesStats(root: string): { totalNotes: number; noteTopics: string[] } {
  const notes = readAllNotes(root);
  const noteTopics = [...new Set(notes.map((n) => n.topic))].sort();
  return { totalNotes: notes.length, noteTopics };
}
