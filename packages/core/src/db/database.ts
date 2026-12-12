/**
 * 基于 Node 22 原生 `node:sqlite` 的本地索引与全文检索引擎：
 * 负责 WAL 连接池、幂等建表与字段迁移、中英文分词以及 FTS5 匹配查询构造。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { terminateExtractWorker } from "../extractors/workerRunner.js";
import { migrateLegacyManagedBlobs } from "../vault/managedPaths.js";

const DB_FILENAME = "myvibe.sqlite";
const CJK_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });
const CJK_RE = /[\u4e00-\u9fff]/;
/** 单篇文档进入 FTS5 索引的最大字符与词元上限，防止数 MB 压测大文件膨胀单行词表拖慢检索 */
const MAX_FTS_INPUT_CHARS = 120_000;
const MAX_FTS_TOKENS = 40_000;

/** 当前 SQLite 数据库 Schema 版本号（配合 PRAGMA user_version 与 schema_migrations 审计表做事务升级） */
export const CURRENT_SCHEMA_VERSION = 6;

interface SchemaMigration {
  version: number;
  name: string;
  up: (db: DatabaseSync, root: string) => void;
}

const dbPool = new Map<string, DatabaseSync>();
const closeCleanupHooks = new Set<() => void>();

export function registerDbCloseCleanup(hook: () => void): () => void {
  closeCleanupHooks.add(hook);
  return () => {
    closeCleanupHooks.delete(hook);
  };
}

function formatPreview(markdown: string): string {
  return String(markdown || "").replace(/\s+/g, " ").trim().slice(0, 140);
}

export function getSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  return Number(row?.user_version || 0);
}

function hasColumn(db: DatabaseSync, table: string, colName: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === colName);
}

const SCHEMA_MIGRATIONS: ReadonlyArray<SchemaMigration> = [
  {
    version: 1,
    name: "add_companion_preview_and_backfill",
    up: (db, root) => {
      if (!hasColumn(db, "assets", "companion_preview")) {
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
    }
  },
  {
    version: 2,
    name: "add_index_error_and_trim_bloated_fts",
    up: (db) => {
      if (!hasColumn(db, "assets", "index_error")) {
        db.exec("ALTER TABLE assets ADD COLUMN index_error TEXT NOT NULL DEFAULT ''");
      }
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
  },
  {
    version: 3,
    name: "create_watched_folders_table",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS watched_folders (
          dir_path TEXT PRIMARY KEY,
          tags_json TEXT NOT NULL DEFAULT '[]',
          recursive INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_synced_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
    }
  },
  {
    version: 4,
    name: "add_asset_pinning_columns",
    up: (db) => {
      if (!hasColumn(db, "assets", "pinned")) {
        db.exec("ALTER TABLE assets ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
      }
      if (!hasColumn(db, "assets", "pinned_at")) {
        db.exec("ALTER TABLE assets ADD COLUMN pinned_at TEXT NOT NULL DEFAULT ''");
      }
    }
  },
  {
    version: 5,
    name: "create_dialogue_history_fts_and_retokenize",
    up: (db, root) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS dialogue_history (
          turn_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          source_agent TEXT NOT NULL DEFAULT '',
          workspace_label TEXT NOT NULL DEFAULT '',
          workspace_path TEXT NOT NULL DEFAULT '',
          user_query TEXT NOT NULL,
          assistant_summary TEXT NOT NULL DEFAULT '',
          mentioned_files_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_dialogue_history_created ON dialogue_history(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_dialogue_history_session ON dialogue_history(session_id, created_at DESC);

        CREATE VIRTUAL TABLE IF NOT EXISTS fts_dialogues USING fts5(
          turn_id UNINDEXED,
          session_id UNINDEXED,
          workspace_tokens,
          files_tokens,
          query_tokens,
          reply_tokens
        );
      `);

      // 重建已有资产 FTS 词表，使旧库立即受益于下划线切分、驼峰拆词与未知中文连续串 2-gram 修复
      const assetRows = db
        .prepare(
          `SELECT a.id, a.title, a.companion_note_path, a.companion_preview,
                  (SELECT GROUP_CONCAT(t.name, char(31))
                   FROM asset_tags at
                   INNER JOIN tags t ON t.id = at.tag_id
                   WHERE at.asset_id = a.id) AS tags_concat
           FROM assets a`
        )
        .all() as Array<{
        id: string;
        title: string;
        companion_note_path: string | null;
        companion_preview: string;
        tags_concat: string | null;
      }>;

      if (assetRows.length > 0) {
        const selectChunks = db.prepare(
          "SELECT raw_text FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC"
        );
        const delFts = db.prepare("DELETE FROM fts_assets WHERE asset_id = ?");
        const insFts = db.prepare(
          "INSERT INTO fts_assets (asset_id, title_tokens, tags_tokens, companion_tokens, body_tokens) VALUES (?, ?, ?, ?, ?)"
        );
        for (const r of assetRows) {
          const tags = r.tags_concat ? r.tags_concat.split("\x1f").filter(Boolean) : [];
          let comp = r.companion_preview || "";
          if (r.companion_note_path) {
            const fullComp = path.resolve(root, r.companion_note_path);
            if (fs.existsSync(fullComp)) {
              try {
                comp = fs.readFileSync(fullComp, "utf8");
              } catch {
                // 保留 preview 兜底
              }
            }
          }
          const chunks = selectChunks.all(r.id) as Array<{ raw_text: string }>;
          const body = chunks.map((c) => c.raw_text).join("\n\n");
          delFts.run(r.id);
          insFts.run(
            r.id,
            tokenizeForFts(r.title),
            tokenizeForFts(tags.join(" ")),
            tokenizeForFts(comp),
            tokenizeForFts(body)
          );
        }
      }
    }
  },
  {
    version: 6,
    name: "migrate_managed_blobs_to_subdirectories",
    up: (db, root) => {
      migrateLegacyManagedBlobs(db, root);
    }
  }
];

function initSchema(db: DatabaseSync, root: string): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  const hadAssets = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'assets'").get()
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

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
      pinned INTEGER NOT NULL DEFAULT 0,
      pinned_at TEXT NOT NULL DEFAULT '',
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

    CREATE TABLE IF NOT EXISTS watched_folders (
      dir_path TEXT PRIMARY KEY,
      tags_json TEXT NOT NULL DEFAULT '[]',
      recursive INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_synced_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dialogue_history (
      turn_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      source_agent TEXT NOT NULL DEFAULT '',
      workspace_label TEXT NOT NULL DEFAULT '',
      workspace_path TEXT NOT NULL DEFAULT '',
      user_query TEXT NOT NULL,
      assistant_summary TEXT NOT NULL DEFAULT '',
      mentioned_files_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dialogue_history_created ON dialogue_history(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_dialogue_history_session ON dialogue_history(session_id, created_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS fts_dialogues USING fts5(
      turn_id UNINDEXED,
      session_id UNINDEXED,
      workspace_tokens,
      files_tokens,
      query_tokens,
      reply_tokens
    );
  `);

  const currentVersion = getSchemaVersion(db);
  if (!hadAssets && currentVersion === 0) {
    const now = new Date().toISOString();
    const ins = db.prepare("INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)");
    for (const m of SCHEMA_MIGRATIONS) {
      ins.run(m.version, m.name, now);
    }
    db.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
    return;
  }

  if (currentVersion >= CURRENT_SCHEMA_VERSION) {
    return;
  }

  const recordStmt = db.prepare(
    "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
  );

  for (const migration of SCHEMA_MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    runInImmediateTransaction(db, () => {
      migration.up(db, root);
      recordStmt.run(migration.version, migration.name, new Date().toISOString());
      db.exec(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

/**
 * 在 `BEGIN IMMEDIATE` 写锁事务中执行多语句/多表变更；
 * 若中途发生约束冲突或 SQLite 已自动中止事务，安全兜底 `ROLLBACK` 而不覆盖原始异常。
 */
export function runInImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // 若 SQLite 已自动回滚事务，忽略二次 ROLLBACK 报错以保留真实根因异常
    }
    throw err;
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
  for (const hook of [...closeCleanupHooks]) {
    try {
      hook();
    } catch {
      // Ignore watcher cleanup errors
    }
  }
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

const CJK_RUN_OR_ASCII_RE = /[\u4e00-\u9fff]+|[^\u4e00-\u9fff]+/g;

function splitCamelSubTokens(token: string): string[] {
  const spaced = token
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return spaced
    .split(/\s+/)
    .map((s) => s.toLowerCase())
    .filter(Boolean);
}

/**
 * 将中英文混合文本切分为空格分隔的 FTS5 安全词元：
 * - 中文词使用 Intl.Segmenter 切词；3 字及以上词元及含单字未登录词的连续汉字串均补充 2-gram 滑窗（保障专名/新词召回）
 * - 英文与数字以非字母数字（含下划线 `_`）切分，并自动拆出驼峰命名子词元
 */
export function tokenizeForFts(text: string): string {
  const raw = String(text || "").slice(0, MAX_FTS_INPUT_CHARS);
  if (!raw.trim()) return "";
  const tokens: string[] = [];

  const runs = raw.match(CJK_RUN_OR_ASCII_RE) || [];
  for (const run of runs) {
    if (tokens.length >= MAX_FTS_TOKENS) break;
    if (CJK_RE.test(run)) {
      const segs: string[] = [];
      let hasSingleCharSeg = false;
      for (const seg of CJK_WORD_SEGMENTER.segment(run)) {
        if (!seg.isWordLike) continue;
        const w = seg.segment.trim();
        if (!w) continue;
        segs.push(w);
        if (w.length === 1) hasSingleCharSeg = true;
      }

      const emittedInRun = new Set<string>();
      for (const w of segs) {
        if (tokens.length >= MAX_FTS_TOKENS) break;
        tokens.push(w);
        emittedInRun.add(w);
        if (w.length >= 3) {
          for (let i = 0; i <= w.length - 2; i += 1) {
            if (tokens.length >= MAX_FTS_TOKENS) break;
            const bg = w.slice(i, i + 2);
            tokens.push(bg);
            emittedInRun.add(bg);
          }
        }
      }
      if (hasSingleCharSeg && run.length >= 2) {
        for (let i = 0; i <= run.length - 2; i += 1) {
          if (tokens.length >= MAX_FTS_TOKENS) break;
          const bg = run.slice(i, i + 2);
          if (!emittedInRun.has(bg)) {
            tokens.push(bg);
            emittedInRun.add(bg);
          }
        }
      }
    } else {
      const asciiParts = run.match(/[a-zA-Z0-9_]+/g) || [];
      for (const rawPart of asciiParts) {
        if (tokens.length >= MAX_FTS_TOKENS) break;
        const trimmed = rawPart.replace(/^_+|_+$/g, "");
        if (!trimmed) continue;
        const lowerFull = trimmed.toLowerCase();
        // 先保留完整下划线标识符（如 uniquetoken_pdf_2026），让 FTS5 unicode61 维持相邻短语位置
        tokens.push(lowerFull);
        if (tokens.length >= MAX_FTS_TOKENS) break;

        const seenSub = new Set<string>([lowerFull]);
        const subParts = trimmed.includes("_")
          ? trimmed.split(/_+/).filter(Boolean)
          : [trimmed];
        for (const sp of subParts) {
          if (tokens.length >= MAX_FTS_TOKENS) break;
          const spLower = sp.toLowerCase();
          if (!seenSub.has(spLower)) {
            seenSub.add(spLower);
            tokens.push(spLower);
            if (tokens.length >= MAX_FTS_TOKENS) break;
          }
          const camelParts = splitCamelSubTokens(sp);
          if (camelParts.length > 1) {
            for (const cp of camelParts) {
              if (tokens.length >= MAX_FTS_TOKENS) break;
              if (!seenSub.has(cp)) {
                seenSub.add(cp);
                tokens.push(cp);
              }
            }
          }
        }
      }
    }
  }

  return tokens.join(" ");
}

export interface BuiltFtsMatchQueries {
  andQuery: string;
  orQuery: string;
  relaxedAndQuery: string;
  primaryTerms: string[];
  expandedTerms: string[];
}

/**
 * 构造双引号包裹的 FTS5 `MATCH` 表达式：
 * - `primaryTerms` 仅保留词级主词元（并对未登录单字汉字连续串做成对 2-gram 组合，绝不塞入合法长词的交叉中段 2-gram）
 * - 提供精确 `andQuery`、宽容 2-gram/驼峰 `relaxedAndQuery` 与降权兜底 `orQuery`
 */
export function buildFtsMatchQueries(rawQuery: string): BuiltFtsMatchQueries {
  const cleanRaw = String(rawQuery || "").trim();
  if (!cleanRaw) {
    return { andQuery: "", orQuery: "", relaxedAndQuery: "", primaryTerms: [], expandedTerms: [] };
  }

  const primarySet = new Set<string>();
  const relaxedSet = new Set<string>();
  const singleFallbackSet = new Set<string>();

  const runs = cleanRaw.match(CJK_RUN_OR_ASCII_RE) || [];
  for (const run of runs) {
    if (CJK_RE.test(run)) {
      const segs: string[] = [];
      for (const seg of CJK_WORD_SEGMENTER.segment(run)) {
        if (!seg.isWordLike) continue;
        const w = seg.segment.trim();
        if (w) segs.push(w);
      }

      let singleBuf = "";
      const flushSingleBuf = (nextWord?: string) => {
        if (!singleBuf) return;
        if (singleBuf.length >= 2) {
          for (let i = 0; i <= singleBuf.length - 2; i += 1) {
            const bg = singleBuf.slice(i, i + 2);
            primarySet.add(bg);
            relaxedSet.add(bg);
          }
        } else if (nextWord && nextWord.length >= 1) {
          const bridge = `${singleBuf}${nextWord[0]}`;
          primarySet.add(bridge);
          relaxedSet.add(bridge);
        } else {
          singleFallbackSet.add(singleBuf);
        }
        singleBuf = "";
      };

      for (const w of segs) {
        if (w.length === 1) {
          singleBuf += w;
        } else {
          flushSingleBuf(w);
          primarySet.add(w);
          if (w.length >= 3) {
            for (let i = 0; i <= w.length - 2; i += 1) {
              relaxedSet.add(w.slice(i, i + 2));
            }
          } else {
            relaxedSet.add(w);
          }
        }
      }
      flushSingleBuf();
    } else {
      const asciiParts = run.match(/[a-zA-Z0-9_]+/g) || [];
      for (const rawPart of asciiParts) {
        const trimmed = rawPart.replace(/^_+|_+$/g, "");
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase().replace(/"/g, "");
        if (!lower) continue;
        if (lower.length >= 2 || /^[a-z0-9]$/i.test(lower)) {
          primarySet.add(lower);
          if (trimmed.includes("_")) {
            for (const sp of trimmed.split(/_+/).filter(Boolean)) {
              const spLower = sp.toLowerCase().replace(/"/g, "");
              if (spLower && (spLower.length >= 2 || /^[a-z0-9]$/i.test(spLower))) {
                relaxedSet.add(spLower);
              }
            }
          } else {
            const camel = splitCamelSubTokens(trimmed);
            if (camel.length > 1) {
              for (const cp of camel) {
                if (cp.length >= 2 || /^[a-z0-9]$/i.test(cp)) {
                  relaxedSet.add(cp);
                }
              }
            } else {
              relaxedSet.add(lower);
            }
          }
        }
      }
    }
  }

  if (primarySet.size === 0) {
    for (const s of singleFallbackSet) {
      primarySet.add(s);
      relaxedSet.add(s);
    }
  }

  const primaryTerms = [...primarySet].map((t) => t.replace(/"/g, "")).filter(Boolean).slice(0, 12);
  const relaxedTerms = [...relaxedSet].map((t) => t.replace(/"/g, "")).filter(Boolean).slice(0, 12);
  const orSet = new Set<string>(primaryTerms);
  if (primaryTerms.length <= 3) {
    for (const rt of relaxedTerms) orSet.add(rt);
  }
  const orTerms = [...orSet].slice(0, 12);

  const andQuery = primaryTerms.length > 0 ? primaryTerms.map((t) => `"${t}"`).join(" AND ") : "";
  const relaxedAndQuery =
    relaxedTerms.length > 0 && relaxedTerms.join(" ") !== primaryTerms.join(" ")
      ? relaxedTerms.map((t) => `"${t}"`).join(" AND ")
      : "";
  const orQuery = orTerms.length > 0 ? orTerms.map((t) => `"${t}"`).join(" OR ") : "";

  const expandedSet = new Set<string>();
  for (const rawTok of cleanRaw.toLowerCase().split(/\s+/)) {
    const t = rawTok.trim();
    if (t) expandedSet.add(t);
  }
  for (const t of primaryTerms) expandedSet.add(t);
  if (primaryTerms.length <= 2) {
    for (const t of relaxedTerms) expandedSet.add(t);
  }
  const expandedTerms = [...expandedSet].sort((a, b) => b.length - a.length);

  return {
    andQuery,
    orQuery,
    relaxedAndQuery,
    primaryTerms,
    expandedTerms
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
