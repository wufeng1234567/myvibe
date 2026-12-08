/**
 * 模块二（杂乱文件管理与检索台）核心存储引擎：
 * - 彻底关闭密钥拦截，支持「本地托管 (managed)」与「原地链接 (linked)」双源统一视图
 * - 支持单文件、多文件、剪贴板内存字节流及文件夹路径递归映射入库
 * - 列表与 FTS5 检索采用单条 SQL 聚合标签与片段数，详情按需生成多格式富预览载荷
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { buildFtsMatchQueries, getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import { classifyExtension, isExtractableExtension } from "../extractors/extractText.js";
import { describeFileType } from "../extractors/fileTypes.js";
import { buildVaultRichPreview } from "../extractors/renderPreview.js";
import { extractFileInBackground } from "../extractors/workerRunner.js";
import type {
  CopyBuffersToFolderPayload,
  CopyPathsToFolderPayload,
  CopyVaultFilePayload,
  ExtractedChunk,
  IndexStatus,
  MoveVaultFilePayload,
  MoveVaultFileResult,
  SmartRelocateResult,
  SourceMode,
  VaultAsset,
  VaultFileDetail,
  VaultHealthReport,
  VaultListFilters,
  VaultSearchHit,
  VaultSubKind,
  VaultTargetFolder
} from "../schemas/index.js";
import {
  assertAllowedVaultDirectory,
  createVaultCustomFolder,
  deleteVaultCustomFolder,
  listVaultCustomFolders,
  listWatchedFolders,
  normalizeCandidatePath,
  normalizePathKey,
  registerWatchedFolder,
  removeWatchedFolder
} from "./vaultFolders.js";
import { markInternalVaultFsPaths, withVaultMutationLock } from "./vaultSyncGuard.js";

export {
  assertAllowedVaultDirectory,
  createVaultCustomFolder,
  deleteVaultCustomFolder,
  listVaultCustomFolders,
  listWatchedFolders,
  normalizeCandidatePath,
  registerWatchedFolder,
  removeWatchedFolder
};

const BLOBS_DIR = "blobs";
const COMPANION_DIR = "companion-notes";
const TAG_SEP = "\x1f";
const SKIP_SCAN_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  "build",
  "target",
  ".next",
  ".nuxt",
  ".turbo",
  "__pycache__",
  ".venv",
  "venv",
  ".vscode",
  ".idea"
]);
const SKIP_NOISE_FILES = new Set(["thumbs.db", ".ds_store", "desktop.ini"]);

/** 单条 SQL 关联聚合 chunk_count 与标签列表，避免列表查询时的 N+1 SQL 与磁盘读取 */
const ASSET_SELECT_COLUMNS = `
  a.*,
  (SELECT COUNT(*) FROM extracted_chunks ec WHERE ec.asset_id = a.id) AS chunk_count,
  (SELECT GROUP_CONCAT(t.name, char(31))
   FROM asset_tags at
   INNER JOIN tags t ON t.id = at.tag_id
   WHERE at.asset_id = a.id) AS tags_concat
`;

function generateDocId(): string {
  const ts = Date.now().toString(36);
  const rand = randomBytes(3).toString("hex");
  return `doc_${ts}_${rand}`;
}

function formatCompanionPreview(markdown: string): string {
  return String(markdown || "").replace(/\s+/g, " ").trim().slice(0, 140);
}

export function getBlobsDir(root: string): string {
  return path.join(root, BLOBS_DIR);
}

export function getCompanionNotesDir(root: string): string {
  return path.join(root, COMPANION_DIR);
}

export function resolveVaultSourcePath(root: string, sourceMode: SourceMode, filePath: string): string {
  if (sourceMode === "managed") {
    return path.resolve(root, filePath);
  }
  return path.resolve(filePath);
}

function isSkippedNoiseFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (SKIP_NOISE_FILES.has(lower)) return true;
  if (fileName.startsWith("~$")) return true; // Office 临时锁文件
  return false;
}

/**
 * 解析并展开混合输入路径（可同时包含多个文件与多个文件夹路径）：
 * 自动递归遍历文件夹并过滤系统临时锁文件与构建产物目录。
 */
export function expandVaultInputPaths(
  rawPaths: string[],
  { recursive = true }: { recursive?: boolean } = {}
): {
  files: Array<{ filePath: string; folderRoot?: string; relSubPath?: string }>;
  folderCount: number;
  invalidPaths: string[];
} {
  const seen = new Set<string>();
  const files: Array<{ filePath: string; folderRoot?: string; relSubPath?: string }> = [];
  const invalidPaths: string[] = [];
  let folderCount = 0;

  const pushFile = (absFile: string, folderRoot?: string) => {
    const key = process.platform === "win32" ? absFile.toLowerCase() : absFile;
    if (seen.has(key)) return;
    if (isSkippedNoiseFile(path.basename(absFile))) return;
    seen.add(key);
    const relSubPath = folderRoot ? path.relative(folderRoot, absFile).replace(/\\/g, "/") : undefined;
    files.push({ filePath: absFile, folderRoot, relSubPath });
  };

  const walkDir = (dir: string, rootDir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recursive && !SKIP_SCAN_DIRS.has(entry.name)) {
          walkDir(full, rootDir);
        }
      } else if (entry.isFile()) {
        pushFile(full, rootDir);
      }
    }
  };

  for (const raw of rawPaths) {
    const candidate = normalizeCandidatePath(raw);
    if (!candidate) continue;
    const abs = path.resolve(candidate);
    if (!fs.existsSync(abs)) {
      invalidPaths.push(candidate);
      continue;
    }
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      folderCount += 1;
      walkDir(abs, abs);
    } else if (stat.isFile()) {
      pushFile(abs);
    }
  }

  return { files, folderCount, invalidPaths };
}

function computeFileHash(filePath: string, stat: fs.Stats): string {
  if (stat.size > 50 * 1024 * 1024) {
    return `${stat.size}:${Math.round(stat.mtimeMs)}`;
  }
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex").slice(0, 16);
}

function readCompanionContent(root: string, companionRelPath: string | null): string {
  if (!companionRelPath) return "";
  const full = path.resolve(root, companionRelPath);
  if (!fs.existsSync(full)) return "";
  return fs.readFileSync(full, "utf8");
}

function parseTagsConcat(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  return raw
    .split(TAG_SEP)
    .map((t) => t.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

function mapBatchedRowToVaultAsset(root: string, row: Record<string, unknown>): VaultAsset {
  const id = String(row.id);
  const sourceMode = String(row.source_mode) as SourceMode;
  const filePath = String(row.file_path);
  const resolvedPath = resolveVaultSourcePath(root, sourceMode, filePath);
  const ext = String(row.ext || "");
  const typeInfo = describeFileType(ext);
  const compRel = row.companion_note_path ? String(row.companion_note_path) : `${COMPANION_DIR}/${id}.md`;

  return {
    id,
    kind: "file",
    subKind: String(row.sub_kind) as VaultSubKind,
    category: typeInfo.category,
    formatLabel: typeInfo.formatLabel,
    title: String(row.title),
    summary: String(row.summary || ""),
    sourceMode,
    openMode: String(row.open_mode) as VaultAsset["openMode"],
    filePath,
    resolvedPath,
    ext,
    companionNotePath: compRel,
    companionPreview: String(row.companion_preview || ""),
    tags: parseTagsConcat(row.tags_concat),
    hasSensitiveHint: false,
    fileSize: Number(row.file_size || 0),
    fileMtimeMs: Number(row.file_mtime_ms || 0),
    contentHash: String(row.content_hash || ""),
    indexStatus: String(row.index_status) as IndexStatus,
    indexError: row.index_error ? String(row.index_error) : undefined,
    chunkCount: Number(row.chunk_count || 0),
    pinned: Boolean(row.pinned),
    pinnedAt: row.pinned_at ? String(row.pinned_at) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function querySingleBatchedRow(db: DatabaseSync, id: string): Record<string, unknown> | undefined {
  return db
    .prepare(`SELECT ${ASSET_SELECT_COLUMNS} FROM assets a WHERE a.id = ? AND a.kind = 'file'`)
    .get(id) as Record<string, unknown> | undefined;
}

async function reindexExistingAsset(
  db: DatabaseSync,
  root: string,
  row: Record<string, unknown>,
  resolvedPath: string,
  stat: fs.Stats
): Promise<void> {
  const id = String(row.id);
  const ext = String(row.ext || path.extname(resolvedPath)).toLowerCase();
  const { subKind, openMode } = classifyExtension(ext);
  const extracted = await extractFileInBackground(resolvedPath);
  const now = new Date().toISOString();
  const contentHash = computeFileHash(resolvedPath, stat);

  db.prepare(
    `UPDATE assets
     SET sub_kind = ?, open_mode = ?, file_size = ?, file_mtime_ms = ?, content_hash = ?,
         index_status = ?, index_error = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    subKind,
    openMode,
    stat.size,
    Math.round(stat.mtimeMs),
    contentHash,
    extracted.indexStatus,
    extracted.errorMessage || "",
    now,
    id
  );

  db.prepare("DELETE FROM extracted_chunks WHERE asset_id = ?").run(id);
  const insertChunk = db.prepare(
    "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
  );
  for (const chunk of extracted.chunks) {
    insertChunk.run(id, chunk.chunkIndex, chunk.locator, chunk.rawText, chunk.tokenEstimate);
  }

  const tags = parseTagsConcat(row.tags_concat);
  const compRel = row.companion_note_path ? String(row.companion_note_path) : `${COMPANION_DIR}/${id}.md`;
  const compText = readCompanionContent(root, compRel);

  upsertFtsEntry(db, id, {
    title: String(row.title),
    tags,
    companion: compText,
    body: extracted.fullText
  });
}

/**
 * 入库单个本地文件到拾叶文件台（模块二零密钥扫描；managed 拷贝至 blobs，linked 仅记录原路径）。
 */
export async function ingestVaultFile(
  root: string,
  payload: {
    sourcePath: string;
    sourceMode: SourceMode;
    title?: string;
    summary?: string;
    tags?: string[];
    companionNote?: string;
  }
): Promise<VaultAsset> {
  const absSource = path.resolve(payload.sourcePath);
  if (!fs.existsSync(absSource) || !fs.statSync(absSource).isFile()) {
    throw new Error(`Source file does not exist: "${absSource}"`);
  }

  const db = getDatabase(root);
  const stat = fs.statSync(absSource);
  const ext = path.extname(absSource).toLowerCase();
  const { subKind, openMode, formatLabel } = classifyExtension(ext);
  const id = generateDocId();
  const now = new Date().toISOString();

  let storedFilePath = absSource;
  if (payload.sourceMode === "managed") {
    fs.mkdirSync(getBlobsDir(root), { recursive: true });
    const relBlob = `${BLOBS_DIR}/${id}${ext}`;
    const destBlob = path.resolve(root, relBlob);
    fs.copyFileSync(absSource, destBlob);
    storedFilePath = relBlob;
  }

  const resolvedPath = resolveVaultSourcePath(root, payload.sourceMode, storedFilePath);
  const extracted = await extractFileInBackground(resolvedPath);
  const defaultTitle = extracted.detectedTitle || path.basename(absSource);
  const title = payload.title?.trim() || defaultTitle;
  const summary =
    payload.summary?.trim() ||
    extracted.fullText.replace(/\s+/g, " ").trim().slice(0, 140) ||
    formatLabel;

  fs.mkdirSync(getCompanionNotesDir(root), { recursive: true });
  const compRel = `${COMPANION_DIR}/${id}.md`;
  const compPath = path.resolve(root, compRel);
  const companionBody = payload.companionNote?.trim() || "";
  if (companionBody) {
    fs.writeFileSync(compPath, `${companionBody}\n`, "utf8");
  }
  const companionPreview = formatCompanionPreview(companionBody);

  const cleanTags = [...new Set((payload.tags || []).map((t) => String(t).trim()).filter(Boolean))];
  const contentHash = computeFileHash(resolvedPath, stat);

  db.prepare(
    `INSERT INTO assets (
      id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
      companion_note_path, companion_preview, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
      index_status, index_error, created_at, updated_at
    ) VALUES (?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    subKind,
    title,
    summary,
    payload.sourceMode,
    openMode,
    storedFilePath,
    ext,
    compRel,
    companionPreview,
    stat.size,
    Math.round(stat.mtimeMs),
    contentHash,
    extracted.indexStatus,
    extracted.errorMessage || "",
    now,
    now
  );

  const insertChunk = db.prepare(
    "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
  );
  for (const chunk of extracted.chunks) {
    insertChunk.run(id, chunk.chunkIndex, chunk.locator, chunk.rawText, chunk.tokenEstimate);
  }

  replaceAssetTags(db, id, cleanTags);
  upsertFtsEntry(db, id, {
    title,
    tags: cleanTags,
    companion: companionBody,
    body: extracted.fullText
  });

  const row = querySingleBatchedRow(db, id);
  if (!row) {
    throw new Error(`Failed to load newly ingested file "${id}".`);
  }
  return mapBatchedRowToVaultAsset(root, row);
}

/**
 * 接收剪贴板直接粘贴的内存字节流文件（例如截图或浏览器端 Ctrl+V 文件对象），直接托管入库。
 */
export async function ingestVaultBuffers(
  root: string,
  payload: {
    files: Array<{ fileName: string; base64: string }>;
    tags?: string[];
  }
): Promise<VaultAsset[]> {
  fs.mkdirSync(getBlobsDir(root), { recursive: true });
  const results: VaultAsset[] = [];

  for (const item of payload.files) {
    const safeName = path.basename(item.fileName || "pasted.bin");
    const ext = path.extname(safeName).toLowerCase();
    const tempPath = path.join(
      getBlobsDir(root),
      `_paste_${Date.now()}_${randomBytes(3).toString("hex")}${ext}`
    );
    try {
      fs.writeFileSync(tempPath, Buffer.from(item.base64, "base64"));
      const asset = await ingestVaultFile(root, {
        sourcePath: tempPath,
        sourceMode: "managed",
        title: safeName,
        tags: payload.tags
      });
      results.push(asset);
    } finally {
      if (fs.existsSync(tempPath)) {
        fs.rmSync(tempPath, { force: true });
      }
    }
  }
  return results;
}

/**
 * 统一导入任意文件与文件夹路径集合：自动展开目录、提取子路径层级并附加所属文件夹标签。
 */
export async function ingestVaultMixedPaths(
  root: string,
  payload: {
    paths: string[];
    sourceMode: SourceMode;
    tags?: string[];
    recursive?: boolean;
  }
): Promise<{ imported: VaultAsset[]; skipped: string[]; folderCount: number }> {
  const recursive = payload.recursive !== false;
  const expanded = expandVaultInputPaths(payload.paths, { recursive });
  const imported: VaultAsset[] = [];
  const skipped = [...expanded.invalidPaths];

  for (const entry of expanded.files) {
    try {
      const mergedTags = [...(payload.tags || [])];
      if (entry.folderRoot) {
        const folderName = path.basename(entry.folderRoot);
        if (folderName) mergedTags.push(folderName);
      }
      const hasNestedDir = Boolean(entry.relSubPath && entry.relSubPath.includes("/"));
      const asset = await ingestVaultFile(root, {
        sourcePath: entry.filePath,
        sourceMode: payload.sourceMode,
        title: hasNestedDir ? entry.relSubPath : undefined,
        tags: mergedTags
      });
      imported.push(asset);
    } catch {
      skipped.push(entry.filePath);
    }
  }

  // 外链模式导入文件夹时，自动登记为受监听外部目录以支持后续增量同步
  if (payload.sourceMode === "linked") {
    for (const raw of payload.paths) {
      const candidate = normalizeCandidatePath(raw);
      if (!candidate) continue;
      const abs = path.resolve(candidate);
      try {
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
          registerWatchedFolder(root, abs, { tags: payload.tags || [], recursive });
        }
      } catch {
        // 忽略权限异常
      }
    }
  }

  return { imported, skipped, folderCount: expanded.folderCount };
}

export async function ingestVaultDirectory(
  root: string,
  payload: {
    dirPath: string;
    sourceMode: SourceMode;
    recursive?: boolean;
    tags?: string[];
  }
): Promise<{ imported: VaultAsset[]; skipped: string[] }> {
  const absDir = path.resolve(normalizeCandidatePath(payload.dirPath));
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Directory does not exist: "${absDir}"`);
  }
  const res = await ingestVaultMixedPaths(root, {
    paths: [absDir],
    sourceMode: payload.sourceMode,
    recursive: payload.recursive,
    tags: payload.tags
  });
  return { imported: res.imported, skipped: res.skipped };
}

export function listVaultFiles(
  root: string,
  filters: VaultListFilters = {}
): { allTotal: number; items: VaultAsset[] } {
  const db = getDatabase(root);
  const allRow = db.prepare("SELECT COUNT(*) AS cnt FROM assets WHERE kind = 'file'").get() as
    | { cnt: number }
    | undefined;
  const allTotal = allRow?.cnt || 0;

  const whereParts = ["a.kind = 'file'"];
  const params: SQLInputValue[] = [];

  if (filters.subKind) {
    whereParts.push("a.sub_kind = ?");
    params.push(filters.subKind);
  }
  if (filters.sourceMode) {
    whereParts.push("a.source_mode = ?");
    params.push(filters.sourceMode);
  }
  if (filters.status) {
    whereParts.push("a.index_status = ?");
    params.push(filters.status);
  }
  if (filters.tag && filters.tag.trim()) {
    whereParts.push(
      `EXISTS (
        SELECT 1 FROM asset_tags atf
        INNER JOIN tags tf ON tf.id = atf.tag_id
        WHERE atf.asset_id = a.id AND LOWER(tf.name) = LOWER(?)
      )`
    );
    params.push(filters.tag.trim());
  }

  const sql = `
    SELECT ${ASSET_SELECT_COLUMNS}
    FROM assets a
    WHERE ${whereParts.join(" AND ")}
    ORDER BY a.pinned DESC, a.pinned_at DESC, a.updated_at DESC, a.title ASC
  `;
  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  let items = rows.map((r) => mapBatchedRowToVaultAsset(root, r));
  if (filters.category) {
    items = items.filter((item) => item.category === filters.category);
  }

  return {
    allTotal,
    items
  };
}

/** 读取文件详情与按需富预览数据；若外部原件缺失或体积/mtime 已变更，自动更新断链或增量重建索引 */
export async function getVaultFileDetail(root: string, id: string): Promise<VaultFileDetail> {
  const db = getDatabase(root);
  let row = querySingleBatchedRow(db, id);
  if (!row) {
    throw new Error(`Vault file "${id}" not found.`);
  }

  const resolvedPath = resolveVaultSourcePath(
    root,
    String(row.source_mode) as SourceMode,
    String(row.file_path)
  );

  if (!fs.existsSync(resolvedPath)) {
    if (row.index_status !== "missing_source") {
      db.prepare("UPDATE assets SET index_status = 'missing_source' WHERE id = ?").run(id);
      row = querySingleBatchedRow(db, id) || { ...row, index_status: "missing_source" };
    }
  } else {
    const stat = fs.statSync(resolvedPath);
    if (
      row.index_status === "missing_source" ||
      stat.size !== Number(row.file_size || 0) ||
      Math.round(stat.mtimeMs) !== Number(row.file_mtime_ms || 0)
    ) {
      await reindexExistingAsset(db, root, row, resolvedPath, stat);
      row = querySingleBatchedRow(db, id) || row;
    }
  }

  const asset = mapBatchedRowToVaultAsset(root, row);
  const companionMarkdown = readCompanionContent(root, asset.companionNotePath);

  let inlineContent: string | undefined;
  let preview: VaultFileDetail["preview"];
  if (asset.indexStatus !== "missing_source" && fs.existsSync(asset.resolvedPath)) {
    if (asset.openMode === "inline_edit") {
      inlineContent = fs.readFileSync(asset.resolvedPath, "utf8");
    }
    preview = await buildVaultRichPreview(asset.resolvedPath);
  }

  const chunkRows = db
    .prepare(
      "SELECT chunk_index, locator, raw_text, token_estimate FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC"
    )
    .all(id) as Array<{ chunk_index: number; locator: string; raw_text: string; token_estimate: number }>;

  const chunks = chunkRows.map((c) => ({
    chunkIndex: c.chunk_index,
    locator: c.locator,
    tokenEstimate: c.token_estimate,
    preview: c.raw_text.replace(/\s+/g, " ").trim().slice(0, 180)
  }));

  return { asset, companionMarkdown, inlineContent, preview, chunks };
}

/** 无锁版监听目录增量扫描，供 syncWatchedFolders 与 refreshVaultHealth 在同一互斥锁内调用 */
async function syncWatchedFoldersUnlocked(
  root: string,
  onlyDirPath?: string
): Promise<{ added: number; watchedFolders: number }> {
  const db = getDatabase(root);
  const allFolders = listWatchedFolders(root).filter((f) => f.enabled);
  const targetKey = onlyDirPath ? normalizePathKey(onlyDirPath) : null;
  const targets = targetKey
    ? allFolders.filter((f) => normalizePathKey(f.dirPath) === targetKey)
    : allFolders;

  if (targets.length === 0) {
    return { added: 0, watchedFolders: allFolders.length };
  }

  const linkedRows = db
    .prepare("SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
    .all() as Array<{ file_path: string }>;
  const existingKeys = new Set(linkedRows.map((r) => normalizePathKey(r.file_path)));

  let added = 0;
  const now = new Date().toISOString();
  const updateSynced = db.prepare("UPDATE watched_folders SET last_synced_at = ? WHERE dir_path = ?");

  for (const wf of targets) {
    if (!fs.existsSync(wf.dirPath)) continue;
    try {
      if (!fs.statSync(wf.dirPath).isDirectory()) continue;
    } catch {
      continue;
    }

    const expanded = expandVaultInputPaths([wf.dirPath], { recursive: wf.recursive });
    for (const entry of expanded.files) {
      const k = normalizePathKey(entry.filePath);
      if (existingKeys.has(k)) continue;

      try {
        const mergedTags = [...wf.tags];
        if (entry.folderRoot) {
          const folderName = path.basename(entry.folderRoot);
          if (folderName) mergedTags.push(folderName);
        }
        const hasNestedDir = Boolean(entry.relSubPath && entry.relSubPath.includes("/"));
        await ingestVaultFile(root, {
          sourcePath: entry.filePath,
          sourceMode: "linked",
          title: hasNestedDir ? entry.relSubPath : undefined,
          tags: mergedTags
        });
        existingKeys.add(k);
        added += 1;
      } catch {
        // 单文件同步异常不阻塞整组目录
      }
    }
    updateSynced.run(now, wf.dirPath);
  }

  return { added, watchedFolders: allFolders.length };
}

/** 扫描所有已登记外链监听目录并增量入库磁盘新增文件 */
export async function syncWatchedFolders(
  root: string,
  onlyDirPath?: string
): Promise<{ added: number; watchedFolders: number }> {
  return withVaultMutationLock(root, () => syncWatchedFoldersUnlocked(root, onlyDirPath));
}

/** 全量巡检文件台原件状态：更新断链标记、对修改文件增量重建索引，并同步监听外链目录新增文件 */
export async function refreshVaultHealth(root: string): Promise<VaultHealthReport> {
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const rows = db
      .prepare(`SELECT ${ASSET_SELECT_COLUMNS} FROM assets a WHERE a.kind = 'file'`)
      .all() as Array<Record<string, unknown>>;

    let checked = 0;
    let missing = 0;
    let reindexed = 0;

    for (const row of rows) {
      checked += 1;
      const id = String(row.id);
      const resolvedPath = resolveVaultSourcePath(
        root,
        String(row.source_mode) as SourceMode,
        String(row.file_path)
      );

      if (!fs.existsSync(resolvedPath)) {
        missing += 1;
        if (row.index_status !== "missing_source") {
          db.prepare("UPDATE assets SET index_status = 'missing_source' WHERE id = ?").run(id);
        }
        continue;
      }

      const stat = fs.statSync(resolvedPath);
      const ext = String(row.ext || path.extname(resolvedPath)).toLowerCase();
      if (
        row.index_status === "missing_source" ||
        (row.index_status === "unsupported_binary" && isExtractableExtension(ext)) ||
        stat.size !== Number(row.file_size || 0) ||
        Math.round(stat.mtimeMs) !== Number(row.file_mtime_ms || 0)
      ) {
        await reindexExistingAsset(db, root, row, resolvedPath, stat);
        reindexed += 1;
      }
    }

    const synced = await syncWatchedFoldersUnlocked(root);
    return {
      checked,
      missing,
      reindexed,
      added: synced.added,
      watchedFolders: synced.watchedFolders
    };
  });
}

export function getVaultAssetPath(
  root: string,
  id: string
): { id: string; ext: string; mimeType: string; resolvedPath: string; exists: boolean } {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT source_mode, file_path, ext FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as { source_mode: SourceMode; file_path: string; ext: string } | undefined;
  if (!row) {
    throw new Error(`Vault file "${id}" not found.`);
  }
  const resolvedPath = resolveVaultSourcePath(root, row.source_mode, row.file_path);
  const ext = String(row.ext || path.extname(resolvedPath)).toLowerCase();
  const desc = describeFileType(ext);
  return {
    id,
    ext,
    mimeType: desc.mimeType,
    resolvedPath,
    exists: fs.existsSync(resolvedPath)
  };
}

const SAFE_RELATIVE_IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".ico",
  ".avif"
]);

const EXTRA_IMAGE_MIMES: Record<string, string> = {
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif"
};

/**
 * 解析并校验 Markdown / 文档相对于所在目录的本地图片路径（支持 `./assets/a.png`、`../images/b.png`）：
 * 仅放行图片白名单后缀，且限制在原件所在目录及至多上一级非根目录之内，阻止目录穿越读取任意本地文件。
 */
export function getVaultRelativeImageAsset(
  root: string,
  assetId: string,
  rawRelPath: string
): { exists: boolean; resolvedPath: string; mimeType: string; ext: string } {
  const baseInfo = getVaultAssetPath(root, assetId);
  const baseDir = path.dirname(baseInfo.resolvedPath);
  const empty = { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext: "" };

  const stripped = String(rawRelPath || "").split(/[?#]/)[0].trim();
  if (!stripped) return empty;

  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped).trim();
  } catch {
    return empty;
  }
  if (
    !decoded ||
    decoded.startsWith("/") ||
    decoded.startsWith("\\") ||
    /^[a-zA-Z]:/.test(decoded) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)
  ) {
    return empty;
  }

  const candidate = path.resolve(baseDir, decoded.replace(/\\/g, "/"));
  const ext = path.extname(candidate).toLowerCase();
  if (!SAFE_RELATIVE_IMAGE_EXTS.has(ext)) {
    return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext };
  }

  // 允许同目录及至多上一层目录（如 docs/note.md 引用 ../images/a.png），但绝不允许退到磁盘根目录
  const parentDir = path.dirname(baseDir);
  const grandParentDir = path.dirname(parentDir);
  const allowedRoot =
    parentDir !== baseDir && grandParentDir !== parentDir ? parentDir : baseDir;
  const rel = path.relative(allowedRoot, candidate);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext };
  }

  const desc = describeFileType(ext);
  const mimeType =
    desc.mimeType === "application/octet-stream" ? EXTRA_IMAGE_MIMES[ext] || "image/png" : desc.mimeType;

  let exists = false;
  try {
    exists = fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    exists = false;
  }
  return {
    exists,
    resolvedPath: exists ? candidate : "",
    mimeType,
    ext
  };
}

/** 生成「名称 (2).txt」式的重名副本文件名 */
function insertSuffixToName(fileName: string, index: number): string {
  const ext = path.extname(fileName);
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  return `${base} (${index})${ext}`;
}

/** 清洗用户输入的文件名：去掉非法字符、Windows 保留名与尾部点/空格，缺省补 .txt */
function sanitizeNewFileName(rawName: string): string {
  let name = String(rawName || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
  if (!name) throw new Error("文件名不能为空或只包含非法字符");
  if (!path.extname(name)) name += ".txt";
  const ext = path.extname(name);
  let base = name.slice(0, name.length - ext.length).replace(/[ .]+$/, "");
  if (!base) throw new Error("文件名无效");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = `_${base}`;
  if (base.length > 180) base = base.slice(0, 180);
  return `${base}${ext}`;
}

/**
 * 在指定文件夹内新建一个纯文本文件并入库：
 * - `managed`：写入本地托管库（虚拟目录 dirPath 仅用于展示分组），自动处理标题重名
 * - `linked`：在外部真实目录 dirPath 内落盘（需目录存在且可写），自动处理物理重名
 * 返回新入库的 VaultAsset，便于调用方立即选中并进入编辑。
 */
export async function createVaultTextFile(
  root: string,
  payload: { sourceMode: SourceMode; dirPath?: string; name: string; content?: string }
): Promise<VaultAsset> {
  const fileName = sanitizeNewFileName(payload.name);
  const content = payload.content ?? "";

  return withVaultMutationLock(root, async () => {
    if (payload.sourceMode === "managed") {
      const subDir = normalizeManagedSubDir(payload.dirPath);
      const db = getDatabase(root);
      const { fullTitle } = resolveUniqueManagedTitle(db, subDir, fileName);
      const tmpPath = path.join(
        os.tmpdir(),
        `myvibe_new_${Date.now()}_${randomBytes(3).toString("hex")}${path.extname(fileName)}`
      );
      try {
        fs.writeFileSync(tmpPath, content, "utf8");
        return await ingestVaultFile(root, {
          sourcePath: tmpPath,
          sourceMode: "managed",
          title: fullTitle
        });
      } finally {
        fs.rmSync(tmpPath, { force: true });
      }
    }

    // linked：直接写入外部真实目录并提前标记内部路径防止监听回环
    const dir = path.resolve(String(payload.dirPath || ""));
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      throw new Error(`目标文件夹不存在或不可访问：${dir || "(未指定)"}`);
    }
    const db = getDatabase(root);
    const { destPath, fileName: candidate } = resolveUniqueLinkedPath(db, dir, fileName);
    markInternalVaultFsPaths([destPath]);
    fs.writeFileSync(destPath, content, "utf8");
    return await ingestVaultFile(root, {
      sourcePath: destPath,
      sourceMode: "linked",
      title: candidate
    });
  });
}

export async function saveLightTextContent(
  root: string,
  id: string,
  content: string
): Promise<VaultAsset> {
  const db = getDatabase(root);
  const row = querySingleBatchedRow(db, id);
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const asset = mapBatchedRowToVaultAsset(root, row);
  if (asset.openMode !== "inline_edit") {
    throw new Error(`Heavy document "${asset.title}" is read-only inside MyVibe; open with external app.`);
  }

  fs.writeFileSync(asset.resolvedPath, content, "utf8");
  const stat = fs.statSync(asset.resolvedPath);
  await reindexExistingAsset(db, root, row, asset.resolvedPath, stat);

  const updatedRow = querySingleBatchedRow(db, id);
  if (!updatedRow) {
    throw new Error(`Vault file "${id}" disappeared after update.`);
  }
  return mapBatchedRowToVaultAsset(root, updatedRow);
}

export function getCompanionNote(root: string, id: string): { id: string; title: string; markdown: string } {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT title, companion_note_path FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as { title: string; companion_note_path: string | null } | undefined;
  if (!row) throw new Error(`Vault file "${id}" not found.`);
  return {
    id,
    title: row.title,
    markdown: readCompanionContent(root, row.companion_note_path)
  };
}

export function saveCompanionNote(
  root: string,
  id: string,
  markdown: string,
  tags?: string[]
): VaultAsset {
  const db = getDatabase(root);
  const row = querySingleBatchedRow(db, id);
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const asset = mapBatchedRowToVaultAsset(root, row);
  fs.mkdirSync(getCompanionNotesDir(root), { recursive: true });
  const compPath = path.resolve(root, asset.companionNotePath);
  const cleanBody = markdown.trimEnd();
  if (cleanBody) {
    fs.writeFileSync(compPath, `${cleanBody}\n`, "utf8");
  } else if (fs.existsSync(compPath)) {
    fs.rmSync(compPath, { force: true });
  }

  const companionPreview = formatCompanionPreview(cleanBody);
  const nextTags = Array.isArray(tags)
    ? [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))]
    : asset.tags;
  replaceAssetTags(db, id, nextTags);

  const chunks = db
    .prepare("SELECT raw_text FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC")
    .all(id) as Array<{ raw_text: string }>;
  const fullBody = chunks.map((c) => c.raw_text).join("\n\n");

  const now = new Date().toISOString();
  db.prepare("UPDATE assets SET companion_preview = ?, updated_at = ? WHERE id = ?").run(companionPreview, now, id);
  upsertFtsEntry(db, id, {
    title: asset.title,
    tags: nextTags,
    companion: cleanBody,
    body: fullBody
  });

  const updatedRow = querySingleBatchedRow(db, id);
  if (!updatedRow) {
    throw new Error(`Vault file "${id}" not found after companion update.`);
  }
  return mapBatchedRowToVaultAsset(root, updatedRow);
}

export async function relocateVaultFile(root: string, id: string, newPath: string): Promise<VaultAsset> {
  const absNew = path.resolve(normalizeCandidatePath(newPath));
  if (!fs.existsSync(absNew) || !fs.statSync(absNew).isFile()) {
    throw new Error(`New source file does not exist: "${absNew}"`);
  }
  const db = getDatabase(root);
  const row = querySingleBatchedRow(db, id);
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const stat = fs.statSync(absNew);
  const ext = path.extname(absNew).toLowerCase();
  const { subKind, openMode } = classifyExtension(ext);
  const extracted = await extractFileInBackground(absNew);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE assets
     SET source_mode = 'linked', sub_kind = ?, open_mode = ?, file_path = ?, ext = ?,
         file_size = ?, file_mtime_ms = ?, content_hash = ?, index_status = ?, index_error = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    subKind,
    openMode,
    absNew,
    ext,
    stat.size,
    Math.round(stat.mtimeMs),
    computeFileHash(absNew, stat),
    extracted.indexStatus,
    extracted.errorMessage || "",
    now,
    id
  );

  db.prepare("DELETE FROM extracted_chunks WHERE asset_id = ?").run(id);
  const insertChunk = db.prepare(
    "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
  );
  for (const chunk of extracted.chunks) {
    insertChunk.run(id, chunk.chunkIndex, chunk.locator, chunk.rawText, chunk.tokenEstimate);
  }

  const updatedRow = querySingleBatchedRow(db, id);
  if (!updatedRow) {
    throw new Error(`Vault file "${id}" not found after relocate.`);
  }
  const asset = mapBatchedRowToVaultAsset(root, updatedRow);
  const compText = readCompanionContent(root, asset.companionNotePath);
  upsertFtsEntry(db, id, {
    title: asset.title,
    tags: asset.tags,
    companion: compText,
    body: extracted.fullText
  });
  return asset;
}

/**
 * 智能同目录批量重定位：
 * 修复某个断链文件后，自动推导旧目录与新目录的祖先映射关系（最多向上 3 级目录），
 * 自动修复同一搬家目录下其余仍然存在对应文件的断链兄弟条目。
 */
export async function relocateVaultFileSmart(
  root: string,
  id: string,
  newPath: string
): Promise<SmartRelocateResult> {
  const db = getDatabase(root);
  const origRow = querySingleBatchedRow(db, id);
  if (!origRow) throw new Error(`Vault file "${id}" not found.`);
  const oldResolved = resolveVaultSourcePath(
    root,
    String(origRow.source_mode) as SourceMode,
    String(origRow.file_path)
  );

  const primary = await relocateVaultFile(root, id, newPath);

  const prefixPairs: Array<{ oldPrefix: string; newPrefix: string }> = [];
  let curOld = path.dirname(oldResolved);
  let curNew = path.dirname(primary.resolvedPath);
  for (let level = 0; level < 3; level += 1) {
    if (curOld.length < 4 || path.dirname(curOld) === curOld) break;
    prefixPairs.push({ oldPrefix: curOld, newPrefix: curNew });
    curOld = path.dirname(curOld);
    curNew = path.dirname(curNew);
  }

  const missingRows = db
    .prepare(
      "SELECT id, file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked' AND index_status = 'missing_source' AND id != ?"
    )
    .all(id) as Array<{ id: string; file_path: string }>;

  const batchFixedIds: string[] = [];
  for (const sibling of missingRows) {
    const siblingOld = path.resolve(sibling.file_path);
    const siblingOldKey = normalizePathKey(siblingOld);

    for (const pair of prefixPairs) {
      const oldPrefixKey = normalizePathKey(pair.oldPrefix);
      const sep = path.sep;
      const withSep = oldPrefixKey.endsWith(sep) ? oldPrefixKey : `${oldPrefixKey}${sep}`;
      if (!siblingOldKey.startsWith(withSep)) continue;

      const rel = siblingOld.slice(pair.oldPrefix.length).replace(/^[\\/]+/, "");
      const candidateNew = path.resolve(pair.newPrefix, rel);
      try {
        if (fs.existsSync(candidateNew) && fs.statSync(candidateNew).isFile()) {
          await relocateVaultFile(root, sibling.id, candidateNew);
          batchFixedIds.push(sibling.id);
          break;
        }
      } catch {
        // 单条修复失败不影响其余兄弟文件
      }
    }
  }

  return {
    asset: primary,
    batchFixedCount: batchFixedIds.length,
    batchFixedIds
  };
}

export function deleteVaultFile(
  root: string,
  id: string,
  { deleteManagedBlob = true }: { deleteManagedBlob?: boolean } = {}
): { deleted: string } {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT * FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  if (deleteManagedBlob && row.source_mode === "managed" && row.file_path) {
    const blobPath = path.resolve(root, String(row.file_path));
    if (blobPath.startsWith(path.resolve(getBlobsDir(root)) + path.sep) && fs.existsSync(blobPath)) {
      fs.rmSync(blobPath, { force: true });
    }
  }
  if (row.companion_note_path) {
    const compPath = path.resolve(root, String(row.companion_note_path));
    if (fs.existsSync(compPath)) {
      fs.rmSync(compPath, { force: true });
    }
  }

  db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(id);
  db.prepare("DELETE FROM assets WHERE id = ?").run(id);
  return { deleted: id };
}

function countKeywordOccurrences(text: string, keywords: string[]): number {
  if (!text || keywords.length === 0) return 0;
  const lower = text.toLowerCase();
  let total = 0;
  for (const kw of keywords) {
    if (!kw) continue;
    let pos = 0;
    while (pos < lower.length) {
      const idx = lower.indexOf(kw, pos);
      if (idx === -1) break;
      total += 1;
      pos = idx + kw.length;
      if (total >= 999) return 999;
    }
  }
  return total;
}

/** 从原始分段文本与完整伴生便签中提取命中摘要、计数与页码/工作表定位器（先查前 6 段，未命中再 SQL 精准跳页） */
function inspectHitDetails(
  db: DatabaseSync,
  root: string,
  mapped: VaultAsset,
  exactTerms: string[],
  expandedTerms: string[]
): {
  snippet: string;
  matchCount: number;
  matchedIn: "title" | "content" | "remark";
  matchedLocator?: string;
} {
  const findExcerpt = (source: string, terms: string[]): string | null => {
    const clean = source.replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const lower = clean.toLowerCase();
    let bestIdx = -1;
    for (const kw of terms) {
      if (!kw) continue;
      const idx = lower.indexOf(kw);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
      }
    }
    if (bestIdx === -1) return null;
    const start = Math.max(0, bestIdx - 22);
    const end = Math.min(clean.length, bestIdx + 86);
    return `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
  };

  const primaryList = exactTerms.length > 0 ? exactTerms : expandedTerms;
  const fallbackList = expandedTerms.length > 0 ? expandedTerms : exactTerms;

  const titleHay = `${mapped.title} ${mapped.tags.join(" ")} ${mapped.resolvedPath}`;
  const titleHits =
    countKeywordOccurrences(titleHay, primaryList) || countKeywordOccurrences(titleHay, fallbackList);

  const companionFull =
    mapped.companionNotePath && (mapped.companionPreview || mapped.indexStatus === "ready")
      ? readCompanionContent(root, mapped.companionNotePath).slice(0, 65_536) || mapped.companionPreview
      : mapped.companionPreview;
  const remarkHits =
    countKeywordOccurrences(companionFull, primaryList) ||
    countKeywordOccurrences(companionFull, fallbackList);

  const scanSamples = (
    samples: Array<{ locator: string; sample: string }>,
    terms: string[]
  ): { hits: number; snippet: string | null; locator?: string } => {
    let hits = 0;
    let snippet: string | null = null;
    let locator: string | undefined;
    for (const row of samples) {
      const txt = row.sample || "";
      const c = countKeywordOccurrences(txt, terms);
      if (c > 0) {
        hits += c;
        if (!snippet) {
          snippet = findExcerpt(txt, terms);
          locator = row.locator || undefined;
        }
      }
    }
    return { hits, snippet, locator };
  };

  const frontSamples = db
    .prepare(
      "SELECT locator, substr(raw_text, 1, 16000) AS sample FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC LIMIT 6"
    )
    .all(mapped.id) as Array<{ locator: string; sample: string }>;

  const queryDeepSamples = (terms: string[]): Array<{ locator: string; sample: string }> => {
    if (mapped.chunkCount <= 6) return [];
    const probes = terms.filter(Boolean).slice(0, 6);
    if (probes.length === 0) return [];
    const whereOr = probes.map(() => "instr(LOWER(substr(raw_text, 1, 16000)), ?) > 0").join(" OR ");
    return db
      .prepare(
        `SELECT locator, substr(raw_text, 1, 16000) AS sample
         FROM extracted_chunks
         WHERE asset_id = ? AND chunk_index >= 6 AND (${whereOr})
         ORDER BY chunk_index ASC
         LIMIT 4`
      )
      .all(mapped.id, ...probes) as Array<{ locator: string; sample: string }>;
  };

  const scanBodyForTerms = (terms: string[]) => {
    const front = scanSamples(frontSamples, terms);
    if (front.snippet) return front;
    const deepRows = queryDeepSamples(terms);
    if (deepRows.length > 0) return scanSamples(deepRows, terms);
    return front;
  };

  // 1) 优先用原始精确词在正文（含深层分段）与完整伴生备注中匹配，防止派生子词抢占精确命中
  const primaryBody = scanBodyForTerms(primaryList);
  const primaryRemarkCount = countKeywordOccurrences(companionFull, primaryList);
  if (primaryBody.snippet) {
    return {
      snippet: primaryBody.snippet,
      matchCount: Math.max(1, Math.min(999, primaryBody.hits + primaryRemarkCount)),
      matchedIn: "content",
      matchedLocator: primaryBody.locator
    };
  }
  if (companionFull) {
    const primaryCompExcerpt = findExcerpt(companionFull, primaryList);
    if (primaryCompExcerpt) {
      return {
        snippet: primaryCompExcerpt,
        matchCount: Math.max(1, Math.min(999, primaryRemarkCount)),
        matchedIn: "remark"
      };
    }
  }

  // 2) 若精确词未命中正文与伴生备注（例如复合中文词或驼峰拆词），再使用扩展切分词元提取摘要与页码
  if (fallbackList !== primaryList) {
    const fbBody = scanBodyForTerms(fallbackList);
    const fbRemarkCount = countKeywordOccurrences(companionFull, fallbackList);
    if (fbBody.snippet) {
      return {
        snippet: fbBody.snippet,
        matchCount: Math.max(1, Math.min(999, fbBody.hits + fbRemarkCount)),
        matchedIn: "content",
        matchedLocator: fbBody.locator
      };
    }
    if (companionFull) {
      const fbCompExcerpt = findExcerpt(companionFull, fallbackList);
      if (fbCompExcerpt) {
        return {
          snippet: fbCompExcerpt,
          matchCount: Math.max(1, Math.min(999, fbRemarkCount)),
          matchedIn: "remark"
        };
      }
    }
  }

  // 仅文件名/路径/标签命中但正文未直接出现关键词时，标记 matchedIn 为 title，不伪造正文命中计数
  return {
    snippet: "",
    matchCount: 0,
    matchedIn: titleHits > 0 ? "title" : "title"
  };
}

export function searchVault(
  root: string,
  {
    query,
    subKind,
    category,
    tag,
    limit = 20
  }: { query: string; subKind?: VaultSubKind; category?: VaultListFilters["category"]; tag?: string; limit?: number }
): VaultSearchHit[] {
  const cleanRaw = String(query || "").trim();
  if (!cleanRaw) return [];

  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const fetchLimit = category ? Math.max(safeLimit * 4, 80) : safeLimit * 2;
  const built = buildFtsMatchQueries(cleanRaw);
  const db = getDatabase(root);

  const baseFilters: string[] = ["a.kind = 'file'"];
  const filterParams: SQLInputValue[] = [];

  if (subKind) {
    baseFilters.push("a.sub_kind = ?");
    filterParams.push(subKind);
  }
  if (tag && tag.trim()) {
    baseFilters.push(
      `EXISTS (
        SELECT 1 FROM asset_tags atf
        INNER JOIN tags tf ON tf.id = atf.tag_id
        WHERE atf.asset_id = a.id AND LOWER(tf.name) = LOWER(?)
      )`
    );
    filterParams.push(tag.trim());
  }

  const rowMap = new Map<string, { row: Record<string, unknown>; tier: number }>();
  const addCandidate = (row: Record<string, unknown>, tier: number) => {
    const id = String(row.id);
    const prev = rowMap.get(id);
    if (!prev || tier < prev.tier) {
      rowMap.set(id, { row, tier });
    }
  };

  const hasCategoryCandidate = (): boolean => {
    if (!category) return rowMap.size > 0;
    return Array.from(rowMap.values()).some(
      ({ row }) => describeFileType(String(row.ext || "")).category === category
    );
  };

  const runFtsMatch = (() => {
    if (!built.andQuery && !built.relaxedAndQuery && !built.orQuery) {
      return null;
    }
    const ftsWhere = [...baseFilters, "fts_assets MATCH ?"];
    const ftsSql = `
      SELECT ${ASSET_SELECT_COLUMNS},
             bm25(fts_assets, 0.0, 5.0, 4.0, 3.0, 1.0) AS rank_score
      FROM fts_assets
      INNER JOIN assets a ON a.id = fts_assets.asset_id
      WHERE ${ftsWhere.join(" AND ")}
      ORDER BY rank_score ASC
      LIMIT ?
    `;
    const stmt = db.prepare(ftsSql);
    return (matchExpr: string, take: number) =>
      stmt.all(matchExpr, ...filterParams, take) as Array<Record<string, unknown>>;
  })();

  // 阶段 1：精确词元 AND（要求全部主词元命中，严禁调用 snippet() 扫描大词表）
  if (runFtsMatch && built.andQuery) {
    for (const r of runFtsMatch(built.andQuery, fetchLimit)) {
      addCandidate(r, 1);
    }
  }

  // 阶段 2：多词子串补充检索（覆盖英文局部子串、路径文件名、标签与分词盲区，同样要求全部主词元命中）
  const lowerPhrase = cleanRaw.toLowerCase();
  const subTerms =
    built.primaryTerms.length > 0 ? built.primaryTerms.slice(0, 8) : [lowerPhrase];
  if (rowMap.size < fetchLimit && subTerms.length > 0) {
    const termClauses = subTerms.map(
      () =>
        `(
          instr(LOWER(a.title), ?) > 0
          OR instr(LOWER(a.file_path), ?) > 0
          OR instr(LOWER(a.companion_preview), ?) > 0
          OR EXISTS (
            SELECT 1 FROM asset_tags att
            INNER JOIN tags tt ON tt.id = att.tag_id
            WHERE att.asset_id = a.id AND instr(LOWER(tt.name), ?) > 0
          )
          OR EXISTS (
            SELECT 1 FROM extracted_chunks ec
            WHERE ec.asset_id = a.id
              AND instr(LOWER(substr(ec.raw_text, 1, 60000)), ?) > 0
          )
        )`
    );
    const termParams: SQLInputValue[] = [];
    for (const t of subTerms) {
      termParams.push(t, t, t, t, t);
    }
    const subWhere = [...baseFilters, ...termClauses];
    const subSql = `
      SELECT ${ASSET_SELECT_COLUMNS}, -1.2 AS rank_score
      FROM assets a
      WHERE ${subWhere.join(" AND ")}
      ORDER BY (CASE WHEN instr(LOWER(a.title), ?) > 0 THEN 0 ELSE 1 END) ASC, a.updated_at DESC
      LIMIT ?
    `;
    const subRows = db
      .prepare(subSql)
      .all(...filterParams, ...termParams, subTerms[0], fetchLimit) as Array<Record<string, unknown>>;
    for (const r of subRows) {
      addCandidate(r, 2);
    }
  }

  // 阶段 1.5：宽容 2-gram / 下划线 / 驼峰 AND（仅在精确阶段无命中时触发，避免污染精确结果）
  if (runFtsMatch && !hasCategoryCandidate() && built.relaxedAndQuery) {
    for (const r of runFtsMatch(built.relaxedAndQuery, fetchLimit)) {
      addCandidate(r, 1.5);
    }
  }

  // 阶段 3：宽泛 OR 兜底（仅在前序严格阶段全部零命中时触发，并对多词仅命中单个弱词的结果降噪过滤）
  if (runFtsMatch && !hasCategoryCandidate() && built.orQuery && built.orQuery !== built.andQuery) {
    for (const r of runFtsMatch(built.orQuery, fetchLimit * 2)) {
      addCandidate(r, 3);
    }
  }

  const rawKeywords = lowerPhrase
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const exactKeywords = rawKeywords.length > 0 ? rawKeywords : [lowerPhrase];
  const expandedKeywords = built.expandedTerms.length > 0 ? built.expandedTerms : exactKeywords;

  const minOrMatches = built.primaryTerms.length >= 3 ? 2 : 1;
  const checkFtsOrTerms = built.primaryTerms;
  const tier3ChunkCheckStmt = db.prepare(
    "SELECT 1 AS hit FROM extracted_chunks WHERE asset_id = ? AND instr(LOWER(substr(raw_text, 1, 16000)), ?) > 0 LIMIT 1"
  );

  const candidates: Array<VaultSearchHit & { _tier: number }> = [];
  for (const { row, tier } of rowMap.values()) {
    const mapped = mapBatchedRowToVaultAsset(root, row);
    if (category && mapped.category !== category) continue;

    let tier3OverlapBias = 0;
    if (tier === 3) {
      const metaHay = `${mapped.title} ${mapped.tags.join(" ")} ${mapped.resolvedPath} ${mapped.companionPreview}`.toLowerCase();
      let hitTerms = 0;
      for (const pt of checkFtsOrTerms) {
        if (metaHay.includes(pt) || tier3ChunkCheckStmt.get(mapped.id, pt)) {
          hitTerms += 1;
        }
      }
      if (built.primaryTerms.length >= 3 && hitTerms < minOrMatches) continue;
      tier3OverlapBias =
        built.primaryTerms.length > 0
          ? Number(((hitTerms / built.primaryTerms.length) * 3).toFixed(4))
          : 0;
    }

    const info = inspectHitDetails(db, root, mapped, exactKeywords, expandedKeywords);
    const tierOffset = tier === 1 ? 10 : tier === 1.5 ? 8 : tier === 2 ? 6 : tier3OverlapBias;
    const baseScore = Number((-Number(row.rank_score || 0)).toFixed(4));
    candidates.push({
      id: mapped.id,
      title: mapped.title,
      subKind: mapped.subKind,
      category: mapped.category,
      formatLabel: mapped.formatLabel,
      sourceMode: mapped.sourceMode,
      openMode: mapped.openMode,
      ext: mapped.ext,
      resolvedPath: mapped.resolvedPath,
      indexStatus: mapped.indexStatus,
      tags: mapped.tags,
      fileSize: mapped.fileSize,
      fileMtimeMs: mapped.fileMtimeMs,
      snippet: info.snippet,
      matchCount: info.matchCount,
      matchedIn: info.matchedIn,
      matchedLocator: info.matchedLocator,
      companionPreview: mapped.companionPreview,
      chunkCount: mapped.chunkCount,
      pinned: mapped.pinned,
      pinnedAt: mapped.pinnedAt,
      score: Number((tierOffset + baseScore).toFixed(4)),
      updatedAt: mapped.updatedAt,
      _tier: tier
    });
  }

  candidates.sort((a, b) => {
    if (a._tier !== b._tier) return a._tier - b._tier;
    if (b.score !== a.score) return b.score - a.score;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return candidates.slice(0, safeLimit).map(({ _tier: _ignored, ...rest }) => rest);
}

/** 切换或设置单个文件的置顶状态（不改动 updated_at，取消置顶后自然回到原修改时间顺序） */
export function toggleVaultFilePin(root: string, id: string, pinned?: boolean): VaultAsset {
  const db = getDatabase(root);
  const row = querySingleBatchedRow(db, id);
  if (!row) throw new Error(`Vault file "${id}" not found.`);
  const nextPinned = typeof pinned === "boolean" ? pinned : !Boolean(row.pinned);
  const nextPinnedAt = nextPinned ? new Date().toISOString() : "";
  db.prepare("UPDATE assets SET pinned = ?, pinned_at = ? WHERE id = ?").run(
    nextPinned ? 1 : 0,
    nextPinnedAt,
    id
  );
  const updatedRow = querySingleBatchedRow(db, id);
  if (!updatedRow) throw new Error(`Vault file "${id}" disappeared after pin update.`);
  return mapBatchedRowToVaultAsset(root, updatedRow);
}

export function readFileChunk(
  root: string,
  id: string,
  chunkIndex = 0
): ExtractedChunk & { totalChunks: number; title: string } {
  const db = getDatabase(root);
  const asset = db
    .prepare("SELECT title FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as { title: string } | undefined;
  if (!asset) {
    throw new Error(`Vault file "${id}" not found.`);
  }

  const countRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM extracted_chunks WHERE asset_id = ?")
    .get(id) as { cnt: number } | undefined;
  const totalChunks = countRow?.cnt || 0;

  const row = db
    .prepare(
      "SELECT id, asset_id, chunk_index, locator, raw_text, token_estimate FROM extracted_chunks WHERE asset_id = ? AND chunk_index = ?"
    )
    .get(id, chunkIndex) as
    | { id: number; asset_id: string; chunk_index: number; locator: string; raw_text: string; token_estimate: number }
    | undefined;

  if (!row) {
    throw new Error(`Chunk ${chunkIndex} not found for "${id}" (total chunks: ${totalChunks}).`);
  }

  return {
    id: row.id,
    assetId: row.asset_id,
    chunkIndex: row.chunk_index,
    locator: row.locator,
    rawText: row.raw_text,
    tokenEstimate: row.token_estimate,
    totalChunks,
    title: asset.title
  };
}

function runInImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error if already aborted
    }
    throw err;
  }
}

function normalizeManagedSubDir(raw?: string): string {
  const clean = String(raw || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean) return "";
  const parts = clean.split("/").filter(Boolean);
  for (const seg of parts) {
    if (seg === "." || seg === "..") {
      throw new Error(`非法托管子目录路径：${raw}`);
    }
  }
  return parts.join("/");
}

function sanitizePhysicalFileName(rawName: string, fallbackExt: string): string {
  let name = String(rawName || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
  const normExt = fallbackExt
    ? fallbackExt.startsWith(".")
      ? fallbackExt.toLowerCase()
      : `.${fallbackExt.toLowerCase()}`
    : "";
  if (!name) {
    name = `未命名${normExt}`;
  } else if (normExt && path.extname(name).toLowerCase() !== normExt) {
    name = `${name}${normExt}`;
  }
  const ext = path.extname(name);
  let base = name.slice(0, ext ? name.length - ext.length : name.length).replace(/[ .]+$/, "");
  if (!base) base = "未命名";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = `_${base}`;
  if (base.length > 180) base = base.slice(0, 180);
  return `${base}${ext}`;
}

function resolveUniqueManagedTitle(
  db: DatabaseSync,
  subDir: string,
  baseFileName: string,
  excludeAssetId?: string
): { leafName: string; fullTitle: string; renamed: boolean } {
  const rows = db
    .prepare(
      excludeAssetId
        ? "SELECT title FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND id != ?"
        : "SELECT title FROM assets WHERE kind = 'file' AND source_mode = 'managed'"
    )
    .all(...(excludeAssetId ? [excludeAssetId] : [])) as Array<{ title: string }>;
  const existing = new Set(rows.map((r) => String(r.title).toLowerCase()));
  const withDir = (leaf: string) => (subDir ? `${subDir}/${leaf}` : leaf);

  let leafName = baseFileName;
  let renamed = false;
  for (let i = 2; existing.has(withDir(leafName).toLowerCase()); i += 1) {
    leafName = insertSuffixToName(baseFileName, i);
    renamed = true;
  }
  return { leafName, fullTitle: withDir(leafName), renamed };
}

function resolveUniqueLinkedPath(
  db: DatabaseSync,
  targetDir: string,
  baseFileName: string,
  excludeAssetId?: string
): { destPath: string; fileName: string; renamed: boolean } {
  const rows = db
    .prepare(
      excludeAssetId
        ? "SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked' AND id != ?"
        : "SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'"
    )
    .all(...(excludeAssetId ? [excludeAssetId] : [])) as Array<{ file_path: string }>;
  const trackedKeys = new Set(rows.map((r) => normalizePathKey(r.file_path)));

  let fileName = baseFileName;
  let destPath = path.join(targetDir, fileName);
  let renamed = false;
  for (
    let i = 2;
    fs.existsSync(destPath) || trackedKeys.has(normalizePathKey(destPath));
    i += 1
  ) {
    fileName = insertSuffixToName(baseFileName, i);
    destPath = path.join(targetDir, fileName);
    renamed = true;
  }
  return { destPath, fileName, renamed };
}

function moveFileCrossDevice(src: string, dest: string): void {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EXDEV") {
      fs.copyFileSync(src, dest);
      try {
        fs.unlinkSync(src);
      } catch (unlinkErr) {
        try {
          if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
        } catch {
          // Ignore cleanup failure
        }
        throw new Error(
          `源文件正被其他程序占用或无权限移动，请关闭后再试（${(unlinkErr as Error).message}）`
        );
      }
      return;
    }
    if (code === "EBUSY" || code === "EPERM" || code === "EACCES") {
      throw new Error(`源文件正被其他程序占用或无权限移动，请关闭后再试（${(err as Error).message}）`);
    }
    throw err;
  }
}

function cloneCompanionNoteFile(root: string, fromRelPath: string | null, newAssetId: string): string {
  const newRel = `${COMPANION_DIR}/${newAssetId}.md`;
  if (!fromRelPath) return newRel;
  const fromAbs = path.resolve(root, fromRelPath);
  if (fs.existsSync(fromAbs) && fs.statSync(fromAbs).isFile()) {
    fs.mkdirSync(getCompanionNotesDir(root), { recursive: true });
    fs.copyFileSync(fromAbs, path.resolve(root, newRel));
  }
  return newRel;
}

function resolveTargetDirectoryForOp(
  root: string,
  target: VaultTargetFolder
): { isManaged: true; subDir: string } | { isManaged: false; absDir: string } {
  if (target.sourceMode === "managed") {
    return { isManaged: true, subDir: normalizeManagedSubDir(target.dirPath) };
  }
  const absDir = assertAllowedVaultDirectory(root, String(target.dirPath || ""));
  return { isManaged: false, absDir };
}

function extractAssetTransferNames(
  srcSourceMode: SourceMode,
  srcTitle: string,
  srcExt: string,
  srcResolvedPath: string
): {
  srcManagedSubDir: string;
  managedBaseName: string;
  physicalBaseName: string;
  preserveCustomLinkedTitle: boolean;
} {
  if (srcSourceMode === "managed") {
    const slashIdx = srcTitle.lastIndexOf("/");
    const srcManagedSubDir = slashIdx > 0 ? normalizeManagedSubDir(srcTitle.slice(0, slashIdx)) : "";
    const leafTitle = slashIdx >= 0 ? srcTitle.slice(slashIdx + 1) : srcTitle;
    return {
      srcManagedSubDir,
      managedBaseName: leafTitle,
      physicalBaseName: sanitizePhysicalFileName(leafTitle, srcExt),
      preserveCustomLinkedTitle: false
    };
  }
  const diskBase = path.basename(srcResolvedPath) || sanitizePhysicalFileName(srcTitle, srcExt);
  return {
    srcManagedSubDir: "",
    managedBaseName: diskBase,
    physicalBaseName: diskBase,
    preserveCustomLinkedTitle: !srcTitle.includes("/") && srcTitle !== diskBase
  };
}

function loadChunksAndBodyForFts(
  db: DatabaseSync,
  assetId: string
): {
  chunks: Array<{ chunk_index: number; locator: string; raw_text: string; token_estimate: number }>;
  fullBody: string;
} {
  const chunks = db
    .prepare(
      "SELECT chunk_index, locator, raw_text, token_estimate FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC"
    )
    .all(assetId) as Array<{
    chunk_index: number;
    locator: string;
    raw_text: string;
    token_estimate: number;
  }>;
  return {
    chunks,
    fullBody: chunks.map((c) => c.raw_text).join("\n\n")
  };
}

/**
 * 移动已有文件到目标文件夹（类似 VS Code 拖拽移动）：
 * - 同步迁移物理文件位置（managed<->linked 全组合）并原位更新 SQLite + FTS5 索引
 * - 完整保留 id、置顶状态、标签、伴生备注及已提取文本/多模态分片
 */
export async function moveVaultFileToFolder(
  root: string,
  payload: MoveVaultFilePayload
): Promise<MoveVaultFileResult> {
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const row = querySingleBatchedRow(db, payload.id);
    if (!row) {
      throw new Error(`Vault file "${payload.id}" not found.`);
    }

    const srcAsset = mapBatchedRowToVaultAsset(root, row);
    const srcMode = srcAsset.sourceMode;
    const srcResolved = srcAsset.resolvedPath;
    if (!fs.existsSync(srcResolved) || !fs.statSync(srcResolved).isFile()) {
      throw new Error("原文件不存在或已断链，请先重新关联原件后再移动");
    }

    const resolvedTarget = resolveTargetDirectoryForOp(root, payload.target);
    const names = extractAssetTransferNames(srcMode, srcAsset.title, srcAsset.ext, srcResolved);

    // 同目录移动视为无操作（不产生 (2) 副本或误删自身）
    if (srcMode === "managed" && resolvedTarget.isManaged) {
      if (names.srcManagedSubDir.toLowerCase() === resolvedTarget.subDir.toLowerCase()) {
        return {
          asset: srcAsset,
          moved: false,
          unchanged: true,
          previousPath: srcResolved,
          newPath: srcResolved
        };
      }
    } else if (srcMode === "linked" && !resolvedTarget.isManaged) {
      if (normalizePathKey(path.dirname(srcResolved)) === normalizePathKey(resolvedTarget.absDir)) {
        return {
          asset: srcAsset,
          moved: false,
          unchanged: true,
          previousPath: srcResolved,
          newPath: srcResolved
        };
      }
    }

    const now = new Date().toISOString();
    const { fullBody } = loadChunksAndBodyForFts(db, srcAsset.id);
    const companionText = readCompanionContent(root, srcAsset.companionNotePath);
    let newPath = srcResolved;
    let renamedFrom: string | undefined;

    if (srcMode === "managed" && resolvedTarget.isManaged) {
      // managed -> managed：物理 blob 留在 blobs/，仅原位更新虚拟目录前缀与 FTS 标题索引
      const unique = resolveUniqueManagedTitle(
        db,
        resolvedTarget.subDir,
        names.managedBaseName,
        srcAsset.id
      );
      if (unique.renamed) renamedFrom = names.managedBaseName;
      runInImmediateTransaction(db, () => {
        db.prepare("UPDATE assets SET title = ?, updated_at = ? WHERE id = ?").run(
          unique.fullTitle,
          now,
          srcAsset.id
        );
        upsertFtsEntry(db, srcAsset.id, {
          title: unique.fullTitle,
          tags: srcAsset.tags,
          companion: companionText,
          body: fullBody
        });
      });
    } else if (srcMode === "linked" && !resolvedTarget.isManaged) {
      // linked -> linked：跨目录物理移动（含 EXDEV 跨盘符降级），再原子更新外链路径与 FTS
      const unique = resolveUniqueLinkedPath(
        db,
        resolvedTarget.absDir,
        names.physicalBaseName,
        srcAsset.id
      );
      if (unique.renamed) renamedFrom = names.physicalBaseName;
      const nextTitle =
        !unique.renamed && names.preserveCustomLinkedTitle ? srcAsset.title : unique.fileName;

      markInternalVaultFsPaths([srcResolved, unique.destPath]);
      moveFileCrossDevice(srcResolved, unique.destPath);
      const destStat = fs.statSync(unique.destPath);
      newPath = unique.destPath;

      try {
        runInImmediateTransaction(db, () => {
          db.prepare(
            "UPDATE assets SET file_path = ?, title = ?, file_size = ?, file_mtime_ms = ?, updated_at = ? WHERE id = ?"
          ).run(unique.destPath, nextTitle, destStat.size, Math.round(destStat.mtimeMs), now, srcAsset.id);
          upsertFtsEntry(db, srcAsset.id, {
            title: nextTitle,
            tags: srcAsset.tags,
            companion: companionText,
            body: fullBody
          });
        });
      } catch (dbErr) {
        try {
          if (fs.existsSync(unique.destPath) && !fs.existsSync(srcResolved)) {
            moveFileCrossDevice(unique.destPath, srcResolved);
          }
        } catch {
          // Best-effort rollback
        }
        throw dbErr;
      }
    } else if (srcMode === "managed" && !resolvedTarget.isManaged) {
      // managed -> linked：将托管副本物理写到外部目标目录，切换为 linked 并清理旧 blob
      const unique = resolveUniqueLinkedPath(
        db,
        resolvedTarget.absDir,
        names.physicalBaseName,
        srcAsset.id
      );
      if (unique.renamed) renamedFrom = names.physicalBaseName;
      markInternalVaultFsPaths([unique.destPath]);
      fs.copyFileSync(srcResolved, unique.destPath);
      const destStat = fs.statSync(unique.destPath);
      newPath = unique.destPath;

      try {
        runInImmediateTransaction(db, () => {
          db.prepare(
            `UPDATE assets
             SET source_mode = 'linked', file_path = ?, title = ?, file_size = ?, file_mtime_ms = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            unique.destPath,
            unique.fileName,
            destStat.size,
            Math.round(destStat.mtimeMs),
            now,
            srcAsset.id
          );
          upsertFtsEntry(db, srcAsset.id, {
            title: unique.fileName,
            tags: srcAsset.tags,
            companion: companionText,
            body: fullBody
          });
        });
      } catch (dbErr) {
        try {
          if (fs.existsSync(unique.destPath)) fs.rmSync(unique.destPath, { force: true });
        } catch {
          // Ignore rollback failure
        }
        throw dbErr;
      }

      const blobsRootPrefix = path.resolve(getBlobsDir(root)) + path.sep;
      if (srcResolved.startsWith(blobsRootPrefix) && fs.existsSync(srcResolved)) {
        try {
          fs.rmSync(srcResolved, { force: true });
        } catch {
          // 旧 blob 清理失败不影响已切换完成的新记录
        }
      }
    } else if (srcMode === "linked" && resolvedTarget.isManaged) {
      // linked -> managed：物理拷贝进入 blobs/ 并删去原外链目录文件（防止被目录监听重复捡回）
      const unique = resolveUniqueManagedTitle(
        db,
        resolvedTarget.subDir,
        names.managedBaseName,
        srcAsset.id
      );
      if (unique.renamed) renamedFrom = names.managedBaseName;

      fs.mkdirSync(getBlobsDir(root), { recursive: true });
      const relBlob = `${BLOBS_DIR}/${srcAsset.id}${srcAsset.ext}`;
      const destBlob = path.resolve(root, relBlob);
      markInternalVaultFsPaths([srcResolved]);
      fs.copyFileSync(srcResolved, destBlob);
      const destStat = fs.statSync(destBlob);
      newPath = destBlob;

      try {
        fs.unlinkSync(srcResolved);
      } catch (unlinkErr) {
        fs.rmSync(destBlob, { force: true });
        throw new Error(
          `源文件正被其他程序占用或无权限移出，请关闭后再试（${(unlinkErr as Error).message}）`
        );
      }

      try {
        runInImmediateTransaction(db, () => {
          db.prepare(
            `UPDATE assets
             SET source_mode = 'managed', file_path = ?, title = ?, file_size = ?, file_mtime_ms = ?, updated_at = ?
             WHERE id = ?`
          ).run(relBlob, unique.fullTitle, destStat.size, Math.round(destStat.mtimeMs), now, srcAsset.id);
          upsertFtsEntry(db, srcAsset.id, {
            title: unique.fullTitle,
            tags: srcAsset.tags,
            companion: companionText,
            body: fullBody
          });
        });
      } catch (dbErr) {
        try {
          if (!fs.existsSync(srcResolved) && fs.existsSync(destBlob)) {
            fs.copyFileSync(destBlob, srcResolved);
          }
          fs.rmSync(destBlob, { force: true });
        } catch {
          // Best-effort rollback
        }
        throw dbErr;
      }
    }

    const updatedRow = querySingleBatchedRow(db, srcAsset.id);
    if (!updatedRow) {
      throw new Error(`Vault file "${srcAsset.id}" disappeared after move.`);
    }
    return {
      asset: mapBatchedRowToVaultAsset(root, updatedRow),
      moved: true,
      previousPath: srcResolved,
      newPath,
      renamedFrom
    };
  });
}

/**
 * 物理复制文件台已有文件到目标文件夹（用于 Ctrl+C/Ctrl+V 或 Ctrl+拖拽）：
 * - 支持同目录生成「名称 (2).ext」独立副本及跨托管/外链模式物理拷贝
 * - 完整克隆标签、伴生备注及文本/多模态解析分片，新副本默认取消置顶
 */
export async function copyVaultFileToFolder(
  root: string,
  payload: CopyVaultFilePayload
): Promise<VaultAsset> {
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const row = querySingleBatchedRow(db, payload.id);
    if (!row) {
      throw new Error(`Vault file "${payload.id}" not found.`);
    }

    const srcAsset = mapBatchedRowToVaultAsset(root, row);
    const srcResolved = srcAsset.resolvedPath;
    if (!fs.existsSync(srcResolved) || !fs.statSync(srcResolved).isFile()) {
      throw new Error("原文件不存在或已断链，无法复制");
    }

    const resolvedTarget = resolveTargetDirectoryForOp(root, payload.target);
    const names = extractAssetTransferNames(
      srcAsset.sourceMode,
      srcAsset.title,
      srcAsset.ext,
      srcResolved
    );
    const newId = generateDocId();
    const now = new Date().toISOString();

    let nextStoredPath = "";
    let nextTitle = "";
    let destResolved = "";

    if (resolvedTarget.isManaged) {
      const unique = resolveUniqueManagedTitle(db, resolvedTarget.subDir, names.managedBaseName);
      nextTitle = unique.fullTitle;
      fs.mkdirSync(getBlobsDir(root), { recursive: true });
      nextStoredPath = `${BLOBS_DIR}/${newId}${srcAsset.ext}`;
      destResolved = path.resolve(root, nextStoredPath);
      fs.copyFileSync(srcResolved, destResolved);
    } else {
      const unique = resolveUniqueLinkedPath(db, resolvedTarget.absDir, names.physicalBaseName);
      nextStoredPath = unique.destPath;
      destResolved = unique.destPath;
      nextTitle = unique.fileName;
      markInternalVaultFsPaths([destResolved]);
      fs.copyFileSync(srcResolved, destResolved);
    }

    const destStat = fs.statSync(destResolved);
    const newCompRel = cloneCompanionNoteFile(root, srcAsset.companionNotePath, newId);
    const companionText = readCompanionContent(root, newCompRel);
    const { chunks, fullBody } = loadChunksAndBodyForFts(db, srcAsset.id);

    try {
      runInImmediateTransaction(db, () => {
        db.prepare(
          `INSERT INTO assets (
            id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
            companion_note_path, companion_preview, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
            index_status, index_error, pinned, pinned_at, created_at, updated_at
          ) VALUES (?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, '', ?, ?)`
        ).run(
          newId,
          srcAsset.subKind,
          nextTitle,
          srcAsset.summary,
          resolvedTarget.isManaged ? "managed" : "linked",
          srcAsset.openMode,
          nextStoredPath,
          srcAsset.ext,
          newCompRel,
          srcAsset.companionPreview,
          destStat.size,
          Math.round(destStat.mtimeMs),
          srcAsset.contentHash || computeFileHash(destResolved, destStat),
          srcAsset.indexStatus,
          srcAsset.indexError || "",
          now,
          now
        );

        const insertChunk = db.prepare(
          "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
        );
        for (const chunk of chunks) {
          insertChunk.run(newId, chunk.chunk_index, chunk.locator, chunk.raw_text, chunk.token_estimate);
        }

        replaceAssetTags(db, newId, srcAsset.tags);
        upsertFtsEntry(db, newId, {
          title: nextTitle,
          tags: srcAsset.tags,
          companion: companionText,
          body: fullBody
        });
      });
    } catch (dbErr) {
      try {
        if (fs.existsSync(destResolved)) fs.rmSync(destResolved, { force: true });
        const compAbs = path.resolve(root, newCompRel);
        if (fs.existsSync(compAbs)) fs.rmSync(compAbs, { force: true });
      } catch {
        // Ignore cleanup failure
      }
      throw dbErr;
    }

    const copiedRow = querySingleBatchedRow(db, newId);
    if (!copiedRow) {
      throw new Error(`Copied vault file "${newId}" could not be reloaded.`);
    }
    return mapBatchedRowToVaultAsset(root, copiedRow);
  });
}

function resolveUniqueManagedFolderPrefix(
  db: DatabaseSync,
  parentSubDir: string,
  baseFolderName: string
): string {
  const cleanName = sanitizePhysicalFileName(baseFolderName, "");
  const rows = db
    .prepare("SELECT title FROM assets WHERE kind = 'file' AND source_mode = 'managed'")
    .all() as Array<{ title: string }>;
  const lowerTitles = rows.map((r) => String(r.title).toLowerCase());

  const makePrefix = (name: string) => (parentSubDir ? `${parentSubDir}/${name}` : name);
  let candidateName = cleanName;
  for (let i = 2; ; i += 1) {
    const prefixLower = `${makePrefix(candidateName).toLowerCase()}/`;
    const occupied = lowerTitles.some((t) => t.startsWith(prefixLower) || t === makePrefix(candidateName).toLowerCase());
    if (!occupied) return makePrefix(candidateName);
    candidateName = `${cleanName} (${i})`;
  }
}

function resolveUniqueLinkedSubdir(parentDir: string, folderName: string): { dirPath: string; name: string } {
  const cleanName = sanitizePhysicalFileName(folderName, "");
  let candidateName = cleanName;
  let candidatePath = path.join(parentDir, candidateName);
  for (let i = 2; fs.existsSync(candidatePath); i += 1) {
    candidateName = `${cleanName} (${i})`;
    candidatePath = path.join(parentDir, candidateName);
  }
  return { dirPath: candidatePath, name: candidateName };
}

/**
 * 将外部磁盘路径列表（文件或文件夹）物理复制到目标文件夹下并建立索引：
 * - 选中本地托管库或其虚拟子目录：物理拷贝至 blobs/ 并以对应目录前缀入库
 * - 选中外链真实目录：物理拷贝文件/目录到目标 OS 文件夹内，并原地纳管建索引（防监听回环）
 */
export async function copyPathsToVaultFolder(
  root: string,
  payload: CopyPathsToFolderPayload
): Promise<{ imported: VaultAsset[]; skipped: string[]; folderCount: number }> {
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const resolvedTarget = resolveTargetDirectoryForOp(root, payload.target);
    const recursive = payload.recursive !== false;
    const imported: VaultAsset[] = [];
    const skipped: string[] = [];
    let folderCount = 0;

    for (const raw of payload.paths) {
      const candidate = normalizeCandidatePath(raw);
      if (!candidate) continue;
      const abs = path.resolve(candidate);
      if (!fs.existsSync(abs)) {
        skipped.push(candidate);
        continue;
      }

      const stat = fs.statSync(abs);
      if (stat.isFile()) {
        const baseName = path.basename(abs);
        if (isSkippedNoiseFile(baseName)) continue;
        try {
          if (resolvedTarget.isManaged) {
            const unique = resolveUniqueManagedTitle(db, resolvedTarget.subDir, baseName);
            const asset = await ingestVaultFile(root, {
              sourcePath: abs,
              sourceMode: "managed",
              title: unique.fullTitle,
              tags: payload.tags
            });
            imported.push(asset);
          } else {
            const unique = resolveUniqueLinkedPath(db, resolvedTarget.absDir, baseName);
            markInternalVaultFsPaths([unique.destPath]);
            fs.copyFileSync(abs, unique.destPath);
            const asset = await ingestVaultFile(root, {
              sourcePath: unique.destPath,
              sourceMode: "linked",
              title: unique.fileName,
              tags: payload.tags
            });
            imported.push(asset);
          }
        } catch {
          skipped.push(abs);
        }
        continue;
      }

      if (stat.isDirectory()) {
        folderCount += 1;
        const srcFolderName = path.basename(abs) || "文件夹";
        const expanded = expandVaultInputPaths([abs], { recursive });
        const folderTags = [...new Set([...(payload.tags || []), srcFolderName].filter(Boolean))];

        if (resolvedTarget.isManaged) {
          const folderPrefix = resolveUniqueManagedFolderPrefix(
            db,
            resolvedTarget.subDir,
            srcFolderName
          );
          for (const entry of expanded.files) {
            const relPosix = (entry.relSubPath || path.basename(entry.filePath)).replace(/\\/g, "/");
            const desiredTitle = `${folderPrefix}/${relPosix}`;
            try {
              const asset = await ingestVaultFile(root, {
                sourcePath: entry.filePath,
                sourceMode: "managed",
                title: desiredTitle,
                tags: folderTags
              });
              imported.push(asset);
            } catch {
              skipped.push(entry.filePath);
            }
          }
        } else {
          // 防止把父目录复制到自身或子目录下引发无限递归
          const srcKey = normalizePathKey(abs);
          const dstKey = normalizePathKey(resolvedTarget.absDir);
          const srcBoundary = srcKey.endsWith(path.sep) ? srcKey : `${srcKey}${path.sep}`;
          if (dstKey === srcKey || dstKey.startsWith(srcBoundary)) {
            throw new Error(`不能将文件夹「${srcFolderName}」复制到其自身或子目录中`);
          }

          const destRoot = resolveUniqueLinkedSubdir(resolvedTarget.absDir, srcFolderName);
          const plannedCopies: Array<{ src: string; dest: string; title: string }> = [];
          const suppressPaths: string[] = [destRoot.dirPath];

          for (const entry of expanded.files) {
            const relPosix = (entry.relSubPath || path.basename(entry.filePath)).replace(/\\/g, "/");
            const destFile = path.resolve(destRoot.dirPath, ...relPosix.split("/").filter(Boolean));
            suppressPaths.push(destFile, path.dirname(destFile));
            plannedCopies.push({
              src: entry.filePath,
              dest: destFile,
              title: `${destRoot.name}/${relPosix}`
            });
          }

          markInternalVaultFsPaths(suppressPaths);
          fs.mkdirSync(destRoot.dirPath, { recursive: true });
          for (const item of plannedCopies) {
            try {
              fs.mkdirSync(path.dirname(item.dest), { recursive: true });
              fs.copyFileSync(item.src, item.dest);
              const asset = await ingestVaultFile(root, {
                sourcePath: item.dest,
                sourceMode: "linked",
                title: item.title,
                tags: folderTags
              });
              imported.push(asset);
            } catch {
              skipped.push(item.src);
            }
          }
        }
      }
    }

    return { imported, skipped, folderCount };
  });
}

/**
 * 将剪贴板或浏览器的内存字节流文件（例如截图）直接落盘到目标文件夹并入库。
 */
export async function copyBuffersToVaultFolder(
  root: string,
  payload: CopyBuffersToFolderPayload
): Promise<VaultAsset[]> {
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const resolvedTarget = resolveTargetDirectoryForOp(root, payload.target);
    const results: VaultAsset[] = [];

    for (const item of payload.files) {
      const safeName = sanitizePhysicalFileName(item.fileName || "pasted.bin", path.extname(item.fileName || ""));
      const buf = Buffer.from(item.base64, "base64");

      if (resolvedTarget.isManaged) {
        const unique = resolveUniqueManagedTitle(db, resolvedTarget.subDir, safeName);
        const tmpPath = path.join(
          os.tmpdir(),
          `myvibe_buf_${Date.now()}_${randomBytes(3).toString("hex")}${path.extname(safeName)}`
        );
        try {
          fs.writeFileSync(tmpPath, buf);
          const asset = await ingestVaultFile(root, {
            sourcePath: tmpPath,
            sourceMode: "managed",
            title: unique.fullTitle,
            tags: payload.tags
          });
          results.push(asset);
        } finally {
          fs.rmSync(tmpPath, { force: true });
        }
      } else {
        const unique = resolveUniqueLinkedPath(db, resolvedTarget.absDir, safeName);
        markInternalVaultFsPaths([unique.destPath]);
        fs.writeFileSync(unique.destPath, buf);
        const asset = await ingestVaultFile(root, {
          sourcePath: unique.destPath,
          sourceMode: "linked",
          title: unique.fileName,
          tags: payload.tags
        });
        results.push(asset);
      }
    }
    return results;
  });
}
