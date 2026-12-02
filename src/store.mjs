import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { rankByQuery, scanCouplingWarnings, scanSecrets } from "./search-guard.mjs";

export const BRICK_ID_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;
const BRICKS_DIR_NAME = "bricks";
const BRICKS_CATALOG_NAME = "BRICKS_CATALOG.md";
const SERVER_VERSION = "0.1.7";

/**
 * Resolve `<root>/bricks` path.
 * @param {string} root
 */
export function getBricksRoot(root) {
  return path.join(root, BRICKS_DIR_NAME);
}

/**
 * Validate brick ID in `<category>/<name>` lowercase kebab-case format.
 * @param {string} id
 * @returns {{ id: string, category: string, name: string }}
 */
export function validateBrickId(id) {
  if (typeof id !== "string" || !BRICK_ID_RE.test(id)) {
    throw new Error(
      `Invalid brick id "${String(id)}". Expected lowercase "<category>/<name>" using [a-z0-9-] (e.g. "uniapp/chat-window").`
    );
  }
  const [category, name] = id.split("/");
  return { id, category, name };
}

/**
 * Validate and normalize a relative file path inside a brick's `files/` directory.
 * @param {string} filePath
 * @returns {string}
 */
export function validateRelativeFilePath(filePath) {
  if (typeof filePath !== "string") {
    throw new Error("File path must be a string.");
  }
  const normalized = filePath.replace(/\\/g, "/").trim();
  if (!normalized) {
    throw new Error("File path cannot be empty.");
  }
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.includes("\0")) {
    throw new Error(`Invalid relative file path "${filePath}": must be relative without drive letters.`);
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`Invalid relative file path "${filePath}": disallowed segment "${seg}".`);
    }
  }
  return segments.join("/");
}

/**
 * Ensure bricks repository directory and BRICKS_CATALOG.md exist.
 * @param {string} root
 */
export function ensureRepoInitialized(root) {
  fs.mkdirSync(getBricksRoot(root), { recursive: true });
  const catalogPath = path.join(root, BRICKS_CATALOG_NAME);
  if (!fs.existsSync(catalogPath)) {
    regenerateCatalog(root);
  }
}

/**
 * Resolve brick directory safely inside `<root>/bricks`.
 * @param {string} root
 * @param {string} id
 */
function resolveBrickDir(root, id) {
  const { category, name } = validateBrickId(id);
  const bricksRoot = path.resolve(getBricksRoot(root));
  const brickDir = path.resolve(bricksRoot, category, name);
  if (!brickDir.startsWith(bricksRoot + path.sep)) {
    throw new Error(`Brick path escapes bricks directory: ${id}`);
  }
  return { brickDir, category, name };
}

/**
 * Safely read and parse brick.meta.json if present.
 * @param {string} metaPath
 * @returns {Record<string, any> | null}
 */
function readMetaIfExists(metaPath) {
  if (!fs.existsSync(metaPath)) return null;
  const raw = fs.readFileSync(metaPath, "utf8");
  return JSON.parse(raw);
}

/**
 * Escape Markdown table cell characters.
 * @param {string} value
 * @returns {string}
 */
export function escapeTableCell(value) {
  return String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

/**
 * Normalize string list (trimmed, non-empty, deduplicated preserving order).
 * @param {unknown} items
 * @returns {string[]}
 */
export function normalizeStringArray(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const val = String(item ?? "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

/**
 * Bump semver patch segment, or return fallback if version is non-semver.
 * @param {string | undefined} prevVersion
 * @returns {string}
 */
function bumpPatchVersion(prevVersion) {
  if (!prevVersion) return "1.0.0";
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(String(prevVersion).trim());
  if (!match) return "1.0.1";
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]) + 1;
  return `${major}.${minor}.${patch}`;
}

/**
 * Run git add & commit if `.git` exists and auto-commit is enabled.
 * Never throws on git failure; returns status metadata.
 * @param {string} root
 * @param {string} message
 * @returns {{ gitCommitted: boolean, gitNote: string }}
 */
export function tryAutoCommit(root, message) {
  const gitDir = path.join(root, ".git");
  if (!fs.existsSync(gitDir)) {
    return { gitCommitted: false, gitNote: "git not initialized in bricks repo" };
  }
  if (process.env.BRICKS_AUTO_COMMIT === "false") {
    return { gitCommitted: false, gitNote: "auto-commit disabled by BRICKS_AUTO_COMMIT=false" };
  }
  try {
    execFileSync("git", ["add", "-A"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    if (!status.trim()) {
      return { gitCommitted: false, gitNote: "no git changes to commit" };
    }
    execFileSync("git", ["commit", "-m", message], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    return { gitCommitted: true, gitNote: `committed: ${message}` };
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim() : err?.message || "unknown git error";
    return { gitCommitted: false, gitNote: `git commit skipped: ${detail}` };
  }
}

/**
 * Collect all brick metadata entries from disk.
 * @param {string} root
 * @returns {Array<Record<string, any>>}
 */
export function readAllBricks(root) {
  const bricksRoot = getBricksRoot(root);
  if (!fs.existsSync(bricksRoot)) return [];

  const results = [];
  const categoryEntries = fs.readdirSync(bricksRoot, { withFileTypes: true });
  for (const catEntry of categoryEntries) {
    if (!catEntry.isDirectory() || catEntry.name.startsWith(".")) continue;
    const catDir = path.join(bricksRoot, catEntry.name);
    const brickEntries = fs.readdirSync(catDir, { withFileTypes: true });
    for (const brickEntry of brickEntries) {
      if (!brickEntry.isDirectory() || brickEntry.name.startsWith(".")) continue;
      const metaPath = path.join(catDir, brickEntry.name, "brick.meta.json");
      const meta = readMetaIfExists(metaPath);
      if (meta) results.push(meta);
    }
  }
  results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return results;
}

/**
 * Score a brick (metadata + optional BRICK.md body) against a single lowercase search token.
 * @param {Record<string, any>} meta
 * @param {string} bodyLower
 * @param {string} token
 * @returns {number}
 */
export function scoreBrickToken(meta, bodyLower, token) {
  const titleLower = String(meta.title || "").toLowerCase();
  const aliasesLower = (Array.isArray(meta.aliases) ? meta.aliases : []).map((a) =>
    String(a).toLowerCase()
  );
  const tagsLower = (Array.isArray(meta.tags) ? meta.tags : []).map((t) => String(t).toLowerCase());
  const stackLower = (Array.isArray(meta.stack) ? meta.stack : []).map((s) => String(s).toLowerCase());
  const categoryLabelLower = String(meta.categoryLabel || "").toLowerCase();
  const categoryLower = String(meta.category || "").toLowerCase();
  const nameLower = String(meta.name || "").toLowerCase();
  const summaryLower = String(meta.summary || "").toLowerCase();
  const idLower = String(meta.id || "").toLowerCase();

  let score = 0;

  if (titleLower === token || aliasesLower.some((a) => a === token)) {
    score += 100;
  } else if (titleLower.includes(token) || aliasesLower.some((a) => a.includes(token))) {
    score += 30;
  }

  if (
    tagsLower.some((t) => t.includes(token)) ||
    stackLower.some((s) => s.includes(token)) ||
    categoryLabelLower.includes(token)
  ) {
    score += 15;
  }

  if (
    summaryLower.includes(token) ||
    idLower.includes(token) ||
    categoryLower.includes(token) ||
    nameLower.includes(token)
  ) {
    score += 10;
  }

  if (bodyLower && bodyLower.includes(token)) {
    score += 6;
  }

  return score;
}

/**
 * List bricks in the repository, optionally filtered by category and tokenized/bigram Chinese+English query.
 * @param {string} root
 * @param {{ query?: string, category?: string }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function listBricks(root, { query, category } = {}) {
  const all = readAllBricks(root);
  const categoryFilter = category ? category.trim().toLowerCase() : "";

  const categoryFiltered = categoryFilter
    ? all.filter((meta) => {
        const cat = String(meta.category || "").toLowerCase();
        const catLabel = String(meta.categoryLabel || "").toLowerCase();
        return (
          cat === categoryFilter ||
          catLabel === categoryFilter ||
          cat.includes(categoryFilter) ||
          catLabel.includes(categoryFilter)
        );
      })
    : all;

  const rawQuery = query ? query.trim() : "";
  if (!rawQuery) {
    return categoryFiltered;
  }

  const bricksRoot = getBricksRoot(root);
  const candidates = categoryFiltered.map((meta) => {
    const brickMdPath = path.join(bricksRoot, meta.category, meta.name, "BRICK.md");
    const bodyLower = fs.existsSync(brickMdPath)
      ? fs.readFileSync(brickMdPath, "utf8").toLowerCase()
      : "";
    return { id: meta.id, meta, bodyLower };
  });

  return rankByQuery(candidates, rawQuery, (item, term) =>
    scoreBrickToken(item.meta, item.bodyLower, term)
  ).map((item) => item.meta);
}

/**
 * Resolve either an ASCII brick ID (`<category>/<name>`) or a Chinese title/alias to the canonical brick ID.
 * @param {string} root
 * @param {string} idOrName
 * @returns {string}
 */
export function resolveBrickId(root, idOrName) {
  if (typeof idOrName !== "string") {
    throw new Error("积木标识必须是非空字符串。");
  }
  const trimmed = idOrName.trim();
  if (!trimmed) {
    throw new Error("积木标识不能为空。");
  }
  if (
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.includes(":") ||
    trimmed.startsWith("/") ||
    trimmed.includes("\0")
  ) {
    throw new Error(
      `Invalid brick id "${trimmed}": path traversal or disallowed path characters are not allowed.`
    );
  }

  if (BRICK_ID_RE.test(trimmed)) {
    return trimmed;
  }

  const targetLower = trimmed.toLowerCase();
  const bricks = readAllBricks(root);

  const exactMatches = bricks.filter((b) => {
    const title = String(b.title || "").toLowerCase();
    const name = String(b.name || "").toLowerCase();
    const aliases = (Array.isArray(b.aliases) ? b.aliases : []).map((a) => String(a).toLowerCase());
    return title === targetLower || name === targetLower || aliases.includes(targetLower);
  });

  if (exactMatches.length === 1) {
    return exactMatches[0].id;
  }
  if (exactMatches.length > 1) {
    const list = exactMatches.map((b) => `${b.title || b.name} (${b.id})`).join("、");
    throw new Error(`找到多个匹配的积木，请指定更准确的名称或 ID: ${list}`);
  }

  const fuzzyMatches = bricks.filter((b) => {
    const title = String(b.title || "").toLowerCase();
    const aliases = (Array.isArray(b.aliases) ? b.aliases : []).map((a) => String(a).toLowerCase());
    return title.includes(targetLower) || aliases.some((a) => a.includes(targetLower));
  });

  if (fuzzyMatches.length === 1) {
    return fuzzyMatches[0].id;
  }
  if (fuzzyMatches.length > 1) {
    const list = fuzzyMatches.map((b) => `${b.title || b.name} (${b.id})`).join("、");
    throw new Error(`找到多个匹配的积木，请指定更准确的名称或 ID: ${list}`);
  }

  throw new Error(`未找到名为 "${trimmed}" 的积木`);
}

/**
 * Regenerate `<root>/CATALOG.md` from all `brick.meta.json` entries.
 * @param {string} root
 */
export function regenerateCatalog(root) {
  fs.mkdirSync(root, { recursive: true });
  const bricks = readAllBricks(root);
  const now = new Date().toISOString();

  const lines = [
    "# Bricks Catalog",
    "",
    `> 共收录 **${bricks.length}** 个可复用积木（最后更新: ${now}）`,
    "",
    "| 名称 | 分类 | ID | 技术栈 | 标签/别名 | 版本 | 简介 |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |"
  ];

  for (const b of bricks) {
    const displayName = b.title || b.name || b.id;
    const displayCat = b.categoryLabel || b.category || "-";
    const stack = Array.isArray(b.stack) && b.stack.length > 0 ? b.stack.join(", ") : "-";
    const combinedLabels = normalizeStringArray([
      ...(Array.isArray(b.tags) ? b.tags : []),
      ...(Array.isArray(b.aliases) ? b.aliases : [])
    ]);
    const tagsAndAliases = combinedLabels.length > 0 ? combinedLabels.join(", ") : "-";
    lines.push(
      `| ${escapeTableCell(displayName)} | ${escapeTableCell(displayCat)} | \`${escapeTableCell(b.id)}\` | ${escapeTableCell(stack)} | ${escapeTableCell(tagsAndAliases)} | ${escapeTableCell(b.version || "1.0.0")} | ${escapeTableCell(b.summary)} |`
    );
  }

  lines.push("");
  fs.writeFileSync(path.join(root, BRICKS_CATALOG_NAME), lines.join("\n"), "utf8");
}

/**
 * Recursively collect files inside `dir`.
 * @param {string} baseDir
 * @param {string} currentDir
 * @param {Array<{ path: string, content: string }>} out
 */
function collectFilesRecursive(baseDir, currentDir, out) {
  if (!fs.existsSync(currentDir)) return;
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(baseDir, fullPath, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      out.push({
        path: rel,
        content: fs.readFileSync(fullPath, "utf8")
      });
    }
  }
}

/**
 * Get a brick's metadata, BRICK.md, and optional source files.
 * Supports ASCII `<category>/<name>` ID or Chinese title/alias.
 * @param {string} root
 * @param {string} idOrName
 * @param {{ includeFiles?: boolean }} [options]
 */
export function getBrick(root, idOrName, { includeFiles = true } = {}) {
  const id = resolveBrickId(root, idOrName);
  const { brickDir } = resolveBrickDir(root, id);
  const metaPath = path.join(brickDir, "brick.meta.json");
  if (!fs.existsSync(brickDir) || !fs.existsSync(metaPath)) {
    throw new Error(`未找到积木 "${id}"（仓库路径: "${root}"）。`);
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  const brickMdPath = path.join(brickDir, "BRICK.md");
  const brickMd = fs.existsSync(brickMdPath) ? fs.readFileSync(brickMdPath, "utf8") : "";

  const result = {
    meta,
    brickMd
  };

  if (includeFiles) {
    const filesDir = path.join(brickDir, "files");
    const files = [];
    collectFilesRecursive(filesDir, filesDir, files);
    files.sort((a, b) => a.path.localeCompare(b.path));
    result.files = files;
  }

  return result;
}

/**
 * Publish or update a brick in the repository.
 * @param {string} root
 * @param {{
 *   id: string,
 *   title?: string,
 *   aliases?: string[],
 *   categoryLabel?: string,
 *   summary: string,
 *   stack?: string[],
 *   tags?: string[],
 *   brickMd: string,
 *   files?: Array<{ path: string, content: string }>,
 *   version?: string,
 *   commitMessage?: string
 * }} payload
 */
export function publishBrick(
  root,
  {
    id,
    title,
    aliases = [],
    categoryLabel,
    summary,
    stack = [],
    tags = [],
    brickMd,
    files = [],
    version,
    commitMessage
  }
) {
  if (typeof summary !== "string" || !summary.trim()) {
    throw new Error("summary must be a non-empty string.");
  }
  if (typeof brickMd !== "string" || !brickMd.trim()) {
    throw new Error("brickMd must be a non-empty string.");
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("files must be a non-empty array of { path, content }.");
  }

  const normalizedFiles = [];
  const seenPaths = new Set();
  for (const file of files) {
    const relPath = validateRelativeFilePath(file?.path);
    if (seenPaths.has(relPath)) {
      throw new Error(`Duplicate relative file path: "${relPath}".`);
    }
    if (typeof file?.content !== "string") {
      throw new Error(`File "${relPath}" content must be a string.`);
    }
    seenPaths.add(relPath);
    normalizedFiles.push({ path: relPath, content: file.content });
  }

  const { brickDir, category, name } = resolveBrickDir(root, id);

  scanSecrets([
    { label: "BRICK.md", content: brickMd },
    ...normalizedFiles.map((f) => ({ label: f.path, content: f.content }))
  ]);
  const warnings = scanCouplingWarnings(
    normalizedFiles.map((f) => ({ label: f.path, content: f.content })),
    { checkProjectImports: true }
  );

  ensureRepoInitialized(root);
  const metaPath = path.join(brickDir, "brick.meta.json");
  const prevMeta = readMetaIfExists(metaPath);

  const finalVersion = version?.trim() || bumpPatchVersion(prevMeta?.version);
  const resolvedTitle = title?.trim() || prevMeta?.title || name;
  const resolvedCategoryLabel = categoryLabel?.trim() || prevMeta?.categoryLabel || category;
  const resolvedAliases =
    Array.isArray(aliases) && aliases.length > 0
      ? normalizeStringArray(aliases)
      : normalizeStringArray(prevMeta?.aliases || []);

  const meta = {
    id,
    title: resolvedTitle,
    aliases: resolvedAliases,
    category,
    categoryLabel: resolvedCategoryLabel,
    name,
    summary: summary.trim(),
    stack: normalizeStringArray(stack),
    tags: normalizeStringArray(tags),
    version: finalVersion,
    fileCount: normalizedFiles.length,
    updatedAt: new Date().toISOString()
  };

  fs.mkdirSync(brickDir, { recursive: true });
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(brickDir, "BRICK.md"), brickMd, "utf8");

  const filesDir = path.join(brickDir, "files");
  fs.rmSync(filesDir, { recursive: true, force: true });
  fs.mkdirSync(filesDir, { recursive: true });

  for (const file of normalizedFiles) {
    const dest = path.resolve(filesDir, file.path);
    if (!dest.startsWith(path.resolve(filesDir) + path.sep)) {
      throw new Error(`Resolved file path escapes brick files dir: "${file.path}".`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.content, "utf8");
  }

  regenerateCatalog(root);
  const gitResult = tryAutoCommit(root, commitMessage?.trim() || `brick: publish ${id}@${finalVersion}`);

  return {
    ...meta,
    warnings,
    ...gitResult
  };
}

/**
 * Delete a brick by ID or Chinese title/alias and refresh CATALOG.md.
 * @param {string} root
 * @param {string} idOrName
 */
export function deleteBrick(root, idOrName) {
  const id = resolveBrickId(root, idOrName);
  const { brickDir, category } = resolveBrickDir(root, id);
  if (!fs.existsSync(brickDir)) {
    throw new Error(`未找到积木 "${id}"（仓库路径: "${root}"）。`);
  }

  fs.rmSync(brickDir, { recursive: true, force: true });

  const categoryDir = path.join(getBricksRoot(root), category);
  if (fs.existsSync(categoryDir) && fs.readdirSync(categoryDir).length === 0) {
    fs.rmdirSync(categoryDir);
  }

  regenerateCatalog(root);
  const gitResult = tryAutoCommit(root, `brick: delete ${id}`);

  return {
    deleted: id,
    ...gitResult
  };
}

/**
 * Return server & repository health status.
 * @param {string} root
 */
export function getStatus(root) {
  const exists = fs.existsSync(root);
  const gitEnabled = exists && fs.existsSync(path.join(root, ".git"));
  const bricks = exists ? readAllBricks(root) : [];
  const categories = [...new Set(bricks.map((b) => b.category))].sort();
  return {
    root,
    exists,
    gitEnabled,
    totalBricks: bricks.length,
    categories,
    serverVersion: SERVER_VERSION
  };
}
