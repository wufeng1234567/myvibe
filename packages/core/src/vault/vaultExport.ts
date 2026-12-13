/**
 * 文件台（Document Vault）单文件与目录导出子模块：
 * - 支持托管与外链文件的单个导出及目录层级还原导出
 * - 强制拦截同路径自覆写、目录越界写入及默认 `overwrite=false` 防覆盖保护
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase } from "../db/database.js";
import type { SourceMode } from "../schemas/index.js";
import { normalizePathKey } from "../utils/fsAtomic.js";
import { parseManagedTitleParts } from "./managedPaths.js";
import {
  mapBatchedRowToVaultAsset,
  normalizeManagedSubDir,
  querySingleBatchedRow,
  sanitizePhysicalFileName
} from "./vaultCommon.js";
import { assertAllowedVaultDirectory } from "./vaultFolders.js";
import { normalizeSlash } from "./vaultRenameFile.js";

export interface ExportVaultFilePayload {
  id: string;
  outputPath: string;
  overwrite?: boolean;
}

export interface ExportVaultFileResult {
  id: string;
  title: string;
  sourcePath: string;
  exportedPath: string;
  size: number;
}

export interface ExportVaultFolderPayload {
  sourceMode: SourceMode;
  dirPath: string;
  outputDir: string;
  overwrite?: boolean;
}

export interface ExportVaultFolderResult {
  sourceMode: SourceMode;
  dirPath: string;
  outputDir: string;
  exportedFiles: Array<{ id: string; title: string; exportedPath: string; size: number }>;
  skippedMissing: Array<{ id: string; title: string; reason: string }>;
  totalBytes: number;
}

/** 导出文件台单个文件到指定本机路径（支持传入目录或完整文件路径，严禁自覆写） */
export async function exportVaultFile(
  root: string,
  payload: ExportVaultFilePayload
): Promise<ExportVaultFileResult> {
  const resolvedRoot = path.resolve(root);
  const rawOut = String(payload.outputPath || "").trim();
  if (!rawOut) throw new Error("导出目标路径不能为空");

  const db = getDatabase(resolvedRoot);
  const row = querySingleBatchedRow(db, payload.id);
  if (!row) throw new Error(`Vault file "${payload.id}" not found.`);

  const asset = mapBatchedRowToVaultAsset(resolvedRoot, row);
  const srcPath = asset.resolvedPath;
  if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
    throw new Error("原文件不存在或已断链，无法导出");
  }

  let destPath = path.resolve(rawOut);
  if (fs.existsSync(destPath) && fs.statSync(destPath).isDirectory()) {
    const leaf = sanitizePhysicalFileName(
      parseManagedTitleParts(asset.title).leafName || path.basename(srcPath),
      asset.ext
    );
    destPath = path.join(destPath, leaf);
  }
  if (normalizePathKey(srcPath) === normalizePathKey(destPath)) {
    throw new Error("导出目标路径不能与源文件位置相同");
  }
  if (fs.existsSync(destPath) && !payload.overwrite) {
    throw new Error(`目标文件已存在：${destPath}（如需覆盖请开启覆盖选项）`);
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
  const stat = fs.statSync(destPath);
  return {
    id: asset.id,
    title: asset.title,
    sourcePath: srcPath,
    exportedPath: destPath,
    size: stat.size
  };
}

/** 将托管或外链目录下的所有已纳管文件保留相对层级导出到本机目标文件夹 */
export async function exportVaultFolder(
  root: string,
  payload: ExportVaultFolderPayload
): Promise<ExportVaultFolderResult> {
  const resolvedRoot = path.resolve(root);
  const rawOutDir = String(payload.outputDir || "").trim();
  if (!rawOutDir) throw new Error("导出目标目录不能为空");
  const outDir = path.resolve(rawOutDir);
  if (fs.existsSync(outDir) && !fs.statSync(outDir).isDirectory()) {
    throw new Error(`导出目标路径不是有效目录：${outDir}`);
  }

  const db = getDatabase(resolvedRoot);
  const itemsToExport: Array<{ id: string; title: string; srcPath: string; relDest: string }> = [];

  if (payload.sourceMode === "managed") {
    const sub = normalizeManagedSubDir(payload.dirPath);
    const rows = db
      .prepare("SELECT id, title, file_path FROM assets WHERE kind = 'file' AND source_mode = 'managed'")
      .all() as Array<{ id: string; title: string; file_path: string }>;
    const subLow = sub.toLowerCase();
    for (const r of rows) {
      const titleNorm = normalizeSlash(r.title);
      if (sub && !titleNorm.toLowerCase().startsWith(`${subLow}/`)) continue;
      const relDest = sub ? titleNorm.slice(sub.length + 1) : titleNorm;
      itemsToExport.push({
        id: r.id,
        title: r.title,
        srcPath: path.resolve(resolvedRoot, r.file_path),
        relDest
      });
    }
  } else {
    const dirAbs = assertAllowedVaultDirectory(resolvedRoot, payload.dirPath);
    const dirPrefix = `${normalizePathKey(dirAbs)}${path.sep}`;
    const rows = db
      .prepare("SELECT id, title, file_path FROM assets WHERE kind = 'file' AND source_mode = 'linked'")
      .all() as Array<{ id: string; title: string; file_path: string }>;
    for (const r of rows) {
      const srcAbs = path.resolve(r.file_path);
      if (!normalizePathKey(srcAbs).startsWith(dirPrefix)) continue;
      const relDest = normalizeSlash(path.relative(dirAbs, srcAbs));
      itemsToExport.push({ id: r.id, title: r.title, srcPath: srcAbs, relDest });
    }
  }

  fs.mkdirSync(outDir, { recursive: true });
  const outPrefix = outDir.endsWith(path.sep) ? outDir : `${outDir}${path.sep}`;
  const exportedFiles: ExportVaultFolderResult["exportedFiles"] = [];
  const skippedMissing: ExportVaultFolderResult["skippedMissing"] = [];
  let totalBytes = 0;

  for (const item of itemsToExport) {
    if (!fs.existsSync(item.srcPath) || !fs.statSync(item.srcPath).isFile()) {
      skippedMissing.push({ id: item.id, title: item.title, reason: "原文件缺失或不可访问" });
      continue;
    }
    const relSegs = item.relDest.split("/").filter((s) => s && s !== "." && s !== "..");
    const destAbs = path.resolve(outDir, ...relSegs);
    if (!destAbs.startsWith(outPrefix)) {
      skippedMissing.push({ id: item.id, title: item.title, reason: "目标路径越界已跳过" });
      continue;
    }
    if (normalizePathKey(item.srcPath) === normalizePathKey(destAbs)) {
      throw new Error(`导出目录不能覆盖源文件自身：${destAbs}`);
    }
    if (fs.existsSync(destAbs) && !payload.overwrite) {
      throw new Error(`目标文件已存在：${destAbs}（如需覆盖请开启覆盖选项）`);
    }
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(item.srcPath, destAbs);
    const size = fs.statSync(destAbs).size;
    totalBytes += size;
    exportedFiles.push({ id: item.id, title: item.title, exportedPath: destAbs, size });
  }

  return {
    sourceMode: payload.sourceMode,
    dirPath: payload.dirPath,
    outputDir: outDir,
    exportedFiles,
    skippedMissing,
    totalBytes
  };
}
