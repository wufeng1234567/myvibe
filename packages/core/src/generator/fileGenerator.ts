/**
 * 多格式标准文档与样板文件生成器（纯 Node 零外部 GUI 依赖）：
 * 支持一键创建真实可用的 `.pdf`（内置系统黑体中文排版）、`.docx`（标准 OOXML 标题/段落/表格）、
 * `.doc`、`.xlsx`、`.xls`、`.csv`、`.md`、`.txt`、`.html`、`.xml`、`.json`、`.zip`、`.rar`。
 * 同时供 `@myvibe/mcp` 工具与独立 CLI 脚本复用。
 */
import fs from "node:fs";
import path from "node:path";
import { validateRelativeFilePath } from "../bricks/repoCommon.js";
import { buildRar5StoreBuffer, buildZipBuffer } from "../extractors/archiveParser.js";
import { getPdfKit, getXlsx } from "../extractors/heavyDeps.js";
import type {
  ArchiveFileEntryInput,
  DocumentSectionInput,
  GenerateFilePayload,
  GenerateFileResult,
  SpreadsheetSheetInput,
  SupportedGenerateFormat
} from "../schemas/index.js";
import { isDisallowedSystemOrRootDir, writeFileAtomicSync } from "../utils/fsAtomic.js";

const FORMAT_ALIASES: Record<string, SupportedGenerateFormat> = {
  pdf: "pdf",
  docx: "docx",
  word: "docx",
  doc: "doc",
  xlsx: "xlsx",
  excel: "xlsx",
  xls: "xls",
  csv: "csv",
  md: "md",
  markdown: "md",
  txt: "txt",
  text: "txt",
  html: "html",
  htm: "html",
  xml: "xml",
  json: "json",
  zip: "zip",
  rar: "rar"
};

const CJK_FONT_CANDIDATES = [
  "C:\\Windows\\Fonts\\simhei.ttf",
  "C:\\Windows\\Fonts\\Deng.ttf",
  "C:\\Windows\\Fonts\\simkai.ttf",
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf"
];

function findSystemCjkFont(): string | null {
  for (const candidate of CJK_FONT_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function escapeXml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function resolveGenerateFormat(outputPath: string, explicitFormat?: string): SupportedGenerateFormat {
  if (explicitFormat) {
    const clean = explicitFormat.trim().replace(/^\./, "").toLowerCase();
    const mapped = FORMAT_ALIASES[clean];
    if (!mapped) {
      throw new Error(`Unsupported file format "${explicitFormat}".`);
    }
    return mapped;
  }
  const ext = path.extname(outputPath).replace(/^\./, "").toLowerCase();
  const mapped = FORMAT_ALIASES[ext];
  if (!mapped) {
    throw new Error(
      `Cannot infer format from path "${outputPath}". Supported extensions: pdf, docx, doc, xlsx, xls, csv, md, txt, html, xml, json, zip, rar.`
    );
  }
  return mapped;
}

/** 将用户传入的 Markdown 正文解析为结构化章节（自动识别标题、无序列表、代码块与 Markdown 表格） */
export function parseMarkdownIntoSections(markdown: string): DocumentSectionInput[] {
  const clean = String(markdown || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const lines = clean.split("\n");
  const sections: DocumentSectionInput[] = [];
  let current: DocumentSectionInput = {};
  let paraLines: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let tableLines: string[] = [];

  const flushPara = () => {
    const body = paraLines.join("\n").trim();
    if (body) {
      current.body = current.body ? `${current.body}\n\n${body}` : body;
    }
    paraLines = [];
  };

  const flushTable = () => {
    if (tableLines.length >= 2) {
      const parseRow = (line: string) =>
        line
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(tableLines[0]);
      const dataRows = tableLines
        .slice(1)
        .filter((l) => !/^\|?\s*[-:]+\s*(\|\s*[-:]+\s*)+\|?$/.test(l.trim()))
        .map(parseRow);
      if (headers.length > 0) {
        current.table = { headers, rows: dataRows };
      }
    }
    tableLines = [];
  };

  const pushCurrent = () => {
    flushPara();
    flushTable();
    if (
      current.heading ||
      current.body ||
      (current.bullets && current.bullets.length > 0) ||
      current.code ||
      current.table
    ) {
      sections.push(current);
    }
    current = {};
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        current.code = codeLines.join("\n");
        codeLines = [];
        inCode = false;
      } else {
        flushPara();
        flushTable();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      pushCurrent();
      current.heading = headingMatch[2].trim();
      continue;
    }

    if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
      flushPara();
      tableLines.push(line);
      continue;
    } else if (tableLines.length > 0) {
      flushTable();
    }

    const bulletMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (bulletMatch) {
      flushPara();
      current.bullets = current.bullets || [];
      current.bullets.push(bulletMatch[1].trim());
      continue;
    }

    if (!line.trim()) {
      flushPara();
      continue;
    }

    paraLines.push(line);
  }

  if (inCode && codeLines.length > 0) {
    current.code = codeLines.join("\n");
  }
  pushCurrent();
  return sections;
}

function normalizeSections(payload: GenerateFilePayload, defaultTitle: string): DocumentSectionInput[] {
  if (Array.isArray(payload.sections) && payload.sections.length > 0) {
    return payload.sections;
  }
  const fromMd = parseMarkdownIntoSections(payload.content || "");
  if (fromMd.length > 0) return fromMd;
  return [
    {
      heading: defaultTitle,
      body: payload.content?.trim() || `${defaultTitle} 自动生成文档内容。`
    }
  ];
}

function buildMarkdownString(title: string, subtitle: string | undefined, sections: DocumentSectionInput[]): string {
  const parts: string[] = [`# ${title}`];
  if (subtitle) parts.push(`> ${subtitle}`);

  for (const sec of sections) {
    if (sec.heading && sec.heading !== title) {
      parts.push(`## ${sec.heading}`);
    }
    if (sec.body) {
      parts.push(sec.body);
    }
    if (sec.bullets && sec.bullets.length > 0) {
      parts.push(sec.bullets.map((b) => `- ${b}`).join("\n"));
    }
    if (sec.table && sec.table.headers.length > 0) {
      const hdr = `| ${sec.table.headers.join(" | ")} |`;
      const sep = `| ${sec.table.headers.map(() => "---").join(" | ")} |`;
      const rows = sec.table.rows.map((r) => `| ${r.map((c) => String(c ?? "")).join(" | ")} |`).join("\n");
      parts.push([hdr, sep, rows].filter(Boolean).join("\n"));
    }
    if (sec.code) {
      parts.push(`\`\`\`\n${sec.code}\n\`\`\``);
    }
  }
  return `${parts.join("\n\n").trim()}\n`;
}

function buildPlainTextString(title: string, subtitle: string | undefined, sections: DocumentSectionInput[]): string {
  const parts: string[] = [title];
  if (subtitle) parts.push(subtitle);
  parts.push("=".repeat(Math.min(48, Math.max(12, title.length * 2))));

  for (const sec of sections) {
    if (sec.heading && sec.heading !== title) {
      parts.push(`\n【${sec.heading}】`);
    }
    if (sec.body) parts.push(sec.body);
    if (sec.bullets && sec.bullets.length > 0) {
      parts.push(sec.bullets.map((b) => `  • ${b}`).join("\n"));
    }
    if (sec.table && sec.table.headers.length > 0) {
      parts.push(sec.table.headers.join("\t"));
      for (const row of sec.table.rows) {
        parts.push(row.map((c) => String(c ?? "")).join("\t"));
      }
    }
    if (sec.code) parts.push(sec.code);
  }
  return `${parts.join("\n\n").trim()}\n`;
}

function buildHtmlDocument(title: string, subtitle: string | undefined, sections: DocumentSectionInput[]): string {
  const secHtml = sections
    .map((sec) => {
      const blocks: string[] = [];
      if (sec.heading && sec.heading !== title) {
        blocks.push(`<h2>${escapeXml(sec.heading)}</h2>`);
      }
      if (sec.body) {
        for (const p of sec.body.split(/\n{2,}/)) {
          blocks.push(`<p>${escapeXml(p).replace(/\n/g, "<br/>")}</p>`);
        }
      }
      if (sec.bullets && sec.bullets.length > 0) {
        blocks.push(`<ul>${sec.bullets.map((b) => `<li>${escapeXml(b)}</li>`).join("")}</ul>`);
      }
      if (sec.table && sec.table.headers.length > 0) {
        const ths = sec.table.headers.map((h) => `<th>${escapeXml(h)}</th>`).join("");
        const trs = sec.table.rows
          .map((r) => `<tr>${r.map((c) => `<td>${escapeXml(String(c ?? ""))}</td>`).join("")}</tr>`)
          .join("");
        blocks.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
      }
      if (sec.code) {
        blocks.push(`<pre><code>${escapeXml(sec.code)}</code></pre>`);
      }
      return `<section>${blocks.join("\n")}</section>`;
    })
    .join("\n");

  return [
    "<!DOCTYPE html>",
    '<html lang="zh-CN">',
    "<head>",
    '  <meta charset="UTF-8" />',
    `  <title>${escapeXml(title)}</title>`,
    "  <style>",
    "    body { font-family: 'PingFang SC', 'Microsoft YaHei UI', sans-serif; color: #121721; max-width: 820px; margin: 32px auto; padding: 0 20px; line-height: 1.7; }",
    "    h1 { font-size: 22px; border-bottom: 1px solid #e6e8ec; padding-bottom: 10px; }",
    "    h2 { font-size: 17px; margin-top: 24px; }",
    "    .sub { color: #585e6a; font-size: 13px; margin-top: -4px; margin-bottom: 18px; }",
    "    table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 13px; }",
    "    th, td { border: 1px solid #d3d6de; padding: 8px 10px; text-align: left; }",
    "    th { background: #f7f7f8; font-weight: 600; }",
    "    pre { background: #f7f7f8; border: 1px solid #e6e8ec; padding: 12px; border-radius: 6px; overflow-x: auto; }",
    "  </style>",
    "</head>",
    "<body>",
    `  <h1>${escapeXml(title)}</h1>`,
    subtitle ? `  <div class="sub">${escapeXml(subtitle)}</div>` : "",
    secHtml,
    "</body>",
    "</html>"
  ]
    .filter(Boolean)
    .join("\n");
}

function buildXmlDocument(title: string, subtitle: string | undefined, sections: DocumentSectionInput[]): string {
  const secNodes = sections
    .map((sec, idx) => {
      const inner: string[] = [];
      if (sec.heading) inner.push(`    <heading>${escapeXml(sec.heading)}</heading>`);
      if (sec.body) inner.push(`    <body>${escapeXml(sec.body)}</body>`);
      if (sec.bullets && sec.bullets.length > 0) {
        inner.push(
          `    <items>\n${sec.bullets.map((b) => `      <item>${escapeXml(b)}</item>`).join("\n")}\n    </items>`
        );
      }
      if (sec.table && sec.table.headers.length > 0) {
        const rowsXml = sec.table.rows
          .map(
            (r) =>
              `      <row>${r
                .map((cell, cIdx) => {
                  const col = sec.table?.headers[cIdx] || `col_${cIdx + 1}`;
                  return `<cell column="${escapeXml(col)}">${escapeXml(String(cell ?? ""))}</cell>`;
                })
                .join("")}</row>`
          )
          .join("\n");
        inner.push(`    <table>\n${rowsXml}\n    </table>`);
      }
      return `  <section index="${idx + 1}">\n${inner.join("\n")}\n  </section>`;
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<document>",
    `  <title>${escapeXml(title)}</title>`,
    subtitle ? `  <subtitle>${escapeXml(subtitle)}</subtitle>` : "",
    secNodes,
    "</document>"
  ]
    .filter(Boolean)
    .join("\n");
}

/** 构造真实 OOXML `.docx`（支持标题层级、正文段落、项目符号与边框表格） */
export function buildDocxDocumentBuffer(
  title: string,
  subtitle: string | undefined,
  sections: DocumentSectionInput[]
): Buffer {
  const wParagraph = (text: string, opts: { bold?: boolean; sizeHalfPt?: number; color?: string } = {}) => {
    const rPrParts: string[] = [];
    if (opts.bold) rPrParts.push("<w:b/>");
    if (opts.sizeHalfPt) rPrParts.push(`<w:sz w:val="${opts.sizeHalfPt}"/><w:szCs w:val="${opts.sizeHalfPt}"/>`);
    if (opts.color) rPrParts.push(`<w:color w:val="${opts.color}"/>`);
    const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
    return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  };

  const wHeading = (text: string, level: 1 | 2) => {
    const styleId = level === 1 ? "Heading1" : "Heading2";
    const sz = level === 1 ? 36 : 28;
    return `<w:p><w:pPr><w:pStyle w:val="${styleId}"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  };

  const wTable = (headers: string[], rows: Array<Array<string | number>>) => {
    const cellXml = (val: string, isHeader = false) =>
      `<w:tc><w:tcPr><w:tcBorders>` +
      `<w:top w:val="single" w:sz="4" w:color="D3D6DE"/>` +
      `<w:left w:val="single" w:sz="4" w:color="D3D6DE"/>` +
      `<w:bottom w:val="single" w:sz="4" w:color="D3D6DE"/>` +
      `<w:right w:val="single" w:sz="4" w:color="D3D6DE"/>` +
      `</w:tcBorders>${isHeader ? '<w:shd w:val="clear" w:fill="F3F4F6"/>' : ""}</w:tcPr>` +
      `${wParagraph(val, { bold: isHeader, sizeHalfPt: 21 })}</w:tc>`;

    const hdrRow = `<w:tr>${headers.map((h) => cellXml(h, true)).join("")}</w:tr>`;
    const dataRows = rows
      .map((r) => `<w:tr>${headers.map((_, i) => cellXml(String(r[i] ?? ""), false)).join("")}</w:tr>`)
      .join("");
    return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>${hdrRow}${dataRows}</w:tbl>`;
  };

  const bodyNodes: string[] = [wHeading(title, 1)];
  if (subtitle) {
    bodyNodes.push(wParagraph(subtitle, { sizeHalfPt: 22, color: "585E6A" }));
  }

  for (const sec of sections) {
    if (sec.heading && sec.heading !== title) {
      bodyNodes.push(wHeading(sec.heading, 2));
    }
    if (sec.body) {
      for (const line of sec.body.split(/\n+/)) {
        if (line.trim()) bodyNodes.push(wParagraph(line.trim(), { sizeHalfPt: 22 }));
      }
    }
    if (sec.bullets && sec.bullets.length > 0) {
      for (const b of sec.bullets) {
        bodyNodes.push(wParagraph(`• ${b}`, { sizeHalfPt: 22 }));
      }
    }
    if (sec.table && sec.table.headers.length > 0) {
      bodyNodes.push(wTable(sec.table.headers, sec.table.rows));
    }
    if (sec.code) {
      for (const line of sec.code.split("\n")) {
        bodyNodes.push(wParagraph(line, { sizeHalfPt: 19, color: "242E40" }));
      }
    }
  }

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    "</Types>";

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    "</Relationships>";

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>' +
    "</w:styles>";

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyNodes.join("")}<w:sectPr/></w:body></w:document>`;

  return buildZipBuffer([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(relsXml, "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(docRelsXml, "utf8") },
    { name: "word/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    { name: "word/document.xml", data: Buffer.from(documentXml, "utf8") }
  ]);
}

/** 构造真实 PDF 字节流（优先挂载本机中文字体保证中文标题、段落、表格无乱码且可被全文检索） */
async function buildPdfDocumentBuffer(
  title: string,
  subtitle: string | undefined,
  sections: DocumentSectionInput[]
): Promise<Buffer> {
  const PDFDocument = getPdfKit();
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: title } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const cjkFontPath = findSystemCjkFont();
    const fontName = cjkFontPath ? "CJK" : "Helvetica";
    if (cjkFontPath) {
      doc.registerFont("CJK", cjkFontPath);
    }
    doc.font(fontName);

    doc.fontSize(20).fillColor("#121721").text(title, { align: "left" });
    if (subtitle) {
      doc.moveDown(0.3);
      doc.fontSize(11).fillColor("#585e6a").text(subtitle);
    }
    doc.moveDown(0.8);

    for (const sec of sections) {
      if (sec.heading && sec.heading !== title) {
        doc.moveDown(0.5);
        doc.fontSize(14).fillColor("#161d29").text(sec.heading);
        doc.moveDown(0.3);
      }
      if (sec.body) {
        doc.fontSize(11).fillColor("#121721").text(sec.body, { lineGap: 4 });
        doc.moveDown(0.4);
      }
      if (sec.bullets && sec.bullets.length > 0) {
        for (const b of sec.bullets) {
          doc.fontSize(11).fillColor("#121721").text(`- ${b}`, { indent: 10, lineGap: 3 });
        }
        doc.moveDown(0.4);
      }
      if (sec.table && sec.table.headers.length > 0) {
        doc.fontSize(10.5).fillColor("#161d29").text(sec.table.headers.join("  |  "));
        doc.fontSize(9.5).fillColor("#8c929f").text("-".repeat(48));
        for (const row of sec.table.rows) {
          doc
            .fontSize(10.5)
            .fillColor("#121721")
            .text(row.map((c) => String(c ?? "")).join("  |  "));
        }
        doc.moveDown(0.5);
      }
      if (sec.code) {
        doc.fontSize(9.5).fillColor("#242e40").text(sec.code, { indent: 12, lineGap: 2 });
        doc.moveDown(0.5);
      }
    }

    doc.end();
  });
}

function resolveSpreadsheetSheets(
  payload: GenerateFilePayload,
  defaultTitle: string,
  sections: DocumentSectionInput[]
): SpreadsheetSheetInput[] {
  if (Array.isArray(payload.sheets) && payload.sheets.length > 0) {
    return payload.sheets;
  }

  // 若正文或章节包含表格，自动映射为工作表
  const tableSheets: SpreadsheetSheetInput[] = [];
  sections.forEach((sec, idx) => {
    if (sec.table && sec.table.headers.length > 0) {
      tableSheets.push({
        name: (sec.heading || `Sheet${idx + 1}`).slice(0, 31),
        headers: sec.table.headers,
        rows: sec.table.rows
      });
    }
  });
  if (tableSheets.length > 0) return tableSheets;

  // 兜底：将章节内容转为结构化表格行
  const fallbackRows: Array<Array<string | number>> = [];
  for (const sec of sections) {
    const label = sec.heading || defaultTitle;
    if (sec.body) fallbackRows.push([label, sec.body]);
    if (sec.bullets) {
      for (const b of sec.bullets) fallbackRows.push([label, b]);
    }
  }
  return [
    {
      name: defaultTitle.slice(0, 31) || "Sheet1",
      headers: ["章节", "内容"],
      rows: fallbackRows.length > 0 ? fallbackRows : [[defaultTitle, payload.content || "示例数据"]]
    }
  ];
}

function buildSpreadsheetBuffer(
  format: "xlsx" | "xls" | "csv",
  sheets: SpreadsheetSheetInput[]
): Buffer {
  if (format === "csv") {
    const first = sheets[0] || { name: "Sheet1", rows: [] };
    const allRows = first.headers ? [first.headers, ...first.rows] : first.rows;
    const escapeCsv = (val: string | number) => {
      const s = String(val ?? "");
      if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const csvBody = allRows.map((r) => r.map(escapeCsv).join(",")).join("\r\n");
    // 写入 UTF-8 BOM，确保 Windows Excel 直接双击打开不乱码
    return Buffer.from(`\uFEFF${csvBody}\r\n`, "utf8");
  }

  const XLSX = getXlsx();
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const aoa = sheet.headers ? [sheet.headers, ...sheet.rows] : sheet.rows;
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const safeName = (sheet.name || "Sheet1").replace(/[\\/?*[\]:]/g, "_").slice(0, 31) || "Sheet1";
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  }
  const out = XLSX.write(wb, {
    type: "buffer",
    bookType: format === "xls" ? "biff8" : "xlsx"
  }) as Buffer;
  return Buffer.from(out);
}

function collectArchiveEntries(
  entries: ArchiveFileEntryInput[] | undefined,
  defaultTitle: string,
  markdownFallback: string
): Array<{ name: string; data: Buffer }> {
  if (!entries || entries.length === 0) {
    const safeStem =
      String(defaultTitle || "document")
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
        .replace(/[ .]+$/, "")
        .trim() || "document";
    return [{ name: validateRelativeFilePath(`${safeStem}.md`), data: Buffer.from(markdownFallback, "utf8") }];
  }
  return entries.map((entry) => {
    const strippedLeading = String(entry?.path || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const cleanPath = validateRelativeFilePath(strippedLeading);
    if (entry.sourcePath) {
      const abs = path.resolve(entry.sourcePath);
      return { name: cleanPath, data: fs.readFileSync(abs) };
    }
    return { name: cleanPath, data: Buffer.from(entry.content || "", "utf8") };
  });
}

const SENSITIVE_OUTPUT_SEGMENTS = new Set([".git", ".ssh", ".gnupg"]);

/**
 * 生成指定格式的文件并写入 `outputPath`（自动创建父目录，拦截系统核心目录与 `.git`/`.ssh` 敏感路径）。
 */
export async function generateFormattedFile(payload: GenerateFilePayload): Promise<GenerateFileResult> {
  if (!payload.outputPath || typeof payload.outputPath !== "string") {
    throw new Error("outputPath is required.");
  }

  const absOut = path.resolve(payload.outputPath);
  const outDir = path.dirname(absOut);
  if (isDisallowedSystemOrRootDir(outDir)) {
    throw new Error(`Disallowed output directory (system or root directory): "${outDir}"`);
  }
  const lowerSegments = absOut.split(/[\\/]+/).map((s) => s.toLowerCase());
  if (lowerSegments.some((seg) => SENSITIVE_OUTPUT_SEGMENTS.has(seg))) {
    throw new Error(`Disallowed sensitive output path: "${absOut}"`);
  }

  const format = resolveGenerateFormat(absOut, payload.format);
  if (payload.overwrite === false && fs.existsSync(absOut)) {
    throw new Error(`Target file already exists: "${absOut}"`);
  }

  const stem = path.basename(absOut, path.extname(absOut)) || "document";
  const title = payload.title?.trim() || stem;
  const sections = normalizeSections(payload, title);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });

  let outBuf: Buffer;
  switch (format) {
    case "md":
      outBuf = Buffer.from(buildMarkdownString(title, payload.subtitle, sections), "utf8");
      break;
    case "txt":
      outBuf = Buffer.from(buildPlainTextString(title, payload.subtitle, sections), "utf8");
      break;
    case "html":
      outBuf = Buffer.from(buildHtmlDocument(title, payload.subtitle, sections), "utf8");
      break;
    case "doc": {
      // Word 兼容 HTML 文档（带 Word 命名空间头，WPS 与 MS Word 双击保真打开）
      const htmlDoc = buildHtmlDocument(title, payload.subtitle, sections).replace(
        "<html lang=\"zh-CN\">",
        "<html xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:w=\"urn:schemas-microsoft-com:office:word\" lang=\"zh-CN\">"
      );
      outBuf = Buffer.from(htmlDoc, "utf8");
      break;
    }
    case "xml":
      outBuf = Buffer.from(buildXmlDocument(title, payload.subtitle, sections), "utf8");
      break;
    case "json":
      outBuf = Buffer.from(
        `${JSON.stringify({ title, subtitle: payload.subtitle, sections }, null, 2)}\n`,
        "utf8"
      );
      break;
    case "docx":
      outBuf = buildDocxDocumentBuffer(title, payload.subtitle, sections);
      break;
    case "pdf":
      outBuf = await buildPdfDocumentBuffer(title, payload.subtitle, sections);
      break;
    case "xlsx":
    case "xls":
    case "csv": {
      const sheets = resolveSpreadsheetSheets(payload, title, sections);
      outBuf = buildSpreadsheetBuffer(format, sheets);
      break;
    }
    case "zip": {
      const mdFallback = buildMarkdownString(title, payload.subtitle, sections);
      outBuf = buildZipBuffer(collectArchiveEntries(payload.entries, title, mdFallback));
      break;
    }
    case "rar": {
      const mdFallback = buildMarkdownString(title, payload.subtitle, sections);
      outBuf = buildRar5StoreBuffer(collectArchiveEntries(payload.entries, title, mdFallback));
      break;
    }
  }

  writeFileAtomicSync(absOut, outBuf);
  return {
    outputPath: absOut,
    format,
    sizeBytes: outBuf.length,
    title
  };
}
