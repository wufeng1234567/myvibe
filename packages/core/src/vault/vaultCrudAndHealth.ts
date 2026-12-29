/**
 * 文件台（Document Vault）资产列表、详情预览、健康巡检、伴生笔记、重定位与删除子模块：
 * - 提供轻量 `countVaultFiles` 供状态探针无需扫描标签与行映射即可获取文件总数
 * - `saveLightTextContent` / `relocateVaultFile` 统一走互斥锁与内部写入抑制，避免监听回环与托管旧副本泄漏
 * - `getVaultRelativeImageAsset` 对 `managed` 严格限制在 `blobs/` 目录内并执行 `fs.realpathSync` 防软链逃逸
 */
import fs from "node:fs";
import path from "node:path";
import type { SQLInputValue } from "node:sqlite";
import { getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import { classifyExtension, isExtractableExtension } from "../extractors/extractText.js";
import { describeFileType } from "../extractors/fileTypes.js";
import { buildVaultRichPreview } from "../extractors/renderPreview.js";
import { extractFileInBackground } from "../extractors/workerRunner.js";
import type {
  ExtractedChunk, SmartRelocateResult, SourceMode, VaultAsset,
  VaultFileDetail, VaultHealthReport, VaultListFilters
} from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import { pruneEmptyManagedDirs } from "./managedPaths.js";
import {
  ASSET_SELECT_COLUMNS, type VaultAssetDbRow, computeFileHash, expandVaultInputPaths,
  formatCompanionPreview, getBlobsDir, getCompanionNotesDir, loadChunksAndBodyForFts,
  mapBatchedRowToVaultAsset, querySingleBatchedRow, readCompanionContent,
  resolveVaultSourcePath, runInImmediateTransaction
} from "./vaultCommon.js";
import { listWatchedFolders, normalizeCandidatePath } from "./vaultFolders.js";
import { ingestVaultFileUnlocked, reindexExistingAsset } from "./vaultIngest.js";
import { markInternalVaultFsPaths, withVaultMutationLock } from "./vaultSyncGuard.js";

/** 轻量统计当前文件台已入库文件总数（单条 `SELECT COUNT(*)`，零标签联表与对象映射开销） */
export function countVaultFiles(root: string): number {
  const db = getDatabase(root);
  const row = db.prepare("SELECT COUNT(*) AS cnt FROM assets WHERE kind = 'file'").get() as
    | { cnt: number }
    | undefined;
  return row?.cnt || 0;
}

export function listVaultFiles(
  root: string,
  filters: VaultListFilters = {}
): { allTotal: number; items: VaultAsset[] } {
  const db = getDatabase(root);
  const allTotal = countVaultFiles(root);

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
  const rows = db.prepare(sql).all(...params) as unknown as VaultAssetDbRow[];
  let items = rows.map((r) => mapBatchedRowToVaultAsset(root, r));
  if (filters.category) {
    items = items.filter((item) => item.category === filters.category);
  }

  return {
    allTotal,
    items
  };
}

/** 读取文件详情与按需富预览数据；若外部原件缺失或体积/mtime 已变更，自动更新断链或增量重建索引；includePreview=false 时跳过高开销预览生成 */
export async function getVaultFileDetail(
  root: string,
  id: string,
  options: { includePreview?: boolean } = {}
): Promise<VaultFileDetail> {
  const db = getDatabase(root);
  let row = querySingleBatchedRow(db, id);
  if (!row) {
    throw new Error(`Vault file "${id}" not found.`);
  }

  const resolvedPath = resolveVaultSourcePath(root, row.source_mode, String(row.file_path));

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
    if (options.includePreview !== false) {
      preview = await buildVaultRichPreview(asset.resolvedPath);
    }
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
        await ingestVaultFileUnlocked(root, {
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
      .all() as unknown as VaultAssetDbRow[];

    let checked = 0;
    let missing = 0;
    let reindexed = 0;

    for (const row of rows) {
      checked += 1;
      const id = String(row.id);
      const resolvedPath = resolveVaultSourcePath(root, row.source_mode, String(row.file_path));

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
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".avif"
]);
const EXTRA_IMAGE_MIMES: Record<string, string> = { ".bmp": "image/bmp", ".ico": "image/x-icon", ".avif": "image/avif" };

/**
 * 解析并校验 Markdown / 文档相对于所在目录的本地图片路径（支持 `./assets/a.png`、外链 `../images/b.png`）：
 * - `managed` 文件严格锁定在所在 `blobs/` 目录内，禁止通过 `../` 访问数据仓其他内部目录（如 `persona-streams/`）
 * - `linked` 文件允许同目录及至多上一层非根目录，并对真实存在的文件做 `fs.realpathSync` 防软链接越界校验
 */
export function getVaultRelativeImageAsset(
  root: string,
  assetId: string,
  rawRelPath: string
): { exists: boolean; resolvedPath: string; mimeType: string; ext: string } {
  const db = getDatabase(root);
  const assetRow = db
    .prepare("SELECT source_mode, file_path FROM assets WHERE id = ? AND kind = 'file'")
    .get(assetId) as { source_mode: SourceMode; file_path: string } | undefined;
  if (!assetRow) {
    throw new Error(`Vault file "${assetId}" not found.`);
  }

  const baseResolvedPath = resolveVaultSourcePath(root, assetRow.source_mode, assetRow.file_path);
  const baseDir = path.dirname(baseResolvedPath);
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

  let allowedRoot = baseDir;
  const parentDir = path.dirname(baseDir);
  if (assetRow.source_mode === "linked") {
    const grandParentDir = path.dirname(parentDir);
    if (parentDir !== baseDir && grandParentDir !== parentDir) {
      allowedRoot = parentDir;
    }
  } else if (parentDir !== baseDir) {
    const blobsRoot = path.resolve(getBlobsDir(root));
    const blobsKey = normalizePathKey(blobsRoot);
    const blobsPrefix = blobsKey.endsWith(path.sep) ? blobsKey : `${blobsKey}${path.sep}`;
    const parentKey = normalizePathKey(parentDir);
    if (parentKey === blobsKey || parentKey.startsWith(blobsPrefix)) {
      allowedRoot = parentDir;
    }
  }

  const rel = path.relative(allowedRoot, candidate);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext };
  }

  const desc = describeFileType(ext);
  const mimeType =
    desc.mimeType === "application/octet-stream" ? EXTRA_IMAGE_MIMES[ext] || "image/png" : desc.mimeType;

  let exists = false;
  let safeResolved = "";
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const realAllowed = fs.existsSync(allowedRoot) ? fs.realpathSync(allowedRoot) : path.resolve(allowedRoot);
      const realCandidate = fs.realpathSync(candidate);
      const allowedKey = normalizePathKey(realAllowed);
      const candKey = normalizePathKey(realCandidate);
      const allowedPrefix = allowedKey.endsWith(path.sep) ? allowedKey : `${allowedKey}${path.sep}`;
      if (candKey.startsWith(allowedPrefix)) {
        exists = true;
        safeResolved = realCandidate;
      }
    }
  } catch {
    exists = false;
  }

  return {
    exists,
    resolvedPath: exists ? safeResolved : "",
    mimeType,
    ext
  };
}

export async function saveLightTextContent(
  root: string,
  id: string,
  content: string
): Promise<VaultAsset> {
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const row = querySingleBatchedRow(db, id);
    if (!row) throw new Error(`Vault file "${id}" not found.`);

    const asset = mapBatchedRowToVaultAsset(root, row);
    if (asset.openMode !== "inline_edit") {
      throw new Error(`Heavy document "${asset.title}" is read-only inside MyVibe; open with external app.`);
    }

    markInternalVaultFsPaths([asset.resolvedPath]);
    writeFileAtomicSync(asset.resolvedPath, content);
    const stat = fs.statSync(asset.resolvedPath);
    await reindexExistingAsset(db, root, row, asset.resolvedPath, stat);

    const updatedRow = querySingleBatchedRow(db, id);
    if (!updatedRow) {
      throw new Error(`Vault file "${id}" disappeared after update.`);
    }
    return mapBatchedRowToVaultAsset(root, updatedRow);
  });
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
    writeFileAtomicSync(compPath, `${cleanBody}\n`);
  } else if (fs.existsSync(compPath)) {
    fs.rmSync(compPath, { force: true });
  }

  const companionPreview = formatCompanionPreview(cleanBody);
  const nextTags = Array.isArray(tags)
    ? [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))]
    : asset.tags;

  const { fullBody } = loadChunksAndBodyForFts(db, id);
  const now = new Date().toISOString();

  runInImmediateTransaction(db, () => {
    replaceAssetTags(db, id, nextTags);
    db.prepare("UPDATE assets SET companion_preview = ?, updated_at = ? WHERE id = ?").run(
      companionPreview,
      now,
      id
    );
    upsertFtsEntry(db, id, {
      title: asset.title,
      tags: nextTags,
      companion: cleanBody,
      body: fullBody
    });
  });

  const updatedRow = querySingleBatchedRow(db, id);
  if (!updatedRow) {
    throw new Error(`Vault file "${id}" not found after companion update.`);
  }
  return mapBatchedRowToVaultAsset(root, updatedRow);
}

async function relocateVaultFileUnlocked(root: string, id: string, newPath: string): Promise<VaultAsset> {
  const absNew = path.resolve(normalizeCandidatePath(newPath));
  if (!fs.existsSync(absNew) || !fs.statSync(absNew).isFile()) {
    throw new Error(`New source file does not exist: "${absNew}"`);
  }
  const db = getDatabase(root);
  const row = querySingleBatchedRow(db, id);
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const wasManaged = row.source_mode === "managed";
  const oldManagedRelPath = wasManaged ? String(row.file_path || "") : "";

  const stat = fs.statSync(absNew);
  const ext = path.extname(absNew).toLowerCase();
  const { subKind, openMode } = classifyExtension(ext);
  const extracted = await extractFileInBackground(absNew);
  const now = new Date().toISOString();
  const contentHash = computeFileHash(absNew, stat);

  let updatedAsset: VaultAsset | undefined;
  runInImmediateTransaction(db, () => {
    const freshRow = querySingleBatchedRow(db, id);
    if (!freshRow) {
      throw new Error(`Vault file "${id}" not found after relocate extraction.`);
    }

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

    const updatedRow = querySingleBatchedRow(db, id);
    if (!updatedRow) {
      throw new Error(`Vault file "${id}" not found after relocate.`);
    }
    updatedAsset = mapBatchedRowToVaultAsset(root, updatedRow);
    const compText = readCompanionContent(root, updatedAsset.companionNotePath);
    upsertFtsEntry(db, id, {
      title: updatedAsset.title,
      tags: updatedAsset.tags,
      companion: compText,
      body: extracted.fullText
    });
  });

  // 若原记录为 managed 模式，切换为 linked 后安全清理 blobs/ 下孤立的旧物理副本
  if (wasManaged && oldManagedRelPath) {
    const oldBlob = path.resolve(root, oldManagedRelPath);
    const blobsRootPrefix = path.resolve(getBlobsDir(root)) + path.sep;
    if (
      normalizePathKey(oldBlob) !== normalizePathKey(absNew) &&
      oldBlob.startsWith(blobsRootPrefix) &&
      fs.existsSync(oldBlob)
    ) {
      try {
        fs.rmSync(oldBlob, { force: true });
        pruneEmptyManagedDirs(root, path.dirname(oldBlob));
      } catch {
        // 旧托管副本清理失败不影响已生效的新外链记录
      }
    }
  }

  if (!updatedAsset) {
    throw new Error(`Vault file "${id}" not found after relocate.`);
  }
  return updatedAsset;
}

export async function relocateVaultFile(root: string, id: string, newPath: string): Promise<VaultAsset> {
  return withVaultMutationLock(root, () => relocateVaultFileUnlocked(root, id, newPath));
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
  return withVaultMutationLock(root, async () => {
    const db = getDatabase(root);
    const origRow = querySingleBatchedRow(db, id);
    if (!origRow) throw new Error(`Vault file "${id}" not found.`);
    const oldResolved = resolveVaultSourcePath(root, origRow.source_mode, String(origRow.file_path));

    const primary = await relocateVaultFileUnlocked(root, id, newPath);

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
            await relocateVaultFileUnlocked(root, sibling.id, candidateNew);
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
  });
}

export function deleteVaultFile(
  root: string,
  id: string,
  { deleteManagedBlob = true }: { deleteManagedBlob?: boolean } = {}
): { deleted: string } {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT source_mode, file_path, companion_note_path FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as
    | { source_mode: SourceMode; file_path: string | null; companion_note_path: string | null }
    | undefined;
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  runInImmediateTransaction(db, () => {
    db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(id);
    db.prepare("DELETE FROM assets WHERE id = ?").run(id);
  });

  if (deleteManagedBlob && row.source_mode === "managed" && row.file_path) {
    const blobPath = path.resolve(root, String(row.file_path));
    if (blobPath.startsWith(path.resolve(getBlobsDir(root)) + path.sep) && fs.existsSync(blobPath)) {
      fs.rmSync(blobPath, { force: true });
      pruneEmptyManagedDirs(root, path.dirname(blobPath));
    }
  }
  if (row.companion_note_path) {
    const compPath = path.resolve(root, String(row.companion_note_path));
    if (fs.existsSync(compPath)) {
      fs.rmSync(compPath, { force: true });
    }
  }

  return { deleted: id };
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
