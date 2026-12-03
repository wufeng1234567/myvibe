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
import mammoth from "mammoth";
import fs from "node:fs";
import path from "node:path";
import type { FileCategory, IndexStatus, OpenMode, VaultSubKind } from "../schemas/index.js";
import { listArchiveEntries } from "./archiveParser.js";
import { describeFileType } from "./fileTypes.js";
import { extractLegacyWordDoc, parseSpreadsheetFile } from "./officeHelpers.js";
import { preprocessDocxOmmlBuffer } from "./ommlParser.js";

const MAX_LIGHT_TEXT_BYTES = 5 * 1024 * 1024;
const SKIP_HTML_TAGS = new Set(["script", "style", "svg", "noscript", "template"]);
const HEAVY_EXTRACT_EXTS = new Set([
  ".docx",
  ".doc",
  ".rtf",
  ".xlsx",
  ".xls",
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
          const text = buf.toString("utf8", 0, bytesRead);
          return { indexStatus: "ready", fullText: text, chunks: chunkLines(text) };
        } finally {
          fs.closeSync(fd);
        }
      }
      const rawText = fs.readFileSync(filePath, "utf8");
      const text =
        ext === ".svg"
          ? rawText
              .replace(/<script[\s\S]*?<\/script>/gi, "")
              .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
          : rawText;
      return { indexStatus: "ready", fullText: text, chunks: chunkLines(text) };
    }

    if (ext === ".docx") {
      const buf = preprocessDocxOmmlBuffer(fs.readFileSync(filePath));
      const res = await mammoth.extractRawText({ buffer: buf });
      const text = String(res.value || "").trim();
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

    if (ext === ".xlsx" || ext === ".xls") {
      const { sheetTexts } = parseSpreadsheetFile(filePath);
      if (sheetTexts.length === 0) {
        return { indexStatus: "scanned_no_text", fullText: "", chunks: [] };
      }
      const chunks: RawChunk[] = sheetTexts.map((st, idx) => ({
        chunkIndex: idx,
        locator: `Sheet: ${st.sheetName}`,
        rawText: st.text.slice(0, 4000),
        tokenEstimate: estimateTokens(st.text.slice(0, 4000))
      }));
      const fullText = sheetTexts.map((st) => `[${st.sheetName}]\n${st.text}`).join("\n\n");
      return { indexStatus: "ready", fullText, chunks };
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
