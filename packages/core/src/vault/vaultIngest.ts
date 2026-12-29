/**
 * 文件台（Document Vault）单文件、内存流、混合路径与目录批量入库及增量重索引子模块：
 * - 所有多表写入均包裹在 `BEGIN IMMEDIATE` 事务内，失败自动回滚已拷贝的 `blobs/` 副本
 * - 外链（`linked`）模式按 `normalizePathKey` 幂等去重并合并标签，杜绝同一物理文件重复入库
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import { classifyExtension } from "../extractors/extractText.js";
import { extractFileInBackground } from "../extractors/workerRunner.js";
import type { SourceMode, VaultAsset } from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import { allocateManagedBlobPath, pruneEmptyManagedDirs } from "./managedPaths.js";
import {
  COMPANION_DIR,
  type VaultAssetDbRow,
  computeFileHash,
  expandVaultInputPaths,
  formatCompanionPreview,
  generateDocId,
  getCompanionNotesDir,
  mapBatchedRowToVaultAsset,
  parseTagsConcat,
  querySingleBatchedRow,
  readCompanionContent,
  resolveVaultSourcePath,
  runInImmediateTransaction
} from "./vaultCommon.js";
import { normalizeCandidatePath, registerWatchedFolder } from "./vaultFolders.js";
import { withVaultMutationLock } from "./vaultSyncGuard.js";

export interface ReindexAssetOverrides {
  title?: string;
  summary?: string;
  tags?: string[];
  companionBody?: string;
}

/**
 * 增量重建已有资产的分片与 FTS5 索引：
 * Worker 解析完成后在 `BEGIN IMMEDIATE` 事务中二次校验记录是否仍存在，避免并发删除引发外键崩溃或 FTS 幽灵行。
 */
export async function reindexExistingAsset(
  db: DatabaseSync,
  root: string,
  row: VaultAssetDbRow,
  resolvedPath: string,
  stat: fs.Stats,
  overrides?: ReindexAssetOverrides
): Promise<void> {
  const id = String(row.id);
  const ext = String(row.ext || path.extname(resolvedPath)).toLowerCase();
  const { subKind, openMode } = classifyExtension(ext);
  const extracted = await extractFileInBackground(resolvedPath);
  const now = new Date().toISOString();
  const contentHash = computeFileHash(resolvedPath, stat);

  const compRel = row.companion_note_path ? String(row.companion_note_path) : `${COMPANION_DIR}/${id}.md`;
  let nextCompanionPreview: string | undefined;
  if (overrides?.companionBody !== undefined && overrides.companionBody.length > 0) {
    fs.mkdirSync(getCompanionNotesDir(root), { recursive: true });
    writeFileAtomicSync(path.resolve(root, compRel), `${overrides.companionBody}\n`);
    nextCompanionPreview = formatCompanionPreview(overrides.companionBody);
  }

  runInImmediateTransaction(db, () => {
    const freshRow = querySingleBatchedRow(db, id);
    if (!freshRow) {
      // 异步抽取期间该资产已被删除，放弃落库以防外键报错与 FTS5 幽灵索引
      return;
    }

    const effectiveTitle = overrides?.title?.trim() || String(freshRow.title);
    const effectiveSummary =
      overrides?.summary?.trim() ||
      String(freshRow.summary || "") ||
      extracted.fullText.replace(/\s+/g, " ").trim().slice(0, 140);
    const effectiveCompPreview =
      nextCompanionPreview !== undefined ? nextCompanionPreview : String(freshRow.companion_preview || "");

    db.prepare(
      `UPDATE assets
       SET sub_kind = ?, open_mode = ?, title = ?, summary = ?, companion_preview = ?,
           file_size = ?, file_mtime_ms = ?, content_hash = ?,
           index_status = ?, index_error = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      subKind,
      openMode,
      effectiveTitle,
      effectiveSummary,
      effectiveCompPreview,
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

    const effectiveTags = overrides?.tags
      ? [...new Set(overrides.tags.map((t) => String(t).trim()).filter(Boolean))]
      : parseTagsConcat(freshRow.tags_concat);
    if (overrides?.tags) {
      replaceAssetTags(db, id, effectiveTags);
    }

    const activeCompRel = freshRow.companion_note_path
      ? String(freshRow.companion_note_path)
      : compRel;
    const compText =
      overrides?.companionBody !== undefined && overrides.companionBody.length > 0
        ? overrides.companionBody
        : readCompanionContent(root, activeCompRel);

    upsertFtsEntry(db, id, {
      title: effectiveTitle,
      tags: effectiveTags,
      companion: compText,
      body: extracted.fullText
    });
  });
}

export interface IngestVaultFilePayload {
  sourcePath: string;
  sourceMode: SourceMode;
  title?: string;
  summary?: string;
  tags?: string[];
  companionNote?: string;
}

const linkedDedupIndexReady = new WeakSet<object>();
const linkedLegacyFallbackCache = new WeakMap<object, boolean>();

/** 惰性创建外链路径去重专用部分索引，让定向查询走索引而非逐行扫描 */
function ensureLinkedDedupIndex(db: DatabaseSync): void {
  if (linkedDedupIndexReady.has(db)) return;
  linkedDedupIndexReady.add(db);
  try {
    if (process.platform === "win32") {
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_assets_linked_path_lower ON assets(LOWER(file_path)) WHERE kind = 'file' AND source_mode = 'linked'"
      );
    } else {
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_assets_linked_file_path ON assets(file_path) WHERE kind = 'file' AND source_mode = 'linked'"
      );
    }
  } catch {
    // 只读或受限库忽略索引创建失败，仍退化为定向过滤查询
  }
}

/** 判断存量外链路径是否含定向查询无法覆盖的非规范形态（如 `..`、混合分隔符、非 ASCII 大小写） */
function isNonCanonicalLinkedPath(raw: string): boolean {
  if (!raw) return false;
  const isWin32 = process.platform === "win32";
  if (isWin32) {
    // SQLite LOWER 仅折叠 ASCII 大小写，若非 ASCII 字母存在大小写差异则需保留回退扫描
    const asciiLowered = raw.replace(/[A-Z]/g, (c) => c.toLowerCase());
    if (asciiLowered !== raw.toLowerCase()) return true;
    if (raw.includes("\\") && raw.includes("/")) return true;
  }
  const resolved = path.resolve(raw);
  const normalize = (p: string) => (isWin32 ? p.replace(/\//g, "\\").toLowerCase() : p);
  return normalize(raw) !== normalize(resolved);
}

/** 每个数据库连接仅探测一次是否需要历史非规范路径回退扫描，避免批量入库退化为 O(N^2) */
function linkedRowsNeedLegacyFallback(db: DatabaseSync): boolean {
  const cached = linkedLegacyFallbackCache.get(db);
  if (cached !== undefined) return cached;
  let needFallback = false;
  try {
    const rows = db
      .prepare("SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
      .all() as Array<{ file_path: string }>;
    needFallback = rows.some((row) => isNonCanonicalLinkedPath(String(row.file_path || "")));
  } catch {
    needFallback = true;
  }
  linkedLegacyFallbackCache.set(db, needFallback);
  return needFallback;
}

/** 按规范化路径键定位既有外链资产：优先走部分索引定向查询，仅历史非规范路径回退全量比对 */
function findLinkedAssetByPath(
  db: DatabaseSync,
  absSource: string,
  absKey: string
): { id: string; file_path: string } | undefined {
  ensureLinkedDedupIndex(db);
  const isWin32 = process.platform === "win32";
  const variants = new Set<string>();
  if (isWin32) {
    for (const raw of [absSource, absSource.replace(/\\/g, "/")]) {
      variants.add(raw.toLowerCase());
      // 补充仅折叠 ASCII 大小写的变体，匹配 SQLite LOWER 的非 ASCII 保留行为
      variants.add(raw.replace(/[A-Z]/g, (c) => c.toLowerCase()));
    }
  } else {
    variants.add(absSource);
    variants.add(absSource.replace(/\\/g, "/"));
  }
  const variantList = [...variants];
  const placeholders = variantList.map(() => "?").join(", ");
  const pathExpr = isWin32 ? "LOWER(file_path)" : "file_path";
  const directRows = db
    .prepare(
      `SELECT id, file_path FROM assets
       WHERE kind = 'file' AND source_mode = 'linked' AND ${pathExpr} IN (${placeholders})`
    )
    .all(...variantList) as Array<{ id: string; file_path: string }>;
  const directHit = directRows.find((row) => normalizePathKey(row.file_path) === absKey);
  if (directHit) return directHit;

  if (!linkedRowsNeedLegacyFallback(db)) return undefined;
  const linkedList = db
    .prepare("SELECT id, file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
    .all() as Array<{ id: string; file_path: string }>;
  return linkedList.find((row) => normalizePathKey(row.file_path) === absKey);
}

/**
 * 内部无锁版单文件入库（供已持有 `withVaultMutationLock` 的批量/目录/拖拽操作直接复用，防止重入死锁）。
 */
export async function ingestVaultFileUnlocked(
  root: string,
  payload: IngestVaultFilePayload
): Promise<VaultAsset> {
  const absSource = path.resolve(payload.sourcePath);
  if (!fs.existsSync(absSource) || !fs.statSync(absSource).isFile()) {
    throw new Error(`Source file does not exist: "${absSource}"`);
  }

  const db = getDatabase(root);
  const stat = fs.statSync(absSource);
  const cleanTags = [...new Set((payload.tags || []).map((t) => String(t).trim()).filter(Boolean))];

  // 外链模式幂等去重：同一物理路径再次入库时合并标签并刷新索引，不产生重复资产行
  if (payload.sourceMode === "linked") {
    const absKey = normalizePathKey(absSource);
    const matched = findLinkedAssetByPath(db, absSource, absKey);
    if (matched) {
      const existingRow = querySingleBatchedRow(db, matched.id);
      if (existingRow) {
        const mergedTags = [...new Set([...parseTagsConcat(existingRow.tags_concat), ...cleanTags])];
        await reindexExistingAsset(db, root, existingRow, absSource, stat, {
          title: payload.title?.trim() || undefined,
          summary: payload.summary?.trim() || undefined,
          tags: mergedTags,
          companionBody: payload.companionNote?.trim() || undefined
        });
        const refreshed = querySingleBatchedRow(db, matched.id);
        if (!refreshed) {
          throw new Error(`Failed to reload deduplicated linked file "${matched.id}".`);
        }
        return mapBatchedRowToVaultAsset(root, refreshed);
      }
    }
  }

  const ext = path.extname(absSource).toLowerCase();
  const { subKind, openMode, formatLabel } = classifyExtension(ext);
  const id = generateDocId();
  const now = new Date().toISOString();

  let storedFilePath = absSource;
  let createdManagedBlobPath: string | null = null;
  let createdCompanionPath: string | null = null;

  if (payload.sourceMode === "linked" && isNonCanonicalLinkedPath(storedFilePath)) {
    // 新增非规范外链路径时启用回退扫描，保障后续非 ASCII 大小写等价匹配
    linkedLegacyFallbackCache.set(db, true);
  }

  try {
    if (payload.sourceMode === "managed") {
      const alloc = allocateManagedBlobPath(root, db, {
        title: payload.title,
        fallbackFileName: path.basename(absSource),
        ext
      });
      fs.mkdirSync(path.dirname(alloc.absPath), { recursive: true });
      fs.copyFileSync(absSource, alloc.absPath);
      createdManagedBlobPath = alloc.absPath;
      storedFilePath = alloc.relPath;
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
      writeFileAtomicSync(compPath, `${companionBody}\n`);
      createdCompanionPath = compPath;
    }
    const companionPreview = formatCompanionPreview(companionBody);
    const contentHash = computeFileHash(resolvedPath, stat);

    runInImmediateTransaction(db, () => {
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
    });
  } catch (err) {
    if (createdManagedBlobPath && fs.existsSync(createdManagedBlobPath)) {
      try {
        fs.rmSync(createdManagedBlobPath, { force: true });
        pruneEmptyManagedDirs(root, path.dirname(createdManagedBlobPath));
      } catch {
        // 忽略回滚清理异常
      }
    }
    if (createdCompanionPath && fs.existsSync(createdCompanionPath)) {
      try {
        fs.rmSync(createdCompanionPath, { force: true });
      } catch {
        // 忽略回滚清理异常
      }
    }
    throw err;
  }

  const row = querySingleBatchedRow(db, id);
  if (!row) {
    throw new Error(`Failed to load newly ingested file "${id}".`);
  }
  return mapBatchedRowToVaultAsset(root, row);
}

/**
 * 入库单个本地文件到拾叶文件台（模块二零密钥扫描；managed 拷贝至 blobs，linked 仅记录原路径且自动去重）。
 */
export async function ingestVaultFile(
  root: string,
  payload: IngestVaultFilePayload
): Promise<VaultAsset> {
  return withVaultMutationLock(root, () => ingestVaultFileUnlocked(root, payload));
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
  return withVaultMutationLock(root, async () => {
    const results: VaultAsset[] = [];

    for (const item of payload.files) {
      const safeName = path.basename(item.fileName || "pasted.bin");
      const ext = path.extname(safeName).toLowerCase();
      const tempPath = path.join(
        os.tmpdir(),
        `myvibe_paste_${Date.now()}_${randomBytes(3).toString("hex")}${ext}`
      );
      try {
        fs.writeFileSync(tempPath, Buffer.from(item.base64, "base64"));
        const asset = await ingestVaultFileUnlocked(root, {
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
  });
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
  return withVaultMutationLock(root, async () => {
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
        const asset = await ingestVaultFileUnlocked(root, {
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
  });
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
