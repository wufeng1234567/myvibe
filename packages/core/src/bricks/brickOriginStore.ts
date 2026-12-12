/**
 * 积木（Brick）来源仓库映射本机持久化存储与 `BRICK_ORIGIN.json` 启发式自动回填底层模块：
 * 位于 `bricksCore` 之下、不反向依赖 `getBrick`/`publishBrick`，杜绝积木发布/删除与来源追踪间的循环引用。
 */
import fs from "node:fs";
import path from "node:path";
import { assertAllowedLocalProjectDir } from "../persona/localRepoGuard.js";
import { discoverLocalGitRepos } from "../persona/personaSignals.js";
import type {
  BrickFileEntry,
  BrickOriginFileLink,
  BrickOriginRecord
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { SKIP_SCAN_DIRS } from "../vault/vaultCommon.js";
import { readJsonIfExists, validateRelativeFilePath } from "./repoCommon.js";

const BRICK_ORIGINS_FILE = "brick-origins.json";
const ORIGIN_SCAN_MAX_DEPTH = 8;
const ORIGIN_SCAN_MAX_DIRS = 4000;

export interface BrickOriginStoreFile {
  records: Record<string, BrickOriginRecord>;
}

export function getBrickOriginsPath(root: string): string {
  return path.join(root, BRICK_ORIGINS_FILE);
}

export function readBrickOriginStore(root: string): BrickOriginStoreFile {
  const parsed = readJsonIfExists<Partial<BrickOriginStoreFile>>(getBrickOriginsPath(root));
  const records =
    parsed && parsed.records && typeof parsed.records === "object" && !Array.isArray(parsed.records)
      ? parsed.records
      : {};
  return { records };
}

/** 原子写入 `brick-origins.json`，避免并发读到半截 JSON */
export function writeBrickOriginStore(root: string, store: BrickOriginStoreFile): void {
  const dest = getBrickOriginsPath(root);
  writeFileAtomicSync(dest, `${JSON.stringify(store, null, 2)}\n`);
}

function normalizeOriginLinks(files: BrickOriginFileLink[]): BrickOriginFileLink[] {
  const seen = new Set<string>();
  const out: BrickOriginFileLink[] = [];
  for (const link of Array.isArray(files) ? files : []) {
    if (!link || typeof link.brickPath !== "string" || typeof link.repoRelPath !== "string") continue;
    const brickPath = validateRelativeFilePath(link.brickPath);
    const repoRelPath = validateRelativeFilePath(link.repoRelPath);
    if (seen.has(brickPath)) continue;
    seen.add(brickPath);
    out.push({ brickPath, repoRelPath });
  }
  return out;
}

/** 登记积木来源的本机源码仓与文件映射（`repoPath` 必须通过本机项目目录白名单校验） */
export function saveBrickOriginRecord(
  root: string,
  brickId: string,
  origin: { repoPath: string; files: BrickOriginFileLink[] }
): BrickOriginRecord {
  const absRepo = assertAllowedLocalProjectDir(root, origin.repoPath);
  const files = normalizeOriginLinks(origin.files);
  if (files.length === 0) {
    throw new Error("来源文件映射不能为空。");
  }
  const record: BrickOriginRecord = {
    brickId,
    repoPath: absRepo,
    repoName: path.basename(absRepo),
    files,
    updatedAt: new Date().toISOString()
  };
  const store = readBrickOriginStore(root);
  store.records[brickId] = record;
  writeBrickOriginStore(root, store);
  return record;
}

export function removeBrickOriginRecord(root: string, brickId: string): void {
  const store = readBrickOriginStore(root);
  if (!(brickId in store.records)) return;
  delete store.records[brickId];
  writeBrickOriginStore(root, store);
}

/** 在仓库内限深查找 `BRICK_ORIGIN.json`（跳过依赖与构建产物目录） */
function findBrickOriginJsonFiles(repoPath: string): string[] {
  const found: string[] = [];
  let visited = 0;
  const walk = (dir: string, depth: number): void => {
    if (depth > ORIGIN_SCAN_MAX_DEPTH || visited >= ORIGIN_SCAN_MAX_DIRS) return;
    visited += 1;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.isDirectory()) {
        if (SKIP_SCAN_DIRS.has(item.name)) continue;
        walk(path.join(dir, item.name), depth + 1);
      } else if (item.isFile() && item.name === "BRICK_ORIGIN.json") {
        found.push(path.join(dir, item.name));
      }
    }
  };
  walk(repoPath, 0);
  return found;
}

function toOriginEntries(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter((x) => x && typeof x === "object") as Array<Record<string, unknown>>;
  }
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.bricks)) return toOriginEntries(obj.bricks);
    if (Array.isArray(obj.entries)) return toOriginEntries(obj.entries);
    return [obj];
  }
  return [];
}

/** 本机登记缺失时，从已发现 Git 仓内的 `BRICK_ORIGIN.json` 自动回填来源绑定 */
export function backfillBrickOrigin(
  root: string,
  brickId: string,
  brickFiles: BrickFileEntry[]
): BrickOriginRecord | null {
  for (const repo of discoverLocalGitRepos(root)) {
    for (const originJsonPath of findBrickOriginJsonFiles(repo.path)) {
      let entries: Array<Record<string, unknown>>;
      try {
        entries = toOriginEntries(JSON.parse(fs.readFileSync(originJsonPath, "utf8")));
      } catch {
        continue;
      }
      const entry = entries.find((e) => e.brickId === brickId);
      if (!entry) continue;

      const dir = path.dirname(originJsonPath);
      const declared = new Map<string, string>();
      if (Array.isArray(entry.files)) {
        for (const f of entry.files) {
          if (f && typeof f === "object") {
            const rec = f as Record<string, unknown>;
            const bp =
              typeof rec.brickPath === "string"
                ? rec.brickPath
                : typeof rec.path === "string"
                  ? rec.path
                  : "";
            const rp = typeof rec.repoRelPath === "string" ? rec.repoRelPath : "";
            if (bp && rp) declared.set(bp, rp);
          }
        }
      }

      const links: BrickOriginFileLink[] = [];
      for (const bf of brickFiles) {
        const candidates = [
          declared.get(bf.path),
          path.relative(repo.path, path.join(dir, bf.path)),
          path.relative(repo.path, path.join(dir, path.posix.basename(bf.path)))
        ];
        for (const cand of candidates) {
          if (!cand) continue;
          const rel = cand.replace(/\\/g, "/");
          if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
          const abs = path.resolve(repo.path, rel);
          if (!abs.startsWith(path.resolve(repo.path) + path.sep)) continue;
          try {
            if (fs.statSync(abs).isFile()) {
              links.push({ brickPath: bf.path, repoRelPath: rel });
              break;
            }
          } catch {
            // 候选不存在，继续尝试下一个
          }
        }
      }
      if (links.length === 0) continue;
      try {
        return saveBrickOriginRecord(root, brickId, { repoPath: repo.path, files: links });
      } catch {
        continue;
      }
    }
  }
  return null;
}
