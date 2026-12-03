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
import { fileURLToPath } from "node:url";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { buildFtsMatchQueries, getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import { classifyExtension } from "../extractors/extractText.js";
import { describeFileType } from "../extractors/fileTypes.js";
import { isLocalOcrTargetExt, runLocalOcrOnFile } from "../extractors/localOcr.js";
import { buildVaultRichPreview } from "../extractors/renderPreview.js";
import { extractFileInBackground } from "../extractors/workerRunner.js";
import type {
  CreatedVaultFolder,
  ExtractedChunk,
  IndexStatus,
  SmartRelocateResult,
  SourceMode,
  VaultAsset,
  VaultBatchOcrResult,
  VaultFileDetail,
  VaultHealthReport,
  VaultListFilters,
  VaultOcrFileResult,
  VaultSearchHit,
  VaultSubKind,
  WatchedVaultFolder
} from "../schemas/index.js";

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

/** 清理用户复制粘贴的路径字符串（剥离首尾引号、`file://` URI 前缀与空白符） */
export function normalizeCandidatePath(raw: string): string {
  let s = String(raw || "").trim();
  if (!s) return "";
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("file://")) {
    try {
      s = fileURLToPath(s);
    } catch {
      return "";
    }
  }
  if (s.includes("\0")) return "";
  return s;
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
  const extracted = await extractFileInBackground(resolvedPath);
  const now = new Date().toISOString();
  const contentHash = computeFileHash(resolvedPath, stat);

  db.prepare(
    `UPDATE assets
     SET file_size = ?, file_mtime_ms = ?, content_hash = ?, index_status = ?, index_error = ?, updated_at = ?
     WHERE id = ?`
  ).run(stat.size, Math.round(stat.mtimeMs), contentHash, extracted.indexStatus, extracted.errorMessage || "", now, id);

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
    ORDER BY a.updated_at DESC, a.title ASC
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

function normalizePathKey(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** 登记外部受监听目录（存在则刷新标签与递归设置） */
export function registerWatchedFolder(
  root: string,
  dirPath: string,
  { tags = [], recursive = true }: { tags?: string[]; recursive?: boolean } = {}
): WatchedVaultFolder {
  const absDir = path.resolve(normalizeCandidatePath(dirPath));
  if (!absDir || !fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Watched directory does not exist: "${absDir}"`);
  }
  const db = getDatabase(root);
  const now = new Date().toISOString();
  const cleanTags = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))];
  const existing = db
    .prepare("SELECT created_at FROM watched_folders WHERE dir_path = ?")
    .get(absDir) as { created_at: string } | undefined;

  db.prepare(
    `INSERT OR REPLACE INTO watched_folders (
      dir_path, tags_json, recursive, enabled, last_synced_at, created_at
    ) VALUES (?, ?, ?, 1, ?, ?)`
  ).run(absDir, JSON.stringify(cleanTags), recursive ? 1 : 0, now, existing?.created_at || now);

  return {
    dirPath: absDir,
    tags: cleanTags,
    recursive,
    enabled: true,
    lastSyncedAt: now,
    createdAt: existing?.created_at || now
  };
}

/** 列出当前所有已登记的外部监听目录 */
export function listWatchedFolders(root: string): WatchedVaultFolder[] {
  const db = getDatabase(root);
  const rows = db
    .prepare("SELECT dir_path, tags_json, recursive, enabled, last_synced_at, created_at FROM watched_folders ORDER BY created_at DESC")
    .all() as Array<{
    dir_path: string;
    tags_json: string;
    recursive: number;
    enabled: number;
    last_synced_at: string;
    created_at: string;
  }>;

  return rows.map((r) => {
    let parsedTags: string[] = [];
    try {
      const arr = JSON.parse(r.tags_json || "[]") as unknown;
      if (Array.isArray(arr)) parsedTags = arr.map((x) => String(x));
    } catch {
      parsedTags = [];
    }
    return {
      dirPath: r.dir_path,
      tags: parsedTags,
      recursive: Boolean(r.recursive),
      enabled: Boolean(r.enabled),
      lastSyncedAt: r.last_synced_at,
      createdAt: r.created_at
    };
  });
}

/** 取消监听指定外部目录（保留已入库文件索引，仅移除监听登记） */
export function removeWatchedFolder(root: string, dirPath: string): { removed: boolean } {
  const db = getDatabase(root);
  const absDir = path.resolve(normalizeCandidatePath(dirPath));
  const res = db.prepare("DELETE FROM watched_folders WHERE dir_path = ?").run(absDir);
  return { removed: Number(res.changes || 0) > 0 };
}

/** 扫描所有已登记外链监听目录并增量入库磁盘新增文件 */
export async function syncWatchedFolders(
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

/** 全量巡检文件台原件状态：更新断链标记、对修改文件增量重建索引，并同步监听外链目录新增文件 */
export async function refreshVaultHealth(root: string): Promise<VaultHealthReport> {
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
    if (
      row.index_status === "missing_source" ||
      stat.size !== Number(row.file_size || 0) ||
      Math.round(stat.mtimeMs) !== Number(row.file_mtime_ms || 0)
    ) {
      await reindexExistingAsset(db, root, row, resolvedPath, stat);
      reindexed += 1;
    }
  }

  const synced = await syncWatchedFolders(root);
  return {
    checked,
    missing,
    reindexed,
    added: synced.added,
    watchedFolders: synced.watchedFolders
  };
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

  if (payload.sourceMode === "managed") {
    const subDir = String(payload.dirPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const db = getDatabase(root);
    const existingRows = db
      .prepare("SELECT title FROM assets WHERE kind = 'file' AND source_mode = 'managed'")
      .all() as Array<{ title: string }>;
    const existing = new Set(existingRows.map((r) => String(r.title).toLowerCase()));
    const withDir = (n: string) => (subDir ? `${subDir}/${n}` : n);
    let candidate = fileName;
    for (let i = 2; existing.has(withDir(candidate).toLowerCase()); i += 1) {
      candidate = insertSuffixToName(fileName, i);
    }
    const tmpPath = path.join(
      os.tmpdir(),
      `myvibe_new_${Date.now()}_${randomBytes(3).toString("hex")}${path.extname(fileName)}`
    );
    try {
      fs.writeFileSync(tmpPath, content, "utf8");
      return await ingestVaultFile(root, {
        sourcePath: tmpPath,
        sourceMode: "managed",
        title: withDir(candidate)
      });
    } finally {
      fs.rmSync(tmpPath, { force: true });
    }
  }

  // linked：直接写入外部真实目录
  const dir = path.resolve(String(payload.dirPath || ""));
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`目标文件夹不存在或不可访问：${dir || "(未指定)"}`);
  }
  let candidate = fileName;
  for (let i = 2; fs.existsSync(path.join(dir, candidate)); i += 1) {
    candidate = insertSuffixToName(fileName, i);
  }
  const target = path.join(dir, candidate);
  fs.writeFileSync(target, content, "utf8");
  return await ingestVaultFile(root, {
    sourcePath: target,
    sourceMode: "linked",
    title: candidate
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

/** 从原始分段文本中快速截取命中关键词前后的可读摘要、统计命中次数并记录所在页码/工作表定位器 */
function inspectHitDetails(
  db: DatabaseSync,
  mapped: VaultAsset,
  keywords: string[]
): {
  snippet: string;
  matchCount: number;
  matchedIn: "title" | "content" | "remark";
  matchedLocator?: string;
} {
  const findExcerpt = (source: string): string | null => {
    const clean = source.replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const lower = clean.toLowerCase();
    let bestIdx = -1;
    for (const kw of keywords) {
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

  const titleHits = countKeywordOccurrences(`${mapped.title} ${mapped.tags.join(" ")}`, keywords);
  const remarkHits = countKeywordOccurrences(mapped.companionPreview, keywords);

  const samples = db
    .prepare(
      "SELECT locator, substr(raw_text, 1, 16000) AS sample FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC LIMIT 12"
    )
    .all(mapped.id) as Array<{ locator: string; sample: string }>;

  let bodyHits = 0;
  let bodySnippet: string | null = null;
  let matchedLocator: string | undefined;

  for (const row of samples) {
    const txt = row.sample || "";
    const c = countKeywordOccurrences(txt, keywords);
    if (c > 0) {
      bodyHits += c;
      if (!bodySnippet) {
        bodySnippet = findExcerpt(txt);
        matchedLocator = row.locator || undefined;
      }
    }
  }

  const contentMatches = Math.min(999, bodyHits + remarkHits);

  if (bodySnippet) {
    return {
      snippet: bodySnippet,
      matchCount: Math.max(1, contentMatches),
      matchedIn: "content",
      matchedLocator
    };
  }

  if (mapped.companionPreview) {
    const compExcerpt = findExcerpt(mapped.companionPreview);
    if (compExcerpt) {
      return {
        snippet: compExcerpt,
        matchCount: Math.max(1, contentMatches),
        matchedIn: "remark"
      };
    }
  }

  // 仅文件名/标签命中但正文未直接出现关键词时，不伪造正文命中计数与摘要框
  return {
    snippet: "",
    matchCount: 0,
    matchedIn: titleHits > 0 ? "title" : "content"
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

  const { andQuery, orQuery } = buildFtsMatchQueries(cleanRaw);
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

  const rowMap = new Map<string, Record<string, unknown>>();

  // 阶段 1：毫秒级 FTS5 BM25 词元排序检索（严禁调用 snippet() 扫描大词表）
  if (andQuery || orQuery) {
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
    const runMatch = (matchExpr: string) =>
      stmt.all(matchExpr, ...filterParams, limit) as Array<Record<string, unknown>>;

    let ftsRows = andQuery ? runMatch(andQuery) : [];
    if (ftsRows.length === 0 && orQuery && orQuery !== andQuery) {
      ftsRows = runMatch(orQuery);
    }
    for (const r of ftsRows) {
      rowMap.set(String(r.id), r);
    }
  }

  // 阶段 2：精确子串补充检索（覆盖单字、英文局部子串、数字/IP/符号等 FTS 分词盲区）
  const lowerPhrase = cleanRaw.toLowerCase();
  if (rowMap.size < limit) {
    const remain = limit - rowMap.size;
    const subWhere = [
      ...baseFilters,
      `(
        instr(LOWER(a.title), ?) > 0
        OR instr(LOWER(a.companion_preview), ?) > 0
        OR EXISTS (
          SELECT 1 FROM extracted_chunks ec
          WHERE ec.asset_id = a.id
            AND instr(LOWER(substr(ec.raw_text, 1, 60000)), ?) > 0
        )
      )`
    ];
    const subSql = `
      SELECT ${ASSET_SELECT_COLUMNS}, -1.2 AS rank_score
      FROM assets a
      WHERE ${subWhere.join(" AND ")}
      ORDER BY (CASE WHEN instr(LOWER(a.title), ?) > 0 THEN 0 ELSE 1 END) ASC, a.updated_at DESC
      LIMIT ?
    `;
    const subRows = db
      .prepare(subSql)
      .all(...filterParams, lowerPhrase, lowerPhrase, lowerPhrase, lowerPhrase, remain + 10) as Array<
      Record<string, unknown>
    >;
    for (const r of subRows) {
      const id = String(r.id);
      if (!rowMap.has(id)) {
        rowMap.set(id, r);
        if (rowMap.size >= limit) break;
      }
    }
  }

  const rawKeywords = lowerPhrase
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const keywords = rawKeywords.length > 0 ? rawKeywords : [lowerPhrase];

  const hits = [...rowMap.values()].map((r) => {
    const mapped = mapBatchedRowToVaultAsset(root, r);
    const info = inspectHitDetails(db, mapped, keywords);
    return {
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
      score: Number((-Number(r.rank_score || 0)).toFixed(4)),
      updatedAt: mapped.updatedAt
    };
  });

  return category ? hits.filter((h) => h.category === category) : hits;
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

const VAULT_FOLDERS_FILENAME = "vault-folders.json";

function sanitizeCustomFolderName(raw: string): string {
  const name = String(raw || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .trim()
    .replace(/[ .]+$/, "");
  if (!name) throw new Error("文件夹名不能为空或只含非法字符");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return `_${name}`;
  return name;
}

function buildCustomFolderKey(mode: SourceMode, dirPath: string): string {
  return `${mode}:${String(dirPath || "").replace(/\\/g, "/").toLowerCase()}`;
}

/** 读取已登记的自定义文件夹清单（用于在侧栏保留空目录并展示嵌套层级） */
export function listVaultCustomFolders(root: string): CreatedVaultFolder[] {
  const filePath = path.join(path.resolve(root), VAULT_FOLDERS_FILENAME);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as CreatedVaultFolder[]) : [];
  } catch {
    return [];
  }
}

/** 在本地托管库或外部目录内新建子文件夹，并持久化登记到 vault-folders.json */
export function createVaultCustomFolder(
  root: string,
  payload: { sourceMode: SourceMode; parentDirPath?: string; name: string }
): CreatedVaultFolder {
  const resolvedRoot = path.resolve(root);
  fs.mkdirSync(resolvedRoot, { recursive: true });
  const list = listVaultCustomFolders(resolvedRoot);
  const name = sanitizeCustomFolderName(payload.name);

  let entry: CreatedVaultFolder;
  if (payload.sourceMode === "linked") {
    const parent = path.resolve(normalizeCandidatePath(payload.parentDirPath || ""));
    if (!parent || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
      throw new Error(`父文件夹不存在或不可访问：${parent || "(未指定)"}`);
    }
    const target = path.join(parent, name);
    if (fs.existsSync(target)) {
      throw new Error(`同名文件夹已存在：${name}`);
    }
    fs.mkdirSync(target);
    entry = {
      key: buildCustomFolderKey("linked", target),
      name,
      parentKey: buildCustomFolderKey("linked", parent),
      sourceMode: "linked",
      dirPath: target
    };
  } else {
    const parentV = String(payload.parentDirPath || "")
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    const virtual = parentV ? `${parentV}/${name}` : name;
    entry = {
      key: buildCustomFolderKey("managed", virtual),
      name,
      parentKey: parentV ? buildCustomFolderKey("managed", parentV) : "managed:__root",
      sourceMode: "managed",
      dirPath: virtual
    };
  }

  if (!list.some((f) => f.key === entry.key)) {
    list.push(entry);
    fs.writeFileSync(path.join(resolvedRoot, VAULT_FOLDERS_FILENAME), JSON.stringify(list), "utf8");
  }
  return entry;
}

/**
 * 移除已登记的空自定义文件夹（托管虚目录或空白外链子目录）：
 * - 若文件夹下仍存在任何已入库文件，则拒绝移除以防误操作
 * - 对物理存在的空外链目录顺便安全清理空壳文件夹（绝不递归删除非空目录）
 */
export function deleteVaultCustomFolder(
  root: string,
  key: string
): { deleted: boolean; removedCount: number } {
  const resolvedRoot = path.resolve(root);
  const targetKey = String(key || "").trim().toLowerCase();
  if (!targetKey) return { deleted: false, removedCount: 0 };

  const list = listVaultCustomFolders(resolvedRoot);
  const target = list.find((f) => f.key.toLowerCase() === targetKey);
  if (!target) return { deleted: false, removedCount: 0 };

  const db = getDatabase(resolvedRoot);
  const normDir = (d: string) => d.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase();

  let toRemove: CreatedVaultFolder[];
  if (target.sourceMode === "managed") {
    const targetSub = normDir(target.dirPath);
    const cntRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND LOWER(title) LIKE ?")
      .get(`${targetSub}/%`) as { cnt: number } | undefined;
    if ((cntRow?.cnt || 0) > 0) {
      throw new Error("该文件夹非空，请先移除内部文件");
    }
    toRemove = list.filter((f) => {
      if (f.sourceMode !== "managed") return false;
      const sub = normDir(f.dirPath);
      return sub === targetSub || sub.startsWith(`${targetSub}/`);
    });
  } else {
    const normAbs = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const targetAbsLow = normAbs(target.dirPath);
    const linkedAssets = db
      .prepare("SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
      .all() as Array<{ file_path: string }>;
    const hasChildAsset = linkedAssets.some((row) => {
      const parentLow = normAbs(path.dirname(String(row.file_path || "")));
      return parentLow === targetAbsLow || parentLow.startsWith(`${targetAbsLow}/`);
    });
    if (hasChildAsset) {
      throw new Error("该文件夹非空，请先移除内部文件");
    }
    toRemove = list.filter((f) => {
      if (f.sourceMode !== "linked") return false;
      const fLow = normAbs(f.dirPath);
      return fLow === targetAbsLow || fLow.startsWith(`${targetAbsLow}/`);
    });

    // 仅清理严格为空的物理外链目录（深层优先）
    const orderedDirs = [...toRemove].sort((a, b) => b.dirPath.length - a.dirPath.length);
    for (const f of orderedDirs) {
      try {
        if (fs.existsSync(f.dirPath) && fs.statSync(f.dirPath).isDirectory()) {
          if (fs.readdirSync(f.dirPath).length === 0) {
            fs.rmdirSync(f.dirPath);
          }
        }
      } catch {
        // 物理目录若被占用或权限不足，仅移除侧栏登记条目
      }
    }
  }

  const removeKeys = new Set(toRemove.map((f) => f.key.toLowerCase()));
  const nextList = list.filter((f) => !removeKeys.has(f.key.toLowerCase()));
  fs.writeFileSync(path.join(resolvedRoot, VAULT_FOLDERS_FILENAME), JSON.stringify(nextList), "utf8");
  return { deleted: toRemove.length > 0, removedCount: toRemove.length };
}

/**
 * 使用系统原生离线 OCR 引擎对单个扫描件 PDF 或光栅图片提取文字，
 * 写入 `extracted_chunks` 并同步刷新 `fts_assets` 全文索引。
 */
export async function ocrVaultFile(root: string, id: string): Promise<VaultOcrFileResult> {
  const db = getDatabase(root);
  const row = querySingleBatchedRow(db, id);
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const initialAsset = mapBatchedRowToVaultAsset(root, row);
  const ext = (initialAsset.ext || path.extname(initialAsset.resolvedPath)).toLowerCase();
  if (!isLocalOcrTargetExt(ext)) {
    throw new Error(`当前文件格式（${ext || "未知"}）暂不支持离线 OCR，仅支持扫描 PDF 与常见图片。`);
  }

  if (!fs.existsSync(initialAsset.resolvedPath) || !fs.statSync(initialAsset.resolvedPath).isFile()) {
    db.prepare("UPDATE assets SET index_status = 'missing_source' WHERE id = ?").run(id);
    throw new Error(`原文件不存在或已移动：${initialAsset.resolvedPath}`);
  }

  const ocr = await runLocalOcrOnFile(initialAsset.resolvedPath);
  if (!ocr.supported) {
    throw new Error("当前操作系统暂不支持系统原生离线 OCR 识别");
  }

  const stat = fs.statSync(initialAsset.resolvedPath);
  const now = new Date().toISOString();
  const hasText = ocr.pages.length > 0 && ocr.fullText.length > 0;
  const nextStatus: IndexStatus = hasText ? "ready" : ext === ".pdf" ? "scanned_no_text" : "unsupported_binary";
  const nextSummary = initialAsset.summary.trim() || (hasText ? ocr.fullText.replace(/\s+/g, " ").trim().slice(0, 140) : "");

  db.prepare("DELETE FROM extracted_chunks WHERE asset_id = ?").run(id);
  const insertChunk = db.prepare(
    "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
  );
  ocr.pages.forEach((page, idx) => {
    const tokenEst = Math.max(1, Math.ceil(page.text.length / 3));
    insertChunk.run(id, idx, page.locator, page.text, tokenEst);
  });

  db.prepare(
    `UPDATE assets
     SET summary = ?, file_size = ?, file_mtime_ms = ?, content_hash = ?,
         index_status = ?, index_error = '', updated_at = ?
     WHERE id = ?`
  ).run(nextSummary, stat.size, Math.round(stat.mtimeMs), computeFileHash(initialAsset.resolvedPath, stat), nextStatus, now, id);

  const compText = readCompanionContent(root, initialAsset.companionNotePath);
  upsertFtsEntry(db, id, {
    title: initialAsset.title,
    tags: initialAsset.tags,
    companion: compText,
    body: ocr.fullText
  });

  const updatedRow = querySingleBatchedRow(db, id);
  if (!updatedRow) throw new Error(`Vault file "${id}" disappeared after OCR.`);

  return {
    asset: mapBatchedRowToVaultAsset(root, updatedRow),
    engine: ocr.engine,
    pageCount: ocr.pages.length,
    charCount: ocr.fullText.length,
    chunkCount: ocr.pages.length
  };
}

/** 列出当前所有尚未建立文本索引的扫描版 PDF 与未识别图片 */
export function listPendingOcrVaultFiles(root: string): VaultAsset[] {
  const db = getDatabase(root);
  const rows = db
    .prepare(
      `SELECT ${ASSET_SELECT_COLUMNS}
       FROM assets a
       WHERE a.kind = 'file'
         AND a.index_status != 'missing_source'
         AND (
           a.index_status = 'scanned_no_text'
           OR (
             LOWER(a.ext) IN ('.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff')
             AND NOT EXISTS (SELECT 1 FROM extracted_chunks ec WHERE ec.asset_id = a.id)
           )
         )
       ORDER BY a.updated_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => mapBatchedRowToVaultAsset(root, r));
}

/** 批量对无文本扫描件与图片执行离线 OCR 提取并入库索引 */
export async function ocrPendingVaultFiles(
  root: string,
  { limit = 15 }: { limit?: number } = {}
): Promise<VaultBatchOcrResult> {
  const candidates = listPendingOcrVaultFiles(root);
  const slice = candidates.slice(0, Math.max(1, limit));
  let processed = 0;
  let succeeded = 0;
  let totalChars = 0;

  for (const item of slice) {
    processed += 1;
    try {
      const res = await ocrVaultFile(root, item.id);
      if (res.charCount > 0) {
        succeeded += 1;
        totalChars += res.charCount;
      }
    } catch {
      // 单张损坏或无法解码的图片跳过，不中断整批提取
    }
  }

  return {
    candidates: candidates.length,
    processed,
    succeeded,
    totalChars
  };
}
