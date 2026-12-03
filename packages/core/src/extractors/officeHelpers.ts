/**
 * Office 文档（Word `.docx` / `.doc` / `.rtf` 与 Excel `.xlsx` / `.xls` / `.csv`）解析与安全预览辅助层：
 * - 使用 Buffer 模式调用 `xlsx`（规避 SheetJS 在 ESM 模式下 `readFile` 未绑定 `fs` 的已知缺陷）
 * - 自动识别二进制 OLE2 `.doc`、HTML 伪装 `.doc` 及 RTF 文本并转换为干净语义 HTML
 * - 对富文本预览执行服务端白名单 HTML 净化，彻底剥离脚本、内联事件与危险协议
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import type { SpreadsheetSheetPreview } from "../schemas/index.js";
import { preprocessDocxOmmlForHtml } from "./ommlParser.js";

const requireCjs = createRequire(import.meta.url);

interface WordExtractorDoc {
  getBody(): string;
  getHeaders?(): string;
  getFooters?(): string;
}

interface WordExtractorCtor {
  new (): {
    extract(input: string | Buffer): Promise<WordExtractorDoc>;
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 白名单净化富文本 HTML（用于 Word 预览），移除 script/iframe/style/on* 事件与 javascript: 链接 */
export function sanitizePreviewHtml(dirtyHtml: string, { allowStyleTag = false }: { allowStyleTag?: boolean } = {}): string {
  let cleaned = String(dirtyHtml || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[\s\S]*?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, "");
  if (!allowStyleTag) {
    cleaned = cleaned.replace(/<style[\s\S]*?<\/style>/gi, "");
  }
  return cleaned;
}

function stripRtfToPlainText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\\line/g, "\n")
    .replace(/\\tab/g, "\t")
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isNaN(code) ? "" : String.fromCharCode(code);
    })
    .replace(/\\u(-?\d+)\??/g, (_, num) => {
      const n = Number.parseInt(num, 10);
      const code = n < 0 ? n + 65536 : n;
      return String.fromCodePoint(code);
    })
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info)[\s\S]*?\}/g, "")
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, "")
    .replace(/[{}]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function plainParagraphsToHtml(text: string): string {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) return "";
  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br/>")}</p>`)
    .join("\n");
}

/** 提取 `.doc` 或 `.rtf` 的纯文本与安全预览 HTML（兼容 OLE2 二进制、HTML 导出型 .doc 与 RTF） */
export async function extractLegacyWordDoc(filePath: string): Promise<{ text: string; html: string }> {
  const buf = fs.readFileSync(filePath);
  if (buf.length === 0) return { text: "", html: "" };

  // 1. OLE2 Compound Document 签名: D0 CF 11 E0 A1 B1 1A E1
  if (
    buf.length >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0
  ) {
    const WordExtractor = requireCjs("word-extractor") as WordExtractorCtor;
    const extractor = new WordExtractor();
    const doc = await extractor.extract(buf);
    const body = String(doc.getBody() || "").trim();
    return {
      text: body,
      html: plainParagraphsToHtml(body)
    };
  }

  const headAscii = buf.subarray(0, Math.min(512, buf.length)).toString("utf8").trimStart();

  // 2. RTF 格式（或改后缀为 .doc 的 RTF）
  if (headAscii.startsWith("{\\rtf")) {
    const text = stripRtfToPlainText(buf.toString("latin1"));
    return { text, html: plainParagraphsToHtml(text) };
  }

  // 3. HTML / Word XML 伪装的 .doc（常见于政务/企业系统导出）
  const rawUtf8 = buf.toString("utf8");
  if (/<html|<body|<table|<w:wordDocument|<p[\s>]/i.test(headAscii)) {
    const bodyMatch = rawUtf8.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const innerHtml = sanitizePreviewHtml(bodyMatch ? bodyMatch[1] : rawUtf8);
    const strippedText = innerHtml
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&amp;/gi, "&")
      .replace(/\s+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    return { text: strippedText, html: innerHtml };
  }

  const fallback = rawUtf8.trim();
  return { text: fallback, html: plainParagraphsToHtml(fallback) };
}

/** 渲染 `.docx` 为净化后的语义 HTML（自动将 OMML 公式还原为原生 `<math>` MathML 真分式/根号排版） */
export async function renderDocxPreviewHtml(filePath: string): Promise<string> {
  const { buffer, mathMap } = preprocessDocxOmmlForHtml(fs.readFileSync(filePath));
  const res = await mammoth.convertToHtml({ buffer });
  let cleanHtml = sanitizePreviewHtml(res.value || "");
  if (mathMap.size > 0) {
    cleanHtml = cleanHtml.replace(/@@MYVIBE_OMML_\d+@@/g, (token) => mathMap.get(token) || "");
  }
  return cleanHtml;
}

/** 解析 `.xlsx` / `.xls` / `.csv` 工作簿为多 Sheet 预览矩阵与全文检索文本 */
export function parseSpreadsheetFile(
  filePath: string,
  { maxRows = 160, maxCols = 36 }: { maxRows?: number; maxCols?: number } = {}
): {
  sheets: SpreadsheetSheetPreview[];
  sheetTexts: Array<{ sheetName: string; text: string }>;
} {
  const buf = fs.readFileSync(filePath);
  const isCsv = filePath.toLowerCase().endsWith(".csv");
  const workbook = isCsv
    ? XLSX.read(buf.toString("utf8").replace(/^\uFEFF/, ""), { type: "string" })
    : XLSX.read(buf, { type: "buffer", cellDates: true });

  const sheets: SpreadsheetSheetPreview[] = [];
  const sheetTexts: Array<{ sheetName: string; text: string }> = [];

  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    if (!ws) continue;

    const matrix = XLSX.utils.sheet_to_json<Array<string | number | boolean | Date | null>>(ws, {
      header: 1,
      defval: "",
      raw: false
    });

    const totalRows = matrix.length;
    let totalCols = 0;
    for (const row of matrix) {
      if (Array.isArray(row) && row.length > totalCols) {
        totalCols = row.length;
      }
    }

    const cappedCols = Math.min(totalCols, maxCols);
    const previewRows: string[][] = matrix.slice(0, maxRows).map((row) => {
      const arr = Array.isArray(row) ? row : [];
      const normalized: string[] = [];
      for (let c = 0; c < cappedCols; c += 1) {
        normalized.push(arr[c] == null ? "" : String(arr[c]));
      }
      return normalized;
    });

    sheets.push({
      name,
      totalRows,
      totalCols,
      rows: previewRows
    });

    const textLines = matrix
      .slice(0, 1000)
      .map((row) =>
        (Array.isArray(row) ? row : [])
          .map((cell) => (cell == null ? "" : String(cell).trim()))
          .filter(Boolean)
          .join(" | ")
      )
      .filter(Boolean);

    if (textLines.length > 0) {
      sheetTexts.push({
        sheetName: name,
        text: textLines.join("\n")
      });
    }
  }

  return { sheets, sheetTexts };
}
