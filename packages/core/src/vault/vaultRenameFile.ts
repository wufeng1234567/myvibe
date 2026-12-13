/**
 * 文件台（Document Vault）单文件原位重命名与物理路径安全改名底座：
 * - 兼容托管 blobs 与外链原件，保持 ID、置顶、标签、伴生备注与分片完整不变
 * - 提供 `renamePathSafely` 处理 Windows 仅改大小写的中转及跨盘符 `EXDEV` 迁移
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDatabase, upsertFtsEntry } from "../db/database.js";
import { describeFileType } from "../extractors/fileTypes.js";
import type { SourceMode, VaultAsset } from "../schemas/index.js";
import { normalizePathKey } from "../utils/fsAtomic.js";
import { parseManagedTitleParts, resolveManagedSubDirAbsPath } from "./managedPaths.js";
import {
  insertSuffixToName,
  loadChunksAndBodyForFts,
  mapBatchedRowToVaultAsset,
  querySingleBatchedRow,
  readCompanionContent,
  runInImmediateTransaction,
  sanitizePhysicalFileName
} from "./vaultCommon.js";
import { markInternalVaultFsPaths, withVaultMutationLock } from "./vaultSyncGuard.js";

export interface RenameVaultFilePayload {
  id: string;
  newName: string;
  conflictPolicy?: "rename" | "error";
}

export interface RenameVaultFileResult {
  asset: VaultAsset;
  unchanged: boolean;
  previousTitle: string;
  newTitle: string;
  previousPath: string;
  newPath: string;
  renamedFrom?: string;
}

export function normalizeSlash(p: string): string {
  return String(p || "").replace(/\\/g, "/");
}

export function buildFolderKey(mode: SourceMode, dirPath: string): string {
  return `${mode}:${normalizeSlash(dirPath).replace(/\/+$/, "").toLowerCase()}`;
}

function parseValidatedNewLeafName(rawName: string, currentExt: string): { fileName: string; ext: string } {
  const trimmed = String(rawName || "").trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("\0")) {
    throw new Error("新文件名不能为空且不能包含路径分隔符");
  }
  if (trimmed === "." || trimmed === "..") {
    throw new Error("新文件名不能为 . 或 ..");
  }
  const stripped = trimmed.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().replace(/[ .]+$/, "");
  if (!stripped || stripped === "." || stripped === "..") {
    throw new Error("新文件名不能为空或只含非法字符");
  }
  const hasExplicitExt = path.extname(stripped).length > 0;
  const fallbackExt = !hasExplicitExt && currentExt ? currentExt : "";
  const fileName = sanitizePhysicalFileName(stripped, fallbackExt);
  return { fileName, ext: path.extname(fileName).toLowerCase() };
}

/** 原子重命名/跨设备移动物理文件或目录，专门处理 Windows 仅大小写变更时同路径冲突问题 */
export function renamePathSafely(src: string, dest: string, isDir: boolean): void {
  if (src === dest) return;

  if (normalizePathKey(src) === normalizePathKey(dest)) {
    const tmp = `${src}.rename_${randomBytes(3).toString("hex")}.tmp`;
    fs.renameSync(src, tmp);
    try {
      fs.renameSync(tmp, dest);
    } catch (err) {
      try {
        if (fs.existsSync(tmp) && !fs.existsSync(src)) fs.renameSync(tmp, src);
      } catch {
        // 尽力回滚临时重命名状态
      }
      throw err;
    }
    return;
  }

  try {
    fs.renameSync(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EXDEV") {
      if (isDir) {
        fs.cpSync(src, dest, { recursive: true, force: false, errorOnExist: true });
        fs.rmSync(src, { recursive: true, force: true });
      } else {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
      }
      return;
    }
    throw err;
  }
}

function collectOccupiedManagedKeys(
  db: DatabaseSync,
  root: string,
  excludeId: string
): { titles: Set<string>; paths: Set<string> } {
  const rows = db
    .prepare("SELECT id, title, file_path FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND id != ?")
    .all(excludeId) as Array<{ id: string; title: string; file_path: string }>;
  const titles = new Set<string>();
  const paths = new Set<string>();
  for (const r of rows) {
    titles.add(String(r.title || "").toLowerCase());
    if (r.file_path) paths.add(normalizePathKey(path.resolve(root, String(r.file_path))));
  }
  return { titles, paths };
}

function commitFileRenameTx(
  db: DatabaseSync,
  resolvedRoot: string,
  srcAsset: VaultAsset,
  nextTitle: string,
  nextFilePath: string,
  nextExt: string,
  destAbs: string,
  companionText: string,
  fullBody: string
): void {
  const typeInfo = describeFileType(nextExt);
  const stat = fs.statSync(destAbs);
  const now = new Date().toISOString();
  runInImmediateTransaction(db, () => {
    db.prepare(
      `UPDATE assets
       SET title = ?, file_path = ?, ext = ?, sub_kind = ?, open_mode = ?, file_size = ?, file_mtime_ms = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextFilePath,
      nextExt,
      typeInfo.subKind,
      typeInfo.openMode,
      stat.size,
      Math.round(stat.mtimeMs),
      now,
      srcAsset.id
    );
    upsertFtsEntry(db, srcAsset.id, {
      title: nextTitle,
      tags: srcAsset.tags,
      companion: companionText,
      body: fullBody
    });
  });
}

/** 原位重命名文件台已有文件（兼容托管 blobs 与外链原件） */
export async function renameVaultFile(
  root: string,
  payload: RenameVaultFilePayload
): Promise<RenameVaultFileResult> {
  const policy = payload.conflictPolicy ?? "rename";
  const resolvedRoot = path.resolve(root);

  return withVaultMutationLock(resolvedRoot, async () => {
    const db = getDatabase(resolvedRoot);
    const row = querySingleBatchedRow(db, payload.id);
    if (!row) throw new Error(`Vault file "${payload.id}" not found.`);

    const srcAsset = mapBatchedRowToVaultAsset(resolvedRoot, row);
    const srcResolved = srcAsset.resolvedPath;
    if (!fs.existsSync(srcResolved) || !fs.statSync(srcResolved).isFile()) {
      throw new Error("原文件不存在或已断链，请先恢复原件后再重命名");
    }

    const { fileName: desiredLeaf, ext: baseExt } = parseValidatedNewLeafName(payload.newName, srcAsset.ext);
    const { fullBody } = loadChunksAndBodyForFts(db, srcAsset.id);
    const companionText = readCompanionContent(resolvedRoot, srcAsset.companionNotePath);

    let leafName = desiredLeaf;
    let nextTitle = leafName;
    let destAbs: string;
    let nextDbFilePath: string;
    let renamedFrom: string | undefined;

    if (srcAsset.sourceMode === "managed") {
      const { subDir } = parseManagedTitleParts(srcAsset.title);
      nextTitle = subDir ? `${subDir}/${leafName}` : leafName;
      if (nextTitle === srcAsset.title && path.basename(srcResolved) === leafName) {
        return {
          asset: srcAsset,
          unchanged: true,
          previousTitle: srcAsset.title,
          newTitle: srcAsset.title,
          previousPath: srcResolved,
          newPath: srcResolved
        };
      }

      const targetDirAbs = resolveManagedSubDirAbsPath(resolvedRoot, subDir);
      const { titles: occTitles, paths: occPaths } = collectOccupiedManagedKeys(db, resolvedRoot, srcAsset.id);
      destAbs = path.join(targetDirAbs, leafName);

      const hasCollision = (candTitle: string, candPath: string) =>
        occTitles.has(candTitle.toLowerCase()) ||
        occPaths.has(normalizePathKey(candPath)) ||
        (normalizePathKey(candPath) !== normalizePathKey(srcResolved) && fs.existsSync(candPath));

      if (hasCollision(nextTitle, destAbs)) {
        if (policy === "error") throw new Error(`同目录下已存在同名文件：${leafName}`);
        renamedFrom = desiredLeaf;
        for (let i = 2; hasCollision(nextTitle, destAbs); i += 1) {
          leafName = insertSuffixToName(desiredLeaf, i);
          nextTitle = subDir ? `${subDir}/${leafName}` : leafName;
          destAbs = path.join(targetDirAbs, leafName);
        }
      }

      fs.mkdirSync(targetDirAbs, { recursive: true });
      nextDbFilePath = normalizeSlash(path.relative(resolvedRoot, destAbs));
    } else {
      const parentDir = path.dirname(srcResolved);
      destAbs = path.join(parentDir, leafName);
      if (destAbs === srcResolved && srcAsset.title === leafName) {
        return {
          asset: srcAsset,
          unchanged: true,
          previousTitle: srcAsset.title,
          newTitle: srcAsset.title,
          previousPath: srcResolved,
          newPath: srcResolved
        };
      }

      const otherRows = db
        .prepare("SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked' AND id != ?")
        .all(srcAsset.id) as Array<{ file_path: string }>;
      const trackedKeys = new Set(otherRows.map((r) => normalizePathKey(r.file_path)));
      const hasLinkedCollision = (cand: string) =>
        trackedKeys.has(normalizePathKey(cand)) ||
        (normalizePathKey(cand) !== normalizePathKey(srcResolved) && fs.existsSync(cand));

      if (hasLinkedCollision(destAbs)) {
        if (policy === "error") throw new Error(`同目录下已存在同名文件：${leafName}`);
        renamedFrom = desiredLeaf;
        for (let i = 2; hasLinkedCollision(destAbs); i += 1) {
          leafName = insertSuffixToName(desiredLeaf, i);
          destAbs = path.join(parentDir, leafName);
        }
      }

      nextTitle = leafName;
      nextDbFilePath = destAbs;
    }

    const nextExt = path.extname(leafName).toLowerCase() || baseExt;
    markInternalVaultFsPaths([srcResolved, destAbs]);
    renamePathSafely(srcResolved, destAbs, false);

    try {
      commitFileRenameTx(
        db,
        resolvedRoot,
        srcAsset,
        nextTitle,
        nextDbFilePath,
        nextExt,
        destAbs,
        companionText,
        fullBody
      );
    } catch (dbErr) {
      try {
        if (fs.existsSync(destAbs)) renamePathSafely(destAbs, srcResolved, false);
      } catch {
        // 尽力回滚物理重命名
      }
      throw dbErr;
    }

    const updatedRow = querySingleBatchedRow(db, srcAsset.id);
    if (!updatedRow) throw new Error(`Vault file "${srcAsset.id}" disappeared after rename.`);
    return {
      asset: mapBatchedRowToVaultAsset(resolvedRoot, updatedRow),
      unchanged: false,
      previousTitle: srcAsset.title,
      newTitle: nextTitle,
      previousPath: srcResolved,
      newPath: destAbs,
      renamedFrom
    };
  });
}
