/**
 * 模块一代码轮子（Brick）核心读写、暂存原子发布、目录生成、SQLite 同步与项目目录投递子模块：
 * - `publishBrick` 先在同级临时目录 `files.tmp.<rand>` 完整写盘后再原子替换 `files/`，彻底杜绝写盘异常造成既有源码永久丢失
 * - SQLite 多表增删统一包裹 `runInImmediateTransaction`
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  getDatabase,
  replaceAssetTags,
  runInImmediateTransaction,
  upsertFtsEntry
} from "../db/database.js";
import type {
  ApplyBrickResult,
  BrickFileEntry,
  BrickMeta,
  BrickOriginFileLink,
  SensitiveWarning
} from "../schemas/index.js";
import { scanCouplingWarnings, scanSensitivePatterns } from "../security/scanner.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { removeBrickOriginRecord, saveBrickOriginRecord } from "./brickOriginStore.js";
import { rankByQuery } from "./queryUtils.js";
import {
  ASSET_ID_RE,
  CORE_VERSION,
  collectFilesRecursive,
  ensureDataRepoGitignore,
  escapeTableCell,
  normalizeStringArray,
  readJsonIfExists,
  resolveAssetByQuery,
  resolveContainedDir,
  scanTwoLevelMeta,
  tryAutoCommit,
  validateRelativeFilePath,
  validateTwoSegmentId
} from "./repoCommon.js";

export const BRICK_ID_RE = ASSET_ID_RE;

const BRICKS_DIR_NAME = "bricks";
const BRICKS_CATALOG_NAME = "BRICKS_CATALOG.md";

export function getBricksRoot(root: string): string {
  return path.join(root, BRICKS_DIR_NAME);
}

export function validateBrickId(id: string): { id: string; category: string; name: string } {
  const { first, second } = validateTwoSegmentId(id, "brick", "uniapp/chat-window");
  return { id, category: first, name: second };
}

function resolveBrickDir(root: string, id: string): { brickDir: string; category: string; name: string } {
  const { dir, first, second } = resolveContainedDir(getBricksRoot(root), id, "brick", "uniapp/chat-window");
  return { brickDir: dir, category: first, name: second };
}

export function ensureRepoInitialized(root: string): void {
  ensureDataRepoGitignore(root);
  fs.mkdirSync(getBricksRoot(root), { recursive: true });
  const catalogPath = path.join(root, BRICKS_CATALOG_NAME);
  if (!fs.existsSync(catalogPath)) {
    regenerateCatalog(root);
  }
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

export function readAllBricks(root: string): BrickMeta[] {
  return scanTwoLevelMeta<BrickMeta>(getBricksRoot(root), "brick.meta.json");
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

export function listBricks(
  root: string,
  { query, category }: { query?: string; category?: string } = {}
): BrickMeta[] {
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
  return resolveAssetByQuery(readAllBricks(root), idOrName, {
    notStringErr: "积木标识必须是非空字符串。",
    emptyErr: "积木标识不能为空。",
    multiErrPrefix: "找到多个匹配的积木，请指定更准确的名称或 ID",
    notFoundPrefix: "未找到名为",
    kindEn: "brick",
    getSlug: (b) => b.name
  });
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
  writeFileAtomicSync(path.join(root, BRICKS_CATALOG_NAME), lines.join("\n"));
}

export function getBrick(
  root: string,
  idOrName: string,
  { includeFiles = true }: { includeFiles?: boolean } = {}
): { meta: BrickMeta; brickMd: string; files?: BrickFileEntry[] } {
  const id = resolveBrickId(root, idOrName);
  const { brickDir } = resolveBrickDir(root, id);
  const metaPath = path.join(brickDir, "brick.meta.json");
  const meta = readJsonIfExists<BrickMeta>(metaPath);
  if (!fs.existsSync(brickDir) || !meta) {
    throw new Error(`未找到积木 "${id}"（仓库路径: "${root}"）。`);
  }

  const brickMdPath = path.join(brickDir, "BRICK.md");
  const brickMd = fs.existsSync(brickMdPath) ? fs.readFileSync(brickMdPath, "utf8") : "";

  if (!includeFiles) {
    return { meta, brickMd };
  }

  const files = collectFilesRecursive(path.join(brickDir, "files"));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { meta, brickMd, files };
}

export function syncBrickToDb(root: string, meta: BrickMeta, bodyText: string): void {
  const db = getDatabase(root);
  const assetId = `brick:${meta.id}`;
  const relPath = `bricks/${meta.category}/${meta.name}`;
  const tags = normalizeStringArray([...(meta.tags || []), ...(meta.aliases || []), ...(meta.stack || [])]);
  const now = meta.updatedAt || new Date().toISOString();

  runInImmediateTransaction(db, () => {
    const existing = db.prepare("SELECT created_at FROM assets WHERE id = ?").get(assetId) as
      | { created_at: string }
      | undefined;

    db.prepare(
      `INSERT INTO assets (
        id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
        companion_note_path, companion_preview, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
        index_status, created_at, updated_at
      ) VALUES (?, 'brick', ?, ?, ?, 'managed', 'inline_edit', ?, '.md', NULL, '', ?, 0, 0, '', 'ready', ?, ?)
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
  /** 从本机源码仓提取时的来源绑定，仅写入本机 brick-origins.json */
  origin?: { repoPath: string; files: BrickOriginFileLink[] };
}

export interface PublishBrickResult extends Partial<BrickMeta> {
  saved: boolean;
  requiresConfirmation: boolean;
  securityWarnings: SensitiveWarning[];
  warnings: string[];
  gitCommitted?: boolean;
  gitNote?: string;
}

/** 发布或更新可复用代码轮子：暂存写盘无误后原子替换源码目录、刷新目录索引，并返回敏感/耦合软警告 */
export function publishBrick(root: string, payload: PublishBrickPayload): PublishBrickResult {
  const {
    id,
    title,
    aliases,
    categoryLabel,
    summary,
    stack,
    tags,
    triggers,
    brickMd,
    files = [],
    version,
    commitMessage,
    allowSensitive = true,
    origin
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
  const prevMeta = readJsonIfExists<BrickMeta>(metaPath);

  const finalVersion = version?.trim() || bumpPatchVersion(prevMeta?.version);
  const resolvedTitle = title?.trim() || prevMeta?.title || name;
  const resolvedCategoryLabel = categoryLabel?.trim() || prevMeta?.categoryLabel || category;
  const resolvedAliases =
    aliases !== undefined ? normalizeStringArray(aliases) : normalizeStringArray(prevMeta?.aliases || []);
  const resolvedStack =
    stack !== undefined ? normalizeStringArray(stack) : normalizeStringArray(prevMeta?.stack || []);
  const resolvedTags =
    tags !== undefined ? normalizeStringArray(tags) : normalizeStringArray(prevMeta?.tags || []);
  const resolvedTriggers =
    triggers !== undefined
      ? normalizeStringArray(triggers)
      : normalizeStringArray(prevMeta?.triggers || []);

  const meta: BrickMeta = {
    id,
    title: resolvedTitle,
    aliases: resolvedAliases,
    category,
    categoryLabel: resolvedCategoryLabel,
    name,
    summary: summary.trim(),
    stack: resolvedStack,
    tags: resolvedTags,
    ...(resolvedTriggers.length > 0 ? { triggers: resolvedTriggers } : {}),
    version: finalVersion,
    fileCount: normalizedFiles.length,
    hasSensitiveHint: securityWarnings.length > 0,
    updatedAt: new Date().toISOString()
  };

  fs.mkdirSync(brickDir, { recursive: true });
  const filesDir = path.join(brickDir, "files");
  const rand = crypto.randomBytes(4).toString("hex");
  const stagingDir = path.join(brickDir, `files.tmp.${process.pid}.${Date.now()}.${rand}`);
  const backupDir = path.join(brickDir, `files.bak.${process.pid}.${Date.now()}.${rand}`);

  // 1. 先完整写入同级临时暂存目录，任一路径异常时清理暂存目录而不损伤原有 files/
  fs.mkdirSync(stagingDir, { recursive: true });
  const absStagingPrefix = path.resolve(stagingDir) + path.sep;
  try {
    for (const file of normalizedFiles) {
      const dest = path.resolve(stagingDir, file.path);
      if (!dest.startsWith(absStagingPrefix)) {
        throw new Error(`Resolved file path escapes brick files dir: "${file.path}".`);
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, file.content, "utf8");
    }
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }

  // 2. 暂存无误后原子切换旧 files/ -> backupDir，stagingDir -> files/
  let hadOldFiles = false;
  try {
    if (fs.existsSync(filesDir)) {
      fs.renameSync(filesDir, backupDir);
      hadOldFiles = true;
    }
    fs.renameSync(stagingDir, filesDir);
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    if (hadOldFiles && !fs.existsSync(filesDir) && fs.existsSync(backupDir)) {
      try {
        fs.renameSync(backupDir, filesDir);
      } catch {
        // Best-effort restore
      }
    }
    throw err;
  }
  if (hadOldFiles) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }

  writeFileAtomicSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
  writeFileAtomicSync(path.join(brickDir, "BRICK.md"), brickMd);

  const fullBody = [brickMd, ...normalizedFiles.map((f) => f.content)].join("\n\n");
  syncBrickToDb(root, meta, fullBody);
  regenerateCatalog(root);
  if (origin && typeof origin.repoPath === "string" && Array.isArray(origin.files)) {
    const tracked = origin.files.filter((l) => seenPaths.has(String(l?.brickPath)));
    if (tracked.length > 0) {
      try {
        saveBrickOriginRecord(root, id, { repoPath: origin.repoPath, files: tracked });
      } catch (err) {
        warnings.push(`来源仓绑定未保存：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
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
  runInImmediateTransaction(db, () => {
    db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(`brick:${id}`);
    db.prepare("DELETE FROM assets WHERE id = ?").run(`brick:${id}`);
  });
  removeBrickOriginRecord(root, id);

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

/** 将代码轮子中的源码文件一键投递到指定目标项目目录（严格校验相对路径防越界） */
export function applyBrickToDirectory(
  root: string,
  opts: { id: string; targetDir: string; overwrite?: boolean }
): ApplyBrickResult {
  const rawDir = String(opts.targetDir || "")
    .trim()
    .replace(/^["']|["']$/g, "");
  if (!rawDir) {
    throw new Error("目标投递目录不能为空");
  }
  const absTarget = path.resolve(rawDir);
  const brick = getBrick(root, opts.id, { includeFiles: true });
  const files = brick.files || [];
  fs.mkdirSync(absTarget, { recursive: true });

  const writtenFiles: string[] = [];
  const skippedFiles: string[] = [];
  const targetPrefix = absTarget.endsWith(path.sep) ? absTarget : `${absTarget}${path.sep}`;

  for (const file of files) {
    const safeRel = validateRelativeFilePath(file.path);
    const dest = path.resolve(absTarget, safeRel);
    if (!dest.startsWith(targetPrefix)) {
      throw new Error(`目标文件路径越界：${file.path}`);
    }
    if (!opts.overwrite && fs.existsSync(dest)) {
      skippedFiles.push(safeRel);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    writeFileAtomicSync(dest, file.content);
    writtenFiles.push(safeRel);
  }

  return {
    brickId: brick.meta.id,
    targetDir: absTarget,
    writtenFiles,
    skippedFiles
  };
}
