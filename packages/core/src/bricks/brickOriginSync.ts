/**
 * 积木（Brick）与来源源码仓漂移比对（`getBrickOriginStatus`）及一键增量拉取（`pullBrickUpdateFromOrigin`）上层模块：
 * 单向依赖 `brickOriginStore` 与 `bricksCore`，无任何反向导入环路。
 */
import fs from "node:fs";
import path from "node:path";
import { assertAllowedLocalProjectDir } from "../persona/localRepoGuard.js";
import type {
  BrickFileEntry,
  BrickOriginChangedFile,
  BrickOriginRecord,
  BrickOriginStatus
} from "../schemas/index.js";
import { backfillBrickOrigin, readBrickOriginStore } from "./brickOriginStore.js";
import { type PublishBrickResult, getBrick, publishBrick } from "./bricksCore.js";

const UNLINKED_ORIGIN_STATUS = (): BrickOriginStatus => ({
  linked: false,
  hasDrift: false,
  changedFiles: [],
  missingRepoFiles: [],
  totalTrackedFiles: 0
});

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

interface ResolvedOrigin {
  status: BrickOriginStatus;
  record: BrickOriginRecord | null;
  repoContents: Map<string, string>;
}

function resolveBrickOrigin(root: string, brickId: string): ResolvedOrigin & { id: string } {
  const brick = getBrick(root, brickId, { includeFiles: true });
  const id = brick.meta.id;
  const brickFiles = brick.files || [];
  const empty = {
    id,
    status: UNLINKED_ORIGIN_STATUS(),
    record: null,
    repoContents: new Map<string, string>()
  };

  let record: BrickOriginRecord | null = readBrickOriginStore(root).records[id] ?? null;
  if (!record) {
    record = backfillBrickOrigin(root, id, brickFiles);
  }
  if (!record) return empty;

  let absRepo: string;
  try {
    absRepo = assertAllowedLocalProjectDir(root, record.repoPath);
  } catch {
    return empty;
  }

  const brickByPath = new Map(brickFiles.map((f) => [f.path, f.content]));
  const changedFiles: BrickOriginChangedFile[] = [];
  const missingRepoFiles: string[] = [];
  const repoContents = new Map<string, string>();
  let total = 0;

  for (const link of record.files) {
    const brickContent = brickByPath.get(link.brickPath);
    if (brickContent === undefined) continue;
    total += 1;
    const abs = path.resolve(absRepo, link.repoRelPath);
    if (!abs.startsWith(absRepo + path.sep)) {
      missingRepoFiles.push(link.repoRelPath);
      continue;
    }
    let repoContent: string;
    try {
      if (!fs.statSync(abs).isFile()) throw new Error("not file");
      repoContent = normalizeNewlines(fs.readFileSync(abs, "utf8"));
    } catch {
      missingRepoFiles.push(link.repoRelPath);
      continue;
    }
    repoContents.set(link.brickPath, repoContent);
    if (repoContent !== normalizeNewlines(brickContent)) {
      changedFiles.push({
        brickPath: link.brickPath,
        repoRelPath: link.repoRelPath,
        brickContent,
        repoContent
      });
    }
  }

  return {
    id,
    record,
    repoContents,
    status: {
      linked: true,
      repoPath: absRepo,
      repoName: record.repoName || path.basename(absRepo),
      hasDrift: changedFiles.length > 0,
      changedFiles,
      missingRepoFiles,
      totalTrackedFiles: total
    }
  };
}

/** 对比积木内文件与其来源仓当前文件，报告漂移（只读；缺登记时尝试自动回填） */
export function getBrickOriginStatus(root: string, brickId: string): BrickOriginStatus {
  try {
    return resolveBrickOrigin(root, brickId).status;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("未找到")) throw err;
    return UNLINKED_ORIGIN_STATUS();
  }
}

/** 从来源仓拉取最新文件更新积木：保留未跟踪文件、`BRICK.md` 与元数据，版本号自动 `+patch` */
export function pullBrickUpdateFromOrigin(
  root: string,
  payload: { brickId: string; allowSensitive?: boolean }
): PublishBrickResult {
  const resolved = resolveBrickOrigin(root, payload.brickId);
  if (!resolved.status.linked || !resolved.record) {
    throw new Error("该积木尚未关联本机源码仓，无法从来源拉取更新。");
  }
  const brick = getBrick(root, resolved.id, { includeFiles: true });
  const { meta } = brick;
  const files: BrickFileEntry[] = (brick.files || []).map((f) => ({
    path: f.path,
    content: resolved.repoContents.get(f.path) ?? f.content
  }));

  return publishBrick(root, {
    id: resolved.id,
    title: meta.title,
    aliases: meta.aliases,
    categoryLabel: meta.categoryLabel,
    summary: meta.summary || meta.title || meta.name,
    stack: meta.stack,
    tags: meta.tags,
    triggers: meta.triggers,
    brickMd: brick.brickMd.trim() ? brick.brickMd : `# ${meta.title || meta.name}\n`,
    files,
    allowSensitive: payload.allowSensitive,
    commitMessage: `brick: pull ${resolved.id} from origin`,
    origin: { repoPath: resolved.record.repoPath, files: resolved.record.files }
  });
}
