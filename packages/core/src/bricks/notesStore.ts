/**
 * 模块一四层经验知识库（prefs / pitfalls / patterns / refs）存储与目录管理服务。
 */
import fs from "node:fs";
import path from "node:path";
import {
  getDatabase,
  replaceAssetTags,
  runInImmediateTransaction,
  upsertFtsEntry
} from "../db/database.js";
import type { NoteMeta, SensitiveWarning } from "../schemas/index.js";
import { scanCouplingWarnings, scanSensitivePatterns } from "../security/scanner.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import {
  formatNoteDomainLabel,
  inferNoteDomain,
  normalizeNoteDomain,
  normalizeNoteProjects,
  sanitizeNoteTags
} from "./noteTaxonomy.js";
import { rankByQuery } from "./queryUtils.js";
import {
  ensureDataRepoGitignore,
  escapeTableCell,
  normalizeStringArray,
  readJsonIfExists,
  resolveAssetByQuery,
  resolveContainedDir,
  scanTwoLevelMeta,
  tryAutoCommit,
  validateTwoSegmentId
} from "./repoCommon.js";

const NOTES_DIR_NAME = "notes";
const NOTES_CATALOG_NAME = "NOTES_CATALOG.md";
const DEFAULT_TOPIC_LABELS: Record<string, string> = {
  prefs: "用户偏好与原则",
  pitfalls: "开发常见坑",
  patterns: "通用业务方案",
  refs: "个人素材与参考资料"
};

export function validateNoteId(id: string): { id: string; topic: string; slug: string } {
  const { first, second } = validateTwoSegmentId(id, "note", "pitfalls/wx-markdown");
  return { id, topic: first, slug: second };
}

export function getNotesRoot(root: string): string {
  return path.join(root, NOTES_DIR_NAME);
}

function resolveNoteDir(root: string, id: string): { noteDir: string; topic: string; slug: string } {
  const { dir, first, second } = resolveContainedDir(getNotesRoot(root), id, "note", "pitfalls/wx-markdown");
  return { noteDir: dir, topic: first, slug: second };
}

function hydrateNoteMeta(meta: NoteMeta): NoteMeta {
  return {
    ...meta,
    domain: normalizeNoteDomain(meta.domain) || inferNoteDomain(meta),
    projects: normalizeNoteProjects(meta.projects)
  };
}

export function readAllNotes(root: string): NoteMeta[] {
  return scanTwoLevelMeta<NoteMeta>(getNotesRoot(root), "note.meta.json").map(hydrateNoteMeta);
}

export function ensureNotesInitialized(root: string): void {
  ensureDataRepoGitignore(root);
  fs.mkdirSync(getNotesRoot(root), { recursive: true });
  const catalogPath = path.join(root, NOTES_CATALOG_NAME);
  if (!fs.existsSync(catalogPath)) {
    regenerateNotesCatalog(root);
  }
}

export function scoreNoteToken(meta: NoteMeta, bodyLower: string, token: string): number {
  const titleLower = String(meta.title || "").toLowerCase();
  const aliasesLower = (Array.isArray(meta.aliases) ? meta.aliases : []).map((a) => String(a).toLowerCase());
  const symptomsLower = (Array.isArray(meta.symptoms) ? meta.symptoms : []).map((s) => String(s).toLowerCase());
  const tagsLower = (Array.isArray(meta.tags) ? meta.tags : []).map((t) => String(t).toLowerCase());
  const stackLower = (Array.isArray(meta.stack) ? meta.stack : []).map((s) => String(s).toLowerCase());
  const relatedLower = (Array.isArray(meta.relatedBricks) ? meta.relatedBricks : []).map((r) => String(r).toLowerCase());
  const domainLower = String(meta.domain || "").toLowerCase();
  const domainLabelLower = formatNoteDomainLabel(meta.domain).toLowerCase();
  const projectsLower = (Array.isArray(meta.projects) ? meta.projects : []).map((p) => String(p).toLowerCase());
  const topicLabelLower = String(meta.topicLabel || "").toLowerCase();
  const topicLower = String(meta.topic || "").toLowerCase();
  const slugLower = String(meta.slug || "").toLowerCase();
  const summaryLower = String(meta.summary || "").toLowerCase();
  const idLower = String(meta.id || "").toLowerCase();

  let score = 0;
  if (titleLower === token || aliasesLower.some((a) => a === token) || symptomsLower.some((s) => s === token)) {
    score += 100;
  } else if (
    titleLower.includes(token) ||
    aliasesLower.some((a) => a.includes(token)) ||
    symptomsLower.some((s) => s.includes(token))
  ) {
    score += 35;
  }

  if (
    projectsLower.some((p) => p === token) ||
    domainLabelLower === token ||
    domainLower === token
  ) {
    score += 22;
  } else if (
    projectsLower.some((p) => p.includes(token)) ||
    domainLabelLower.includes(token)
  ) {
    score += 14;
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

export function listNotes(
  root: string,
  {
    query,
    topic,
    domain,
    project
  }: { query?: string; topic?: string; domain?: string; project?: string } = {}
): NoteMeta[] {
  const all = readAllNotes(root);
  const topicFilter = topic ? topic.trim().toLowerCase() : "";
  const rawDomain = domain ? domain.trim() : "";
  const normalizedDomain = normalizeNoteDomain(rawDomain);
  const domainFilterLower = rawDomain.toLowerCase();
  const projectFilter = project ? project.trim().toLowerCase() : "";

  const filtered = all.filter((meta) => {
    if (topicFilter) {
      const t = String(meta.topic || "").toLowerCase();
      const tLabel = String(meta.topicLabel || "").toLowerCase();
      const matchedTopic =
        t === topicFilter || tLabel === topicFilter || t.includes(topicFilter) || tLabel.includes(topicFilter);
      if (!matchedTopic) return false;
    }

    if (domainFilterLower) {
      if (normalizedDomain) {
        if (meta.domain !== normalizedDomain) return false;
      } else {
        const d = String(meta.domain || "").toLowerCase();
        const dLabel = formatNoteDomainLabel(meta.domain).toLowerCase();
        if (!d.includes(domainFilterLower) && !dLabel.includes(domainFilterLower)) return false;
      }
    }

    if (projectFilter) {
      const projs = Array.isArray(meta.projects) ? meta.projects : [];
      if (
        projectFilter === "__global__" ||
        projectFilter === "global" ||
        projectFilter === "通用" ||
        projectFilter === "跨项目通用"
      ) {
        if (projs.length > 0) return false;
      } else if (!projs.some((p) => p.toLowerCase() === projectFilter)) {
        return false;
      }
    }

    return true;
  });

  const rawQuery = query ? query.trim() : "";
  if (!rawQuery) {
    return filtered;
  }

  const notesRoot = getNotesRoot(root);
  const candidates = filtered.map((meta) => {
    const noteMdPath = path.join(notesRoot, meta.topic, meta.slug, "NOTE.md");
    const bodyLower = fs.existsSync(noteMdPath) ? fs.readFileSync(noteMdPath, "utf8").toLowerCase() : "";
    return { id: meta.id, meta, bodyLower };
  });

  return rankByQuery(candidates, rawQuery, (item, term) =>
    scoreNoteToken(item.meta, item.bodyLower, term)
  ).map((item) => item.meta);
}

export function resolveNoteId(root: string, idOrName: string): string {
  return resolveAssetByQuery(readAllNotes(root), idOrName, {
    notStringErr: "经验文档标识必须是非空字符串。",
    emptyErr: "经验文档标识不能为空。",
    multiErrPrefix: "找到多篇匹配的经验文档，请指定更准确的名称或 ID",
    notFoundPrefix: "未找到名为",
    kindEn: "note",
    getSlug: (n) => n.slug,
    getFuzzyExtras: (n) => (Array.isArray(n.symptoms) ? n.symptoms : [])
  });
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
    "| 标题 | 专题 | 端层 | 项目 | ID | 技术栈 | 典型症状/关键词 | 关联轮子 | 更新时间 |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |"
  ];

  for (const n of notes) {
    const displayTitle = n.title || n.slug || n.id;
    const displayTopic = n.topicLabel || n.topic || "-";
    const displayDomain = formatNoteDomainLabel(n.domain);
    const displayProjects = Array.isArray(n.projects) && n.projects.length > 0 ? n.projects.join(", ") : "通用";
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
      `| ${escapeTableCell(displayTitle)} | ${escapeTableCell(displayTopic)} | ${escapeTableCell(displayDomain)} | ${escapeTableCell(displayProjects)} | \`${escapeTableCell(n.id)}\` | ${escapeTableCell(stack)} | ${escapeTableCell(kwText)} | ${escapeTableCell(related)} | ${escapeTableCell(updatedDate)} |`
    );
  }

  lines.push("");
  writeFileAtomicSync(path.join(root, NOTES_CATALOG_NAME), lines.join("\n"));
}

export function getNote(root: string, idOrName: string): { meta: NoteMeta; content: string; filePath: string } {
  const id = resolveNoteId(root, idOrName);
  const { noteDir } = resolveNoteDir(root, id);
  const metaPath = path.join(noteDir, "note.meta.json");
  const noteMdPath = path.join(noteDir, "NOTE.md");
  const meta = readJsonIfExists<NoteMeta>(metaPath);

  if (!fs.existsSync(noteDir) || !meta) {
    throw new Error(`未找到经验文档 "${id}"（仓库路径: "${root}"）。`);
  }

  const content = fs.existsSync(noteMdPath) ? fs.readFileSync(noteMdPath, "utf8") : "";
  return { meta: hydrateNoteMeta(meta), content, filePath: noteMdPath };
}

export function syncNoteToDb(root: string, meta: NoteMeta, bodyText: string): void {
  const hydrated = hydrateNoteMeta(meta);
  const db = getDatabase(root);
  const assetId = `note:${hydrated.id}`;
  const relPath = `notes/${hydrated.topic}/${hydrated.slug}/NOTE.md`;
  const tags = normalizeStringArray([
    formatNoteDomainLabel(hydrated.domain),
    ...(hydrated.projects || []),
    ...(hydrated.tags || []),
    ...(hydrated.aliases || []),
    ...(hydrated.stack || []),
    ...(hydrated.symptoms || [])
  ]);
  const now = hydrated.updatedAt || new Date().toISOString();

  runInImmediateTransaction(db, () => {
    const existing = db.prepare("SELECT created_at FROM assets WHERE id = ?").get(assetId) as
      | { created_at: string }
      | undefined;

    db.prepare(
      `INSERT INTO assets (
        id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
        companion_note_path, companion_preview, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
        index_status, created_at, updated_at
      ) VALUES (?, 'note', ?, ?, ?, 'managed', 'inline_edit', ?, '.md', NULL, '', ?, 0, 0, '', 'ready', ?, ?)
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
  });
}

export interface SaveNotePayload {
  id: string;
  title?: string;
  aliases?: string[];
  topicLabel?: string;
  /** 受控工程端层（支持英文键或中文别名，未传时自动推断或继承旧值） */
  domain?: string;
  /** 关联专项项目短名列表；传空数组 [] 表示设为跨项目通用，未传则继承旧值 */
  projects?: string[];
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

/** 新建、覆写或增量追加（append=true）经验笔记，并同步更新 SQLite 与 NOTES_CATALOG.md */
export function saveNote(root: string, payload: SaveNotePayload): SaveNoteResult {
  const {
    id,
    title,
    aliases,
    topicLabel,
    domain,
    projects,
    summary,
    stack,
    tags,
    symptoms,
    triggers,
    relatedBricks,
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
  const prevMeta = readJsonIfExists<NoteMeta>(metaPath);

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

  const mergeOrReplace = (nextArr: string[] | undefined, prevArr?: string[]) => {
    if (isAppend) {
      return normalizeStringArray([
        ...(Array.isArray(prevArr) ? prevArr : []),
        ...normalizeStringArray(nextArr || [])
      ]);
    }
    if (nextArr !== undefined) {
      return normalizeStringArray(nextArr);
    }
    return normalizeStringArray(prevArr || []);
  };

  let finalContent: string;
  if (isAppend) {
    const existingBody = fs.readFileSync(noteMdPath, "utf8").trimEnd();
    finalContent = `${existingBody}\n\n---\n\n${content.trim()}\n`;
  } else {
    finalContent = `${content.trimEnd()}\n`;
  }

  const resolvedStack = mergeOrReplace(stack, prevMeta?.stack);
  const rawMergedTags = mergeOrReplace(tags, prevMeta?.tags);
  const resolvedProjects =
    projects !== undefined
      ? isAppend
        ? normalizeNoteProjects([...(Array.isArray(prevMeta?.projects) ? prevMeta.projects : []), ...projects])
        : normalizeNoteProjects(projects)
      : normalizeNoteProjects(prevMeta?.projects);
  const resolvedDomain =
    normalizeNoteDomain(domain) ||
    normalizeNoteDomain(prevMeta?.domain) ||
    inferNoteDomain({
      id,
      topic,
      title: resolvedTitle,
      summary: resolvedSummary,
      stack: resolvedStack,
      tags: rawMergedTags
    });
  const sanitizedTags = sanitizeNoteTags(rawMergedTags, {
    topic,
    domain: resolvedDomain,
    stack: resolvedStack,
    projects: resolvedProjects
  });
  const finalTags =
    sanitizedTags.length > 0
      ? sanitizedTags
      : sanitizeNoteTags(rawMergedTags, { topic, domain: resolvedDomain, projects: resolvedProjects });

  const mergedTriggers = mergeOrReplace(triggers, prevMeta?.triggers);
  const meta: NoteMeta = {
    id,
    title: resolvedTitle,
    aliases: mergeOrReplace(aliases, prevMeta?.aliases),
    topic,
    topicLabel: resolvedTopicLabel,
    domain: resolvedDomain,
    projects: resolvedProjects,
    slug,
    summary: resolvedSummary,
    stack: resolvedStack,
    tags: finalTags,
    symptoms: mergeOrReplace(symptoms, prevMeta?.symptoms),
    ...(mergedTriggers.length > 0 ? { triggers: mergedTriggers } : {}),
    relatedBricks: mergeOrReplace(relatedBricks, prevMeta?.relatedBricks),
    hasSensitiveHint: securityWarnings.length > 0 || (isAppend && Boolean(prevMeta?.hasSensitiveHint)),
    updatedAt: new Date().toISOString()
  };

  fs.mkdirSync(noteDir, { recursive: true });
  writeFileAtomicSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
  writeFileAtomicSync(noteMdPath, finalContent);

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
  runInImmediateTransaction(db, () => {
    db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(`note:${id}`);
    db.prepare("DELETE FROM assets WHERE id = ?").run(`note:${id}`);
  });

  regenerateNotesCatalog(root);
  const gitResult = tryAutoCommit(root, `note: delete ${id}`);
  return { deleted: id, ...gitResult };
}

export function getNotesStats(root: string): { totalNotes: number; noteTopics: string[] } {
  const notes = readAllNotes(root);
  const noteTopics = [...new Set(notes.map((n) => n.topic))].sort();
  return { totalNotes: notes.length, noteTopics };
}
