import fs from "node:fs";
import path from "node:path";
import { getDatabase } from "../db/database.js";
import type { ReconcileReport } from "../schemas/index.js";
import { getBricksRoot, readAllBricks, syncBrickToDb } from "./bricksStore.js";
import { getNotesRoot, readAllNotes, syncNoteToDb } from "./notesStore.js";
import { collectFilesRecursive } from "./repoCommon.js";

/**
 * Incrementally reconcile on-disk Module-1 bricks and notes into SQLite (`assets` + `fts_assets`),
 * and remove stale SQLite records whose disk folders no longer exist.
 */
export function reconcileDiskAssetsToDb(root: string): ReconcileReport {
  const db = getDatabase(root);
  const existingRows = db
    .prepare("SELECT id, updated_at FROM assets WHERE kind IN ('brick', 'note')")
    .all() as Array<{ id: string; updated_at: string }>;

  const existingMap = new Map<string, string>();
  for (const row of existingRows) {
    existingMap.set(row.id, row.updated_at);
  }

  const diskIds = new Set<string>();
  let syncedBricks = 0;
  let syncedNotes = 0;

  const bricksRoot = getBricksRoot(root);
  for (const meta of readAllBricks(root)) {
    const assetId = `brick:${meta.id}`;
    diskIds.add(assetId);
    const prevUpdatedAt = existingMap.get(assetId);
    if (prevUpdatedAt && prevUpdatedAt === meta.updatedAt) {
      continue;
    }

    const brickDir = path.join(bricksRoot, meta.category, meta.name);
    const brickMdPath = path.join(brickDir, "BRICK.md");
    const brickMd = fs.existsSync(brickMdPath) ? fs.readFileSync(brickMdPath, "utf8") : "";
    const codeFiles = collectFilesRecursive(path.join(brickDir, "files"));
    const bodyText = [brickMd, ...codeFiles.map((f) => f.content)].join("\n\n");

    syncBrickToDb(root, meta, bodyText);
    syncedBricks += 1;
  }

  const notesRoot = getNotesRoot(root);
  for (const meta of readAllNotes(root)) {
    const assetId = `note:${meta.id}`;
    diskIds.add(assetId);
    const prevUpdatedAt = existingMap.get(assetId);
    if (prevUpdatedAt && prevUpdatedAt === meta.updatedAt) {
      continue;
    }

    const noteMdPath = path.join(notesRoot, meta.topic, meta.slug, "NOTE.md");
    const bodyText = fs.existsSync(noteMdPath) ? fs.readFileSync(noteMdPath, "utf8") : "";
    syncNoteToDb(root, meta, bodyText);
    syncedNotes += 1;
  }

  let removedStale = 0;
  const deleteAsset = db.prepare("DELETE FROM assets WHERE id = ?");
  const deleteFts = db.prepare("DELETE FROM fts_assets WHERE asset_id = ?");
  for (const assetId of existingMap.keys()) {
    if (!diskIds.has(assetId)) {
      deleteFts.run(assetId);
      deleteAsset.run(assetId);
      removedStale += 1;
    }
  }

  return { syncedBricks, syncedNotes, removedStale };
}
