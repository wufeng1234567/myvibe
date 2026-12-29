/**
 * Office 文档（Word `.docx` / `.doc` / `.rtf` 与 Excel `.xlsx` / `.xls` / `.csv`）解析与安全预览辅助层：
 * - 使用 Buffer 模式调用 `xlsx`（规避 SheetJS 在 ESM 模式下 `readFile` 未绑定 `fs` 的已知缺陷）
 * - 自动识别二进制 OLE2 `.doc`、HTML 伪装 `.doc` 及 RTF 文本并转换为干净语义 HTML
 * - 对富文本预览执行服务端白名单 HTML 净化，彻底剥离脚本、内联事件与危险协议
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import { parseDocument } from "htmlparser2";
import type * as XLSXTypes from "xlsx";
import type { SpreadsheetCellMerge, SpreadsheetSheetPreview } from "../schemas/index.js";
import { type CellRangeResolver, extractXlsxChartsBySheetName, readZipEntriesMap } from "./chartParser.js";
import { getMammoth, getXlsx } from "./heavyDeps.js";
import { sanitizePreviewHtml } from "./htmlSanitizer.js";
import { preprocessDocxOmmlForHtml } from "./ommlParser.js";

export { sanitizePreviewHtml };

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

function countReplacementChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 0xfffd) count += 1;
  }
  return count;
}

/** 智能解码文本缓冲区：支持 UTF-8 / UTF-16 BOM，并在 UTF-8 出现乱码替换符时自动回退 GB18030/GBK */
export function decodeTextBufferSmart(buf: Buffer): string {
  if (!buf || buf.length === 0) return "";
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8");
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));
    for (let i = 0; i + 1 < body.length; i += 2) {
      const tmp = body[i];
      body[i] = body[i + 1];
      body[i + 1] = tmp;
    }
    return body.toString("utf16le");
  }

  const utf8 = buf.toString("utf8");
  const utf8Bad = countReplacementChars(utf8);
  if (utf8Bad === 0) return utf8;

  for (const enc of ["gb18030", "gbk"] as const) {
    try {
      const decoded = new TextDecoder(enc).decode(buf);
      if (countReplacementChars(decoded) < utf8Bad) {
        return decoded;
      }
    } catch {
      // 运行时不支持该编码时跳过
    }
  }
  return utf8;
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
  const mammoth = getMammoth();
  const { buffer, mathMap } = preprocessDocxOmmlForHtml(fs.readFileSync(filePath));
  const res = await mammoth.convertToHtml({ buffer });
  let cleanHtml = sanitizePreviewHtml(res.value || "");
  if (mathMap.size > 0) {
    cleanHtml = cleanHtml.replace(/@@MYVIBE_OMML_\d+@@/g, (token) => mathMap.get(token) || "");
  }
  return cleanHtml;
}

/** 安全无 eval 的算术表达式求值器（仅解析数字、括号与 + - * /，用于回填 openpyxl 等生成的无缓存公式单元格） */
function evalSimpleArithmetic(expr: string): number | null {
  const tokens = expr.replace(/\s+/g, "").match(/\d+(?:\.\d+)?|[()+\-*/]/g);
  if (!tokens || tokens.join("") !== expr.replace(/\s+/g, "")) return null;
  let pos = 0;

  function parseAddSub(): number {
    let left = parseMulDiv();
    while (pos < tokens!.length && (tokens![pos] === "+" || tokens![pos] === "-")) {
      const op = tokens![pos++];
      const right = parseMulDiv();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseMulDiv(): number {
    let left = parseUnary();
    while (pos < tokens!.length && (tokens![pos] === "*" || tokens![pos] === "/")) {
      const op = tokens![pos++];
      const right = parseUnary();
      if (op === "/" && right === 0) return NaN;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function parseUnary(): number {
    if (tokens![pos] === "-") {
      pos += 1;
      return -parsePrimary();
    }
    if (tokens![pos] === "+") {
      pos += 1;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = tokens![pos];
    if (tok === "(") {
      pos += 1;
      const val = parseAddSub();
      if (tokens![pos] !== ")") return NaN;
      pos += 1;
      return val;
    }
    pos += 1;
    return Number(tok);
  }

  const res = parseAddSub();
  return pos === tokens.length && Number.isFinite(res) ? res : null;
}

function stripSheetQuotes(raw: string): string {
  return raw.trim().replace(/^'+|'+$/g, "");
}

function expandRangeValues(
  workbook: XLSXTypes.WorkBook,
  defaultSheet: string,
  rangeExpr: string,
  resolveCellNum: (sheetName: string, addr: string) => number | null
): number[] {
  const XLSX = getXlsx();
  let targetSheet = defaultSheet;
  let addrPart = rangeExpr.trim();
  const bangIdx = addrPart.lastIndexOf("!");
  if (bangIdx > 0) {
    targetSheet = stripSheetQuotes(addrPart.slice(0, bangIdx));
    addrPart = addrPart.slice(bangIdx + 1);
  }
  const cleanAddr = addrPart.replace(/\$/g, "");
  if (!cleanAddr.includes(":")) {
    const single = resolveCellNum(targetSheet, cleanAddr);
    return single === null ? [] : [single];
  }
  const decoded = XLSX.utils.decode_range(cleanAddr);
  const out: number[] = [];
  for (let r = decoded.s.r; r <= decoded.e.r; r += 1) {
    for (let c = decoded.s.c; c <= decoded.e.c; c += 1) {
      const cellRef = XLSX.utils.encode_cell({ r, c });
      const val = resolveCellNum(targetSheet, cellRef);
      if (val !== null) out.push(val);
    }
  }
  return out;
}

/** 为未写入缓存值的公式单元格（如 openpyxl 产出的 SUM / AVERAGE / 四则运算）在线求值回填 */
function hydrateUncachedWorkbookFormulas(workbook: XLSXTypes.WorkBook): void {
  const visiting = new Set<string>();

  const resolveCellNum = (sheetName: string, rawAddr: string): number | null => {
    const ws = workbook.Sheets[sheetName];
    if (!ws) return null;
    const addr = rawAddr.replace(/\$/g, "").toUpperCase();
    const cell = ws[addr] as XLSXTypes.CellObject | undefined;
    if (!cell) return 0;
    if (cell.t !== "z") {
      if (typeof cell.v === "number" && Number.isFinite(cell.v)) return cell.v;
      if (typeof cell.v === "string" && cell.v.trim() !== "" && !Number.isNaN(Number(cell.v))) {
        return Number(cell.v);
      }
    }
    if (!cell.f) return cell.t === "z" ? 0 : null;

    const visitKey = `${sheetName}!${addr}`;
    if (visiting.has(visitKey)) return null;
    visiting.add(visitKey);
    try {
      const f = cell.f.trim().replace(/^=/, "");
      const fnMatch = f.match(/^(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\(([^()]+)\)$/i);
      let computed: number | null = null;
      if (fnMatch) {
        const fnName = fnMatch[1].toUpperCase();
        const nums = fnMatch[2]
          .split(",")
          .flatMap((part) => expandRangeValues(workbook, sheetName, part, resolveCellNum));
        if (fnName === "COUNT") computed = nums.length;
        else if (nums.length > 0) {
          if (fnName === "SUM") computed = nums.reduce((a, b) => a + b, 0);
          else if (fnName === "AVERAGE" || fnName === "AVG") {
            computed = nums.reduce((a, b) => a + b, 0) / nums.length;
          } else if (fnName === "MIN") computed = Math.min(...nums);
          else if (fnName === "MAX") computed = Math.max(...nums);
        }
      } else {
        const replaced = f.replace(
          /(?:'[^']+'!|[A-Za-z0-9_\u4e00-\u9fa5]+!)?\$?[A-Za-z]{1,3}\$?\d+/g,
          (refToken) => {
            let sh = sheetName;
            let cellPart = refToken;
            const bIdx = refToken.lastIndexOf("!");
            if (bIdx > 0) {
              sh = stripSheetQuotes(refToken.slice(0, bIdx));
              cellPart = refToken.slice(bIdx + 1);
            }
            const v = resolveCellNum(sh, cellPart);
            return v === null ? "NaN" : String(v);
          }
        );
        computed = evalSimpleArithmetic(replaced);
      }

      if (computed !== null && Number.isFinite(computed)) {
        const rounded = Math.round(computed * 1e6) / 1e6;
        cell.v = rounded;
        cell.t = "n";
        delete cell.w;
        return rounded;
      }
      return null;
    } finally {
      visiting.delete(visitKey);
    }
  };

  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    if (!ws) continue;
    for (const key of Object.keys(ws)) {
      if (key.startsWith("!")) continue;
      const cell = ws[key] as XLSXTypes.CellObject | undefined;
      if (cell?.f && (cell.t === "z" || cell.v === undefined || cell.v === "")) {
        resolveCellNum(name, key);
      }
    }
  }
}

function createWorkbookRangeResolver(workbook: XLSXTypes.WorkBook): CellRangeResolver {
  const XLSX = getXlsx();
  return (formulaRef: string): string[] => {
    const trimmed = formulaRef.trim().replace(/^=/, "");
    const bangIdx = trimmed.lastIndexOf("!");
    const sheetName =
      bangIdx > 0 ? stripSheetQuotes(trimmed.slice(0, bangIdx)) : workbook.SheetNames[0] || "";
    const ws = workbook.Sheets[sheetName];
    if (!ws) return [];

    const addrPart = (bangIdx > 0 ? trimmed.slice(bangIdx + 1) : trimmed).replace(/\$/g, "");
    if (!addrPart.includes(":")) {
      const c = ws[addrPart] as XLSXTypes.CellObject | undefined;
      return c && c.v != null ? [String(c.w ?? c.v)] : [];
    }
    const decoded = XLSX.utils.decode_range(addrPart);
    const vals: string[] = [];
    for (let r = decoded.s.r; r <= decoded.e.r; r += 1) {
      for (let c = decoded.s.c; c <= decoded.e.c; c += 1) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSXTypes.CellObject | undefined;
        vals.push(cell && cell.v != null ? String(cell.w ?? cell.v) : "");
      }
    }
    return vals;
  };
}

function readOdsSpreadsheetFallback(
  buf: Buffer,
  { maxRows, maxCols }: { maxRows: number; maxCols: number }
): {
  sheets: SpreadsheetSheetPreview[];
  sheetTexts: Array<{ sheetName: string; text: string }>;
} | null {
  try {
    const entries = readZipEntriesMap(buf, (name) => name === "content.xml");
    const contentBuf = entries.get("content.xml");
    if (!contentBuf) return null;

    interface OdsNode {
      type?: string;
      name?: string;
      data?: string;
      attribs?: Record<string, string>;
      children?: OdsNode[];
    }
    const local = (n = "") => {
      const idx = n.indexOf(":");
      return idx >= 0 ? n.slice(idx + 1) : n;
    };
    const collectBy = (node: OdsNode | undefined, target: string, out: OdsNode[] = []): OdsNode[] => {
      if (!node?.children) return out;
      for (const ch of node.children) {
        if (ch.type === "tag") {
          if (local(ch.name) === target) out.push(ch);
          collectBy(ch, target, out);
        }
      }
      return out;
    };
    const collectText = (node: OdsNode | undefined): string => {
      if (!node) return "";
      if (node.type === "text") return node.data || "";
      return (node.children || []).map(collectText).join("");
    };

    const doc = parseDocument(contentBuf.toString("utf8"), { xmlMode: true }) as unknown as OdsNode;
    const tables = collectBy(doc, "table");
    if (tables.length === 0) return null;

    const sheets: SpreadsheetSheetPreview[] = [];
    const sheetTexts: Array<{ sheetName: string; text: string }> = [];

    tables.forEach((tbl, tIdx) => {
      const sheetName = tbl.attribs?.["table:name"] || `Sheet${tIdx + 1}`;
      const rows: string[][] = [];
      for (const tr of tbl.children || []) {
        if (tr.type !== "tag" || local(tr.name) !== "table-row") continue;
        const rowCells: string[] = [];
        for (const tc of tr.children || []) {
          if (tc.type !== "tag") continue;
          const lname = local(tc.name);
          if (lname !== "table-cell" && lname !== "covered-table-cell") continue;
          const pTexts = collectBy(tc, "p")
            .map((p) => collectText(p).replace(/\s+/g, " ").trim())
            .filter(Boolean);
          const cellVal =
            pTexts.join("\n") ||
            tc.attribs?.["office:string-value"] ||
            tc.attribs?.["office:value"] ||
            tc.attribs?.["office:date-value"] ||
            "";
          const repeatCols = Math.min(20, Math.max(1, Number(tc.attribs?.["table:number-columns-repeated"] || 1) || 1));
          for (let r = 0; r < repeatCols; r += 1) {
            rowCells.push(cellVal);
          }
        }
        while (rowCells.length > 0 && !rowCells[rowCells.length - 1]) rowCells.pop();
        if (rowCells.length > 0) rows.push(rowCells);
        if (rows.length >= 1000) break;
      }

      const totalRows = rows.length;
      const totalCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
      const cappedCols = Math.min(totalCols, maxCols);
      const previewRows = rows.slice(0, maxRows).map((r) => {
        const out: string[] = [];
        for (let c = 0; c < cappedCols; c += 1) out.push(r[c] ?? "");
        return out;
      });
      sheets.push({ name: sheetName, totalRows, totalCols, rows: previewRows });

      const textLines = rows
        .map((r) => r.map((c) => c.trim()).filter(Boolean).join(" | "))
        .filter(Boolean);
      if (textLines.length > 0) {
        sheetTexts.push({ sheetName, text: textLines.join("\n") });
      }
    });

    return sheets.length > 0 ? { sheets, sheetTexts } : null;
  } catch {
    return null;
  }
}

/** 解析 `.xlsx` / `.xls` / `.ods` / `.csv` / `.tsv` 工作簿为多 Sheet 预览矩阵（含合并单元格、内嵌统计图表与未缓存公式求值） */
export function parseSpreadsheetFile(
  filePath: string,
  { maxRows = 160, maxCols = 36 }: { maxRows?: number; maxCols?: number } = {}
): {
  sheets: SpreadsheetSheetPreview[];
  sheetTexts: Array<{ sheetName: string; text: string }>;
} {
  const XLSX = getXlsx();
  const buf = fs.readFileSync(filePath);
  const lower = filePath.toLowerCase();
  const isCsv = lower.endsWith(".csv");
  const isTsv = lower.endsWith(".tsv");
  const isXlsx = lower.endsWith(".xlsx");
  const isOds = lower.endsWith(".ods");

  let workbook: XLSXTypes.WorkBook;
  try {
    workbook = isCsv
      ? XLSX.read(decodeTextBufferSmart(buf).replace(/^\uFEFF/, ""), { type: "string" })
      : isTsv
        ? XLSX.read(decodeTextBufferSmart(buf).replace(/^\uFEFF/, ""), { type: "string", FS: "\t" })
        : XLSX.read(buf, { type: "buffer", cellDates: true, cellFormula: true, sheetStubs: true });
  } catch (err) {
    if (isOds) {
      const fallback = readOdsSpreadsheetFallback(buf, { maxRows, maxCols });
      if (fallback) return fallback;
    }
    throw err;
  }

  if (isOds && workbook.SheetNames.length === 0) {
    const fallback = readOdsSpreadsheetFallback(buf, { maxRows, maxCols });
    if (fallback) return fallback;
  }

  if (!isCsv && !isTsv) {
    hydrateUncachedWorkbookFormulas(workbook);
  }

  const chartsBySheet = isXlsx
    ? extractXlsxChartsBySheetName(buf, createWorkbookRangeResolver(workbook))
    : new Map();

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

    const rawMerges = ws["!merges"] || [];
    const merges: SpreadsheetCellMerge[] = [];
    for (const m of rawMerges) {
      if (m.s.r >= maxRows || m.s.c >= cappedCols) continue;
      const endR = Math.min(m.e.r, maxRows - 1);
      const endC = Math.min(m.e.c, cappedCols - 1);
      const rowspan = endR - m.s.r + 1;
      const colspan = endC - m.s.c + 1;
      if (rowspan > 1 || colspan > 1) {
        merges.push({ r: m.s.r, c: m.s.c, rowspan, colspan });
      }
    }

    const sheetCharts = chartsBySheet.get(name);

    sheets.push({
      name,
      totalRows,
      totalCols,
      rows: previewRows,
      ...(merges.length > 0 ? { merges } : {}),
      ...(sheetCharts && sheetCharts.length > 0 ? { charts: sheetCharts } : {})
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

    if (sheetCharts && sheetCharts.length > 0) {
      for (const ch of sheetCharts) {
        textLines.push(`[统计图表] ${ch.title}`);
      }
    }

    if (textLines.length > 0) {
      sheetTexts.push({
        sheetName: name,
        text: textLines.join("\n")
      });
    }
  }

  return { sheets, sheetTexts };
}
