/**
 * 本地文件全类型分级分类与全文静默提取器：
 * - 轻文本 / Markdown / XML / 各类代码文件：按行切分
 * - Word (`.docx` / `.doc` / `.rtf`)：提取纯文本按自然段切片
 * - Excel (`.xlsx` / `.xls`)：按工作表提取单元格文本进 FTS5 索引
 * - PDF (`.pdf`)：使用 `unpdf` 按页提取
 * - HTML (`.html` / `.htm`)：剥离脚本样式并提取 `<title>` 与正文
 * - 压缩包 (`.zip` / `.rar` / `.tar` / `.tgz`)：索引内部文件名列表，方便搜包内文件名定位压缩包
 */
import { textContent } from "domutils";
import { parseDocument } from "htmlparser2";
import fs from "node:fs";
import path from "node:path";
import type { FileCategory, IndexStatus, OpenMode, VaultSubKind } from "../schemas/index.js";
import { listArchiveEntries } from "./archiveParser.js";
import {
  extractDocxSupplementaryText,
  extractEmlDocument,
  extractEpubDocument,
  extractOdtDocument
} from "./extraDocsParser.js";
import { describeFileType } from "./fileTypes.js";
import { getMammoth } from "./heavyDeps.js";
import { decodeTextBufferSmart, extractLegacyWordDoc, parseSpreadsheetFile } from "./officeHelpers.js";
import { preprocessDocxOmmlBuffer } from "./ommlParser.js";
import { parsePresentationFile } from "./presentationParser.js";

const MAX_LIGHT_TEXT_BYTES = 5 * 1024 * 1024;
const SKIP_HTML_TAGS = new Set(["script", "style", "svg", "noscript", "template"]);
const HEAVY_EXTRACT_EXTS = new Set([
  ".docx",
  ".doc",
  ".rtf",
  ".xlsx",
  ".xls",
  ".ods",
  ".pptx",
  ".ppsx",
  ".potx",
  ".ppt",
  ".odp",
  ".odt",
  ".epub",
  ".eml",
  ".pdf",
  ".html",
  ".htm",
  ".zip",
  ".rar",
  ".tar",
  ".tgz",
  ".gz"
]);

export function isHeavyExtractExt(ext: string): boolean {
  return HEAVY_EXTRACT_EXTS.has(ext.toLowerCase());
}

/** 判定扩展名是否具备文本提取/目录索引能力（供巡检自愈旧版 unsupported_binary 记录） */
export function isExtractableExtension(ext: string): boolean {
  const norm = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return describeFileType(norm).openMode === "inline_edit" || HEAVY_EXTRACT_EXTS.has(norm);
}

export interface RawChunk {
  chunkIndex: number;
  locator: string;
  rawText: string;
  tokenEstimate: number;
}

export interface ExtractionResult {
  indexStatus: IndexStatus;
  detectedTitle?: string;
  fullText: string;
  chunks: RawChunk[];
  errorMessage?: string;
}

function formatErrorReason(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err || "Unknown extraction error");
  return raw.replace(/\s+/g, " ").trim().slice(0, 240);
}

/** 判定扩展名所属分级类别、中文格式标签与默认打开策略 */
export function classifyExtension(ext: string): {
  subKind: VaultSubKind;
  openMode: OpenMode;
  category: FileCategory;
  formatLabel: string;
} {
  const desc = describeFileType(ext);
  return {
    subKind: desc.subKind,
    openMode: desc.openMode,
    category: desc.category,
    formatLabel: desc.formatLabel
  };
}

export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u4e00-\u9fff]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return Math.round(cjk * 1.15 + other * 0.28);
}

function chunkTextByParagraphs(text: string, prefix = "Section", maxChars = 1600): RawChunk[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const blocks = clean.split(/\n{2,}/);
  const chunks: RawChunk[] = [];
  let buf = "";
  let idx = 0;

  const flush = () => {
    const trimmed = buf.trim();
    if (!trimmed) return;
    chunks.push({
      chunkIndex: idx,
      locator: `${prefix} ${idx + 1}`,
      rawText: trimmed,
      tokenEstimate: estimateTokens(trimmed)
    });
    idx += 1;
    buf = "";
  };

  for (const block of blocks) {
    if (buf && buf.length + block.length + 2 > maxChars) {
      flush();
    }
    if (block.length > maxChars) {
      for (let i = 0; i < block.length; i += maxChars) {
        if (buf) flush();
        buf = block.slice(i, i + maxChars);
        flush();
      }
    } else {
      buf = buf ? `${buf}\n\n${block}` : block;
    }
  }
  flush();
  return chunks;
}

function chunkLines(text: string, linesPerChunk = 120): RawChunk[] {
  const clean = text.replace(/\r\n/g, "\n");
  if (!clean.trim()) return [];
  const lines = clean.split("\n");
  const chunks: RawChunk[] = [];
  for (let i = 0; i < lines.length; i += linesPerChunk) {
    const slice = lines.slice(i, i + linesPerChunk).join("\n").trim();
    if (!slice) continue;
    const startLine = i + 1;
    const endLine = Math.min(lines.length, i + linesPerChunk);
    chunks.push({
      chunkIndex: chunks.length,
      locator: `Lines ${startLine}-${endLine}`,
      rawText: slice,
      tokenEstimate: estimateTokens(slice)
    });
  }
  return chunks;
}

type DomNode = Parameters<typeof textContent>[0];

function collectCleanHtmlText(node: DomNode, out: string[], titleRef: { title?: string }): void {
  const n = node as unknown as { type?: string; name?: string; data?: string; children?: DomNode[] };
  // htmlparser2 对 <script>/<style>/注释节点会使用专属 node.type，必须优先拦截防止脚本源码混入正文索引
  if (n.type === "script" || n.type === "style" || n.type === "comment") return;
  if (n.type === "tag" && n.name) {
    const tag = n.name.toLowerCase();
    if (SKIP_HTML_TAGS.has(tag)) return;
    if (tag === "title" && !titleRef.title) {
      const t = textContent(node).replace(/\s+/g, " ").trim();
      if (t) titleRef.title = t;
    }
    if (n.children) {
      for (const child of n.children) {
        collectCleanHtmlText(child, out, titleRef);
      }
    }
    if (["p", "div", "section", "article", "li", "h1", "h2", "h3", "h4", "tr", "br"].includes(tag)) {
      out.push("\n");
    }
    return;
  }
  if (n.type === "text" && typeof n.data === "string") {
    const txt = n.data.replace(/\s+/g, " ");
    if (txt.trim()) out.push(txt);
  } else if (Array.isArray(n.children)) {
    for (const child of n.children) {
      collectCleanHtmlText(child, out, titleRef);
    }
  }
}

export async function extractFileText(filePath: string): Promise<ExtractionResult> {
  if (!fs.existsSync(filePath)) {
    return { indexStatus: "missing_source", fullText: "", chunks: [] };
  }

  const ext = path.extname(filePath).toLowerCase();
  const desc = describeFileType(ext);
  const stat = fs.statSync(filePath);

  try {
    if (desc.openMode === "inline_edit") {
      if (stat.size > MAX_LIGHT_TEXT_BYTES) {
        const fd = fs.openSync(filePath, "r");
        try {
          const buf = Buffer.alloc(MAX_LIGHT_TEXT_BYTES);
          const bytesRead = fs.readSync(fd, buf, 0, MAX_LIGHT_TEXT_BYTES, 0);
          const text = decodeTextBufferSmart(buf.subarray(0, bytesRead));
          return { indexStatus: "ready", fullText: text, chunks: chunkLines(text) };
        } finally {
          fs.closeSync(fd);
        }
      }
      const rawText = decodeTextBufferSmart(fs.readFileSync(filePath));
      const text =
        ext === ".svg"
          ? rawText
              .replace(/<script[\s\S]*?<\/script>/gi, "")
              .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
          : rawText;
      return { indexStatus: "ready", fullText: text, chunks: chunkLines(text) };
    }

    if (ext === ".docx") {
      const rawDocxBuf = fs.readFileSync(filePath);
      const buf = preprocessDocxOmmlBuffer(rawDocxBuf);
      const mammoth = getMammoth();
      const res = await mammoth.extractRawText({ buffer: buf });
      const baseText = String(res.value || "").trim();
      const extraText = extractDocxSupplementaryText(rawDocxBuf);
      const text = [baseText, extraText].filter(Boolean).join("\n\n").trim();
      if (!text) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      return {
        indexStatus: "ready",
        fullText: text,
        chunks: chunkTextByParagraphs(text, "Section")
      };
    }

    if (ext === ".doc" || ext === ".rtf") {
      const { text } = await extractLegacyWordDoc(filePath);
      if (!text) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      return {
        indexStatus: "ready",
        fullText: text,
        chunks: chunkTextByParagraphs(text, "Section")
      };
    }

    if (ext === ".xlsx" || ext === ".xls" || ext === ".ods") {
      const { sheetTexts } = parseSpreadsheetFile(filePath);
      if (sheetTexts.length === 0) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      // 按 4000 字上限切分超长工作表为多段，防止单表后半部分行无法落入 extracted_chunks 与搜索定位
      const chunks: RawChunk[] = [];
      for (const st of sheetTexts) {
        const capped = st.text.slice(0, 60_000);
        if (capped.length <= 4000) {
          chunks.push({
            chunkIndex: chunks.length,
            locator: `Sheet: ${st.sheetName}`,
            rawText: capped,
            tokenEstimate: estimateTokens(capped)
          });
          continue;
        }
        const parts: string[] = [];
        let cursor = 0;
        while (cursor < capped.length) {
          let end = Math.min(capped.length, cursor + 4000);
          if (end < capped.length) {
            const nl = capped.lastIndexOf("\n", end);
            if (nl > cursor + 1000) end = nl;
          }
          const seg = capped.slice(cursor, end).trim();
          if (seg) parts.push(seg);
          cursor = end;
          if (cursor < capped.length && capped[cursor] === "\n") cursor += 1;
        }
        parts.forEach((seg, pIdx) => {
          chunks.push({
            chunkIndex: chunks.length,
            locator: parts.length > 1 ? `Sheet: ${st.sheetName} (${pIdx + 1}/${parts.length})` : `Sheet: ${st.sheetName}`,
            rawText: seg,
            tokenEstimate: estimateTokens(seg)
          });
        });
      }
      const fullText = sheetTexts.map((st) => `[${st.sheetName}]\n${st.text}`).join("\n\n");
      return { indexStatus: "ready", fullText, chunks };
    }

    if (ext === ".pptx" || ext === ".ppsx" || ext === ".potx" || ext === ".ppt" || ext === ".odp") {
      const parsed = parsePresentationFile(filePath);
      if (parsed.slides.length === 0) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      const hasRealText = parsed.slides.some((s) => Boolean(s.title || s.bodyText || s.notesText));
      if (!hasRealText) {
        return {
          indexStatus: "scanned_no_text",
          ...(parsed.detectedTitle ? { detectedTitle: parsed.detectedTitle } : {}),
          fullText: "",
          chunks: []
        };
      }
      const chunks: RawChunk[] = parsed.slides.map((s) => {
        const loc = s.title ? `Slide ${s.slideNumber} · ${s.title}` : `Slide ${s.slideNumber}`;
        const lines = [
          s.title || "",
          s.bodyText || (s.imageCount > 0 ? `[纯图幻灯片：含 ${s.imageCount} 张图片]` : ""),
          s.notesText ? `[演讲备注] ${s.notesText}` : ""
        ].filter(Boolean);
        const rawText = lines.join("\n").trim() || `[Slide ${s.slideNumber}]`;
        return {
          chunkIndex: s.slideNumber - 1,
          locator: loc,
          rawText,
          tokenEstimate: estimateTokens(rawText)
        };
      });
      return {
        indexStatus: "ready",
        ...(parsed.detectedTitle ? { detectedTitle: parsed.detectedTitle } : {}),
        fullText: parsed.fullText,
        chunks
      };
    }

    if (ext === ".odt") {
      const odt = extractOdtDocument(filePath);
      if (!odt.text) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      return {
        indexStatus: "ready",
        ...(odt.detectedTitle ? { detectedTitle: odt.detectedTitle } : {}),
        fullText: odt.text,
        chunks: chunkTextByParagraphs(odt.text, "Section")
      };
    }

    if (ext === ".epub") {
      const epub = extractEpubDocument(filePath);
      if (!epub.fullText) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      const chunks: RawChunk[] = [];
      for (const ch of epub.chapters) {
        const seg = ch.text.slice(0, 6000);
        chunks.push({
          chunkIndex: chunks.length,
          locator: ch.locator,
          rawText: seg,
          tokenEstimate: estimateTokens(seg)
        });
      }
      return {
        indexStatus: "ready",
        ...(epub.detectedTitle ? { detectedTitle: epub.detectedTitle } : {}),
        fullText: epub.fullText,
        chunks
      };
    }

    if (ext === ".eml") {
      const eml = extractEmlDocument(filePath);
      if (!eml.text) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      return {
        indexStatus: "ready",
        ...(eml.detectedTitle ? { detectedTitle: eml.detectedTitle } : {}),
        fullText: eml.text,
        chunks: chunkTextByParagraphs(eml.text, "Section")
      };
    }

    if (ext === ".pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const rawBuf = fs.readFileSync(filePath);
      const pdf = await getDocumentProxy(new Uint8Array(rawBuf));
      try {
        const res = await extractText(pdf, { mergePages: false });
        const pages = Array.isArray(res.text) ? res.text : [String(res.text || "")];
        const chunks: RawChunk[] = [];
        for (let i = 0; i < pages.length; i += 1) {
          const pageText = String(pages[i] || "").replace(/\s+\n/g, "\n").trim();
          if (!pageText) continue;
          chunks.push({
            chunkIndex: chunks.length,
            locator: `Page ${i + 1}`,
            rawText: pageText,
            tokenEstimate: estimateTokens(pageText)
          });
        }
        const fullText = chunks.map((c) => c.rawText).join("\n\n");
        if (fullText.trim().length < 8) {
          return { indexStatus: "scanned_no_text", fullText, chunks };
        }
        return { indexStatus: "ready", fullText, chunks };
      } finally {
        const destroyable = pdf as unknown as { destroy?: () => Promise<void> };
        if (typeof destroyable.destroy === "function") {
          await destroyable.destroy().catch(() => {});
        }
      }
    }

    if (ext === ".html" || ext === ".htm") {
      const rawHtml = fs.readFileSync(filePath, "utf8");
      const doc = parseDocument(rawHtml);
      const parts: string[] = [];
      const titleRef: { title?: string } = {};
      collectCleanHtmlText(doc, parts, titleRef);
      const fullText = parts
        .join(" ")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      return {
        indexStatus: "ready",
        detectedTitle: titleRef.title,
        fullText,
        chunks: chunkTextByParagraphs(fullText, "Section")
      };
    }

    if (desc.category === "archive") {
      const { entries, total } = listArchiveEntries(filePath, 200);
      if (entries.length > 0) {
        const manifest = entries.map((e) => e.path).join("\n");
        return {
          indexStatus: "ready",
          fullText: manifest,
          chunks: [
            {
              chunkIndex: 0,
              locator: `Archive (${total} items)`,
              rawText: manifest,
              tokenEstimate: estimateTokens(manifest)
            }
          ]
        };
      }
      return { indexStatus: "unsupported_binary", fullText: "", chunks: [] };
    }

    return { indexStatus: "unsupported_binary", fullText: "", chunks: [] };
  } catch (err) {
    return {
      indexStatus: "error",
      fullText: "",
      chunks: [],
      errorMessage: formatErrorReason(err)
    };
  }
}
