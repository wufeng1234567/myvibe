import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildFtsMatchQueries, getDatabase, replaceAssetTags, upsertFtsEntry } from "../db/database.js";
import { classifyExtension, extractFileText } from "../extractors/extractText.js";
import type {
  ExtractedChunk,
  IndexStatus,
  SourceMode,
  VaultAsset,
  VaultSearchHit,
  VaultSubKind
} from "../schemas/index.js";

const BLOBS_DIR = "blobs";
const COMPANION_DIR = "companion-notes";

function generateDocId(): string {
  const ts = Date.now().toString(36);
  const rand = randomBytes(3).toString("hex");
  return `doc_${ts}_${rand}`;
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

function sha256File(filePath: string): string {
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

function getAssetTags(root: string, assetId: string): string[] {
  const db = getDatabase(root);
  const rows = db
    .prepare(
      `SELECT t.name FROM tags t
       INNER JOIN asset_tags at ON at.tag_id = t.id
       WHERE at.asset_id = ?
       ORDER BY t.name ASC`
    )
    .all(assetId) as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function getChunkCount(root: string, assetId: string): number {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM extracted_chunks WHERE asset_id = ?")
    .get(assetId) as { cnt: number } | undefined;
  return row?.cnt || 0;
}

function mapRowToVaultAsset(root: string, row: Record<string, unknown>): VaultAsset {
  const id = String(row.id);
  const sourceMode = String(row.source_mode) as SourceMode;
  const filePath = String(row.file_path);
  const resolvedPath = resolveVaultSourcePath(root, sourceMode, filePath);
  const compRel = row.companion_note_path ? String(row.companion_note_path) : `${COMPANION_DIR}/${id}.md`;
  const compText = readCompanionContent(root, compRel);
  const companionPreview = compText.replace(/\s+/g, " ").trim().slice(0, 140);

  let indexStatus = String(row.index_status) as IndexStatus;
  if (!fs.existsSync(resolvedPath)) {
    indexStatus = "missing_source";
  }

  return {
    id,
    kind: "file",
    subKind: String(row.sub_kind) as VaultSubKind,
    title: String(row.title),
    summary: String(row.summary || ""),
    sourceMode,
    openMode: String(row.open_mode) as VaultAsset["openMode"],
    filePath,
    resolvedPath,
    ext: String(row.ext || ""),
    companionNotePath: compRel,
    companionPreview,
    tags: getAssetTags(root, id),
    hasSensitiveHint: false,
    fileSize: Number(row.file_size || 0),
    fileMtimeMs: Number(row.file_mtime_ms || 0),
    contentHash: String(row.content_hash || ""),
    indexStatus,
    chunkCount: getChunkCount(root, id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

/**
 * Ingest a single local file into Module 2 Vault (zero secret scanning — user owns their files).
 * Supports both `managed` (copies to `<root>/blobs/`) and `linked` (links external path in-place).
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
  const { subKind, openMode } = classifyExtension(ext);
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
  const extracted = await extractFileText(resolvedPath);
  const defaultTitle = extracted.detectedTitle || path.basename(absSource);
  const title = payload.title?.trim() || defaultTitle;
  const summary =
    payload.summary?.trim() ||
    extracted.fullText.replace(/\s+/g, " ").trim().slice(0, 140) ||
    `${ext || "file"} (${payload.sourceMode})`;

  fs.mkdirSync(getCompanionNotesDir(root), { recursive: true });
  const compRel = `${COMPANION_DIR}/${id}.md`;
  const compPath = path.resolve(root, compRel);
  const companionBody = payload.companionNote?.trim() || "";
  if (companionBody) {
    fs.writeFileSync(compPath, `${companionBody}\n`, "utf8");
  }

  const cleanTags = [
    ...new Set((payload.tags || []).map((t) => String(t).trim()).filter(Boolean))
  ];
  const contentHash = stat.size <= 50 * 1024 * 1024 ? sha256File(resolvedPath) : `${stat.size}:${stat.mtimeMs}`;

  db.prepare(
    `INSERT INTO assets (
      id, kind, sub_kind, title, summary, source_mode, open_mode, file_path, ext,
      companion_note_path, has_sensitive_hint, file_size, file_mtime_ms, content_hash,
      index_status, created_at, updated_at
    ) VALUES (?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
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
    stat.size,
    Math.round(stat.mtimeMs),
    contentHash,
    extracted.indexStatus,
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

  const row = db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as Record<string, unknown>;
  return mapRowToVaultAsset(root, row);
}

const SKIP_SCAN_DIRS = new Set(["node_modules", ".git", "dist", "out", ".vscode", ".idea"]);

export async function ingestVaultDirectory(
  root: string,
  payload: {
    dirPath: string;
    sourceMode: SourceMode;
    recursive?: boolean;
    tags?: string[];
  }
): Promise<{ imported: VaultAsset[]; skipped: string[] }> {
  const absDir = path.resolve(payload.dirPath);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Directory does not exist: "${absDir}"`);
  }

  const filesToIngest: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (payload.recursive !== false && !SKIP_SCAN_DIRS.has(entry.name)) {
          walk(full);
        }
      } else if (entry.isFile()) {
        filesToIngest.push(full);
      }
    }
  };
  walk(absDir);

  const imported: VaultAsset[] = [];
  const skipped: string[] = [];
  for (const filePath of filesToIngest) {
    try {
      const asset = await ingestVaultFile(root, {
        sourcePath: filePath,
        sourceMode: payload.sourceMode,
        tags: payload.tags
      });
      imported.push(asset);
    } catch {
      skipped.push(filePath);
    }
  }
  return { imported, skipped };
}

export function listVaultFiles(
  root: string,
  {
    subKind,
    sourceMode,
    tag,
    status
  }: {
    subKind?: VaultSubKind;
    sourceMode?: SourceMode;
    tag?: string;
    status?: IndexStatus;
  } = {}
): { allTotal: number; items: VaultAsset[] } {
  const db = getDatabase(root);
  const rows = db
    .prepare("SELECT * FROM assets WHERE kind = 'file' ORDER BY updated_at DESC, title ASC")
    .all() as Array<Record<string, unknown>>;

  const allAssets = rows.map((r) => mapRowToVaultAsset(root, r));
  const items = allAssets.filter((item) => {
    if (subKind && item.subKind !== subKind) return false;
    if (sourceMode && item.sourceMode !== sourceMode) return false;
    if (status && item.indexStatus !== status) return false;
    if (tag && !item.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return false;
    return true;
  });

  return {
    allTotal: allAssets.length,
    items
  };
}

export function getVaultFileDetail(
  root: string,
  id: string
): {
  asset: VaultAsset;
  companionMarkdown: string;
  inlineContent?: string;
  chunks: Array<{ chunkIndex: number; locator: string; tokenEstimate: number; preview: string }>;
} {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT * FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new Error(`Vault file "${id}" not found.`);
  }

  const asset = mapRowToVaultAsset(root, row);
  const companionMarkdown = readCompanionContent(root, asset.companionNotePath);

  let inlineContent: string | undefined;
  if (asset.openMode === "inline_edit" && asset.indexStatus !== "missing_source" && fs.existsSync(asset.resolvedPath)) {
    inlineContent = fs.readFileSync(asset.resolvedPath, "utf8");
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

  return { asset, companionMarkdown, inlineContent, chunks };
}

export async function saveLightTextContent(
  root: string,
  id: string,
  content: string
): Promise<VaultAsset> {
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT * FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const asset = mapRowToVaultAsset(root, row);
  if (asset.openMode !== "inline_edit") {
    throw new Error(`Heavy document "${asset.title}" is read-only inside MyVibe; open with system default app.`);
  }

  fs.writeFileSync(asset.resolvedPath, content, "utf8");
  const stat = fs.statSync(asset.resolvedPath);
  const extracted = await extractFileText(asset.resolvedPath);
  const now = new Date().toISOString();

  db.prepare(
    "UPDATE assets SET file_size = ?, file_mtime_ms = ?, content_hash = ?, index_status = ?, updated_at = ? WHERE id = ?"
  ).run(stat.size, Math.round(stat.mtimeMs), sha256File(asset.resolvedPath), extracted.indexStatus, now, id);

  db.prepare("DELETE FROM extracted_chunks WHERE asset_id = ?").run(id);
  const insertChunk = db.prepare(
    "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
  );
  for (const chunk of extracted.chunks) {
    insertChunk.run(id, chunk.chunkIndex, chunk.locator, chunk.rawText, chunk.tokenEstimate);
  }

  const compText = readCompanionContent(root, asset.companionNotePath);
  upsertFtsEntry(db, id, {
    title: asset.title,
    tags: asset.tags,
    companion: compText,
    body: extracted.fullText
  });

  const updatedRow = db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as Record<string, unknown>;
  return mapRowToVaultAsset(root, updatedRow);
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
  const row = db
    .prepare("SELECT * FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const asset = mapRowToVaultAsset(root, row);
  fs.mkdirSync(getCompanionNotesDir(root), { recursive: true });
  const compPath = path.resolve(root, asset.companionNotePath);
  fs.writeFileSync(compPath, `${markdown.trimEnd()}\n`, "utf8");

  const nextTags = Array.isArray(tags)
    ? [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))]
    : asset.tags;
  replaceAssetTags(db, id, nextTags);

  const chunks = db
    .prepare("SELECT raw_text FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC")
    .all(id) as Array<{ raw_text: string }>;
  const fullBody = chunks.map((c) => c.raw_text).join("\n\n");

  const now = new Date().toISOString();
  db.prepare("UPDATE assets SET updated_at = ? WHERE id = ?").run(now, id);
  upsertFtsEntry(db, id, {
    title: asset.title,
    tags: nextTags,
    companion: markdown,
    body: fullBody
  });

  const updatedRow = db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as Record<string, unknown>;
  return mapRowToVaultAsset(root, updatedRow);
}

export async function relocateVaultFile(root: string, id: string, newPath: string): Promise<VaultAsset> {
  const absNew = path.resolve(newPath);
  if (!fs.existsSync(absNew) || !fs.statSync(absNew).isFile()) {
    throw new Error(`New source file does not exist: "${absNew}"`);
  }
  const db = getDatabase(root);
  const row = db
    .prepare("SELECT * FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Vault file "${id}" not found.`);

  const stat = fs.statSync(absNew);
  const ext = path.extname(absNew).toLowerCase();
  const { subKind, openMode } = classifyExtension(ext);
  const extracted = await extractFileText(absNew);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE assets
     SET source_mode = 'linked', sub_kind = ?, open_mode = ?, file_path = ?, ext = ?,
         file_size = ?, file_mtime_ms = ?, content_hash = ?, index_status = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    subKind,
    openMode,
    absNew,
    ext,
    stat.size,
    Math.round(stat.mtimeMs),
    sha256File(absNew),
    extracted.indexStatus,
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

  const asset = mapRowToVaultAsset(root, db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as Record<string, unknown>);
  const compText = readCompanionContent(root, asset.companionNotePath);
  upsertFtsEntry(db, id, {
    title: asset.title,
    tags: asset.tags,
    companion: compText,
    body: extracted.fullText
  });
  return asset;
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

export function searchVault(
  root: string,
  {
    query,
    subKind,
    tag,
    limit = 20
  }: { query: string; subKind?: VaultSubKind; tag?: string; limit?: number }
): VaultSearchHit[] {
  const { andQuery, orQuery } = buildFtsMatchQueries(query);
  if (!andQuery && !orQuery) return [];

  const db = getDatabase(root);
  const runMatch = (matchExpr: string) =>
    db
      .prepare(
        `SELECT a.*,
                bm25(fts_assets, 5.0, 4.0, 3.0, 1.0) AS rank_score,
                snippet(fts_assets, 4, '[', ']', '...', 16) AS body_snip,
                snippet(fts_assets, 3, '[', ']', '...', 16) AS comp_snip
         FROM fts_assets
         INNER JOIN assets a ON a.id = fts_assets.asset_id
         WHERE a.kind = 'file' AND fts_assets MATCH ?
         ORDER BY rank_score ASC
         LIMIT ?`
      )
      .all(matchExpr, limit * 2) as Array<Record<string, unknown>>;

  let rows = runMatch(andQuery);
  if (rows.length === 0 && orQuery !== andQuery) {
    rows = runMatch(orQuery);
  }

  const hits: VaultSearchHit[] = [];
  for (const r of rows) {
    const mapped = mapRowToVaultAsset(root, r);
    if (subKind && mapped.subKind !== subKind) continue;
    if (tag && !mapped.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) continue;

    const snip = String(r.comp_snip || r.body_snip || mapped.summary || "").replace(/\s+/g, " ").trim();
    hits.push({
      id: mapped.id,
      title: mapped.title,
      subKind: mapped.subKind,
      sourceMode: mapped.sourceMode,
      openMode: mapped.openMode,
      ext: mapped.ext,
      resolvedPath: mapped.resolvedPath,
      indexStatus: mapped.indexStatus,
      tags: mapped.tags,
      snippet: snip,
      companionPreview: mapped.companionPreview,
      chunkCount: mapped.chunkCount,
      score: Number((-Number(r.rank_score || 0)).toFixed(4)),
      updatedAt: mapped.updatedAt
    });
    if (hits.length >= limit) break;
  }

  return hits;
}

export function readFileChunk(root: string, id: string, chunkIndex = 0): ExtractedChunk & { totalChunks: number; title: string } {
  const db = getDatabase(root);
  const asset = db
    .prepare("SELECT title FROM assets WHERE id = ? AND kind = 'file'")
    .get(id) as { title: string } | undefined;
  if (!asset) {
    throw new Error(`Vault file "${id}" not found.`);
  }

  const totalChunks = getChunkCount(root, id);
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
