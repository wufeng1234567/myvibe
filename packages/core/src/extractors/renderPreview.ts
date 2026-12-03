/**
 * 文件台详情页多格式按需富预览构建器：
 * 针对 PDF / Word / Excel / Markdown / HTML / XML / 代码 / 压缩归档 / 图片生成结构化预览载荷，
 * 让桌面端与浏览器端都能直接渲染可读视图，无需每次都打开重型外部软件。
 */
import fs from "node:fs";
import path from "node:path";
import type { VaultRichPreview } from "../schemas/index.js";
import { listArchiveEntries } from "./archiveParser.js";
import { describeFileType } from "./fileTypes.js";
import {
  extractLegacyWordDoc,
  parseSpreadsheetFile,
  renderDocxPreviewHtml,
  sanitizePreviewHtml
} from "./officeHelpers.js";

const MAX_INLINE_PREVIEW_BYTES = 5 * 1024 * 1024;

function readSafeUtf8Slice(filePath: string, maxBytes = MAX_INLINE_PREVIEW_BYTES): string {
  const stat = fs.statSync(filePath);
  if (stat.size <= maxBytes) {
    return fs.readFileSync(filePath, "utf8");
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return `${buf.toString("utf8", 0, bytesRead)}\n\n... [文件较大，预览已截断前 5MB]`;
  } finally {
    fs.closeSync(fd);
  }
}

export async function buildVaultRichPreview(filePath: string): Promise<VaultRichPreview> {
  if (!fs.existsSync(filePath)) {
    return { kind: "fallback" };
  }

  const ext = path.extname(filePath).toLowerCase();
  const desc = describeFileType(ext);

  try {
    if (desc.category === "pdf") {
      return { kind: "pdf" };
    }

    if (ext === ".docx") {
      const html = await renderDocxPreviewHtml(filePath);
      return { kind: "word_html", html };
    }

    if (ext === ".doc" || ext === ".rtf") {
      const { html } = await extractLegacyWordDoc(filePath);
      return { kind: "word_html", html };
    }

    if (ext === ".xlsx" || ext === ".xls" || ext === ".csv") {
      const { sheets } = parseSpreadsheetFile(filePath);
      return {
        kind: "spreadsheet",
        sheets,
        ...(ext === ".csv" ? { text: readSafeUtf8Slice(filePath) } : {})
      };
    }

    if (desc.category === "markdown") {
      return {
        kind: "markdown",
        language: "markdown",
        text: readSafeUtf8Slice(filePath)
      };
    }

    if (desc.category === "html") {
      const raw = readSafeUtf8Slice(filePath);
      return {
        kind: "html",
        language: "html",
        html: sanitizePreviewHtml(raw, { allowStyleTag: true }),
        text: raw
      };
    }

    if (desc.category === "image") {
      return {
        kind: "image",
        ...(ext === ".svg" ? { language: "svg", text: readSafeUtf8Slice(filePath) } : {})
      };
    }

    if (desc.category === "archive") {
      const { entries, total } = listArchiveEntries(filePath, 200);
      return {
        kind: "archive",
        archiveEntries: entries,
        totalArchiveEntries: total
      };
    }

    if (desc.openMode === "inline_edit") {
      return {
        kind: "code",
        language: desc.formatLabel,
        text: readSafeUtf8Slice(filePath)
      };
    }

    return { kind: "fallback" };
  } catch (err) {
    const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err || "Preview error");
    return {
      kind: "fallback",
      errorMessage: raw.replace(/\s+/g, " ").trim().slice(0, 240)
    };
  }
}
