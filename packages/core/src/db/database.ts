/**
 * 基于 Node 22 原生 `node:sqlite` 的本地索引与全文检索引擎：
 * 负责 WAL 连接池、幂等建表与字段迁移、中英文分词以及 FTS5 匹配查询构造。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { terminateExtractWorker } from "../extractors/workerRunner.js";

const DB_FILENAME = "myvibe.sqlite";
const CJK_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });
const CJK_RE = /[\u4e00-\u9fff]/;
/** 单篇文档进入 FTS5 索引的最大字符与词元上限，防止数 MB 压测大文件膨胀单行词表拖慢检索 */
const MAX_FTS_INPUT_CHARS = 120_000;
const MAX_FTS_TOKENS = 40_000;

const dbPool = new Map<string, DatabaseSync>();

function formatPreview(markdown: string): string {
  return String(markdown || "").replace(/\s+/g, " ").trim().slice(0, 140);
}

function initSchema(db: DatabaseSync, root: string): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      sub_kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      source_mode TEXT NOT NULL DEFAULT 'managed',
      open_mode TEXT NOT NULL DEFAULT 'inline_edit',
      file_path TEXT NOT NULL DEFAULT '',
      ext TEXT NOT NULL DEFAULT '',
      companion_note_path TEXT,
      companion_preview TEXT NOT NULL DEFAULT '',
      has_sensitive_hint INTEGER NOT NULL DEFAULT 0,
      file_size INTEGER NOT NULL DEFAULT 0,
      file_mtime_ms INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT DEFAULT '',
      index_status TEXT NOT NULL DEFAULT 'ready',
      index_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_assets_kind_updated ON assets(kind, updated_at DESC);

    CREATE TABLE IF NOT EXISTS extracted_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      locator TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      token_estimate INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_asset ON extracted_chunks(asset_id, chunk_index);

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS asset_tags (
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (asset_id, tag_id)
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS fts_assets USING fts5(
      asset_id UNINDEXED,
      title_tokens,
      tags_tokens,
      companion_tokens,
      body_tokens
    );
  `);

  // 幂等兼容迁移：旧库若缺少 companion_preview 列，则在线补列并从伴生便签一次性回填摘要
  const columns = db.prepare("PRAGMA table_info(assets)").all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === "index_error")) {
    db.exec("ALTER TABLE assets ADD COLUMN index_error TEXT NOT NULL DEFAULT ''");
  }
  const hasCompanionPreview = columns.some((c) => c.name === "companion_preview");
  if (!hasCompanionPreview) {
    db.exec("ALTER TABLE assets ADD COLUMN companion_preview TEXT NOT NULL DEFAULT ''");
    const rows = db
      .prepare("SELECT id, companion_note_path FROM assets WHERE kind = 'file' AND companion_note_path IS NOT NULL")
      .all() as Array<{ id: string; companion_note_path: string }>;
    const updatePreview = db.prepare("UPDATE assets SET companion_preview = ? WHERE id = ?");
    for (const row of rows) {
      const compPath = path.resolve(root, row.companion_note_path);
      if (fs.existsSync(compPath)) {
        const preview = formatPreview(fs.readFileSync(compPath, "utf8"));
        if (preview) {
          updatePreview.run(preview, row.id);
        }
      }
    }
  }

  // 幂等清理历史超大单行 FTS 词表（如 >300KB 的压测大表/长文本），截断至安全词元边界以保毫秒级响应
  const bloatedRows = db
    .prepare(
      "SELECT asset_id, title_tokens, tags_tokens, companion_tokens, body_tokens FROM fts_assets WHERE length(body_tokens) > 300000"
    )
    .all() as Array<{
    asset_id: string;
    title_tokens: string;
    tags_tokens: string;
    companion_tokens: string;
    body_tokens: string;
  }>;
  if (bloatedRows.length > 0) {
    const delStmt = db.prepare("DELETE FROM fts_assets WHERE asset_id = ?");
    const insStmt = db.prepare(
      "INSERT INTO fts_assets (asset_id, title_tokens, tags_tokens, companion_tokens, body_tokens) VALUES (?, ?, ?, ?, ?)"
    );
    for (const r of bloatedRows) {
      const cutIdx = r.body_tokens.lastIndexOf(" ", 240_000);
      const trimmedBody = cutIdx > 0 ? r.body_tokens.slice(0, cutIdx) : r.body_tokens.slice(0, 240_000);
      delStmt.run(r.asset_id);
      insStmt.run(r.asset_id, r.title_tokens, r.tags_tokens, r.companion_tokens, trimmedBody);
    }
  }
}

export function getDatabase(root: string): DatabaseSync {
  const resolvedRoot = path.resolve(root);
  const existing = dbPool.get(resolvedRoot);
  if (existing) return existing;

  fs.mkdirSync(resolvedRoot, { recursive: true });
  const dbPath = path.join(resolvedRoot, DB_FILENAME);
  const db = new DatabaseSync(dbPath);
  initSchema(db, resolvedRoot);
  dbPool.set(resolvedRoot, db);
  return db;
}

export function closeDatabase(root: string): void {
  const resolvedRoot = path.resolve(root);
  const db = dbPool.get(resolvedRoot);
  if (db) {
    try {
      db.close();
    } catch {
      // Ignore double-close
    }
    dbPool.delete(resolvedRoot);
  }
}

export function closeAllDatabases(): void {
  for (const [key, db] of dbPool.entries()) {
    try {
      db.close();
    } catch {
      // Ignore
    }
    dbPool.delete(key);
  }
  void terminateExtractWorker();
}

/**
 * 将中英文混合文本切分为空格分隔的 FTS5 安全词元：
 * 中文长词额外补充 2-gram 滑窗以提升子串召回，英文复合词按符号拆分子词元。
 */
export function tokenizeForFts(text: string): string {
  const raw = String(text || "").slice(0, MAX_FTS_INPUT_CHARS).toLowerCase();
  if (!raw.trim()) return "";
  const tokens: string[] = [];

  for (const seg of CJK_WORD_SEGMENTER.segment(raw)) {
    if (tokens.length >= MAX_FTS_TOKENS) break;
    if (!seg.isWordLike) continue;
    const w = seg.segment.trim();
    if (!w) continue;

    if (CJK_RE.test(w)) {
      tokens.push(w);
      if (w.length >= 3) {
        for (let i = 0; i <= w.length - 2; i += 1) {
          if (tokens.length >= MAX_FTS_TOKENS) break;
          tokens.push(w.slice(i, i + 2));
        }
      }
    } else {
      const clean = w.replace(/[^a-z0-9_]/g, " ").trim();
      if (clean) {
        for (const sub of clean.split(/\s+/)) {
          if (sub) {
            tokens.push(sub);
            if (tokens.length >= MAX_FTS_TOKENS) break;
          }
        }
      }
    }
  }

  return tokens.join(" ");
}

/**
 * 构造双引号包裹的 FTS5 `MATCH` 表达式（先精确 AND，无结果时回退 OR），
 * 避免路径斜杠、连字符或标点触发 FTS5 语法报错。
 */
export function buildFtsMatchQueries(rawQuery: string): { andQuery: string; orQuery: string } {
  const tokenSet = new Set<string>();
  for (const t of tokenizeForFts(rawQuery).split(/\s+/)) {
    const clean = t.replace(/"/g, "").trim();
    if (clean.length >= 2 || /^[a-z0-9]$/i.test(clean)) {
      tokenSet.add(clean);
    }
  }

  if (tokenSet.size === 0) {
    for (const seg of CJK_WORD_SEGMENTER.segment(String(rawQuery || "").toLowerCase())) {
      if (seg.isWordLike && seg.segment.trim()) {
        tokenSet.add(seg.segment.trim().replace(/"/g, ""));
      }
    }
  }

  const quoted = [...tokenSet].slice(0, 12).map((t) => `"${t}"`);
  if (quoted.length === 0) return { andQuery: "", orQuery: "" };
  return {
    andQuery: quoted.join(" AND "),
    orQuery: quoted.join(" OR ")
  };
}

export function replaceAssetTags(db: DatabaseSync, assetId: string, tags: string[]): void {
  db.prepare("DELETE FROM asset_tags WHERE asset_id = ?").run(assetId);
  const insertTag = db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)");
  const selectTag = db.prepare("SELECT id FROM tags WHERE name = ?");
  const linkTag = db.prepare("INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)");

  for (const raw of tags) {
    const tag = String(raw || "").trim();
    if (!tag) continue;
    insertTag.run(tag);
    const row = selectTag.get(tag) as { id: number } | undefined;
    if (row) {
      linkTag.run(assetId, row.id);
    }
  }
}

export function upsertFtsEntry(
  db: DatabaseSync,
  assetId: string,
  fields: { title: string; tags: string[]; companion: string; body: string }
): void {
  db.prepare("DELETE FROM fts_assets WHERE asset_id = ?").run(assetId);
  db.prepare(
    "INSERT INTO fts_assets (asset_id, title_tokens, tags_tokens, companion_tokens, body_tokens) VALUES (?, ?, ?, ?, ?)"
  ).run(
    assetId,
    tokenizeForFts(fields.title),
    tokenizeForFts(fields.tags.join(" ")),
    tokenizeForFts(fields.companion),
    tokenizeForFts(fields.body)
  );
}
