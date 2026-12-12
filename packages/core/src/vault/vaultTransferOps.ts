/**
 * 文件台（Document Vault）新建文本、跨模式/跨盘符移动、副本克隆与外部路径/内存流定向粘贴子模块：
 * 复用 `ingestVaultFileUnlocked` 与 `withVaultMutationLock`，消除锁重入风险并保障物理文件与 SQLite 原子一致。
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import type {
  CopyBuffersToFolderPayload, CopyPathsToFolderPayload, CopyVaultFilePayload,
  MoveVaultFilePayload, MoveVaultFileResult, SourceMode, VaultAsset, VaultTargetFolder
} from "../schemas/index.js";
import { normalizePathKey } from "../utils/fsAtomic.js";
import { allocateManagedBlobPath, pruneEmptyManagedDirs } from "./managedPaths.js";
import {
  COMPANION_DIR, computeFileHash, expandVaultInputPaths, generateDocId,
  getBlobsDir, getCompanionNotesDir, insertSuffixToName, isSkippedNoiseFile,
  loadChunksAndBodyForFts, mapBatchedRowToVaultAsset, normalizeManagedSubDir,
  querySingleBatchedRow, readCompanionContent, runInImmediateTransaction,
  sanitizeNewFileName, sanitizePhysicalFileName
} from "./vaultCommon.js";
import { assertAllowedVaultDirectory, normalizeCandidatePath } from "./vaultFolders.js";
import { ingestVaultFileUnlocked } from "./vaultIngest.js";
import { markInternalVaultFsPaths, withVaultMutationLock } from "./vaultSyncGuard.js";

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
    const occupied = lowerTitles.some(
      (t) => t.startsWith(prefixLower) || t === makePrefix(candidateName).toLowerCase()
    );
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
 * 在指定文件夹内新建一个纯文本文件并入库：
 * - `managed`：写入本地托管库（虚拟目录 dirPath 仅用于展示分组），自动处理标题重名
 * - `linked`：在外部真实目录 dirPath 内落盘（需目录存在且可写），自动处理物理重名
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
        return await ingestVaultFileUnlocked(root, {
          sourcePath: tmpPath,
          sourceMode: "managed",
          title: fullTitle
        });
      } finally {
        fs.rmSync(tmpPath, { force: true });
      }
    }

    const dir = path.resolve(String(payload.dirPath || ""));
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      throw new Error(`目标文件夹不存在或不可访问：${dir || "(未指定)"}`);
    }
    const db = getDatabase(root);
    const { destPath, fileName: candidate } = resolveUniqueLinkedPath(db, dir, fileName);
    markInternalVaultFsPaths([destPath]);
    fs.writeFileSync(destPath, content, "utf8");
    return await ingestVaultFileUnlocked(root, {
      sourcePath: destPath,
      sourceMode: "linked",
      title: candidate
    });
  });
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

    if (srcMode === "managed" && resolvedTarget.isManaged) {
      if (names.srcManagedSubDir.toLowerCase() === resolvedTarget.subDir.toLowerCase()) {
        return { asset: srcAsset, moved: false, unchanged: true, previousPath: srcResolved, newPath: srcResolved };
      }
    } else if (srcMode === "linked" && !resolvedTarget.isManaged) {
      if (normalizePathKey(path.dirname(srcResolved)) === normalizePathKey(resolvedTarget.absDir)) {
        return { asset: srcAsset, moved: false, unchanged: true, previousPath: srcResolved, newPath: srcResolved };
      }
    }

    const now = new Date().toISOString();
    const { fullBody } = loadChunksAndBodyForFts(db, srcAsset.id);
    const companionText = readCompanionContent(root, srcAsset.companionNotePath);
    let newPath = srcResolved;
    let renamedFrom: string | undefined;

    if (srcMode === "managed" && resolvedTarget.isManaged) {
      const unique = resolveUniqueManagedTitle(db, resolvedTarget.subDir, names.managedBaseName, srcAsset.id);
      if (unique.renamed) renamedFrom = names.managedBaseName;
      const alloc = allocateManagedBlobPath(root, db, {
        title: unique.fullTitle,
        fallbackFileName: names.physicalBaseName,
        ext: srcAsset.ext,
        excludeAssetId: srcAsset.id
      });
      fs.mkdirSync(path.dirname(alloc.absPath), { recursive: true });
      if (normalizePathKey(srcResolved) !== normalizePathKey(alloc.absPath)) {
        moveFileCrossDevice(srcResolved, alloc.absPath);
      }
      const destStat = fs.statSync(alloc.absPath);
      newPath = alloc.absPath;

      try {
        runInImmediateTransaction(db, () => {
          db.prepare(
            "UPDATE assets SET file_path = ?, title = ?, file_size = ?, file_mtime_ms = ?, updated_at = ? WHERE id = ?"
          ).run(alloc.relPath, unique.fullTitle, destStat.size, Math.round(destStat.mtimeMs), now, srcAsset.id);
          upsertFtsEntry(db, srcAsset.id, {
            title: unique.fullTitle,
            tags: srcAsset.tags,
            companion: companionText,
            body: fullBody
          });
        });
      } catch (dbErr) {
        try {
          if (
            normalizePathKey(srcResolved) !== normalizePathKey(alloc.absPath) &&
            fs.existsSync(alloc.absPath) &&
            !fs.existsSync(srcResolved)
          ) {
            moveFileCrossDevice(alloc.absPath, srcResolved);
          }
        } catch {
          // Best-effort rollback
        }
        throw dbErr;
      }
      pruneEmptyManagedDirs(root, path.dirname(srcResolved));
    } else if (srcMode === "linked" && !resolvedTarget.isManaged) {
      const unique = resolveUniqueLinkedPath(db, resolvedTarget.absDir, names.physicalBaseName, srcAsset.id);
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
          pruneEmptyManagedDirs(root, path.dirname(srcResolved));
        } catch {
          // 旧 blob 清理失败不影响已切换完成的新记录
        }
      }
    } else if (srcMode === "linked" && resolvedTarget.isManaged) {
      const unique = resolveUniqueManagedTitle(
        db,
        resolvedTarget.subDir,
        names.managedBaseName,
        srcAsset.id
      );
      if (unique.renamed) renamedFrom = names.managedBaseName;

      const alloc = allocateManagedBlobPath(root, db, {
        title: unique.fullTitle,
        fallbackFileName: names.physicalBaseName,
        ext: srcAsset.ext,
        excludeAssetId: srcAsset.id
      });
      const relBlob = alloc.relPath;
      const destBlob = alloc.absPath;
      fs.mkdirSync(path.dirname(destBlob), { recursive: true });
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
      const alloc = allocateManagedBlobPath(root, db, {
        title: nextTitle,
        fallbackFileName: names.physicalBaseName,
        ext: srcAsset.ext
      });
      nextStoredPath = alloc.relPath;
      destResolved = alloc.absPath;
      fs.mkdirSync(path.dirname(destResolved), { recursive: true });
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
            const asset = await ingestVaultFileUnlocked(root, {
              sourcePath: abs, sourceMode: "managed", title: unique.fullTitle, tags: payload.tags
            });
            imported.push(asset);
          } else {
            const unique = resolveUniqueLinkedPath(db, resolvedTarget.absDir, baseName);
            markInternalVaultFsPaths([unique.destPath]);
            fs.copyFileSync(abs, unique.destPath);
            const asset = await ingestVaultFileUnlocked(root, {
              sourcePath: unique.destPath, sourceMode: "linked", title: unique.fileName, tags: payload.tags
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
          const folderPrefix = resolveUniqueManagedFolderPrefix(db, resolvedTarget.subDir, srcFolderName);
          for (const entry of expanded.files) {
            const relPosix = (entry.relSubPath || path.basename(entry.filePath)).replace(/\\/g, "/");
            const desiredTitle = `${folderPrefix}/${relPosix}`;
            try {
              const asset = await ingestVaultFileUnlocked(root, {
                sourcePath: entry.filePath, sourceMode: "managed", title: desiredTitle, tags: folderTags
              });
              imported.push(asset);
            } catch {
              skipped.push(entry.filePath);
            }
          }
        } else {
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
              const asset = await ingestVaultFileUnlocked(root, {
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
      const safeName = sanitizePhysicalFileName(
        item.fileName || "pasted.bin",
        path.extname(item.fileName || "")
      );
      const buf = Buffer.from(item.base64, "base64");

      if (resolvedTarget.isManaged) {
        const unique = resolveUniqueManagedTitle(db, resolvedTarget.subDir, safeName);
        const tmpPath = path.join(
          os.tmpdir(),
          `myvibe_buf_${Date.now()}_${randomBytes(3).toString("hex")}${path.extname(safeName)}`
        );
        try {
          fs.writeFileSync(tmpPath, buf);
          const asset = await ingestVaultFileUnlocked(root, {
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
        const asset = await ingestVaultFileUnlocked(root, {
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
