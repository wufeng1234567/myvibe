/**
 * 文件台（Document Vault）共享常量、强类型 SQLite 行模型、路径展开与文件名清洗底座：
 * 作为 `vault/*` 子模块的无环公共层，不反向依赖入库、检索或迁移子模块。
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { runInImmediateTransaction } from "../db/database.js";
import { describeFileType } from "../extractors/fileTypes.js";
import type { IndexStatus, OpenMode, SourceMode, VaultAsset, VaultSubKind } from "../schemas/index.js";
import { normalizePathKey } from "../utils/fsAtomic.js";
import {
  BLOBS_DIR,
  getBlobsDir,
  insertSuffixToName,
  normalizeManagedSubDir,
  sanitizePhysicalFileName
} from "./managedPaths.js";
import { normalizeCandidatePath } from "./vaultFolders.js";

export {
  BLOBS_DIR,
  getBlobsDir,
  insertSuffixToName,
  normalizeManagedSubDir,
  runInImmediateTransaction,
  sanitizePhysicalFileName
};

export const COMPANION_DIR = "companion-notes";
export const TAG_SEP = "\x1f";
export const ATOMIC_TMP_FILE_RE = /\.\d+\.\d+\.[0-9a-f]{8}\.tmp$/i;

export const SKIP_SCAN_DIRS = new Set([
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

export const SKIP_NOISE_FILES = new Set(["thumbs.db", ".ds_store", "desktop.ini"]);

/** 单条 SQL 关联聚合 chunk_count 与标签列表，避免列表查询时的 N+1 SQL 与磁盘读取 */
export const ASSET_SELECT_COLUMNS = `
  a.*,
  (SELECT COUNT(*) FROM extracted_chunks ec WHERE ec.asset_id = a.id) AS chunk_count,
  (SELECT GROUP_CONCAT(t.name, char(31))
   FROM asset_tags at
   INNER JOIN tags t ON t.id = at.tag_id
   WHERE at.asset_id = a.id) AS tags_concat
`;

/** SQLite `assets` 表（含 `ASSET_SELECT_COLUMNS` 聚合列）的强类型行契约 */
export interface VaultAssetDbRow {
  id: string;
  kind: string;
  sub_kind: VaultSubKind;
  title: string;
  summary: string | null;
  source_mode: SourceMode;
  open_mode: OpenMode;
  file_path: string;
  ext: string | null;
  companion_note_path: string | null;
  companion_preview: string | null;
  has_sensitive_hint: number;
  file_size: number | null;
  file_mtime_ms: number | null;
  content_hash: string | null;
  index_status: IndexStatus;
  index_error: string | null;
  pinned: number | null;
  pinned_at: string | null;
  created_at: string;
  updated_at: string;
  chunk_count?: number | null;
  tags_concat?: string | null;
}

export function generateDocId(): string {
  const ts = Date.now().toString(36);
  const rand = randomBytes(3).toString("hex");
  return `doc_${ts}_${rand}`;
}

export function formatCompanionPreview(markdown: string): string {
  return String(markdown || "").replace(/\s+/g, " ").trim().slice(0, 140);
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

export function isSkippedNoiseFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (SKIP_NOISE_FILES.has(lower)) return true;
  if (fileName.startsWith("~$")) return true; // Office 临时锁文件
  if (ATOMIC_TMP_FILE_RE.test(fileName)) return true; // 内部原子写盘临时文件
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
    const key = normalizePathKey(absFile);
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

export function computeFileHash(filePath: string, stat: fs.Stats): string {
  if (stat.size > 50 * 1024 * 1024) {
    return `${stat.size}:${Math.round(stat.mtimeMs)}`;
  }
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex").slice(0, 16);
}

export function readCompanionContent(root: string, companionRelPath: string | null): string {
  if (!companionRelPath) return "";
  const full = path.resolve(root, companionRelPath);
  if (!fs.existsSync(full)) return "";
  return fs.readFileSync(full, "utf8");
}

export function parseTagsConcat(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  return raw
    .split(TAG_SEP)
    .map((t) => t.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

export function mapBatchedRowToVaultAsset(root: string, row: VaultAssetDbRow): VaultAsset {
  const id = String(row.id);
  const sourceMode = row.source_mode;
  const filePath = String(row.file_path);
  const resolvedPath = resolveVaultSourcePath(root, sourceMode, filePath);
  const ext = String(row.ext || "");
  const typeInfo = describeFileType(ext);
  const compRel = row.companion_note_path ? String(row.companion_note_path) : `${COMPANION_DIR}/${id}.md`;

  return {
    id,
    kind: "file",
    subKind: row.sub_kind,
    category: typeInfo.category,
    formatLabel: typeInfo.formatLabel,
    title: String(row.title),
    summary: String(row.summary || ""),
    sourceMode,
    openMode: row.open_mode,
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
    indexStatus: row.index_status,
    indexError: row.index_error ? String(row.index_error) : undefined,
    chunkCount: Number(row.chunk_count || 0),
    pinned: Boolean(row.pinned),
    pinnedAt: row.pinned_at ? String(row.pinned_at) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function querySingleBatchedRow(db: DatabaseSync, id: string): VaultAssetDbRow | undefined {
  return db
    .prepare(`SELECT ${ASSET_SELECT_COLUMNS} FROM assets a WHERE a.id = ? AND a.kind = 'file'`)
    .get(id) as VaultAssetDbRow | undefined;
}

export function loadChunksAndBodyForFts(
  db: DatabaseSync,
  assetId: string
): {
  chunks: Array<{ chunk_index: number; locator: string; raw_text: string; token_estimate: number }>;
  fullBody: string;
} {
  const chunks = db
    .prepare(
      "SELECT chunk_index, locator, raw_text, token_estimate FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC"
    )
    .all(assetId) as Array<{
    chunk_index: number;
    locator: string;
    raw_text: string;
    token_estimate: number;
  }>;
  return {
    chunks,
    fullBody: chunks.map((c) => c.raw_text).join("\n\n")
  };
}

/** 清洗用户输入的新建文本文件名：去掉非法字符、Windows 保留名与尾部点/空格，缺省补 .txt */
export function sanitizeNewFileName(rawName: string): string {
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
