import fs from "node:fs";
import path from "node:path";
import { rankByQuery, scanCouplingWarnings, scanSecrets } from "./search-guard.mjs";
import {
  BRICK_ID_RE,
  escapeTableCell,
  normalizeStringArray,
  tryAutoCommit
} from "./store.mjs";

const NOTES_DIR_NAME = "notes";
const NOTES_CATALOG_NAME = "NOTES_CATALOG.md";
const DEFAULT_TOPIC_LABELS = {
  prefs: "用户偏好与原则",
  pitfalls: "开发常见坑",
  patterns: "通用业务方案",
  refs: "个人素材与参考资料"
};

/**
 * Validate note ID in `<topic>/<slug>` lowercase kebab-case format.
 * @param {string} id
 * @returns {{ id: string, topic: string, slug: string }}
 */
export function validateNoteId(id) {
  if (typeof id !== "string" || !BRICK_ID_RE.test(id)) {
    throw new Error(
      `Invalid note id "${String(id)}". Expected lowercase "<topic>/<slug>" using [a-z0-9-] (e.g. "uniapp/wx-markdown-pitfalls").`
    );
  }
  const [topic, slug] = id.split("/");
  return { id, topic, slug };
}

/**
 * Resolve `<root>/_notes` path.
 * @param {string} root
 */
export function getNotesRoot(root) {
  return path.join(root, NOTES_DIR_NAME);
}

/**
 * Resolve note directory safely inside `<root>/_notes`.
 * @param {string} root
 * @param {string} id
 */
function resolveNoteDir(root, id) {
  const { topic, slug } = validateNoteId(id);
  const notesRoot = path.resolve(getNotesRoot(root));
  const noteDir = path.resolve(notesRoot, topic, slug);
  if (!noteDir.startsWith(notesRoot + path.sep)) {
    throw new Error(`Note path escapes notes directory: ${id}`);
  }
  return { noteDir, topic, slug };
}

/**
 * Safely read and parse JSON file if present.
 * @param {string} filePath
 * @returns {Record<string, any> | null}
 */
function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

/**
 * Collect all note metadata entries from `<root>/_notes/<topic>/<slug>/note.meta.json`.
 * @param {string} root
 * @returns {Array<Record<string, any>>}
 */
export function readAllNotes(root) {
  const notesRoot = getNotesRoot(root);
  if (!fs.existsSync(notesRoot)) return [];

  const results = [];
  const topicEntries = fs.readdirSync(notesRoot, { withFileTypes: true });
  for (const topicEntry of topicEntries) {
    if (!topicEntry.isDirectory() || topicEntry.name.startsWith(".")) continue;
    const topicDir = path.join(notesRoot, topicEntry.name);
    const noteEntries = fs.readdirSync(topicDir, { withFileTypes: true });
    for (const noteEntry of noteEntries) {
      if (!noteEntry.isDirectory() || noteEntry.name.startsWith(".")) continue;
      const metaPath = path.join(topicDir, noteEntry.name, "note.meta.json");
      const meta = readJsonIfExists(metaPath);
      if (meta) results.push(meta);
    }
  }
  results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return results;
}

/**
 * Ensure `<root>/_notes` and `<root>/NOTES_CATALOG.md` exist.
 * @param {string} root
 */
export function ensureNotesInitialized(root) {
  fs.mkdirSync(getNotesRoot(root), { recursive: true });
  const catalogPath = path.join(root, NOTES_CATALOG_NAME);
  if (!fs.existsSync(catalogPath)) {
    regenerateNotesCatalog(root);
  }
}

/**
 * Score a note (metadata + NOTE.md body) against a single lowercase search token.
 * @param {Record<string, any>} meta
 * @param {string} bodyLower
 * @param {string} token
 * @returns {number}
 */
export function scoreNoteToken(meta, bodyLower, token) {
  const titleLower = String(meta.title || "").toLowerCase();
  const aliasesLower = (Array.isArray(meta.aliases) ? meta.aliases : []).map((a) =>
    String(a).toLowerCase()
  );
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

/**
 * List pitfall/experience notes, optionally filtered by topic and tokenized/bigram Chinese+symptom query.
 * @param {string} root
 * @param {{ query?: string, topic?: string }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function listNotes(root, { query, topic } = {}) {
  const all = readAllNotes(root);
  const topicFilter = topic ? topic.trim().toLowerCase() : "";

  const topicFiltered = topicFilter
    ? all.filter((meta) => {
        const t = String(meta.topic || "").toLowerCase();
        const tLabel = String(meta.topicLabel || "").toLowerCase();
        return (
          t === topicFilter ||
          tLabel === topicFilter ||
          t.includes(topicFilter) ||
          tLabel.includes(topicFilter)
        );
      })
    : all;

  const rawQuery = query ? query.trim() : "";
  if (!rawQuery) {
    return topicFiltered;
  }

  const notesRoot = getNotesRoot(root);
  const candidates = topicFiltered.map((meta) => {
    const noteMdPath = path.join(notesRoot, meta.topic, meta.slug, "NOTE.md");
    const bodyLower = fs.existsSync(noteMdPath)
      ? fs.readFileSync(noteMdPath, "utf8").toLowerCase()
      : "";
    return { id: meta.id, meta, bodyLower };
  });

  return rankByQuery(candidates, rawQuery, (item, term) =>
    scoreNoteToken(item.meta, item.bodyLower, term)
  ).map((item) => item.meta);
}

/**
 * Resolve either an ASCII note ID (`<topic>/<slug>`) or a Chinese title/alias/symptom to the canonical note ID.
 * @param {string} root
 * @param {string} idOrName
 * @returns {string}
 */
export function resolveNoteId(root, idOrName) {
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
    throw new Error(
      `Invalid note id "${trimmed}": path traversal or disallowed path characters are not allowed.`
    );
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

  if (exactMatches.length === 1) {
    return exactMatches[0].id;
  }
  if (exactMatches.length > 1) {
    const list = exactMatches.map((n) => `${n.title || n.slug} (${n.id})`).join("、");
    throw new Error(`找到多篇匹配的经验文档，请指定更准确的名称或 ID: ${list}`);
  }

  const fuzzyMatches = notes.filter((n) => {
    const title = String(n.title || "").toLowerCase();
    const aliases = (Array.isArray(n.aliases) ? n.aliases : []).map((a) => String(a).toLowerCase());
    const symptoms = (Array.isArray(n.symptoms) ? n.symptoms : []).map((s) =>
      String(s).toLowerCase()
    );
    return (
      title.includes(targetLower) ||
      aliases.some((a) => a.includes(targetLower)) ||
      symptoms.some((s) => s.includes(targetLower))
    );
  });

  if (fuzzyMatches.length === 1) {
    return fuzzyMatches[0].id;
  }
  if (fuzzyMatches.length > 1) {
    const list = fuzzyMatches.map((n) => `${n.title || n.slug} (${n.id})`).join("、");
    throw new Error(`找到多篇匹配的经验文档，请指定更准确的名称或 ID: ${list}`);
  }

  throw new Error(`未找到名为 "${trimmed}" 的经验文档`);
}

/**
 * Regenerate `<root>/NOTES_CATALOG.md` from all `note.meta.json` entries.
 * @param {string} root
 */
export function regenerateNotesCatalog(root) {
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

/**
 * Read a note's metadata and Markdown content.
 * @param {string} root
 * @param {string} idOrName
 */
export function getNote(root, idOrName) {
  const id = resolveNoteId(root, idOrName);
  const { noteDir } = resolveNoteDir(root, id);
  const metaPath = path.join(noteDir, "note.meta.json");
  const noteMdPath = path.join(noteDir, "NOTE.md");

  if (!fs.existsSync(noteDir) || !fs.existsSync(metaPath)) {
    throw new Error(`未找到经验文档 "${id}"（仓库路径: "${root}"）。`);
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  const content = fs.existsSync(noteMdPath) ? fs.readFileSync(noteMdPath, "utf8") : "";

  return {
    meta,
    content,
    filePath: noteMdPath
  };
}

/**
 * Save, update, or append a pitfall/experience Markdown note.
 * @param {string} root
 * @param {{
 *   id: string,
 *   title?: string,
 *   aliases?: string[],
 *   topicLabel?: string,
 *   summary?: string,
 *   stack?: string[],
 *   tags?: string[],
 *   symptoms?: string[],
 *   relatedBricks?: string[],
 *   content: string,
 *   append?: boolean,
 *   commitMessage?: string
 * }} payload
 */
export function saveNote(
  root,
  {
    id,
    title,
    aliases = [],
    topicLabel,
    summary,
    stack = [],
    tags = [],
    symptoms = [],
    relatedBricks = [],
    content,
    append = false,
    commitMessage
  }
) {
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

  scanSecrets([{ label: "NOTE.md", content }]);
  const warnings = scanCouplingWarnings([{ label: "NOTE.md", content }], {
    checkProjectImports: false
  });

  ensureNotesInitialized(root);

  const resolvedTitle = title?.trim() || prevMeta?.title || slug;
  const resolvedTopicLabel =
    topicLabel?.trim() || prevMeta?.topicLabel || DEFAULT_TOPIC_LABELS[topic] || topic;

  const mergeOrReplace = (nextArr, prevArr) => {
    const cleanNext = normalizeStringArray(nextArr);
    if (isAppend) {
      return normalizeStringArray([...(Array.isArray(prevArr) ? prevArr : []), ...cleanNext]);
    }
    return cleanNext.length > 0 ? cleanNext : normalizeStringArray(prevArr || []);
  };

  let finalContent;
  if (isAppend) {
    const existingBody = fs.readFileSync(noteMdPath, "utf8").trimEnd();
    finalContent = `${existingBody}\n\n---\n\n${content.trim()}\n`;
  } else {
    finalContent = `${content.trimEnd()}\n`;
  }

  const meta = {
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
    relatedBricks: mergeOrReplace(relatedBricks, prevMeta?.relatedBricks),
    updatedAt: new Date().toISOString()
  };

  fs.mkdirSync(noteDir, { recursive: true });
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
  fs.writeFileSync(noteMdPath, finalContent, "utf8");

  regenerateNotesCatalog(root);
  const actionWord = isAppend ? "append" : "save";
  const gitResult = tryAutoCommit(root, commitMessage?.trim() || `note: ${actionWord} ${id}`);

  return {
    ...meta,
    appended: isAppend,
    filePath: noteMdPath,
    warnings,
    ...gitResult
  };
}

/**
 * Delete a note by ASCII ID or Chinese title/alias and refresh NOTES_CATALOG.md.
 * @param {string} root
 * @param {string} idOrName
 */
export function deleteNote(root, idOrName) {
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

  regenerateNotesCatalog(root);
  const gitResult = tryAutoCommit(root, `note: delete ${id}`);

  return {
    deleted: id,
    ...gitResult
  };
}

/**
 * Return notes statistics for bricks_status.
 * @param {string} root
 */
export function getNotesStats(root) {
  const notes = readAllNotes(root);
  const noteTopics = [...new Set(notes.map((n) => n.topic))].sort();
  return {
    totalNotes: notes.length,
    noteTopics
  };
}
