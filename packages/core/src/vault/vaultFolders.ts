/**
 * 文件台虚拟文件夹、外链监听目录与目录访问白名单管理模块：
 * - 持久化托管/外链自定义空目录（vault-folders.json）及防通配符误判的安全清理
 * - 登记、列举与移除 SQLite `watched_folders` 自动增量监听目录
 * - 收敛供桌面/调试壳打开目录时使用的 `assertAllowedVaultDirectory` 边界检查
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDatabase } from "../db/database.js";
import type {
  CreatedVaultFolder,
  SourceMode,
  VaultTargetFolder,
  WatchedVaultFolder
} from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import { normalizeManagedSubDir, resolveManagedSubDirAbsPath } from "./managedPaths.js";

export { normalizePathKey };

const VAULT_FOLDERS_FILENAME = "vault-folders.json";

/** 清理用户复制粘贴的路径字符串（剥离首尾引号、`file://` URI 前缀与空白符） */
export function normalizeCandidatePath(raw: string): string {
  let s = String(raw || "").trim();
  if (!s) return "";
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("file://")) {
    try {
      s = fileURLToPath(s);
    } catch {
      return "";
    }
  }
  if (s.includes("\0")) return "";
  return s;
}

/** 登记外部受监听目录（存在则刷新标签与递归设置） */
export function registerWatchedFolder(
  root: string,
  dirPath: string,
  { tags = [], recursive = true }: { tags?: string[]; recursive?: boolean } = {}
): WatchedVaultFolder {
  const absDir = path.resolve(normalizeCandidatePath(dirPath));
  if (!absDir || !fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Watched directory does not exist: "${absDir}"`);
  }
  const db = getDatabase(root);
  const now = new Date().toISOString();
  const cleanTags = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))];
  const existing = db
    .prepare("SELECT created_at FROM watched_folders WHERE dir_path = ?")
    .get(absDir) as { created_at: string } | undefined;

  db.prepare(
    `INSERT OR REPLACE INTO watched_folders (
      dir_path, tags_json, recursive, enabled, last_synced_at, created_at
    ) VALUES (?, ?, ?, 1, ?, ?)`
  ).run(absDir, JSON.stringify(cleanTags), recursive ? 1 : 0, now, existing?.created_at || now);

  return {
    dirPath: absDir,
    tags: cleanTags,
    recursive,
    enabled: true,
    lastSyncedAt: now,
    createdAt: existing?.created_at || now
  };
}

/** 列出当前所有已登记的外部监听目录 */
export function listWatchedFolders(root: string): WatchedVaultFolder[] {
  const db = getDatabase(root);
  const rows = db
    .prepare("SELECT dir_path, tags_json, recursive, enabled, last_synced_at, created_at FROM watched_folders ORDER BY created_at DESC")
    .all() as Array<{
    dir_path: string;
    tags_json: string;
    recursive: number;
    enabled: number;
    last_synced_at: string;
    created_at: string;
  }>;

  return rows.map((r) => {
    let parsedTags: string[] = [];
    try {
      const arr = JSON.parse(r.tags_json || "[]") as unknown;
      if (Array.isArray(arr)) parsedTags = arr.map((x) => String(x));
    } catch {
      parsedTags = [];
    }
    return {
      dirPath: r.dir_path,
      tags: parsedTags,
      recursive: Boolean(r.recursive),
      enabled: Boolean(r.enabled),
      lastSyncedAt: r.last_synced_at,
      createdAt: r.created_at
    };
  });
}

/** 取消监听指定外部目录（保留已入库文件索引，仅移除监听登记） */
export function removeWatchedFolder(root: string, dirPath: string): { removed: boolean } {
  const db = getDatabase(root);
  const absDir = path.resolve(normalizeCandidatePath(dirPath));
  const res = db.prepare("DELETE FROM watched_folders WHERE dir_path = ?").run(absDir);
  return { removed: Number(res.changes || 0) > 0 };
}

function sanitizeCustomFolderName(raw: string): string {
  const name = String(raw || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .trim()
    .replace(/[ .]+$/, "");
  if (!name) throw new Error("文件夹名不能为空或只含非法字符");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return `_${name}`;
  return name;
}

function buildCustomFolderKey(mode: SourceMode, dirPath: string): string {
  return `${mode}:${String(dirPath || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}`;
}

/** 读取已登记的自定义文件夹清单（用于在侧栏保留空目录并展示嵌套层级） */
export function listVaultCustomFolders(root: string): CreatedVaultFolder[] {
  const filePath = path.join(path.resolve(root), VAULT_FOLDERS_FILENAME);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as CreatedVaultFolder[]) : [];
  } catch {
    return [];
  }
}

/** 在本地托管库或外部目录内新建子文件夹，并持久化登记到 vault-folders.json */
export function createVaultCustomFolder(
  root: string,
  payload: { sourceMode: SourceMode; parentDirPath?: string; name: string }
): CreatedVaultFolder {
  const resolvedRoot = path.resolve(root);
  fs.mkdirSync(resolvedRoot, { recursive: true });
  const list = listVaultCustomFolders(resolvedRoot);
  const name = sanitizeCustomFolderName(payload.name);

  let entry: CreatedVaultFolder;
  if (payload.sourceMode === "linked") {
    const parent = path.resolve(normalizeCandidatePath(payload.parentDirPath || ""));
    if (!parent || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
      throw new Error(`父文件夹不存在或不可访问：${parent || "(未指定)"}`);
    }
    const target = path.join(parent, name);
    if (fs.existsSync(target)) {
      throw new Error(`同名文件夹已存在：${name}`);
    }
    fs.mkdirSync(target);
    entry = {
      key: buildCustomFolderKey("linked", target),
      name,
      parentKey: buildCustomFolderKey("linked", parent),
      sourceMode: "linked",
      dirPath: target
    };
  } else {
    const parentV = normalizeManagedSubDir(payload.parentDirPath);
    const virtual = normalizeManagedSubDir(parentV ? `${parentV}/${name}` : name);
    fs.mkdirSync(resolveManagedSubDirAbsPath(resolvedRoot, virtual), { recursive: true });
    entry = {
      key: buildCustomFolderKey("managed", virtual),
      name,
      parentKey: parentV ? buildCustomFolderKey("managed", parentV) : "managed:__root",
      sourceMode: "managed",
      dirPath: virtual
    };
  }

  if (!list.some((f) => f.key === entry.key)) {
    list.push(entry);
    writeFileAtomicSync(path.join(resolvedRoot, VAULT_FOLDERS_FILENAME), JSON.stringify(list));
  }
  return entry;
}

/**
 * 移除已登记的空自定义文件夹（托管虚目录或空白外链子目录）：
 * - 若文件夹下仍存在任何已入库文件，则拒绝移除以防误操作
 * - 对物理存在的空外链目录顺便安全清理空壳文件夹（绝不递归删除非空目录）
 */
export function deleteVaultCustomFolder(
  root: string,
  key: string
): { deleted: boolean; removedCount: number } {
  const resolvedRoot = path.resolve(root);
  const normKey = (raw: string) =>
    String(raw || "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const targetKey = normKey(key);
  if (!targetKey) return { deleted: false, removedCount: 0 };

  const list = listVaultCustomFolders(resolvedRoot);
  const target = list.find((f) => normKey(f.key) === targetKey);
  if (!target) return { deleted: false, removedCount: 0 };

  const db = getDatabase(resolvedRoot);
  const normDir = (d: string) => d.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase();

  let toRemove: CreatedVaultFolder[];
  if (target.sourceMode === "managed") {
    const targetSub = normDir(target.dirPath);
    const escapedSub = targetSub.replace(/[\\%_]/g, "\\$&");
    const cntRow = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND LOWER(title) LIKE ? ESCAPE '\\'"
      )
      .get(`${escapedSub}/%`) as { cnt: number } | undefined;
    if ((cntRow?.cnt || 0) > 0) {
      throw new Error("该文件夹非空，请先移除内部文件");
    }
    toRemove = list.filter((f) => {
      if (f.sourceMode !== "managed") return false;
      const sub = normDir(f.dirPath);
      return sub === targetSub || sub.startsWith(`${targetSub}/`);
    });

    // 仅清理严格为空的物理托管子目录（深层优先）
    const orderedDirs = [...toRemove].sort((a, b) => b.dirPath.length - a.dirPath.length);
    for (const f of orderedDirs) {
      try {
        const absDir = resolveManagedSubDirAbsPath(resolvedRoot, f.dirPath);
        if (fs.existsSync(absDir) && fs.statSync(absDir).isDirectory()) {
          if (fs.readdirSync(absDir).length === 0) {
            fs.rmdirSync(absDir);
          }
        }
      } catch {
        // 物理目录被占用或已有其他文件时，仅移除空文件夹登记条目
      }
    }
  } else {
    const normAbs = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const targetAbsLow = normAbs(target.dirPath);
    const linkedAssets = db
      .prepare("SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
      .all() as Array<{ file_path: string }>;
    const hasChildAsset = linkedAssets.some((row) => {
      const parentLow = normAbs(path.dirname(String(row.file_path || "")));
      return parentLow === targetAbsLow || parentLow.startsWith(`${targetAbsLow}/`);
    });
    if (hasChildAsset) {
      throw new Error("该文件夹非空，请先移除内部文件");
    }
    toRemove = list.filter((f) => {
      if (f.sourceMode !== "linked") return false;
      const fLow = normAbs(f.dirPath);
      return fLow === targetAbsLow || fLow.startsWith(`${targetAbsLow}/`);
    });

    // 仅清理严格为空的物理外链目录（深层优先）
    const orderedDirs = [...toRemove].sort((a, b) => b.dirPath.length - a.dirPath.length);
    for (const f of orderedDirs) {
      try {
        if (fs.existsSync(f.dirPath) && fs.statSync(f.dirPath).isDirectory()) {
          if (fs.readdirSync(f.dirPath).length === 0) {
            fs.rmdirSync(f.dirPath);
          }
        }
      } catch {
        // 物理目录若被占用或权限不足，仅移除侧栏登记条目
      }
    }
  }

  const removeKeys = new Set(toRemove.map((f) => f.key.toLowerCase()));
  const nextList = list.filter((f) => !removeKeys.has(f.key.toLowerCase()));
  writeFileAtomicSync(path.join(resolvedRoot, VAULT_FOLDERS_FILENAME), JSON.stringify(nextList));
  return { deleted: toRemove.length > 0, removedCount: toRemove.length };
}

/** 校验并规范化渲染层请求打开的本地目录，仅放行数据仓、受监听目录及已纳管外链资产所在目录 */
export function assertAllowedVaultDirectory(root: string, dirPath: string): string {
  const abs = path.resolve(String(dirPath || ""));
  if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`目标文件夹不存在或不可访问：${abs || "(未指定)"}`);
  }
  if (path.dirname(abs) === abs) {
    throw new Error("仅允许打开已纳入文件台或监听列表的子目录");
  }
  const withSlash = (p: string) =>
    `${path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}/`;
  const targetSlash = withSlash(abs);
  const absRoot = path.resolve(root);
  if (targetSlash.startsWith(withSlash(absRoot))) {
    return abs;
  }

  for (const wf of listWatchedFolders(absRoot)) {
    if (targetSlash.startsWith(withSlash(wf.dirPath))) return abs;
  }
  for (const cf of listVaultCustomFolders(absRoot)) {
    if (cf.sourceMode === "linked" && targetSlash.startsWith(withSlash(cf.dirPath))) return abs;
  }
  const db = getDatabase(absRoot);
  const linkedRows = db
    .prepare("SELECT file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
    .all() as Array<{ file_path: string }>;
  for (const row of linkedRows) {
    if (!row.file_path) continue;
    const itemDirSlash = withSlash(path.dirname(path.resolve(row.file_path)));
    if (targetSlash === itemDirSlash || itemDirSlash.startsWith(targetSlash)) {
      return abs;
    }
  }
  throw new Error("仅允许打开已纳入文件台或监听列表的目录");
}

/**
 * 解析并校验文件台任意文件夹（托管根目录 / 托管子目录 / 外链目录）的真实磁盘绝对路径：
 * - 外链目录走 `assertAllowedVaultDirectory` 白名单校验
 * - 托管目录严格校验在 `<root>/blobs` 内，并在合法且缺失时按需创建物理子目录
 */
export function resolveVaultFolderPath(
  root: string,
  target: VaultTargetFolder,
  opts: { ensureManagedExists?: boolean } = {}
): string {
  if (target.sourceMode === "linked") {
    return assertAllowedVaultDirectory(root, String(target.dirPath || ""));
  }

  const absRoot = path.resolve(root);
  const cleanSub = normalizeManagedSubDir(target.dirPath);
  const abs = resolveManagedSubDirAbsPath(absRoot, cleanSub);

  if (!cleanSub) {
    if (opts.ensureManagedExists) {
      fs.mkdirSync(abs, { recursive: true });
    }
    return abs;
  }

  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
    return abs;
  }

  const targetLower = cleanSub.toLowerCase();
  const customMatched = listVaultCustomFolders(absRoot).some((f) => {
    if (f.sourceMode !== "managed") return false;
    const subLower = normalizeManagedSubDir(f.dirPath).toLowerCase();
    return subLower === targetLower || subLower.startsWith(`${targetLower}/`);
  });

  let hasAssetInFolder = false;
  if (!customMatched) {
    const db = getDatabase(absRoot);
    const escapedSub = targetLower.replace(/[\\%_]/g, "\\$&");
    const hit = db
      .prepare(
        "SELECT 1 AS ok FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND LOWER(title) LIKE ? ESCAPE '\\' LIMIT 1"
      )
      .get(`${escapedSub}/%`) as { ok?: number } | undefined;
    hasAssetInFolder = Boolean(hit?.ok);
  }

  if (!customMatched && !hasAssetInFolder) {
    throw new Error(`目标托管文件夹不存在或未纳入文件台：${cleanSub}`);
  }

  if (opts.ensureManagedExists) {
    fs.mkdirSync(abs, { recursive: true });
  }
  return abs;
}
