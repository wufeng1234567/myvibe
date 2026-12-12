/**
 * 文件台（Document Vault）本地托管目录结构化路径、冲突避让与历史扁平文件迁移叶子模块：
 * - 严格保持无环叶子边界（仅依赖 Node 原生 API、`node:sqlite` 类型与 `fsAtomic.ts`）
 * - 将 `blobs/<doc_id>.<ext>` 扁平存储升级为 `blobs/<子目录>/<真实文件名>`，保留安全边界并支持 Schema v6 无损迁移
 */
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { normalizePathKey } from "../utils/fsAtomic.js";

export const BLOBS_DIR = "blobs";

export function getBlobsDir(root: string): string {
  return path.join(root, BLOBS_DIR);
}

/** 生成「名称 (2).txt」式的重名副本文件名 */
export function insertSuffixToName(fileName: string, index: number): string {
  const ext = path.extname(fileName);
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  return `${base} (${index})${ext}`;
}

/** 清洗跨目录落盘的物理文件/目录名：保留指定扩展名并转义 Windows 保留设备名 */
export function sanitizePhysicalFileName(rawName: string, fallbackExt: string): string {
  let name = String(rawName || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
  const normExt = fallbackExt
    ? fallbackExt.startsWith(".")
      ? fallbackExt.toLowerCase()
      : `.${fallbackExt.toLowerCase()}`
    : "";
  if (!name) {
    name = `未命名${normExt}`;
  } else if (normExt && path.extname(name).toLowerCase() !== normExt) {
    name = `${name}${normExt}`;
  }
  const ext = path.extname(name);
  let base = name.slice(0, ext ? name.length - ext.length : name.length).replace(/[ .]+$/, "");
  if (!base) base = "未命名";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = `_${base}`;
  if (base.length > 180) base = base.slice(0, 180);
  return `${base}${ext}`;
}

export function normalizeManagedSubDir(raw?: string): string {
  const clean = String(raw || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean) return "";
  const parts = clean.split("/").filter(Boolean);
  for (const seg of parts) {
    if (seg === "." || seg === "..") {
      throw new Error(`非法托管子目录路径：${raw}`);
    }
  }
  return parts.join("/");
}

/** 清洗单个托管目录段：剥离 Windows 非法字符与末尾点空格，并阻断 `.` / `..` 路径逃逸 */
export function sanitizeManagedDirSegment(raw: string): string {
  const cleaned = String(raw || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .trim()
    .replace(/[ .]+$/, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error(`非法托管子目录名：${raw}`);
  }
  let safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned) ? `_${cleaned}` : cleaned;
  if (safe.length > 100) {
    safe = safe.slice(0, 100).replace(/[ .]+$/, "");
  }
  if (!safe || safe === "." || safe === "..") {
    throw new Error(`非法托管子目录名：${raw}`);
  }
  return safe;
}

/** 将托管相对子目录解析为严格位于 `<root>/blobs` 内的绝对目录路径 */
export function resolveManagedSubDirAbsPath(root: string, rawSubDir?: string): string {
  const blobsRoot = path.resolve(getBlobsDir(root));
  const cleanSub = normalizeManagedSubDir(rawSubDir);
  if (!cleanSub) return blobsRoot;

  const safeSegments = cleanSub.split("/").filter(Boolean).map(sanitizeManagedDirSegment);
  const abs = path.resolve(blobsRoot, ...safeSegments);
  const blobsPrefix = blobsRoot.endsWith(path.sep) ? blobsRoot : `${blobsRoot}${path.sep}`;
  if (abs !== blobsRoot && !abs.startsWith(blobsPrefix)) {
    throw new Error(`非法托管目录越界路径：${rawSubDir}`);
  }
  return abs;
}

export function parseManagedTitleParts(rawTitle?: string): { subDir: string; leafName: string } {
  const clean = String(rawTitle || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!clean) return { subDir: "", leafName: "" };
  const slashIdx = clean.lastIndexOf("/");
  if (slashIdx > 0) {
    return {
      subDir: clean.slice(0, slashIdx),
      leafName: clean.slice(slashIdx + 1)
    };
  }
  return { subDir: "", leafName: clean };
}

/** 为托管文件分配不重名且位于 `blobs/<subDir>/<文件名>` 的物理落盘路径 */
export function allocateManagedBlobPath(
  root: string,
  db: DatabaseSync,
  opts: {
    title?: string;
    fallbackFileName?: string;
    ext: string;
    excludeAssetId?: string;
    reservedKeys?: Set<string>;
  }
): { relPath: string; absPath: string; subDir: string; fileName: string } {
  const resolvedRoot = path.resolve(root);
  const blobsRoot = path.resolve(getBlobsDir(resolvedRoot));
  const blobsPrefix = blobsRoot.endsWith(path.sep) ? blobsRoot : `${blobsRoot}${path.sep}`;

  const rawTitle = opts.title?.trim();
  const parsed = rawTitle
    ? parseManagedTitleParts(rawTitle)
    : { subDir: "", leafName: opts.fallbackFileName || "未命名" };
  const normalizedSubDir = normalizeManagedSubDir(parsed.subDir);
  const targetDirAbs = resolveManagedSubDirAbsPath(resolvedRoot, normalizedSubDir);
  const baseFileName = sanitizePhysicalFileName(
    parsed.leafName || opts.fallbackFileName || "未命名",
    opts.ext
  );

  const occupied = new Set<string>(opts.reservedKeys || []);
  const rows = db
    .prepare(
      opts.excludeAssetId
        ? "SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND id != ?"
        : "SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'managed'"
    )
    .all(...(opts.excludeAssetId ? [opts.excludeAssetId] : [])) as Array<{ file_path: string }>;
  for (const r of rows) {
    if (!r.file_path) continue;
    occupied.add(normalizePathKey(path.resolve(resolvedRoot, String(r.file_path))));
  }

  let fileName = baseFileName;
  let candidateAbs = path.join(targetDirAbs, fileName);
  for (
    let i = 2;
    fs.existsSync(candidateAbs) || occupied.has(normalizePathKey(candidateAbs));
    i += 1
  ) {
    fileName = insertSuffixToName(baseFileName, i);
    candidateAbs = path.join(targetDirAbs, fileName);
  }

  if (!candidateAbs.startsWith(blobsPrefix)) {
    throw new Error(`非法托管落盘越界路径：${candidateAbs}`);
  }

  const relPath = path.relative(resolvedRoot, candidateAbs).replace(/\\/g, "/");
  return { relPath, absPath: candidateAbs, subDir: normalizedSubDir, fileName };
}

/** 读取已登记自定义托管文件夹对应的磁盘路径集合（清理空目录时保留用户显式建好的空文件夹） */
export function loadRegisteredManagedFolderKeys(root: string): Set<string> {
  const keys = new Set<string>();
  const foldersPath = path.join(path.resolve(root), "vault-folders.json");
  try {
    if (!fs.existsSync(foldersPath)) return keys;
    const parsed = JSON.parse(fs.readFileSync(foldersPath, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return keys;
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as { sourceMode?: unknown; dirPath?: unknown };
      if (rec.sourceMode !== "managed" || typeof rec.dirPath !== "string" || !rec.dirPath.trim()) continue;
      try {
        const abs = resolveManagedSubDirAbsPath(root, rec.dirPath);
        keys.add(normalizePathKey(abs));
      } catch {
        // 忽略历史异常目录条目
      }
    }
  } catch {
    // 忽略损坏的自定义目录配置文件
  }
  return keys;
}

/** 向上清理不再包含文件且未登记为自定义空目录的托管空子目录（绝不删出 blobs 根目录） */
export function pruneEmptyManagedDirs(root: string, startDirAbs: string): void {
  const blobsRoot = path.resolve(getBlobsDir(root));
  const blobsRootKey = normalizePathKey(blobsRoot);
  const blobsPrefix = blobsRoot.endsWith(path.sep) ? blobsRoot : `${blobsRoot}${path.sep}`;
  const registeredKeys = loadRegisteredManagedFolderKeys(root);

  let cur = path.resolve(startDirAbs);
  while (cur.startsWith(blobsPrefix) && normalizePathKey(cur) !== blobsRootKey) {
    if (registeredKeys.has(normalizePathKey(cur))) break;
    try {
      if (!fs.existsSync(cur) || !fs.statSync(cur).isDirectory()) break;
      if (fs.readdirSync(cur).length > 0) break;
      fs.rmdirSync(cur);
    } catch {
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

function sanitizeLegacySubDirForMigration(rawSubDir: string): string {
  const segs = String(rawSubDir || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== "." && s !== "..");
  const safeSegs: string[] = [];
  for (const seg of segs) {
    try {
      safeSegs.push(sanitizeManagedDirSegment(seg));
    } catch {
      // 跳过只含非法字符的异常段，确保旧库平滑迁移
    }
  }
  return safeSegs.join("/");
}

function moveBlobForMigration(src: string, dest: string): void {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EXDEV") {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
      return;
    }
    throw err;
  }
}

/**
 * Schema v6 自动无损迁移：将历史 `blobs/<doc_id>.<ext>` 扁平托管文件按各自逻辑目录与原文件名迁入真实子目录，
 * 失败时自动逆序还原已移动的物理文件，确保 SQLite 与磁盘状态始终一致。
 */
export function migrateLegacyManagedBlobs(
  db: DatabaseSync,
  root: string
): { migratedCount: number; skippedCount: number } {
  const resolvedRoot = path.resolve(root);
  const blobsRoot = path.resolve(getBlobsDir(resolvedRoot));
  const blobsPrefix = blobsRoot.endsWith(path.sep) ? blobsRoot : `${blobsRoot}${path.sep}`;

  const rows = db
    .prepare(
      "SELECT id, title, file_path, ext FROM assets WHERE kind = 'file' AND source_mode = 'managed' ORDER BY created_at ASC, id ASC"
    )
    .all() as Array<{ id: string; title: string; file_path: string; ext: string | null }>;

  const reservedKeys = new Set<string>();
  for (const r of rows) {
    if (!r.file_path) continue;
    reservedKeys.add(normalizePathKey(path.resolve(resolvedRoot, String(r.file_path))));
  }

  const movedPairs: Array<{ from: string; to: string }> = [];
  let migratedCount = 0;
  let skippedCount = 0;

  try {
    const updateStmt = db.prepare("UPDATE assets SET file_path = ? WHERE id = ?");
    for (const row of rows) {
      if (!row.file_path) {
        skippedCount += 1;
        continue;
      }
      const oldAbs = path.resolve(resolvedRoot, String(row.file_path));
      if (!oldAbs.startsWith(blobsPrefix) || !fs.existsSync(oldAbs) || !fs.statSync(oldAbs).isFile()) {
        skippedCount += 1;
        continue;
      }

      const parsed = parseManagedTitleParts(row.title);
      const safeSubDir = sanitizeLegacySubDirForMigration(parsed.subDir);
      const safeTitle = safeSubDir ? `${safeSubDir}/${parsed.leafName}` : parsed.leafName;
      const effectiveExt = String(row.ext || path.extname(oldAbs)).toLowerCase();

      const target = allocateManagedBlobPath(resolvedRoot, db, {
        title: safeTitle,
        fallbackFileName: path.basename(oldAbs),
        ext: effectiveExt,
        excludeAssetId: row.id,
        reservedKeys
      });

      const oldKey = normalizePathKey(oldAbs);
      const newKey = normalizePathKey(target.absPath);
      if (oldKey === newKey) continue;

      fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
      moveBlobForMigration(oldAbs, target.absPath);
      movedPairs.push({ from: oldAbs, to: target.absPath });

      reservedKeys.delete(oldKey);
      reservedKeys.add(newKey);
      updateStmt.run(target.relPath, row.id);
      migratedCount += 1;
    }
  } catch (err) {
    for (let i = movedPairs.length - 1; i >= 0; i -= 1) {
      const pair = movedPairs[i];
      try {
        if (fs.existsSync(pair.to) && !fs.existsSync(pair.from)) {
          fs.mkdirSync(path.dirname(pair.from), { recursive: true });
          moveBlobForMigration(pair.to, pair.from);
        }
      } catch {
        // 尽量回滚已迁移文件，不遮蔽原始异常
      }
    }
    throw err;
  }

  // 同步落盘用户在 vault-folders.json 中已创建的托管空目录，确保右键立即可打开
  const foldersPath = path.join(resolvedRoot, "vault-folders.json");
  try {
    if (fs.existsSync(foldersPath)) {
      const parsed = JSON.parse(fs.readFileSync(foldersPath, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const rec = item as { sourceMode?: unknown; dirPath?: unknown };
          if (rec.sourceMode !== "managed" || typeof rec.dirPath !== "string" || !rec.dirPath.trim()) continue;
          const safeSub = sanitizeLegacySubDirForMigration(rec.dirPath);
          if (!safeSub) continue;
          fs.mkdirSync(resolveManagedSubDirAbsPath(resolvedRoot, safeSub), { recursive: true });
        }
      }
    }
  } catch {
    // 自定义目录目录落盘失败不阻断核心文件迁移
  }

  return { migratedCount, skippedCount };
}
