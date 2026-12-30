/**
 * 刷题题库 Word (`.docx`) / PDF (`.pdf`) 多版本导出器（纯 Node，零额外依赖）：
 * - 支持三种版本：blank（纯试卷不含答案）/ answer-only（文末附答案）/ with-answers（每题带答案与解析+文末速查表）
 * - 严格保留传入的 questionIds 顺序与 optionKeys 选项乱序，并把正确选项字母自动重映射为导出后的展示字母
 * - 内嵌本地题目图片（DOCX 支持 png/jpg/gif/webp 并按真实宽高比缩放；PDF 支持 png/jpg，其余格式给出告警跳过）
 */
import fs from "node:fs";
import { buildZipBuffer } from "../extractors/archiveParser.js";
import { getPdfKit } from "../extractors/heavyDeps.js";
import type {
  QuizExportDocumentOptions,
  QuizExportFormat,
  QuizExportVariant,
  QuizQuestion
} from "../schemas/index.js";
import { getQuizAssetPath, getQuizBankDetail } from "./quizStore.js";
import { resolveQuestionTypeLabel } from "./quizTaxonomy.js";

const CJK_FONT_CANDIDATES = [
  "C:\\Windows\\Fonts\\simhei.ttf",
  "C:\\Windows\\Fonts\\Deng.ttf",
  "C:\\Windows\\Fonts\\simkai.ttf",
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf"
];

export interface QuizPaperImage {
  data: Buffer;
  ext: string;
  mimeType: string;
  widthPx: number;
  heightPx: number;
}

export interface QuizPaperOption {
  letter: string;
  text: string;
  image?: QuizPaperImage;
  explain?: string;
}

export interface QuizPaperItem {
  number: number;
  id: string;
  type: QuizQuestion["type"];
  typeLabel: string;
  stem: string;
  options: QuizPaperOption[];
  fillBlanks: number;
  answerLabel: string;
  pendingAnswer: boolean;
  explanation: string;
  images: QuizPaperImage[];
  source: string;
  groupId?: string;
  groupTitle?: string;
  groupContext?: string;
}

export interface QuizPaper {
  bankName: string;
  description: string;
  variant: QuizExportVariant;
  variantLabel: string;
  orderLabel: string;
  exportedDate: string;
  items: QuizPaperItem[];
  imageCount: number;
  warnings: string[];
}

export interface QuizExportDocumentOutput {
  filename: string;
  buffer: Buffer;
  format: QuizExportFormat;
  variant: QuizExportVariant;
  questionCount: number;
  imageCount: number;
  warnings: string[];
}

export function quizExportVariantLabel(variant: QuizExportVariant): string {
  if (variant === "with-answers") return "答案解析版";
  if (variant === "answer-only") return "文末答案版";
  return "试卷版";
}

function escapeXml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function displayLetterAt(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

function findSystemCjkFont(): string | null {
  for (const candidate of CJK_FONT_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function sniffImageSize(buf: Buffer, ext: string): { widthPx: number; heightPx: number } {
  try {
    if (ext === "png" && buf.length >= 24) {
      return { widthPx: buf.readUInt32BE(16) || 400, heightPx: buf.readUInt32BE(20) || 240 };
    }
    if (ext === "gif" && buf.length >= 10) {
      return { widthPx: buf.readUInt16LE(6) || 400, heightPx: buf.readUInt16LE(8) || 240 };
    }
    if ((ext === "jpg" || ext === "jpeg") && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) break;
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xc3) {
          return { widthPx: buf.readUInt16BE(i + 7) || 400, heightPx: buf.readUInt16BE(i + 5) || 240 };
        }
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {
    /* fallback below */
  }
  return { widthPx: 480, heightPx: 280 };
}

function fitDimensions(
  widthPx: number,
  heightPx: number,
  maxW: number,
  maxH: number
): { w: number; h: number } {
  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);
  const scale = Math.min(1, maxW / w, maxH / h);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

function loadPaperImage(
  root: string,
  relPath: string,
  warnings: string[],
  cache: Map<string, QuizPaperImage | null>
): QuizPaperImage | null {
  if (cache.has(relPath)) return cache.get(relPath) ?? null;
  const asset = getQuizAssetPath(root, relPath);
  if (!asset.exists) {
    warnings.push(`图片缺失，已跳过：${relPath}`);
    cache.set(relPath, null);
    return null;
  }
  try {
    const data = fs.readFileSync(asset.resolvedPath);
    if (data.length === 0 || data.length > 8 * 1024 * 1024) {
      warnings.push(`图片大小异常（超过 8 MB），已跳过：${relPath}`);
      cache.set(relPath, null);
      return null;
    }
    const { widthPx, heightPx } = sniffImageSize(data, asset.ext);
    const img: QuizPaperImage = { data, ext: asset.ext, mimeType: asset.mimeType, widthPx, heightPx };
    cache.set(relPath, img);
    return img;
  } catch {
    warnings.push(`图片读取失败，已跳过：${relPath}`);
    cache.set(relPath, null);
    return null;
  }
}

function formatOptionExplainLines(options: readonly QuizPaperOption[]): string[] {
  const lines: string[] = [];
  for (const opt of options) {
    const exp = opt.explain?.trim();
    if (!exp) continue;
    const parts = exp.split("\n").map((l) => l.trim()).filter(Boolean);
    parts.forEach((line, i) => lines.push(i === 0 ? `${opt.letter}: ${line}` : `  ${line}`));
  }
  return lines;
}

/** 拆分多行参考答案为逐行数组（过滤空行，至少保留一个元素） */
function splitAnswerLines(label: string): string[] {
  const lines = String(label ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : [""];
}

/** 按指定顺序与选项乱序准备导出试卷数据，并把答案字母重映射为导出后的展示字母 */
export function prepareQuizPaper(root: string, options: QuizExportDocumentOptions): QuizPaper {
  const detail = getQuizBankDetail(root, options.bankId);
  if (!detail) throw new Error(`未找到题库：${options.bankId}`);

  const byId = new Map(detail.questions.map((q) => [q.id, q]));
  const orderedQuestions: QuizQuestion[] = options.questionIds && options.questionIds.length > 0
    ? options.questionIds.map((id) => byId.get(id)).filter((q): q is QuizQuestion => Boolean(q))
    : [...detail.questions].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  if (orderedQuestions.length === 0) {
    throw new Error("当前导出范围内没有题目");
  }

  const warnings: string[] = [];
  const imgCache = new Map<string, QuizPaperImage | null>();
  let imageCount = 0;

  const items: QuizPaperItem[] = orderedQuestions.map((q, idx) => {
    const rawKeys = q.options.map((o) => o.key);
    const requestedKeys = options.optionKeys?.[q.id];
    const effectiveKeys = requestedKeys && requestedKeys.length > 0
      ? [
          ...requestedKeys.filter((k) => rawKeys.includes(k)),
          ...rawKeys.filter((k) => !requestedKeys.includes(k))
        ]
      : rawKeys;

    const optionByKey = new Map(q.options.map((o) => [o.key, o]));
    const letterByRawKey = new Map<string, string>();
    const paperOptions: QuizPaperOption[] = effectiveKeys.map((k, optIdx) => {
      const opt = optionByKey.get(k)!;
      const letter = displayLetterAt(optIdx);
      letterByRawKey.set(k.toUpperCase(), letter);
      const image = opt.image ? loadPaperImage(root, opt.image, warnings, imgCache) ?? undefined : undefined;
      if (image) imageCount += 1;
      const explain = opt.explain?.trim();
      return {
        letter,
        text: opt.text,
        ...(image ? { image } : {}),
        ...(explain ? { explain } : {})
      };
    });

    const paperImages: QuizPaperImage[] = [];
    for (const rel of q.images) {
      const img = loadPaperImage(root, rel, warnings, imgCache);
      if (img) {
        paperImages.push(img);
        imageCount += 1;
      }
    }

    const pendingAnswer = q.answer.length === 0;
    let answerLabel = "待补答案";
    if (!pendingAnswer) {
      if (q.type === "fill") {
        answerLabel = q.answer.map((a) => a.replace(/\|/g, " / ")).join("；");
      } else if (q.type === "short") {
        answerLabel = q.answer.join("\n");
      } else {
        answerLabel = q.answer
          .map((raw) => letterByRawKey.get(raw.toUpperCase()) ?? raw)
          .sort((a, b) => a.length - b.length || a.localeCompare(b))
          .join("");
      }
    }

    const fillBlanks = q.type === "fill" && q.fillBlanks && q.fillBlanks > 1 ? q.fillBlanks : q.type === "fill" ? 1 : 0;
    return {
      number: idx + 1,
      id: q.id,
      type: q.type,
      typeLabel: resolveQuestionTypeLabel(q),
      stem: q.stem,
      options: paperOptions,
      fillBlanks,
      answerLabel,
      pendingAnswer,
      explanation: q.explanation,
      images: paperImages,
      source: q.source,
      ...(q.groupId ? { groupId: q.groupId } : {}),
      ...(q.groupTitle ? { groupTitle: q.groupTitle } : {}),
      ...(q.groupContext ? { groupContext: q.groupContext } : {})
    };
  });

  return {
    bankName: detail.meta.name,
    description: detail.meta.description,
    variant: options.variant,
    variantLabel: quizExportVariantLabel(options.variant),
    orderLabel: options.orderLabel || (options.questionIds?.length ? "按当前题目顺序" : "按题库原序"),
    exportedDate: new Date().toISOString().slice(0, 10),
    items,
    imageCount,
    warnings
  };
}

/** 构造真实 OOXML `.docx`（支持中文字体、选项排版、图片嵌入与三种答案版本） */
export function buildQuizDocxBuffer(paper: QuizPaper): Buffer {
  const mediaFiles: Array<{ name: string; data: Buffer }> = [];
  const relEntries: string[] = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
  ];
  const extMime = new Map<string, string>();
  let imgSeq = 0;

  const addImageParagraph = (img: QuizPaperImage, maxW = 460, maxH = 290): string => {
    imgSeq += 1;
    const ext = img.ext === "jpeg" ? "jpg" : img.ext;
    const mediaPath = `media/img${imgSeq}.${ext}`;
    const rId = `rIdImg${imgSeq}`;
    mediaFiles.push({ name: `word/${mediaPath}`, data: img.data });
    relEntries.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${mediaPath}"/>`
    );
    extMime.set(ext, img.mimeType);
    const { w, h } = fitDimensions(img.widthPx, img.heightPx, maxW, maxH);
    const cx = w * 9525;
    const cy = h * 9525;
    return (
      `<w:p><w:pPr><w:spacing w:before="80" w:after="80"/></w:pPr><w:r><w:drawing>` +
      `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
      `<wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${imgSeq}" name="Image ${imgSeq}"/>` +
      `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:nvPicPr><pic:cNvPr id="${imgSeq}" name="img${imgSeq}.${ext}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    );
  };

  const p = (
    text: string,
    opts: { bold?: boolean; sizeHalfPt?: number; color?: string; before?: number; after?: number; indent?: number } = {}
  ) => {
    const pPr: string[] = [];
    if (opts.before !== undefined || opts.after !== undefined) {
      pPr.push(`<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 60}"/>`);
    }
    if (opts.indent) pPr.push(`<w:ind w:left="${opts.indent}"/>`);
    const rPr: string[] = [
      '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>'
    ];
    if (opts.bold) rPr.push("<w:b/>");
    if (opts.sizeHalfPt) rPr.push(`<w:sz w:val="${opts.sizeHalfPt}"/><w:szCs w:val="${opts.sizeHalfPt}"/>`);
    if (opts.color) rPr.push(`<w:color w:val="${opts.color}"/>`);
    return `<w:p>${pPr.length ? `<w:pPr>${pPr.join("")}</w:pPr>` : ""}<w:r><w:rPr>${rPr.join("")}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  };

  const pageBreak = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

  const body: string[] = [
    p(`${paper.bankName}（${paper.variantLabel}）`, { bold: true, sizeHalfPt: 34, color: "161D29", after: 80 }),
    p(`共 ${paper.items.length} 题 · ${paper.orderLabel} · 导出日期 ${paper.exportedDate}`, {
      sizeHalfPt: 20,
      color: "585E6A",
      after: 180
    })
  ];

  let prevDocxGroupId: string | undefined;
  let prevDocxGroupHadMaterial = false;
  for (const item of paper.items) {
    const hasMaterial = Boolean(item.groupTitle || item.groupContext);
    if (!item.groupId) {
      prevDocxGroupId = undefined;
      prevDocxGroupHadMaterial = false;
    } else if (item.groupId !== prevDocxGroupId || (!prevDocxGroupHadMaterial && hasMaterial)) {
      if (hasMaterial) {
        body.push(
          p(item.groupTitle || "组合题材料", { bold: true, sizeHalfPt: 22, color: "1E293B", before: 160, after: 40 })
        );
        if (item.groupContext) {
          for (const ctxLine of item.groupContext.split("\n")) {
            body.push(p(ctxLine, { sizeHalfPt: 20, color: "475569", indent: 180, after: 28 }));
          }
        }
      }
      prevDocxGroupId = item.groupId;
      prevDocxGroupHadMaterial = hasMaterial;
    }
    const blankSuffix =
      paper.variant === "blank" && (item.type === "single" || item.type === "multiple" || item.type === "judge")
        ? "  （   ）"
        : "";
    const stemLines = item.stem.split("\n");
    body.push(
      p(`${item.number}. [${item.typeLabel}] ${stemLines[0] ?? ""}${blankSuffix}`, {
        bold: true,
        sizeHalfPt: 22,
        before: 120,
        after: 40
      })
    );
    for (const line of stemLines.slice(1)) {
      body.push(p(line, { sizeHalfPt: 22, indent: 240, after: 30 }));
    }
    for (const img of item.images) body.push(addImageParagraph(img));

    for (const opt of item.options) {
      body.push(p(`${opt.letter}. ${opt.text}`, { sizeHalfPt: 21, indent: 360, after: 30 }));
      if (opt.image) body.push(addImageParagraph(opt.image, 360, 200));
    }

    if (paper.variant === "blank") {
      if (item.type === "fill") {
        const line = Array.from({ length: Math.max(1, item.fillBlanks) }, () => "______________").join("    ");
        body.push(p(`答：${line}`, { sizeHalfPt: 21, indent: 360, before: 40, after: 60, color: "585E6A" }));
      } else if (item.type === "short") {
        body.push(p("答：", { sizeHalfPt: 21, indent: 360, before: 40, after: 200, color: "585E6A" }));
        body.push(p("", { after: 240 }));
      }
    } else if (paper.variant === "with-answers") {
      const answerColor = item.pendingAnswer ? "B45309" : "15803D";
      const [answerFirst, ...answerRest] = splitAnswerLines(item.answerLabel);
      body.push(
        p(`答案：${answerFirst}`, {
          bold: true,
          sizeHalfPt: 21,
          indent: 360,
          before: 40,
          after: 30,
          color: answerColor
        })
      );
      for (const line of answerRest) {
        body.push(p(line, { sizeHalfPt: 21, indent: 600, after: 30, color: answerColor }));
      }
      for (const line of formatOptionExplainLines(item.options)) {
        body.push(p(line, { sizeHalfPt: 20, indent: 360, after: 25, color: "374151" }));
      }
      if (item.explanation.trim()) {
        for (const line of item.explanation.split("\n")) {
          if (line.trim()) body.push(p(`解析：${line.trim()}`, { sizeHalfPt: 20, indent: 360, after: 25, color: "374151" }));
        }
      }
    }
  }

  // 文末参考答案汇总（answer-only / with-answers）
  if (paper.variant === "answer-only" || paper.variant === "with-answers") {
    body.push(pageBreak());
    body.push(p("参考答案汇总", { bold: true, sizeHalfPt: 30, color: "161D29", after: 120 }));
    const objItems = paper.items.filter((it) => it.type !== "short");
    if (objItems.length > 0) {
      const perLine = 5;
      for (let i = 0; i < objItems.length; i += perLine) {
        const chunk = objItems.slice(i, i + perLine);
        body.push(p(chunk.map((it) => `${it.number}. ${it.answerLabel}`).join("    "), { sizeHalfPt: 21, after: 50 }));
      }
    }
    const shortItems = paper.items.filter((it) => it.type === "short");
    if (shortItems.length > 0) {
      body.push(p("主观题参考答案", { bold: true, sizeHalfPt: 24, before: 140, after: 60 }));
      for (const it of shortItems) {
        const [answerFirst, ...answerRest] = splitAnswerLines(it.answerLabel);
        body.push(p(`${it.number}. [${it.typeLabel}] ${answerFirst}`, { bold: true, sizeHalfPt: 21, before: 60, after: 25 }));
        for (const line of answerRest) {
          body.push(p(line, { sizeHalfPt: 21, indent: 240, after: 25 }));
        }
        if (it.explanation.trim()) {
          for (const line of it.explanation.split("\n")) {
            if (line.trim()) body.push(p(line.trim(), { sizeHalfPt: 20, indent: 240, after: 25, color: "374151" }));
          }
        }
      }
    }
  }

  const extraDefaults = [...extMime.entries()]
    .map(([ext, mime]) => `<Default Extension="${ext}" ContentType="${mime}"/>`)
    .join("");
  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    extraDefaults +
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
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join("")}</Relationships>`;

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:styles>';

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    `<w:body>${body.join("")}<w:sectPr/></w:body></w:document>`;

  return buildZipBuffer([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(relsXml, "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(docRelsXml, "utf8") },
    { name: "word/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    ...mediaFiles,
    { name: "word/document.xml", data: Buffer.from(documentXml, "utf8") }
  ]);
}

/** 构造真实 A4 PDF（挂载本机中文字体、嵌入 PNG/JPEG 题目图片、自动分页与页码） */
export async function buildQuizPdfBuffer(paper: QuizPaper): Promise<Buffer> {
  const PDFDocument = getPdfKit();
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 46,
      bufferPages: true,
      info: { Title: `${paper.bankName}（${paper.variantLabel}）` }
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const cjkFontPath = findSystemCjkFont();
    if (cjkFontPath) {
      doc.registerFont("CJK", cjkFontPath);
      doc.font("CJK");
    }

    const usableW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const ensureSpace = (needed: number) => {
      if (doc.y + needed > doc.page.height - doc.page.margins.bottom - 24) doc.addPage();
    };

    const drawImage = (img: QuizPaperImage, maxW: number, maxH: number) => {
      if (img.ext !== "png" && img.ext !== "jpg" && img.ext !== "jpeg") {
        paper.warnings.push(`PDF 暂不支持嵌入 .${img.ext} 图片，已跳过（如需保留建议使用 Word 导出）`);
        doc.fontSize(9.5).fillColor("#6b7280").text(`[图片格式 .${img.ext} 已跳过，建议用 Word 导出]`);
        return;
      }
      const { w, h } = fitDimensions(img.widthPx, img.heightPx, maxW, maxH);
      ensureSpace(h + 12);
      try {
        doc.image(img.data, doc.page.margins.left + 12, doc.y, { fit: [w, h] });
        doc.y += h + 8;
      } catch {
        paper.warnings.push(`PDF 嵌入图片失败，已跳过`);
      }
    };

    doc.fontSize(17).fillColor("#161d29").text(`${paper.bankName}（${paper.variantLabel}）`);
    doc.moveDown(0.25);
    doc.fontSize(9.5).fillColor("#585e6a").text(
      `共 ${paper.items.length} 题 · ${paper.orderLabel} · 导出日期 ${paper.exportedDate}`
    );
    doc.moveDown(0.8);

    let prevPdfGroupId: string | undefined;
    let prevPdfGroupHadMaterial = false;
    for (const item of paper.items) {
      const hasMaterial = Boolean(item.groupTitle || item.groupContext);
      if (!item.groupId) {
        prevPdfGroupId = undefined;
        prevPdfGroupHadMaterial = false;
      } else if (item.groupId !== prevPdfGroupId || (!prevPdfGroupHadMaterial && hasMaterial)) {
        if (hasMaterial) {
          ensureSpace(48);
          doc.fontSize(11).fillColor("#1e293b").text(item.groupTitle || "组合题材料", { width: usableW, lineGap: 2 });
          if (item.groupContext) {
            doc.fontSize(9.5).fillColor("#475569").text(item.groupContext, {
              indent: 10,
              width: usableW - 10,
              lineGap: 2
            });
          }
          doc.moveDown(0.35);
        }
        prevPdfGroupId = item.groupId;
        prevPdfGroupHadMaterial = hasMaterial;
      }
      ensureSpace(64);
      const blankSuffix =
        paper.variant === "blank" && (item.type === "single" || item.type === "multiple" || item.type === "judge")
          ? "  （   ）"
          : "";
      doc.fontSize(11).fillColor("#121721").text(
        `${item.number}. [${item.typeLabel}] ${item.stem}${blankSuffix}`,
        { width: usableW, lineGap: 3 }
      );
      doc.moveDown(0.25);

      for (const img of item.images) drawImage(img, usableW - 24, 240);

      for (const opt of item.options) {
        ensureSpace(22);
        doc.fontSize(10.5).fillColor("#1f2937").text(`${opt.letter}. ${opt.text}`, {
          indent: 14,
          width: usableW - 14,
          lineGap: 2
        });
        if (opt.image) drawImage(opt.image, usableW - 48, 170);
      }

      if (paper.variant === "blank") {
        if (item.type === "fill") {
          const blanks = Array.from({ length: Math.max(1, item.fillBlanks) }, () => "______________").join("  ");
          doc.fontSize(10).fillColor("#585e6a").text(`答：${blanks}`, { indent: 14 });
        } else if (item.type === "short") {
          doc.fontSize(10).fillColor("#585e6a").text("答：", { indent: 14 });
          doc.moveDown(2.6);
        }
      } else if (paper.variant === "with-answers") {
        doc.moveDown(0.2);
        doc.fontSize(10).fillColor(item.pendingAnswer ? "#b45309" : "#15803d").text(
          `答案：${item.answerLabel}`,
          { indent: 14, width: usableW - 14, lineGap: 2 }
        );
        const optExplainLines = formatOptionExplainLines(item.options);
        if (optExplainLines.length > 0) {
          doc.fontSize(9.5).fillColor("#374151").text(optExplainLines.join("\n"), {
            indent: 14,
            width: usableW - 14,
            lineGap: 2
          });
        }
        if (item.explanation.trim()) {
          doc.fontSize(9.5).fillColor("#374151").text(`解析：${item.explanation.trim()}`, {
            indent: 14,
            width: usableW - 14,
            lineGap: 2
          });
        }
      }
      doc.moveDown(0.65);
    }

    if (paper.variant === "answer-only" || paper.variant === "with-answers") {
      doc.addPage();
      doc.fontSize(15).fillColor("#161d29").text("参考答案汇总");
      doc.moveDown(0.5);
      const objItems = paper.items.filter((it) => it.type !== "short");
      for (let i = 0; i < objItems.length; i += 5) {
        ensureSpace(20);
        doc.fontSize(10.5).fillColor("#1f2937").text(
          objItems.slice(i, i + 5).map((it) => `${it.number}. ${it.answerLabel}`).join("    "),
          { lineGap: 4 }
        );
      }
      const shortItems = paper.items.filter((it) => it.type === "short");
      if (shortItems.length > 0) {
        doc.moveDown(0.8);
        doc.fontSize(12).fillColor("#161d29").text("主观题参考答案");
        doc.moveDown(0.35);
        for (const it of shortItems) {
          ensureSpace(36);
          doc.fontSize(10.5).fillColor("#121721").text(`${it.number}. [${it.typeLabel}] ${it.answerLabel}`, {
            width: usableW,
            lineGap: 2
          });
          if (it.explanation.trim()) {
            doc.fontSize(9.5).fillColor("#374151").text(it.explanation.trim(), {
              indent: 12,
              width: usableW - 12,
              lineGap: 2
            });
          }
          doc.moveDown(0.4);
        }
      }
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fontSize(8.5).fillColor("#6b7280").text(
        `第 ${i + 1} / ${range.count} 页`,
        0,
        doc.page.height - 28,
        { align: "center", width: doc.page.width }
      );
      doc.page.margins.bottom = prevBottom;
    }

    doc.end();
  });
}

/** 导出单份 Word / PDF 文档字节流及建议文件名 */
export async function exportQuizDocument(
  root: string,
  options: QuizExportDocumentOptions
): Promise<QuizExportDocumentOutput> {
  const paper = prepareQuizPaper(root, options);
  const safeBase = paper.bankName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || options.bankId;
  const filename = `${safeBase}-${paper.variantLabel}.${options.format}`;
  const buffer = options.format === "pdf" ? await buildQuizPdfBuffer(paper) : buildQuizDocxBuffer(paper);
  return {
    filename,
    buffer,
    format: options.format,
    variant: options.variant,
    questionCount: paper.items.length,
    imageCount: paper.imageCount,
    warnings: paper.warnings
  };
}
