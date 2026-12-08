/**
 * 文件台详情页多格式按需富预览构建器：
 * 针对 PDF / Word / Excel / Markdown / HTML / XML / 代码 / 压缩归档 / 图片生成结构化预览载荷，
 * 让桌面端与浏览器端都能直接渲染可读视图，无需每次都打开重型外部软件。
 */
import fs from "node:fs";
import path from "node:path";
import type { VaultRichPreview } from "../schemas/index.js";
import { listArchiveEntries } from "./archiveParser.js";
import { extractEmlDocument, extractEpubDocument, extractOdtDocument } from "./extraDocsParser.js";
import { describeFileType } from "./fileTypes.js";
import {
  decodeTextBufferSmart,
  extractLegacyWordDoc,
  parseSpreadsheetFile,
  renderDocxPreviewHtml,
  sanitizePreviewHtml
} from "./officeHelpers.js";
import { parsePresentationFile } from "./presentationParser.js";

const MAX_INLINE_PREVIEW_BYTES = 5 * 1024 * 1024;

function readSafeUtf8Slice(filePath: string, maxBytes = MAX_INLINE_PREVIEW_BYTES): string {
  const stat = fs.statSync(filePath);
  if (stat.size <= maxBytes) {
    return decodeTextBufferSmart(fs.readFileSync(filePath));
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return `${decodeTextBufferSmart(buf.subarray(0, bytesRead))}\n\n... [文件较大，预览已截断前 5MB]`;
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

    if (ext === ".xlsx" || ext === ".xls" || ext === ".ods" || ext === ".csv" || ext === ".tsv") {
      const { sheets } = parseSpreadsheetFile(filePath);
      return {
        kind: "spreadsheet",
        sheets,
        ...(ext === ".csv" || ext === ".tsv" ? { text: readSafeUtf8Slice(filePath) } : {})
      };
    }

    if (ext === ".pptx" || ext === ".ppsx" || ext === ".potx" || ext === ".ppt" || ext === ".odp") {
      const parsed = parsePresentationFile(filePath);
      return {
        kind: "presentation",
        html: parsed.html,
        text: parsed.fullText
      };
    }

    if (ext === ".odt") {
      const odt = extractOdtDocument(filePath);
      return { kind: "word_html", html: odt.html, text: odt.text };
    }

    if (ext === ".epub") {
      const epub = extractEpubDocument(filePath);
      return { kind: "word_html", html: epub.html, text: epub.fullText };
    }

    if (ext === ".eml") {
      const eml = extractEmlDocument(filePath);
      return { kind: "word_html", html: eml.html, text: eml.text };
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
