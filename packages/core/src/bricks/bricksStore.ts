import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import type { BrickFileEntry, BrickMeta, SensitiveWarning } from "../schemas/index.js";
import { scanCouplingWarnings, scanSensitivePatterns } from "../security/scanner.js";
import { rankByQuery } from "./queryUtils.js";

export const BRICK_ID_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;
const BRICKS_DIR_NAME = "bricks";
const BRICKS_CATALOG_NAME = "BRICKS_CATALOG.md";
export const CORE_VERSION = "0.1.0";

export function getBricksRoot(root: string): string {
  return path.join(root, BRICKS_DIR_NAME);
}

export function validateBrickId(id: string): { id: string; category: string; name: string } {
  if (typeof id !== "string" || !BRICK_ID_RE.test(id)) {
    throw new Error(
      `Invalid brick id "${String(id)}". Expected lowercase "<category>/<name>" using [a-z0-9-] (e.g. "uniapp/chat-window").`
    );
  }
  const [category, name] = id.split("/");
  return { id, category, name };
}

export function validateRelativeFilePath(filePath: string): string {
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

export function ensureRepoInitialized(root: string): void {
  fs.mkdirSync(getBricksRoot(root), { recursive: true });
  const catalogPath = path.join(root, BRICKS_CATALOG_NAME);
  if (!fs.existsSync(catalogPath)) {
    regenerateCatalog(root);
  }
}

function resolveBrickDir(root: string, id: string): { brickDir: string; category: string; name: string } {
  const { category, name } = validateBrickId(id);
  const bricksRoot = path.resolve(getBricksRoot(root));
  const brickDir = path.resolve(bricksRoot, category, name);
  if (!brickDir.startsWith(bricksRoot + path.sep)) {
    throw new Error(`Brick path escapes bricks directory: ${id}`);
  }
  return { brickDir, category, name };
}

function readMetaIfExists(metaPath: string): BrickMeta | null {
  if (!fs.existsSync(metaPath)) return null;
  return JSON.parse(fs.readFileSync(metaPath, "utf8")) as BrickMeta;
}

export function escapeTableCell(value: unknown): string {
  return String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

export function normalizeStringArray(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const val = String(item ?? "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function bumpPatchVersion(prevVersion?: string): string {
  if (!prevVersion) return "1.0.0";
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(String(prevVersion).trim());
  if (!match) return "1.0.1";
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]) + 1;
  return `${major}.${minor}.${patch}`;
}

export function tryAutoCommit(root: string, message: string): { gitCommitted: boolean; gitNote: string } {
  const gitDir = path.join(root, ".git");
  if (!fs.existsSync(gitDir)) {
    return { gitCommitted: false, gitNote: "git not initialized in data repo" };
  }
  if (process.env.MYVIBE_AUTO_COMMIT === "false" || process.env.BRICKS_AUTO_COMMIT === "false") {
    return { gitCommitted: false, gitNote: "auto-commit disabled" };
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
    const detail = err instanceof Error ? err.message : "unknown git error";
    return { gitCommitted: false, gitNote: `git commit skipped: ${detail}` };
  }
}

export function readAllBricks(root: string): BrickMeta[] {
  const bricksRoot = getBricksRoot(root);
  if (!fs.existsSync(bricksRoot)) return [];

  const results: BrickMeta[] = [];
  for (const catEntry of fs.readdirSync(bricksRoot, { withFileTypes: true })) {
    if (!catEntry.isDirectory() || catEntry.name.startsWith(".")) continue;
    const catDir = path.join(bricksRoot, catEntry.name);
    for (const brickEntry of fs.readdirSync(catDir, { withFileTypes: true })) {
      if (!brickEntry.isDirectory() || brickEntry.name.startsWith(".")) continue;
      const metaPath = path.join(catDir, brickEntry.name, "brick.meta.json");
      const meta = readMetaIfExists(metaPath);
      if (meta) results.push(meta);
    }
  }
  results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return results;
}

export function scoreBrickToken(meta: BrickMeta, bodyLower: string, token: string): number {
  const titleLower = String(meta.title || "").toLowerCase();
  const aliasesLower = (Array.isArray(meta.aliases) ? meta.aliases : []).map((a) => String(a).toLowerCase());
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

export function listBricks(root: string, { query, category }: { query?: string; category?: string } = {}): BrickMeta[] {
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
    const bodyLower = fs.existsSync(brickMdPath) ? fs.readFileSync(brickMdPath, "utf8").toLowerCase() : "";
    return { id: meta.id, meta, bodyLower };
  });

  return rankByQuery(candidates, rawQuery, (item, term) =>
    scoreBrickToken(item.meta, item.bodyLower, term)
  ).map((item) => item.meta);
}

export function resolveBrickId(root: string, idOrName: string): string {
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
    throw new Error(`Invalid brick id "${trimmed}": path traversal or disallowed characters.`);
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

  if (exactMatches.length === 1) return exactMatches[0].id;
  if (exactMatches.length > 1) {
    const list = exactMatches.map((b) => `${b.title || b.name} (${b.id})`).join("、");
    throw new Error(`找到多个匹配的积木，请指定更准确的名称或 ID: ${list}`);
  }

  const fuzzyMatches = bricks.filter((b) => {
    const title = String(b.title || "").toLowerCase();
    const aliases = (Array.isArray(b.aliases) ? b.aliases : []).map((a) => String(a).toLowerCase());
    return title.includes(targetLower) || aliases.some((a) => a.includes(targetLower));
  });

  if (fuzzyMatches.length === 1) return fuzzyMatches[0].id;
  if (fuzzyMatches.length > 1) {
    const list = fuzzyMatches.map((b) => `${b.title || b.name} (${b.id})`).join("、");
    throw new Error(`找到多个匹配的积木，请指定更准确的名称或 ID: ${list}`);
  }

  throw new Error(`未找到名为 "${trimmed}" 的积木`);
}

export function regenerateCatalog(root: string): void {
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

function collectFilesRecursive(baseDir: string, currentDir: string, out: BrickFileEntry[]): void {
  if (!fs.existsSync(currentDir)) return;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(baseDir, fullPath, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      out.push({ path: rel, content: fs.readFileSync(fullPath, "utf8") });
    }
  }
}

export function getBrick(
  root: string,
  idOrName: string,
  { includeFiles = true }: { includeFiles?: boolean } = {}
): { meta: BrickMeta; brickMd: string; files?: BrickFileEntry[] } {
  const id = resolveBrickId(root, idOrName);
  const { brickDir } = resolveBrickDir(root, id);
  const metaPath = path.join(brickDir, "brick.meta.json");
  if (!fs.existsSync(brickDir) || !fs.existsSync(metaPath)) {
    throw new Error(`未找到积木 "${id}"（仓库路径: "${root}"）。`);
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as BrickMeta;
  const brickMdPath = path.join(brickDir, "BRICK.md");
  const brickMd = fs.existsSync(brickMdPath) ? fs.readFileSync(brickMdPath, "utf8") : "";

  if (!includeFiles) {
    return { meta, brickMd };
  }

  const filesDir = path.join(brickDir, "files");
  const files: BrickFileEntry[] = [];
  collectFilesRecursive(filesDir, filesDir, files);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { meta, brickMd, files };
}

export function syncBrickToDb(root: string, meta: BrickMeta, bodyText: string): void {
  const db = getDatabase(root);
  const assetId = `brick:${meta.id}`;
  const relPath = `bricks/${meta.category}/${meta.name}`;
  const tags = normalizeStringArray([...(meta.tags || []), ...(meta.aliases || []), ...(meta.stack || [])]);
  const existing = db.prepare("SELECT created_at FROM assets WHERE id = ?").get(assetId) as
    | { created_at: string }
    | undefined;
  const now = meta.updatedAt || new Date().toISOString();

  db.prepare(
    `INSERT INTO assets (
      id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
      companion_note_path, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
      index_status, created_at, updated_at
    ) VALUES (?, 'brick', ?, ?, ?, 'managed', 'inline_edit', ?, '.md', NULL, ?, 0, 0, '', 'ready', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      sub_kind = excluded.sub_kind,
      title = excluded.title,
      summary = excluded.summary,
      file_path = excluded.file_path,
      has_sensitive_hint = excluded.has_sensitive_hint,
      updated_at = excluded.updated_at`
  ).run(
    assetId,
    meta.category,
    meta.title || meta.name,
    meta.summary || "",
    relPath,
    meta.hasSensitiveHint ? 1 : 0,
    existing?.created_at || now,
    now
  );

  replaceAssetTags(db, assetId, tags);
  upsertFtsEntry(db, assetId, {
    title: meta.title || meta.name,
    tags,
    companion: meta.summary || "",
    body: bodyText
  });
}

export interface PublishBrickPayload {
  id: string;
  title?: string;
  aliases?: string[];
  categoryLabel?: string;
  summary: string;
  stack?: string[];
  tags?: string[];
  triggers?: string[];
  brickMd: string;
  files?: BrickFileEntry[];
  version?: string;
  commitMessage?: string;
  allowSensitive?: boolean;
}

export interface PublishBrickResult extends Partial<BrickMeta> {
  saved: boolean;
  requiresConfirmation: boolean;
  securityWarnings: SensitiveWarning[];
  warnings: string[];
  gitCommitted?: boolean;
  gitNote?: string;
}

export function publishBrick(root: string, payload: PublishBrickPayload): PublishBrickResult {
  const {
    id,
    title,
    aliases = [],
    categoryLabel,
    summary,
    stack = [],
    tags = [],
    triggers = [],
    brickMd,
    files = [],
    version,
    commitMessage,
    allowSensitive = true
  } = payload;

  if (typeof summary !== "string" || !summary.trim()) {
    throw new Error("summary must be a non-empty string.");
  }
  if (typeof brickMd !== "string" || !brickMd.trim()) {
    throw new Error("brickMd must be a non-empty string.");
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("files must be a non-empty array of { path, content }.");
  }

  const normalizedFiles: BrickFileEntry[] = [];
  const seenPaths = new Set<string>();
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

  const scanTargets = [
    { label: "BRICK.md", content: brickMd },
    ...normalizedFiles.map((f) => ({ label: f.path, content: f.content }))
  ];
  const securityWarnings = scanSensitivePatterns(scanTargets);
  const warnings = scanCouplingWarnings(
    normalizedFiles.map((f) => ({ label: f.path, content: f.content })),
    { checkProjectImports: true }
  );

  // Soft-warning confirmation gate for Desktop UI pre-check (MCP defaults allowSensitive=true)
  if (!allowSensitive && securityWarnings.length > 0) {
    return {
      id,
      saved: false,
      requiresConfirmation: true,
      securityWarnings,
      warnings
    };
  }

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
  const resolvedTriggers = normalizeStringArray(triggers.length > 0 ? triggers : prevMeta?.triggers || []);

  const meta: BrickMeta = {
    id,
    title: resolvedTitle,
    aliases: resolvedAliases,
    category,
    categoryLabel: resolvedCategoryLabel,
    name,
    summary: summary.trim(),
    stack: normalizeStringArray(stack),
    tags: normalizeStringArray(tags),
    ...(resolvedTriggers.length > 0 ? { triggers: resolvedTriggers } : {}),
    version: finalVersion,
    fileCount: normalizedFiles.length,
    hasSensitiveHint: securityWarnings.length > 0,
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

  const fullBody = [brickMd, ...normalizedFiles.map((f) => f.content)].join("\n\n");
  syncBrickToDb(root, meta, fullBody);
  regenerateCatalog(root);
  const gitResult = tryAutoCommit(root, commitMessage?.trim() || `brick: publish ${id}@${finalVersion}`);

  return {
    saved: true,
    requiresConfirmation: false,
    ...meta,
    securityWarnings,
    warnings,
    ...gitResult
  };
}

export function deleteBrick(
  root: string,
  idOrName: string
): { deleted: string; gitCommitted: boolean; gitNote: string } {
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

  const db = getDatabase(root);
  db.prepare("DELETE FROM assets WHERE id = ?").run(`brick:${id}`);
  db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(`brick:${id}`);

  regenerateCatalog(root);
  const gitResult = tryAutoCommit(root, `brick: delete ${id}`);
  return { deleted: id, ...gitResult };
}

export function getStatus(root: string): {
  root: string;
  exists: boolean;
  gitEnabled: boolean;
  totalBricks: number;
  categories: string[];
  serverVersion: string;
} {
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
    serverVersion: CORE_VERSION
  };
}
