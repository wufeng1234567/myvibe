/**
 * 模块一代码轮子（Brick）仓库读写、目录生成与 SQLite 同步服务。
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import { assertAllowedLocalProjectDir } from "../persona/localRepoGuard.js";
import { discoverLocalGitRepos } from "../persona/personaSignals.js";
import type {
  ApplyBrickResult,
  BrickFileEntry,
  BrickMeta,
  BrickOriginChangedFile,
  BrickOriginFileLink,
  BrickOriginRecord,
  BrickOriginStatus,
  SensitiveWarning
} from "../schemas/index.js";
import { scanCouplingWarnings, scanSensitivePatterns } from "../security/scanner.js";
import { rankByQuery } from "./queryUtils.js";
import {
  ASSET_ID_RE,
  collectFilesRecursive,
  CORE_VERSION,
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
export {
  CORE_VERSION,
  ensureDataRepoGitignore,
  escapeTableCell,
  normalizeStringArray,
  tryAutoCommit,
  validateRelativeFilePath
};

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
  fs.writeFileSync(path.join(root, BRICKS_CATALOG_NAME), lines.join("\n"), "utf8");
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
  const existing = db.prepare("SELECT created_at FROM assets WHERE id = ?").get(assetId) as
    | { created_at: string }
    | undefined;
  const now = meta.updatedAt || new Date().toISOString();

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

/** 发布或更新可复用代码轮子：写入磁盘、刷新目录索引，并返回敏感/耦合软警告 */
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

  // 本地软警告放行门禁：仅当桌面 UI 明确要求前置确认（allowSensitive=false）且触发疑似密钥时暂停落盘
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
  const resolvedAliases = aliases !== undefined ? normalizeStringArray(aliases) : normalizeStringArray(prevMeta?.aliases || []);
  const resolvedStack = stack !== undefined ? normalizeStringArray(stack) : normalizeStringArray(prevMeta?.stack || []);
  const resolvedTags = tags !== undefined ? normalizeStringArray(tags) : normalizeStringArray(prevMeta?.tags || []);
  const resolvedTriggers =
    triggers !== undefined ? normalizeStringArray(triggers) : normalizeStringArray(prevMeta?.triggers || []);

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
  if (origin && typeof origin.repoPath === "string" && Array.isArray(origin.files)) {
    // 仅保留确实写入积木的文件绑定；来源登记失败不应回滚已成功的发布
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

const BRICK_ORIGINS_FILE = "brick-origins.json";
const ORIGIN_SCAN_MAX_DEPTH = 8;
const ORIGIN_SCAN_MAX_DIRS = 4000;
const ORIGIN_SCAN_SKIP_DIRS = new Set([".git", "node_modules", "dist", "out", "build", ".next", ".turbo"]);

interface BrickOriginStoreFile {
  records: Record<string, BrickOriginRecord>;
}

function getBrickOriginsPath(root: string): string {
  return path.join(root, BRICK_ORIGINS_FILE);
}

function readBrickOriginStore(root: string): BrickOriginStoreFile {
  const parsed = readJsonIfExists<Partial<BrickOriginStoreFile>>(getBrickOriginsPath(root));
  const records =
    parsed && parsed.records && typeof parsed.records === "object" && !Array.isArray(parsed.records)
      ? parsed.records
      : {};
  return { records };
}

/** 原子写入：先写临时文件再 rename，避免并发读到半截 JSON */
function writeBrickOriginStore(root: string, store: BrickOriginStoreFile): void {
  const dest = getBrickOriginsPath(root);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, dest);
}

function normalizeOriginLinks(files: BrickOriginFileLink[]): BrickOriginFileLink[] {
  const seen = new Set<string>();
  const out: BrickOriginFileLink[] = [];
  for (const link of Array.isArray(files) ? files : []) {
    if (!link || typeof link.brickPath !== "string" || typeof link.repoRelPath !== "string") continue;
    const brickPath = validateRelativeFilePath(link.brickPath);
    const repoRelPath = validateRelativeFilePath(link.repoRelPath);
    if (seen.has(brickPath)) continue;
    seen.add(brickPath);
    out.push({ brickPath, repoRelPath });
  }
  return out;
}

/** 登记积木来源的本机源码仓与文件映射（repoPath 必须通过本机项目目录白名单校验） */
export function saveBrickOriginRecord(
  root: string,
  brickId: string,
  origin: { repoPath: string; files: BrickOriginFileLink[] }
): BrickOriginRecord {
  const absRepo = assertAllowedLocalProjectDir(root, origin.repoPath);
  const files = normalizeOriginLinks(origin.files);
  if (files.length === 0) {
    throw new Error("来源文件映射不能为空。");
  }
  const record: BrickOriginRecord = {
    brickId,
    repoPath: absRepo,
    repoName: path.basename(absRepo),
    files,
    updatedAt: new Date().toISOString()
  };
  const store = readBrickOriginStore(root);
  store.records[brickId] = record;
  writeBrickOriginStore(root, store);
  return record;
}

function removeBrickOriginRecord(root: string, brickId: string): void {
  const store = readBrickOriginStore(root);
  if (!(brickId in store.records)) return;
  delete store.records[brickId];
  writeBrickOriginStore(root, store);
}

/** 在仓库内限深查找 BRICK_ORIGIN.json（跳过依赖与构建产物目录） */
function findBrickOriginJsonFiles(repoPath: string): string[] {
  const found: string[] = [];
  let visited = 0;
  const walk = (dir: string, depth: number): void => {
    if (depth > ORIGIN_SCAN_MAX_DEPTH || visited >= ORIGIN_SCAN_MAX_DIRS) return;
    visited += 1;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.isDirectory()) {
        if (ORIGIN_SCAN_SKIP_DIRS.has(item.name)) continue;
        walk(path.join(dir, item.name), depth + 1);
      } else if (item.isFile() && item.name === "BRICK_ORIGIN.json") {
        found.push(path.join(dir, item.name));
      }
    }
  };
  walk(repoPath, 0);
  return found;
}

function toOriginEntries(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data.filter((x) => x && typeof x === "object") as Array<Record<string, unknown>>;
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.bricks)) return toOriginEntries(obj.bricks);
    if (Array.isArray(obj.entries)) return toOriginEntries(obj.entries);
    return [obj];
  }
  return [];
}

/** 本机登记缺失时，从已发现 Git 仓内的 BRICK_ORIGIN.json 自动回填来源绑定 */
function backfillBrickOrigin(
  root: string,
  brickId: string,
  brickFiles: BrickFileEntry[]
): BrickOriginRecord | null {
  for (const repo of discoverLocalGitRepos(root)) {
    for (const originJsonPath of findBrickOriginJsonFiles(repo.path)) {
      let entries: Array<Record<string, unknown>>;
      try {
        entries = toOriginEntries(JSON.parse(fs.readFileSync(originJsonPath, "utf8")));
      } catch {
        continue;
      }
      const entry = entries.find((e) => e.brickId === brickId);
      if (!entry) continue;

      const dir = path.dirname(originJsonPath);
      // 条目若显式声明文件映射则优先采用，否则按积木文件路径/文件名在同目录定位
      const declared = new Map<string, string>();
      if (Array.isArray(entry.files)) {
        for (const f of entry.files) {
          if (f && typeof f === "object") {
            const rec = f as Record<string, unknown>;
            const bp = typeof rec.brickPath === "string" ? rec.brickPath : typeof rec.path === "string" ? rec.path : "";
            const rp = typeof rec.repoRelPath === "string" ? rec.repoRelPath : "";
            if (bp && rp) declared.set(bp, rp);
          }
        }
      }

      const links: BrickOriginFileLink[] = [];
      for (const bf of brickFiles) {
        const candidates = [declared.get(bf.path), path.relative(repo.path, path.join(dir, bf.path)), path.relative(repo.path, path.join(dir, path.posix.basename(bf.path)))];
        for (const cand of candidates) {
          if (!cand) continue;
          const rel = cand.replace(/\\/g, "/");
          if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
          const abs = path.resolve(repo.path, rel);
          if (!abs.startsWith(path.resolve(repo.path) + path.sep)) continue;
          try {
            if (fs.statSync(abs).isFile()) {
              links.push({ brickPath: bf.path, repoRelPath: rel });
              break;
            }
          } catch {
            // 候选不存在，试下一个
          }
        }
      }
      if (links.length === 0) continue;
      try {
        return saveBrickOriginRecord(root, brickId, { repoPath: repo.path, files: links });
      } catch {
        continue;
      }
    }
  }
  return null;
}

const UNLINKED_ORIGIN_STATUS = (): BrickOriginStatus => ({
  linked: false,
  hasDrift: false,
  changedFiles: [],
  missingRepoFiles: [],
  totalTrackedFiles: 0
});

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

interface ResolvedOrigin {
  status: BrickOriginStatus;
  record: BrickOriginRecord | null;
  repoContents: Map<string, string>;
}

function resolveBrickOrigin(root: string, brickId: string): ResolvedOrigin & { id: string } {
  const brick = getBrick(root, brickId, { includeFiles: true });
  const id = brick.meta.id;
  const brickFiles = brick.files || [];
  const empty = { id, status: UNLINKED_ORIGIN_STATUS(), record: null, repoContents: new Map<string, string>() };

  let record: BrickOriginRecord | null = readBrickOriginStore(root).records[id] ?? null;
  if (!record) {
    record = backfillBrickOrigin(root, id, brickFiles);
  }
  if (!record) return empty;

  let absRepo: string;
  try {
    absRepo = assertAllowedLocalProjectDir(root, record.repoPath);
  } catch {
    return empty;
  }

  const brickByPath = new Map(brickFiles.map((f) => [f.path, f.content]));
  const changedFiles: BrickOriginChangedFile[] = [];
  const missingRepoFiles: string[] = [];
  const repoContents = new Map<string, string>();
  let total = 0;

  for (const link of record.files) {
    const brickContent = brickByPath.get(link.brickPath);
    if (brickContent === undefined) continue;
    total += 1;
    const abs = path.resolve(absRepo, link.repoRelPath);
    if (!abs.startsWith(absRepo + path.sep)) {
      missingRepoFiles.push(link.repoRelPath);
      continue;
    }
    let repoContent: string;
    try {
      if (!fs.statSync(abs).isFile()) throw new Error("not file");
      repoContent = normalizeNewlines(fs.readFileSync(abs, "utf8"));
    } catch {
      missingRepoFiles.push(link.repoRelPath);
      continue;
    }
    repoContents.set(link.brickPath, repoContent);
    if (repoContent !== normalizeNewlines(brickContent)) {
      changedFiles.push({
        brickPath: link.brickPath,
        repoRelPath: link.repoRelPath,
        brickContent,
        repoContent
      });
    }
  }

  return {
    id,
    record,
    repoContents,
    status: {
      linked: true,
      repoPath: absRepo,
      repoName: record.repoName || path.basename(absRepo),
      hasDrift: changedFiles.length > 0,
      changedFiles,
      missingRepoFiles,
      totalTrackedFiles: total
    }
  };
}

/** 对比积木内文件与其来源仓当前文件，报告漂移（只读；缺登记时尝试自动回填） */
export function getBrickOriginStatus(root: string, brickId: string): BrickOriginStatus {
  try {
    return resolveBrickOrigin(root, brickId).status;
  } catch (err) {
    // 积木本身不存在应如实报错；其余来源读取异常按未关联处理
    if (err instanceof Error && err.message.startsWith("未找到")) throw err;
    return UNLINKED_ORIGIN_STATUS();
  }
}

/** 从来源仓拉取最新文件更新积木：保留未跟踪文件、BRICK.md 与元数据，版本号自动 +patch */
export function pullBrickUpdateFromOrigin(
  root: string,
  payload: { brickId: string; allowSensitive?: boolean }
): PublishBrickResult {
  const resolved = resolveBrickOrigin(root, payload.brickId);
  if (!resolved.status.linked || !resolved.record) {
    throw new Error("该积木尚未关联本机源码仓，无法从来源拉取更新。");
  }
  const brick = getBrick(root, resolved.id, { includeFiles: true });
  const { meta } = brick;
  const files: BrickFileEntry[] = (brick.files || []).map((f) => ({
    path: f.path,
    content: resolved.repoContents.get(f.path) ?? f.content
  }));

  return publishBrick(root, {
    id: resolved.id,
    title: meta.title,
    aliases: meta.aliases,
    categoryLabel: meta.categoryLabel,
    summary: meta.summary || meta.title || meta.name,
    stack: meta.stack,
    tags: meta.tags,
    triggers: meta.triggers,
    brickMd: brick.brickMd.trim() ? brick.brickMd : `# ${meta.title || meta.name}\n`,
    files,
    // 不传 version，让 publishBrick 自动 bump patch
    allowSensitive: payload.allowSensitive,
    commitMessage: `brick: pull ${resolved.id} from origin`,
    origin: { repoPath: resolved.record.repoPath, files: resolved.record.files }
  });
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
    fs.writeFileSync(dest, file.content, "utf8");
    writtenFiles.push(safeRel);
  }

  return {
    brickId: brick.meta.id,
    targetDir: absTarget,
    writtenFiles,
    skippedFiles
  };
}
