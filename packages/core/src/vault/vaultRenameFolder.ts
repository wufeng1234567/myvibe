/**
 * 文件台（Document Vault）目录重命名子模块：
 * - 支持托管虚目录与外链受管目录的原子重命名
 * - 联动迁移物理目录、SQLite `assets`/`watched_folders`、FTS5 索引及 `vault-folders.json`
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase, upsertFtsEntry } from "../db/database.js";
import type { CreatedVaultFolder, SourceMode } from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import { resolveManagedSubDirAbsPath, sanitizeManagedDirSegment } from "./managedPaths.js";
import {
  loadChunksAndBodyForFts,
  mapBatchedRowToVaultAsset,
  normalizeManagedSubDir,
  querySingleBatchedRow,
  readCompanionContent,
  runInImmediateTransaction
} from "./vaultCommon.js";
import { assertAllowedVaultDirectory, listVaultCustomFolders } from "./vaultFolders.js";
import { buildFolderKey, normalizeSlash, renamePathSafely } from "./vaultRenameFile.js";
import { markInternalVaultFsPaths, withVaultMutationLock } from "./vaultSyncGuard.js";

const VAULT_FOLDERS_FILENAME = "vault-folders.json";

export interface RenameVaultFolderPayload {
  sourceMode: SourceMode;
  dirPath: string;
  newName: string;
}

export interface RenameVaultFolderResult {
  sourceMode: SourceMode;
  unchanged: boolean;
  previousDirPath: string;
  newDirPath: string;
  updatedAssetCount: number;
}

function rewriteManagedFoldersJson(
  resolvedRoot: string,
  oldSub: string,
  newSub: string,
  cleanNewLeaf: string
): CreatedVaultFolder[] {
  const prevList = listVaultCustomFolders(resolvedRoot);
  const oldLow = oldSub.toLowerCase();
  const oldPrefix = `${oldLow}/`;
  return prevList.map((entry) => {
    if (entry.sourceMode !== "managed") return entry;
    const normDir = normalizeManagedSubDir(entry.dirPath);
    const dirLow = normDir.toLowerCase();
    if (dirLow !== oldLow && !dirLow.startsWith(oldPrefix)) return entry;

    const updatedDir = dirLow === oldLow ? newSub : `${newSub}${normDir.slice(oldSub.length)}`;
    const parsedParent = normalizeSlash(updatedDir).includes("/")
      ? updatedDir.slice(0, updatedDir.lastIndexOf("/"))
      : "";
    return {
      ...entry,
      name: dirLow === oldLow ? cleanNewLeaf : entry.name,
      dirPath: updatedDir,
      key: buildFolderKey("managed", updatedDir),
      parentKey: parsedParent ? buildFolderKey("managed", parsedParent) : "managed:__root"
    };
  });
}

/** 重命名托管虚拟文件夹或外链受管文件夹，并原子同步子孙文件、FTS5 索引与自定义文件夹清单 */
export async function renameVaultCustomFolder(
  root: string,
  payload: RenameVaultFolderPayload
): Promise<RenameVaultFolderResult> {
  const resolvedRoot = path.resolve(root);
  const cleanLeaf = sanitizeManagedDirSegment(payload.newName);

  return withVaultMutationLock(resolvedRoot, async () => {
    const db = getDatabase(resolvedRoot);
    const now = new Date().toISOString();

    if (payload.sourceMode === "managed") {
      const oldSub = normalizeManagedSubDir(payload.dirPath);
      if (!oldSub) throw new Error("不能重命名托管根目录");
      const slashIdx = oldSub.lastIndexOf("/");
      const parentSub = slashIdx > 0 ? oldSub.slice(0, slashIdx) : "";
      const newSub = parentSub ? `${parentSub}/${cleanLeaf}` : cleanLeaf;
      if (newSub === oldSub) {
        return {
          sourceMode: "managed",
          unchanged: true,
          previousDirPath: oldSub,
          newDirPath: newSub,
          updatedAssetCount: 0
        };
      }

      const oldAbs = resolveManagedSubDirAbsPath(resolvedRoot, oldSub);
      const newAbs = resolveManagedSubDirAbsPath(resolvedRoot, newSub);
      if (oldSub.toLowerCase() !== newSub.toLowerCase()) {
        const escapedNew = newSub.toLowerCase().replace(/[\\%_]/g, "\\$&");
        const dbConflict = db
          .prepare(
            "SELECT 1 AS hit FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND LOWER(title) LIKE ? ESCAPE '\\' LIMIT 1"
          )
          .get(`${escapedNew}/%`) as { hit?: number } | undefined;
        const folderConflict = listVaultCustomFolders(resolvedRoot).some(
          (f) => f.sourceMode === "managed" && normalizeManagedSubDir(f.dirPath).toLowerCase() === newSub.toLowerCase()
        );
        if (dbConflict?.hit || folderConflict || fs.existsSync(newAbs)) {
          throw new Error(`目标文件夹已存在：${newSub}`);
        }
      }

      const escapedOld = oldSub.toLowerCase().replace(/[\\%_]/g, "\\$&");
      const childRows = db
        .prepare(
          `SELECT a.id, a.title, a.file_path, a.companion_note_path FROM assets a
           WHERE a.kind = 'file' AND a.source_mode = 'managed' AND LOWER(a.title) LIKE ? ESCAPE '\\'`
        )
        .all(`${escapedOld}/%`) as Array<{
        id: string;
        title: string;
        file_path: string;
        companion_note_path: string | null;
      }>;

      const hadOldDir = fs.existsSync(oldAbs) && fs.statSync(oldAbs).isDirectory();
      if (hadOldDir) {
        fs.mkdirSync(path.dirname(newAbs), { recursive: true });
        markInternalVaultFsPaths([oldAbs, newAbs]);
        renamePathSafely(oldAbs, newAbs, true);
      }

      const nextFoldersList = rewriteManagedFoldersJson(resolvedRoot, oldSub, newSub, cleanLeaf);
      const oldBlobRelPrefix = normalizeSlash(path.relative(resolvedRoot, oldAbs)).replace(/\/+$/, "");
      const newBlobRelPrefix = normalizeSlash(path.relative(resolvedRoot, newAbs)).replace(/\/+$/, "");

      try {
        runInImmediateTransaction(db, () => {
          const updStmt = db.prepare("UPDATE assets SET title = ?, file_path = ?, updated_at = ? WHERE id = ?");
          for (const row of childRows) {
            const newTitle = `${newSub}${row.title.slice(oldSub.length)}`;
            const curRel = normalizeSlash(row.file_path);
            const nextRel = curRel.toLowerCase().startsWith(`${oldBlobRelPrefix.toLowerCase()}/`)
              ? `${newBlobRelPrefix}${curRel.slice(oldBlobRelPrefix.length)}`
              : normalizeSlash(path.join("blobs", newSub, path.basename(curRel)));
            updStmt.run(newTitle, nextRel, now, row.id);

            const fullAsset = querySingleBatchedRow(db, row.id);
            const tags = fullAsset ? mapBatchedRowToVaultAsset(resolvedRoot, fullAsset).tags : [];
            const { fullBody } = loadChunksAndBodyForFts(db, row.id);
            const companion = readCompanionContent(resolvedRoot, row.companion_note_path);
            upsertFtsEntry(db, row.id, { title: newTitle, tags, companion, body: fullBody });
          }
        });
        writeFileAtomicSync(path.join(resolvedRoot, VAULT_FOLDERS_FILENAME), JSON.stringify(nextFoldersList));
      } catch (err) {
        if (hadOldDir) {
          try {
            if (fs.existsSync(newAbs)) renamePathSafely(newAbs, oldAbs, true);
          } catch {
            // 尽力回滚物理目录重命名
          }
        }
        throw err;
      }

      return {
        sourceMode: "managed",
        unchanged: false,
        previousDirPath: oldSub,
        newDirPath: newSub,
        updatedAssetCount: childRows.length
      };
    }

    // 外链受管目录重命名
    const oldAbs = assertAllowedVaultDirectory(resolvedRoot, payload.dirPath);
    const newAbs = path.join(path.dirname(oldAbs), cleanLeaf);
    if (newAbs === oldAbs) {
      return {
        sourceMode: "linked",
        unchanged: true,
        previousDirPath: oldAbs,
        newDirPath: newAbs,
        updatedAssetCount: 0
      };
    }
    if (normalizePathKey(oldAbs) !== normalizePathKey(newAbs) && fs.existsSync(newAbs)) {
      throw new Error(`目标文件夹已存在：${newAbs}`);
    }

    const oldKeyPrefix = `${normalizePathKey(oldAbs)}${path.sep}`;
    const allLinked = db
      .prepare("SELECT id, title, file_path, companion_note_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
      .all() as Array<{ id: string; title: string; file_path: string; companion_note_path: string | null }>;
    const matchedAssets = allLinked.filter((r) => normalizePathKey(r.file_path).startsWith(oldKeyPrefix));

    const watched = db.prepare("SELECT dir_path FROM watched_folders").all() as Array<{ dir_path: string }>;
    const oldNormNoSlash = normalizePathKey(oldAbs);
    const matchedWatched = watched.filter((w) => {
      const k = normalizePathKey(w.dir_path);
      return k === oldNormNoSlash || k.startsWith(oldKeyPrefix);
    });

    markInternalVaultFsPaths([oldAbs, newAbs]);
    renamePathSafely(oldAbs, newAbs, true);

    const prevFolders = listVaultCustomFolders(resolvedRoot);
    const nextFolders = prevFolders.map((entry) => {
      if (entry.sourceMode !== "linked") return entry;
      const k = normalizePathKey(entry.dirPath);
      if (k !== oldNormNoSlash && !k.startsWith(oldKeyPrefix)) return entry;
      const nextDir = k === oldNormNoSlash ? newAbs : `${newAbs}${path.resolve(entry.dirPath).slice(oldAbs.length)}`;
      return {
        ...entry,
        name: k === oldNormNoSlash ? cleanLeaf : entry.name,
        dirPath: nextDir,
        key: buildFolderKey("linked", nextDir),
        parentKey: buildFolderKey("linked", path.dirname(nextDir))
      };
    });

    try {
      runInImmediateTransaction(db, () => {
        const updAsset = db.prepare("UPDATE assets SET file_path = ?, updated_at = ? WHERE id = ?");
        for (const row of matchedAssets) {
          const absCur = path.resolve(row.file_path);
          updAsset.run(`${newAbs}${absCur.slice(oldAbs.length)}`, now, row.id);
        }
        const updWatch = db.prepare("UPDATE watched_folders SET dir_path = ? WHERE dir_path = ?");
        for (const w of matchedWatched) {
          const absCur = path.resolve(w.dir_path);
          const nextWatch = absCur.length === oldAbs.length ? newAbs : `${newAbs}${absCur.slice(oldAbs.length)}`;
          updWatch.run(nextWatch, w.dir_path);
        }
      });
      writeFileAtomicSync(path.join(resolvedRoot, VAULT_FOLDERS_FILENAME), JSON.stringify(nextFolders));
    } catch (err) {
      try {
        if (fs.existsSync(newAbs)) renamePathSafely(newAbs, oldAbs, true);
      } catch {
        // 尽力回滚物理目录重命名
      }
      throw err;
    }

    return {
      sourceMode: "linked",
      unchanged: false,
      previousDirPath: oldAbs,
      newDirPath: newAbs,
      updatedAssetCount: matchedAssets.length
    };
  });
}
