/**
 * 演示文稿全格式零依赖解析器（支持 `.pptx` / `.ppsx` / `.potx`、旧版二进制 `.ppt` 与 `.odp`）：
 * - 按真实演示播放顺序提取每页标题、正文、表格、SmartArt/图表标签与演讲者备注
 * - 自动识别纯整图幻灯片（如品牌海报/工作台截图页）并生成结构化幻灯片 HTML 预览
 * - 支持按页优先提取内嵌大图转 DataURL，直连 Magpie 多模态视觉模型进行 OCR 与图表理解
 */
import fs from "node:fs";
import path from "node:path";
import { parseDocument } from "htmlparser2";
import { readZipEntriesMap } from "./chartParser.js";
import { getXlsx } from "./heavyDeps.js";
import { sanitizePreviewHtml } from "./htmlSanitizer.js";

export interface ParsedSlideItem {
  slideNumber: number;
  title?: string;
  bodyText: string;
  notesText: string;
  imageCount: number;
  isImageOnly: boolean;
}

export interface ParsedPresentationResult {
  detectedTitle?: string;
  slides: ParsedSlideItem[];
  html: string;
  fullText: string;
}

interface XmlNode {
  type?: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: XmlNode[];
}

function localTag(name = ""): string {
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function escapeHtml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function collectText(node: XmlNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.data || "";
  return (node.children || []).map(collectText).join("");
}

function findFirstByLocal(node: XmlNode | undefined, targetLocal: string): XmlNode | undefined {
  if (!node || !node.children) return undefined;
  for (const child of node.children) {
    if (child.type === "tag") {
      if (localTag(child.name) === targetLocal) return child;
      const nested = findFirstByLocal(child, targetLocal);
      if (nested) return nested;
    }
  }
  return undefined;
}

function collectByLocal(node: XmlNode | undefined, targetLocal: string, out: XmlNode[] = []): XmlNode[] {
  if (!node || !node.children) return out;
  for (const child of node.children) {
    if (child.type === "tag") {
      if (localTag(child.name) === targetLocal) out.push(child);
      collectByLocal(child, targetLocal, out);
    }
  }
  return out;
}

function resolveZipTarget(baseEntryPath: string, rawTarget: string): string {
  const clean = String(rawTarget || "").replace(/\\/g, "/").trim();
  if (!clean) return "";
  if (clean.startsWith("/")) return clean.replace(/^\/+/, "");
  const baseDir = path.posix.dirname(baseEntryPath);
  return path.posix.normalize(path.posix.join(baseDir, clean));
}

function parseRelsMap(relsXml: string): Array<{ id: string; type: string; target: string }> {
  const doc = parseDocument(relsXml, { xmlMode: true }) as unknown as XmlNode;
  const rels = collectByLocal(doc, "Relationship");
  return rels
    .map((r) => ({
      id: r.attribs?.Id || r.attribs?.id || "",
      type: r.attribs?.Type || r.attribs?.type || "",
      target: r.attribs?.Target || r.attribs?.target || ""
    }))
    .filter((r) => Boolean(r.target));
}

function extractParagraphLinesFromRoot(root: XmlNode | undefined): string[] {
  if (!root) return [];
  const paragraphs = collectByLocal(root, "p");
  const lines: string[] = [];
  for (const p of paragraphs) {
    const runs: string[] = [];
    const walkRuns = (n: XmlNode) => {
      if (n.type !== "tag") return;
      const t = localTag(n.name);
      if (t === "t") {
        runs.push(collectText(n));
        return;
      }
      if (t === "br") {
        runs.push("\n");
        return;
      }
      for (const ch of n.children || []) walkRuns(ch);
    };
    walkRuns(p);
    const line = runs.join("").replace(/[ \t]+/g, " ").trim();
    if (line) lines.push(line);
  }
  return lines;
}

function extractTableRowsFromTbl(tbl: XmlNode): string[][] {
  const rows: string[][] = [];
  for (const ch of tbl.children || []) {
    if (ch.type !== "tag" || localTag(ch.name) !== "tr") continue;
    const cells: string[] = [];
    for (const tc of ch.children || []) {
      if (tc.type !== "tag" || localTag(tc.name) !== "tc") continue;
      const cellLines = extractParagraphLinesFromRoot(tc);
      cells.push(cellLines.join(" / ").trim());
    }
    if (cells.some(Boolean)) rows.push(cells);
  }
  return rows;
}

function getOrderedPptxSlidePaths(entries: Map<string, Buffer>): string[] {
  const presBuf = entries.get("ppt/presentation.xml");
  const relsBuf = entries.get("ppt/_rels/presentation.xml.rels");
  if (presBuf && relsBuf) {
    try {
      const presDoc = parseDocument(presBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
      const rels = parseRelsMap(relsBuf.toString("utf8"));
      const relById = new Map(rels.map((r) => [r.id, r.target]));
      const sldIds = collectByLocal(presDoc, "sldId");
      const ordered: string[] = [];
      for (const node of sldIds) {
        const rid = node.attribs?.["r:id"] || node.attribs?.id || "";
        const target = relById.get(rid);
        if (!target) continue;
        const resolved = resolveZipTarget("ppt/presentation.xml", target);
        if (entries.has(resolved)) ordered.push(resolved);
      }
      if (ordered.length > 0) return ordered;
    } catch {
      // 关系解析异常时回退文件编号排序
    }
  }

  return [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/(\d+)\.xml$/i)?.[1] || 0);
      const nb = Number(b.match(/(\d+)\.xml$/i)?.[1] || 0);
      return na - nb;
    });
}

function parsePptxNotesText(notesXml: string): string {
  const doc = parseDocument(notesXml, { xmlMode: true }) as unknown as XmlNode;
  const shapes = collectByLocal(doc, "sp");
  const lines: string[] = [];
  for (const sp of shapes) {
    const ph = findFirstByLocal(sp, "ph");
    const phType = (ph?.attribs?.type || "").toLowerCase();
    // 跳过页码、页眉页脚等备注模板占位符
    if (phType === "sldnum" || phType === "hdr" || phType === "ftr" || phType === "dt") {
      continue;
    }
    const txBody = findFirstByLocal(sp, "txBody");
    for (const line of extractParagraphLinesFromRoot(txBody)) {
      if (line) lines.push(line);
    }
  }
  return lines.join("\n").trim();
}

function buildSlideHtmlSection(slide: ParsedSlideItem, tables: string[][][]): string {
  const heading = slide.title
    ? `第 ${slide.slideNumber} 页 · ${escapeHtml(slide.title)}`
    : `第 ${slide.slideNumber} 页`;
  const parts: string[] = [
    `<section class="ppt-slide-card">`,
    `<h2>${heading}</h2>`
  ];

  if (slide.bodyText) {
    const bodyBlocks = slide.bodyText.split(/\n+/).filter(Boolean);
    for (const block of bodyBlocks) {
      parts.push(`<p>${escapeHtml(block)}</p>`);
    }
  }

  for (const table of tables) {
    if (table.length === 0) continue;
    parts.push("<table><tbody>");
    for (let rIdx = 0; rIdx < table.length; rIdx += 1) {
      const tag = rIdx === 0 ? "th" : "td";
      parts.push(`<tr>${table[rIdx].map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join("")}</tr>`);
    }
    parts.push("</tbody></table>");
  }

  if (!slide.bodyText && tables.length === 0 && slide.imageCount > 0) {
    parts.push(
      `<p class="ppt-image-placeholder">此页为图片内容（含 ${slide.imageCount} 张图），可点击上方「多模态解析」识别文字或「打开」查看原件</p>`
    );
  }

  if (slide.notesText) {
    parts.push(`<aside class="ppt-notes-box"><strong>演讲备注：</strong>${escapeHtml(slide.notesText)}</aside>`);
  }

  parts.push("</section>");
  return parts.join("\n");
}

function finalizePresentationResult(
  slides: ParsedSlideItem[],
  slideTables: Map<number, string[][][]>,
  detectedTitle?: string
): ParsedPresentationResult {
  const fullTextBlocks: string[] = [];
  const htmlSections: string[] = [];

  for (const slide of slides) {
    const header = `[Slide ${slide.slideNumber}${slide.title ? ` · ${slide.title}` : ""}]`;
    const slideLines = [header];
    if (slide.bodyText) {
      slideLines.push(slide.bodyText);
    } else if (slide.imageCount > 0) {
      slideLines.push(`[纯图幻灯片：含 ${slide.imageCount} 张图片]`);
    }
    if (slide.notesText) {
      slideLines.push(`[演讲备注] ${slide.notesText}`);
    }
    fullTextBlocks.push(slideLines.join("\n"));
    htmlSections.push(buildSlideHtmlSection(slide, slideTables.get(slide.slideNumber) || []));
  }

  const rawHtml = htmlSections.join("\n");
  return {
    ...(detectedTitle ? { detectedTitle } : {}),
    slides,
    html: sanitizePreviewHtml(rawHtml),
    fullText: fullTextBlocks.join("\n\n").trim()
  };
}

function parsePptxBuffer(buf: Buffer): ParsedPresentationResult {
  const entries = readZipEntriesMap(buf, (name) => {
    const lower = name.toLowerCase();
    return lower.endsWith(".xml") || lower.endsWith(".rels");
  });

  let detectedTitle: string | undefined;
  const coreBuf = entries.get("docProps/core.xml");
  if (coreBuf) {
    const coreDoc = parseDocument(coreBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const tNode = findFirstByLocal(coreDoc, "title");
    const t = collectText(tNode).replace(/\s+/g, " ").trim();
    if (t) detectedTitle = t;
  }

  const slidePaths = getOrderedPptxSlidePaths(entries);
  const slides: ParsedSlideItem[] = [];
  const slideTables = new Map<number, string[][][]>();

  for (let i = 0; i < slidePaths.length; i += 1) {
    const slidePath = slidePaths[i];
    const slideNumber = i + 1;
    const xmlBuf = entries.get(slidePath);
    if (!xmlBuf) continue;

    const slideDoc = parseDocument(xmlBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const spTree = findFirstByLocal(slideDoc, "spTree") || slideDoc;

    let title: string | undefined;
    const textLines: string[] = [];
    const tables: string[][][] = [];

    const walkTree = (container: XmlNode) => {
      for (const child of container.children || []) {
        if (child.type !== "tag") continue;
        const tag = localTag(child.name);
        if (tag === "grpSp") {
          walkTree(child);
          continue;
        }
        if (tag === "sp") {
          const ph = findFirstByLocal(child, "ph");
          const phType = (ph?.attribs?.type || "").toLowerCase();
          if (phType === "sldnum") continue;
          const txBody = findFirstByLocal(child, "txBody");
          const lines = extractParagraphLinesFromRoot(txBody);
          if (lines.length === 0) continue;
          if (!title && (phType === "title" || phType === "ctrtitle")) {
            title = lines.join(" ").trim();
          } else {
            textLines.push(...lines);
          }
          continue;
        }
        if (tag === "graphicFrame") {
          for (const tbl of collectByLocal(child, "tbl")) {
            const rows = extractTableRowsFromTbl(tbl);
            if (rows.length > 0) {
              tables.push(rows);
              for (const row of rows) {
                textLines.push(row.filter(Boolean).join(" | "));
              }
            }
          }
        }
      }
    };
    walkTree(spTree);

    // 解析关联关系：图片数量、演讲备注、SmartArt 与图表面板文本
    const relsPath = path.posix.join(
      path.posix.dirname(slidePath),
      "_rels",
      `${path.posix.basename(slidePath)}.rels`
    );
    const relsBuf = entries.get(relsPath);
    let imageCount = 0;
    const notesParts: string[] = [];

    if (relsBuf) {
      const rels = parseRelsMap(relsBuf.toString("utf8"));
      for (const rel of rels) {
        const typeLower = rel.type.toLowerCase();
        if (typeLower.includes("relationships/image")) {
          imageCount += 1;
          continue;
        }
        if (typeLower.includes("relationships/notesslide")) {
          const notePath = resolveZipTarget(slidePath, rel.target);
          const noteBuf = entries.get(notePath);
          if (noteBuf) {
            const noteTxt = parsePptxNotesText(noteBuf.toString("utf8"));
            if (noteTxt) notesParts.push(noteTxt);
          }
          continue;
        }
        if (typeLower.includes("diagramdata")) {
          const dgmPath = resolveZipTarget(slidePath, rel.target);
          const dgmBuf = entries.get(dgmPath);
          if (dgmBuf) {
            const dgmDoc = parseDocument(dgmBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
            for (const tNode of collectByLocal(dgmDoc, "t")) {
              const t = collectText(tNode).replace(/\s+/g, " ").trim();
              if (t && !textLines.includes(t)) textLines.push(t);
            }
          }
          continue;
        }
        if (typeLower.includes("relationships/chart")) {
          const chartPath = resolveZipTarget(slidePath, rel.target);
          const chartBuf = entries.get(chartPath);
          if (chartBuf) {
            const chartDoc = parseDocument(chartBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
            const chartTitles = collectByLocal(chartDoc, "title")
              .flatMap((tn) => collectByLocal(tn, "t").map(collectText))
              .map((s) => s.replace(/\s+/g, " ").trim())
              .filter(Boolean);
            for (const ct of chartTitles) {
              if (!textLines.includes(ct)) textLines.push(`[图表] ${ct}`);
            }
          }
        }
      }
    }

    const bodyText = textLines.join("\n").trim();
    const notesText = notesParts.join("\n").trim();
    const isImageOnly = !title && !bodyText && !notesText && imageCount > 0;

    slides.push({
      slideNumber,
      ...(title ? { title } : {}),
      bodyText,
      notesText,
      imageCount,
      isImageOnly
    });
    if (tables.length > 0) slideTables.set(slideNumber, tables);
  }

  return finalizePresentationResult(slides, slideTables, detectedTitle);
}

/** 从 `.pptx` 优先挑出纯整图页/少字页的大图转为 dataURL（跳过小图标与超大原图） */
export function extractPptxSlideImageDataUrls(
  filePath: string,
  { maxImages = 6 }: { maxImages?: number } = {}
): string[] {
  if (!fs.existsSync(filePath)) return [];
  const buf = fs.readFileSync(filePath);
  const xmlEntries = readZipEntriesMap(buf, (name) => {
    const lower = name.toLowerCase();
    return lower.endsWith(".xml") || lower.endsWith(".rels");
  });
  const slidePaths = getOrderedPptxSlidePaths(xmlEntries);
  if (slidePaths.length === 0) return [];

  const candidates: Array<{ mediaPath: string; mime: string; priority: number; slideIdx: number }> = [];
  const seenMedia = new Set<string>();

  for (let i = 0; i < slidePaths.length; i += 1) {
    const slidePath = slidePaths[i];
    const xmlBuf = xmlEntries.get(slidePath);
    if (!xmlBuf) continue;
    const slideDoc = parseDocument(xmlBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const textLen = extractParagraphLinesFromRoot(slideDoc).join("").length;

    const relsPath = path.posix.join(
      path.posix.dirname(slidePath),
      "_rels",
      `${path.posix.basename(slidePath)}.rels`
    );
    const relsBuf = xmlEntries.get(relsPath);
    if (!relsBuf) continue;

    for (const rel of parseRelsMap(relsBuf.toString("utf8"))) {
      if (!rel.type.toLowerCase().includes("relationships/image")) continue;
      const mediaPath = resolveZipTarget(slidePath, rel.target);
      const ext = path.posix.extname(mediaPath).toLowerCase();
      const mime =
        ext === ".png"
          ? "image/png"
          : ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".webp"
              ? "image/webp"
              : "";
      if (!mime || seenMedia.has(mediaPath)) continue;
      seenMedia.add(mediaPath);
      const priority = textLen === 0 ? 0 : textLen < 40 ? 1 : 2;
      candidates.push({ mediaPath, mime, priority, slideIdx: i });
    }
  }

  if (candidates.length === 0) return [];
  candidates.sort((a, b) => a.priority - b.priority || a.slideIdx - b.slideIdx);
  const neededPaths = new Set(candidates.map((c) => c.mediaPath));
  const mediaEntries = readZipEntriesMap(buf, (name) => neededPaths.has(name));

  const out: string[] = [];
  for (const cand of candidates) {
    if (out.length >= maxImages) break;
    const imgBuf = mediaEntries.get(cand.mediaPath);
    if (!imgBuf) continue;
    if (imgBuf.length < 15 * 1024 || imgBuf.length > 4 * 1024 * 1024) continue;
    out.push(`data:${cand.mime};base64,${imgBuf.toString("base64")}`);
  }
  return out;
}

function parseOdpBuffer(buf: Buffer): ParsedPresentationResult {
  const entries = readZipEntriesMap(buf, (name) => name === "content.xml" || name === "meta.xml");
  let detectedTitle: string | undefined;
  const metaBuf = entries.get("meta.xml");
  if (metaBuf) {
    const metaDoc = parseDocument(metaBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const t = collectText(findFirstByLocal(metaDoc, "title")).replace(/\s+/g, " ").trim();
    if (t) detectedTitle = t;
  }

  const contentBuf = entries.get("content.xml");
  if (!contentBuf) return { slides: [], html: "", fullText: "" };

  const doc = parseDocument(contentBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
  const pageNodes = collectByLocal(doc, "page");
  const slides: ParsedSlideItem[] = [];
  const slideTables = new Map<number, string[][][]>();

  pageNodes.forEach((page, idx) => {
    const slideNumber = idx + 1;
    const notesNode = findFirstByLocal(page, "notes");
    const notesLines = notesNode
      ? [...collectByLocal(notesNode, "h"), ...collectByLocal(notesNode, "p")]
          .map((n) => collectText(n).replace(/\s+/g, " ").trim())
          .filter(Boolean)
      : [];

    const bodyLines: string[] = [];
    const walkBody = (n: XmlNode) => {
      if (n.type !== "tag") return;
      const tag = localTag(n.name);
      if (tag === "notes") return;
      if (tag === "h" || tag === "p") {
        const line = collectText(n).replace(/\s+/g, " ").trim();
        if (line) bodyLines.push(line);
        return;
      }
      for (const ch of n.children || []) walkBody(ch);
    };
    walkBody(page);

    const imageCount = collectByLocal(page, "image").length;
    const title = bodyLines[0];
    const restBody = bodyLines.slice(1).join("\n").trim();
    const notesText = notesLines.join("\n").trim();
    const isImageOnly = !title && !restBody && !notesText && imageCount > 0;

    slides.push({
      slideNumber,
      ...(title ? { title } : {}),
      bodyText: restBody,
      notesText,
      imageCount,
      isImageOnly
    });
  });

  return finalizePresentationResult(slides, slideTables, detectedTitle);
}

interface CfbLike {
  read(data: Buffer, opts?: { type?: string }): {
    FileIndex?: Array<{ name?: string; content?: Uint8Array | Buffer }>;
  };
  find(cfb: unknown, name: string): { content?: Uint8Array | Buffer } | null;
}

function resolveXlsxCfb(): CfbLike | null {
  const mod = getXlsx() as unknown as { CFB?: CfbLike; default?: { CFB?: CfbLike } };
  return mod.CFB || mod.default?.CFB || null;
}

/** 解析旧版 OLE2 二进制 `.ppt`（通过 `PowerPoint Document` 记录流读取 UTF-16LE / Latin1 文本原子） */
function parseLegacyPptBuffer(buf: Buffer): ParsedPresentationResult {
  const CFB = resolveXlsxCfb();
  if (!CFB) return { slides: [], html: "", fullText: "" };

  const container = CFB.read(buf, { type: "buffer" });
  const entry =
    CFB.find(container, "/PowerPoint Document") ||
    CFB.find(container, "PowerPoint Document") ||
    (container.FileIndex || []).find((f) => String(f.name || "").toLowerCase() === "powerpoint document");
  if (!entry?.content) return { slides: [], html: "", fullText: "" };

  const stream = Buffer.from(entry.content);
  const slides: ParsedSlideItem[] = [];
  let currentLines: string[] = [];
  let slideIdx = 0;

  const flushSlide = () => {
    if (currentLines.length === 0) return;
    slideIdx += 1;
    const deduped = [...new Set(currentLines.map((l) => l.trim()).filter(Boolean))];
    if (deduped.length > 0) {
      slides.push({
        slideNumber: slideIdx,
        title: deduped[0],
        bodyText: deduped.slice(1).join("\n"),
        notesText: "",
        imageCount: 0,
        isImageOnly: false
      });
    }
    currentLines = [];
  };

  const containerEnds: Array<{ type: number; end: number }> = [];
  let skipUntil = -1;
  let pos = 0;

  while (pos + 8 <= stream.length) {
    while (containerEnds.length > 0 && pos >= containerEnds[containerEnds.length - 1].end) {
      const popped = containerEnds.pop()!;
      if (popped.type === 0x03ee || popped.type === 0x03e8) {
        flushSlide();
      }
    }

    const verInst = stream.readUInt16LE(pos);
    const recVer = verInst & 0x0f;
    const recType = stream.readUInt16LE(pos + 2);
    const recLen = stream.readUInt32LE(pos + 4);
    const payloadStart = pos + 8;
    const payloadEnd = payloadStart + recLen;
    if (payloadEnd > stream.length) break;

    if (pos < skipUntil) {
      pos = payloadEnd;
      continue;
    }

    if (recVer === 0x0f) {
      // 跳过母版模板容器（MainMaster 0x03F8 / Handout 0x0FC9），防止模板占位文字污染索引
      if (recType === 0x03f8 || recType === 0x0fc9) {
        skipUntil = payloadEnd;
        pos = payloadEnd;
        continue;
      }
      if (recType === 0x03ee) {
        flushSlide();
      }
      containerEnds.push({ type: recType, end: payloadEnd });
      pos = payloadStart;
      continue;
    }

    if (recType === 0x0fa0 && recLen >= 2) {
      const text = stream
        .subarray(payloadStart, payloadEnd)
        .toString("utf16le")
        .replace(/[\r\x0b\u0000]+/g, "\n")
        .trim();
      if (text) currentLines.push(...text.split("\n").filter((l) => l.trim()));
    } else if (recType === 0x0fa8 && recLen >= 1) {
      const text = stream
        .subarray(payloadStart, payloadEnd)
        .toString("latin1")
        .replace(/[\r\x0b\u0000]+/g, "\n")
        .trim();
      if (text) currentLines.push(...text.split("\n").filter((l) => l.trim()));
    }

    pos = payloadEnd;
  }
  flushSlide();

  return finalizePresentationResult(slides, new Map());
}

/** 统一解析 `.pptx` / `.ppsx` / `.potx` / `.ppt` / `.odp` 演示文稿 */
export function parsePresentationFile(filePath: string): ParsedPresentationResult {
  if (!fs.existsSync(filePath)) return { slides: [], html: "", fullText: "" };
  const ext = path.extname(filePath).toLowerCase();
  const buf = fs.readFileSync(filePath);
  if (buf.length === 0) return { slides: [], html: "", fullText: "" };

  if (ext === ".odp") {
    return parseOdpBuffer(buf);
  }
  if (ext === ".ppt" && buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
    return parseLegacyPptBuffer(buf);
  }
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    return parsePptxBuffer(buf);
  }
  return { slides: [], html: "", fullText: "" };
}
