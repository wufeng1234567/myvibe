/**
 * 随手记（临时笔记）与文件库轻文本聚合更新模块：
 * - 统一复用托管根目录下的「速记」与「速记/已整理」目录，打通小窗、文件台与外部智能体协作
 * - 提供轻量只读计数/清单接口，支持智能体渐进式发现待整理随手记后做转化与归档
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase } from "../db/database.js";
import type { VaultAsset } from "../schemas/index.js";
import {
  getCompanionNote,
  getVaultFileDetail,
  listVaultFiles,
  saveCompanionNote,
  saveLightTextContent,
  toggleVaultFilePin
} from "./vaultCrudAndHealth.js";
import { renameVaultFile } from "./vaultRenameExport.js";
import { createVaultTextFile, moveVaultFileToFolder } from "./vaultTransferOps.js";

export const QUICK_NOTE_DIR = "速记";
export const QUICK_NOTE_ARCHIVE_DIR = "速记/已整理";
export const QUICK_NOTE_ARCHIVED_TAG = "已整理";

export interface CreateQuickNotePayload {
  content: string;
  title?: string;
  tags?: string[];
}

export interface QuickNoteItem {
  id: string;
  title: string;
  name: string;
  archived: boolean;
  summary: string;
  tags: string[];
  fileSize: number;
  updatedAt: string;
  createdAt: string;
  pinned: boolean;
}

export interface ListQuickNotesOptions {
  includeArchived?: boolean;
  limit?: number;
}

export interface QuickNotesListResult {
  dir: string;
  archiveDir: string;
  pendingCount: number;
  archivedCount: number;
  items: QuickNoteItem[];
}

export interface ArchiveQuickNoteResult {
  asset: VaultAsset;
  moved: boolean;
  previousTitle: string;
  newTitle: string;
}

export interface UpdateVaultTextFilePayload {
  id: string;
  content?: string;
  mode?: "replace" | "append";
  newName?: string;
  targetFolder?: string;
  tags?: string[];
  pinned?: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function normalizeTitleSlash(raw: string): string {
  return String(raw || "").replace(/\\/g, "/");
}

function assetSortTs(asset: Pick<VaultAsset, "fileMtimeMs" | "updatedAt">): number {
  const updated = Date.parse(asset.updatedAt || "");
  return Math.max(Number(asset.fileMtimeMs) || 0, Number.isFinite(updated) ? updated : 0);
}

/**
 * 为随手记生成语义化 `.md` 文件名：
 * 优先采用显式标题提示；未提供时截取首段非空文本（<= 28 字），超长则回退到精确分钟时间戳命名。
 */
export function buildQuickNoteFileName(
  content: string,
  titleHint?: string,
  at = new Date()
): string {
  const cleanPiece = (raw: string) =>
    String(raw || "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
      .trim()
      .replace(/[ .]+$/, "");

  const guardReserved = (nameWithExt: string) => {
    const ext = path.extname(nameWithExt);
    const base = ext ? nameWithExt.slice(0, -ext.length) : nameWithExt;
    const safeBase = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base) ? `_${base}` : base;
    return `${safeBase}${ext}`;
  };

  const hint = cleanPiece(titleHint || "");
  if (hint && hint !== "." && hint !== "..") {
    const ext = path.extname(hint).toLowerCase();
    const withExt = ext === ".md" || ext === ".txt" ? hint : `${hint}.md`;
    return guardReserved(withExt);
  }

  const firstNonEmpty =
    String(content || "")
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0) || "";
  const firstLine = cleanPiece(firstNonEmpty.replace(/^#+\s*/, ""));
  if (firstLine && firstLine !== "." && firstLine !== ".." && firstLine.length <= 28) {
    return guardReserved(`${firstLine}.md`);
  }

  const stamp = `${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}-${pad2(
    at.getHours()
  )}${pad2(at.getMinutes())}`;
  return `速记-${stamp}.md`;
}

/** 创建一条随手记并落盘至文件台「速记」托管目录，可选附带标签 */
export async function createQuickNote(
  root: string,
  payload: CreateQuickNotePayload
): Promise<VaultAsset> {
  const raw = String(payload.content || "");
  if (!raw.trim()) {
    throw new Error("随手记内容不能为空");
  }
  const normalized = `${raw.replace(/\s+$/, "")}\n`;
  const fileName = buildQuickNoteFileName(raw, payload.title);

  const created = await createVaultTextFile(root, {
    sourceMode: "managed",
    dirPath: QUICK_NOTE_DIR,
    name: fileName,
    content: normalized
  });

  const cleanTags = Array.isArray(payload.tags)
    ? [...new Set(payload.tags.map((t) => String(t).trim()).filter(Boolean))]
    : [];
  if (cleanTags.length > 0) {
    return saveCompanionNote(root, created.id, "", cleanTags);
  }
  return created;
}

/** 快速统计「速记」待整理条数与已整理归档条数（数据库未初始化时安全返回全 0） */
export function countPendingQuickNotes(root: string): {
  pendingCount: number;
  archivedCount: number;
} {
  const dbPath = path.join(path.resolve(root), "myvibe.sqlite");
  if (!fs.existsSync(dbPath)) {
    return { pendingCount: 0, archivedCount: 0 };
  }
  const db = getDatabase(root);
  const rows = db
    .prepare("SELECT title FROM assets WHERE kind = 'file' AND source_mode = 'managed' AND title LIKE ?")
    .all(`${QUICK_NOTE_DIR}/%`) as Array<{ title: string }>;

  let pendingCount = 0;
  let archivedCount = 0;
  const archivePrefix = `${QUICK_NOTE_ARCHIVE_DIR}/`;
  for (const row of rows) {
    const title = normalizeTitleSlash(row.title);
    if (title.startsWith(archivePrefix)) {
      archivedCount += 1;
    } else {
      pendingCount += 1;
    }
  }
  return { pendingCount, archivedCount };
}

/** 列举文件台「速记」列表，默认只返回未整理的待处理随手记 */
export function listQuickNotes(
  root: string,
  opts: ListQuickNotesOptions = {}
): QuickNotesListResult {
  const includeArchived = Boolean(opts.includeArchived);
  const limit = Math.max(1, Math.min(200, Number(opts.limit) || 50));
  const { items: managedAssets } = listVaultFiles(root, { sourceMode: "managed" });

  const quickPrefix = `${QUICK_NOTE_DIR}/`;
  const archivePrefix = `${QUICK_NOTE_ARCHIVE_DIR}/`;

  const matched = managedAssets
    .filter((a) => normalizeTitleSlash(a.title).startsWith(quickPrefix))
    .sort((a, b) => assetSortTs(b) - assetSortTs(a));

  let pendingCount = 0;
  let archivedCount = 0;
  const mapped: QuickNoteItem[] = [];

  for (const asset of matched) {
    const normTitle = normalizeTitleSlash(asset.title);
    const archived = normTitle.startsWith(archivePrefix);
    if (archived) archivedCount += 1;
    else pendingCount += 1;

    if (!includeArchived && archived) continue;
    const slashIdx = normTitle.lastIndexOf("/");
    mapped.push({
      id: asset.id,
      title: asset.title,
      name: slashIdx >= 0 ? normTitle.slice(slashIdx + 1) : normTitle,
      archived,
      summary: asset.summary,
      tags: asset.tags,
      fileSize: asset.fileSize,
      updatedAt: asset.updatedAt,
      createdAt: asset.createdAt,
      pinned: Boolean(asset.pinned)
    });
  }

  return {
    dir: QUICK_NOTE_DIR,
    archiveDir: QUICK_NOTE_ARCHIVE_DIR,
    pendingCount,
    archivedCount,
    items: mapped.slice(0, limit)
  };
}

/**
 * 将已转化/整理完的随手记移入「速记/已整理」归档保留防误删，
 * 自动合并「已整理」标签并保留原有伴生备注内容。
 */
export async function archiveQuickNote(
  root: string,
  id: string,
  opts: { noteSummary?: string } = {}
): Promise<ArchiveQuickNoteResult> {
  const detail = await getVaultFileDetail(root, id);
  const previousTitle = detail.asset.title;
  const existingCompanion = detail.companionMarkdown || "";
  const mergedTags = [...new Set([...(detail.asset.tags || []), QUICK_NOTE_ARCHIVED_TAG])];

  const moveRes = await moveVaultFileToFolder(root, {
    id,
    target: { sourceMode: "managed", dirPath: QUICK_NOTE_ARCHIVE_DIR }
  });

  const extraSummary = String(opts.noteSummary || "").trim();
  const nextCompanion = extraSummary
    ? existingCompanion.trim()
      ? `${existingCompanion.trimEnd()}\n\n${extraSummary}`
      : extraSummary
    : existingCompanion;

  const updatedAsset = saveCompanionNote(root, id, nextCompanion, mergedTags);
  return {
    asset: updatedAsset,
    moved: Boolean(moveRes.moved),
    previousTitle,
    newTitle: updatedAsset.title
  };
}

/**
 * 聚合更新文件台轻文本/Markdown 文件（覆盖或追加正文、重命名、移动到目标托管目录、更新标签与置顶），
 * 严禁直接覆写重型二进制原件。
 */
export async function updateVaultTextFile(
  root: string,
  payload: UpdateVaultTextFilePayload
): Promise<VaultAsset> {
  const detail = await getVaultFileDetail(root, payload.id);
  let latest: VaultAsset = detail.asset;

  if (payload.content !== undefined) {
    if (detail.asset.openMode !== "inline_edit") {
      throw new Error(
        `重型文档「${detail.asset.title}」在文件库内为只读，不能直接修改正文`
      );
    }
    const mode = payload.mode ?? "replace";
    let nextBody = String(payload.content);
    if (mode === "append") {
      const existing = detail.inlineContent ?? "";
      if (existing) {
        nextBody = existing.endsWith("\n") ? `${existing}${nextBody}` : `${existing}\n${nextBody}`;
      }
    }
    latest = await saveLightTextContent(root, payload.id, nextBody);
  }

  if (payload.newName && payload.newName.trim()) {
    const renameRes = await renameVaultFile(root, { id: payload.id, newName: payload.newName });
    latest = renameRes.asset;
  }

  if (payload.targetFolder !== undefined) {
    const moveRes = await moveVaultFileToFolder(root, {
      id: payload.id,
      target: { sourceMode: "managed", dirPath: payload.targetFolder.trim() }
    });
    latest = moveRes.asset;
  }

  if (payload.tags !== undefined) {
    const comp = getCompanionNote(root, payload.id);
    latest = saveCompanionNote(root, payload.id, comp.markdown, payload.tags);
  }

  if (payload.pinned !== undefined) {
    latest = toggleVaultFilePin(root, payload.id, Boolean(payload.pinned));
  }

  return latest;
}
