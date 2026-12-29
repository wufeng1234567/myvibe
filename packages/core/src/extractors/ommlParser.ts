/**
 * Word (`.docx`) 原生 OMML 数学公式（`<m:oMath>` / `<m:oMathPara>`）双模无损转写引擎：
 * - 纯文本检索通道（`preprocessDocxOmmlBuffer`）：将 OMML 转为可读线性数学表达式写入 `<w:t>`，保障 FTS5 全文可搜
 * - 富预览排版通道（`preprocessDocxOmmlForHtml`）：将 OMML AST 编译为浏览器原生 `<math>` MathML（真分式 `<mfrac>`、
 *   根式 `<msqrt>`、上下标 `<msubsup>`、积分求和 `<munderover>`、矩阵 `<mtable>`），通过占位符无损穿透 `mammoth`
 */
import zlib from "node:zlib";
import { parseDocument } from "htmlparser2";
import { buildZipBuffer, readZipEntriesMap, type ZipBuildEntry } from "./archiveParser.js";
import {
  parseOoxmlChartXml,
  renderStatisticalChartSvg,
  type RenderedChartItem
} from "./chartParser.js";

interface XmlNode {
  type?: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: XmlNode[];
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function localTag(name = ""): string {
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function findChild(node: XmlNode, tagLocal: string): XmlNode | undefined {
  return (node.children || []).find((c) => c.type === "tag" && localTag(c.name) === tagLocal);
}

function findChildren(node: XmlNode, tagLocal: string): XmlNode[] {
  return (node.children || []).filter((c) => c.type === "tag" && localTag(c.name) === tagLocal);
}

function getAttrVal(node: XmlNode | undefined): string {
  if (!node || !node.attribs) return "";
  return node.attribs["m:val"] || node.attribs.val || "";
}

function wrapIfCompound(expr: string): string {
  const t = expr.trim();
  if (t.length <= 1 || /^\([^(]*\)$/.test(t)) return t;
  return `(${t})`;
}

/** 递归将 OMML 节点树转换为清晰的 Unicode 数学表达式字符串 */
function renderOmmlNode(node: XmlNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.data || "";
  if (node.type !== "tag") {
    return (node.children || []).map(renderOmmlNode).join("");
  }

  const tag = localTag(node.name);
  // 跳过纯格式属性节点（如 rPr / ctrlPr / fPr / sSupPr 等）
  if (tag.endsWith("Pr")) return "";

  switch (tag) {
    case "t":
      return (node.children || []).map((c) => (c.type === "text" ? c.data || "" : renderOmmlNode(c))).join("");
    case "r":
      return findChildren(node, "t").map(renderOmmlNode).join("");
    case "f": {
      const num = renderOmmlNode(findChild(node, "num")).trim();
      const den = renderOmmlNode(findChild(node, "den")).trim();
      return `${wrapIfCompound(num)}/${wrapIfCompound(den)}`;
    }
    case "sSup": {
      const base = renderOmmlNode(findChild(node, "e")).trim();
      const sup = renderOmmlNode(findChild(node, "sup")).trim();
      return `${wrapIfCompound(base)}^${wrapIfCompound(sup)}`;
    }
    case "sSub": {
      const base = renderOmmlNode(findChild(node, "e")).trim();
      const sub = renderOmmlNode(findChild(node, "sub")).trim();
      return `${wrapIfCompound(base)}_${wrapIfCompound(sub)}`;
    }
    case "sSubSup": {
      const base = renderOmmlNode(findChild(node, "e")).trim();
      const sub = renderOmmlNode(findChild(node, "sub")).trim();
      const sup = renderOmmlNode(findChild(node, "sup")).trim();
      return `${wrapIfCompound(base)}_${wrapIfCompound(sub)}^${wrapIfCompound(sup)}`;
    }
    case "rad": {
      const deg = renderOmmlNode(findChild(node, "deg")).trim();
      const body = renderOmmlNode(findChild(node, "e")).trim();
      return deg ? `(${deg})√(${body})` : `√(${body})`;
    }
    case "nary": {
      const pr = findChild(node, "naryPr");
      const chr = getAttrVal(pr ? findChild(pr, "chr") : undefined) || "∑";
      const sub = renderOmmlNode(findChild(node, "sub")).trim();
      const sup = renderOmmlNode(findChild(node, "sup")).trim();
      const body = renderOmmlNode(findChild(node, "e")).trim();
      let head = chr;
      if (sub) head += `_${wrapIfCompound(sub)}`;
      if (sup) head += `^${wrapIfCompound(sup)}`;
      return `${head} ${body}`.trim();
    }
    case "d": {
      const pr = findChild(node, "dPr");
      const beg = getAttrVal(pr ? findChild(pr, "begChr") : undefined) || "(";
      const end = getAttrVal(pr ? findChild(pr, "endChr") : undefined) || ")";
      const sep = getAttrVal(pr ? findChild(pr, "sepChr") : undefined) || ", ";
      const parts = findChildren(node, "e").map((e) => renderOmmlNode(e).trim());
      return `${beg}${parts.join(sep)}${end}`;
    }
    case "func": {
      const fn = renderOmmlNode(findChild(node, "fName")).trim();
      const arg = renderOmmlNode(findChild(node, "e")).trim();
      return `${fn}(${arg})`;
    }
    case "limLow": {
      const base = renderOmmlNode(findChild(node, "e")).trim();
      const lim = renderOmmlNode(findChild(node, "lim")).trim();
      return `${base}_(${lim})`;
    }
    case "limUpp": {
      const base = renderOmmlNode(findChild(node, "e")).trim();
      const lim = renderOmmlNode(findChild(node, "lim")).trim();
      return `${base}^(${lim})`;
    }
    case "m": {
      const rows = findChildren(node, "mr").map((mr) =>
        findChildren(mr, "e")
          .map((e) => renderOmmlNode(e).trim())
          .join(", ")
      );
      return `[${rows.join("; ")}]`;
    }
    case "eqArr": {
      const lines = findChildren(node, "e").map((e) => renderOmmlNode(e).trim());
      return lines.join(" ; ");
    }
    default:
      return (node.children || []).map(renderOmmlNode).join("");
  }
}

export function convertOmmlFragmentToText(ommlXml: string): string {
  const doc = parseDocument(ommlXml, { xmlMode: true }) as unknown as XmlNode;
  return renderOmmlNode(doc).replace(/\s+/g, " ").trim();
}

/** 将公式文本切分为标准 MathML 原子标签（数字 `<mn>`、运算符 `<mo>`、标识符 `<mi>`） */
function renderTextRunToMathMl(raw: string): string {
  const tokens = raw.match(/\d+(?:\.\d+)?|[a-zA-Z\u0370-\u03ff]+|[\u4e00-\u9fff]+|[^\s]/g);
  if (!tokens || tokens.length === 0) return "";
  return tokens
    .map((tok) => {
      if (/^\d+(?:\.\d+)?$/.test(tok)) return `<mn>${escapeXml(tok)}</mn>`;
      if (/^[\u4e00-\u9fff]+$/.test(tok)) return `<mtext>${escapeXml(tok)}</mtext>`;
      if (/^[a-zA-Z\u0370-\u03ff]+$/.test(tok)) return `<mi>${escapeXml(tok)}</mi>`;
      return `<mo>${escapeXml(tok)}</mo>`;
    })
    .join("");
}

/** 递归将 OMML 语法树编译为符合 W3C MathML Core 规范的 `<math>` 子节点序列 */
function renderOmmlToMathMl(node: XmlNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return renderTextRunToMathMl(node.data || "");
  if (node.type !== "tag") {
    return (node.children || []).map(renderOmmlToMathMl).join("");
  }

  const tag = localTag(node.name);
  if (tag.endsWith("Pr")) return "";

  switch (tag) {
    case "t": {
      const text = (node.children || []).map((c) => (c.type === "text" ? c.data || "" : "")).join("");
      return renderTextRunToMathMl(text);
    }
    case "r":
      return findChildren(node, "t").map(renderOmmlToMathMl).join("");
    case "f": {
      const num = renderOmmlToMathMl(findChild(node, "num"));
      const den = renderOmmlToMathMl(findChild(node, "den"));
      return `<mfrac><mrow>${num}</mrow><mrow>${den}</mrow></mfrac>`;
    }
    case "sSup": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      const sup = renderOmmlToMathMl(findChild(node, "sup"));
      return `<msup><mrow>${base}</mrow><mrow>${sup}</mrow></msup>`;
    }
    case "sSub": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      const sub = renderOmmlToMathMl(findChild(node, "sub"));
      return `<msub><mrow>${base}</mrow><mrow>${sub}</mrow></msub>`;
    }
    case "sSubSup": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      const sub = renderOmmlToMathMl(findChild(node, "sub"));
      const sup = renderOmmlToMathMl(findChild(node, "sup"));
      return `<msubsup><mrow>${base}</mrow><mrow>${sub}</mrow><mrow>${sup}</mrow></msubsup>`;
    }
    case "rad": {
      const deg = renderOmmlToMathMl(findChild(node, "deg")).trim();
      const body = renderOmmlToMathMl(findChild(node, "e"));
      return deg ? `<mroot><mrow>${body}</mrow><mrow>${deg}</mrow></mroot>` : `<msqrt><mrow>${body}</mrow></msqrt>`;
    }
    case "nary": {
      const pr = findChild(node, "naryPr");
      const chr = getAttrVal(pr ? findChild(pr, "chr") : undefined) || "∑";
      const sub = renderOmmlToMathMl(findChild(node, "sub")).trim();
      const sup = renderOmmlToMathMl(findChild(node, "sup")).trim();
      const body = renderOmmlToMathMl(findChild(node, "e"));
      let op = `<mo>${escapeXml(chr)}</mo>`;
      if (sub && sup) {
        op = `<munderover>${op}<mrow>${sub}</mrow><mrow>${sup}</mrow></munderover>`;
      } else if (sub) {
        op = `<munder>${op}<mrow>${sub}</mrow></munder>`;
      } else if (sup) {
        op = `<mover>${op}<mrow>${sup}</mrow></mover>`;
      }
      return `<mrow>${op}<mrow>${body}</mrow></mrow>`;
    }
    case "d": {
      const pr = findChild(node, "dPr");
      const beg = getAttrVal(pr ? findChild(pr, "begChr") : undefined) || "(";
      const end = getAttrVal(pr ? findChild(pr, "endChr") : undefined) || ")";
      const sep = getAttrVal(pr ? findChild(pr, "sepChr") : undefined) || ",";
      const parts = findChildren(node, "e").map((e) => `<mrow>${renderOmmlToMathMl(e)}</mrow>`);
      return `<mrow><mo>${escapeXml(beg)}</mo>${parts.join(`<mo>${escapeXml(sep)}</mo>`)}<mo>${escapeXml(end)}</mo></mrow>`;
    }
    case "func": {
      const fn = renderOmmlNode(findChild(node, "fName")).trim();
      const arg = renderOmmlToMathMl(findChild(node, "e"));
      return `<mrow><mi>${escapeXml(fn)}</mi><mo>&#x2061;</mo><mrow>${arg}</mrow></mrow>`;
    }
    case "limLow": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      const lim = renderOmmlToMathMl(findChild(node, "lim"));
      return `<munder><mrow>${base}</mrow><mrow>${lim}</mrow></munder>`;
    }
    case "limUpp": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      const lim = renderOmmlToMathMl(findChild(node, "lim"));
      return `<mover><mrow>${base}</mrow><mrow>${lim}</mrow></mover>`;
    }
    case "acc": {
      const pr = findChild(node, "accPr");
      const chr = getAttrVal(pr ? findChild(pr, "chr") : undefined) || "^";
      const base = renderOmmlToMathMl(findChild(node, "e"));
      return `<mover accent="true"><mrow>${base}</mrow><mo>${escapeXml(chr)}</mo></mover>`;
    }
    case "bar": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      return `<mover><mrow>${base}</mrow><mo>&#x00AF;</mo></mover>`;
    }
    case "sPre": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      const sub = renderOmmlToMathMl(findChild(node, "sub"));
      const sup = renderOmmlToMathMl(findChild(node, "sup"));
      return `<mmultiscripts><mrow>${base}</mrow><mprescripts/><mrow>${sub}</mrow><mrow>${sup}</mrow></mmultiscripts>`;
    }
    case "groupChr": {
      const pr = findChild(node, "groupChrPr");
      const chr = getAttrVal(pr ? findChild(pr, "chr") : undefined) || "⏟";
      const pos = getAttrVal(pr ? findChild(pr, "pos") : undefined) || "bot";
      const base = renderOmmlToMathMl(findChild(node, "e"));
      return pos === "top"
        ? `<mover><mrow>${base}</mrow><mo>${escapeXml(chr)}</mo></mover>`
        : `<munder><mrow>${base}</mrow><mo>${escapeXml(chr)}</mo></munder>`;
    }
    case "borderBox":
    case "box": {
      const base = renderOmmlToMathMl(findChild(node, "e"));
      return `<menclose notation="box"><mrow>${base}</mrow></menclose>`;
    }
    case "m": {
      const rows = findChildren(node, "mr")
        .map((mr) => {
          const cells = findChildren(mr, "e")
            .map((e) => `<mtd>${renderOmmlToMathMl(e)}</mtd>`)
            .join("");
          return `<mtr>${cells}</mtr>`;
        })
        .join("");
      return `<mrow><mo>[</mo><mtable>${rows}</mtable><mo>]</mo></mrow>`;
    }
    case "eqArr": {
      const rows = findChildren(node, "e")
        .map((e) => `<mtr><mtd>${renderOmmlToMathMl(e)}</mtd></mtr>`)
        .join("");
      return `<mtable columnalign="left">${rows}</mtable>`;
    }
    default:
      return (node.children || []).map(renderOmmlToMathMl).join("");
  }
}

export function convertOmmlFragmentToMathMl(ommlXml: string, display: "block" | "inline" = "inline"): string {
  const doc = parseDocument(ommlXml, { xmlMode: true }) as unknown as XmlNode;
  const inner = renderOmmlToMathMl(doc).trim();
  if (!inner) {
    const fallback = convertOmmlFragmentToText(ommlXml);
    if (!fallback) return "";
    return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display}"><mtext>${escapeXml(fallback)}</mtext></math>`;
  }
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display}">${inner}</math>`;
}

function patchDocumentXmlOmml(xml: string): string {
  if (!xml.includes("oMath")) return xml;

  // 1. 先处理块级公式 <m:oMathPara>...</m:oMathPara>
  let patched = xml.replace(/<m:oMathPara\b[\s\S]*?<\/m:oMathPara>/g, (match) => {
    const expr = convertOmmlFragmentToText(match);
    if (!expr) return "";
    return `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(expr)}</w:t></w:r>`;
  });

  // 2. 再处理行内独立公式 <m:oMath>...</m:oMath>
  patched = patched.replace(/<m:oMath\b[\s\S]*?<\/m:oMath>/g, (match) => {
    const expr = convertOmmlFragmentToText(match);
    if (!expr) return "";
    return `<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> ${escapeXml(expr)} </w:t></w:r>`;
  });

  return patched;
}

/** 判断 ZIP 条目是否为需要注入公式/图表文本的 Word XML 部件 */
function isDocxMathTargetXml(name: string): boolean {
  return (
    name === "word/document.xml" ||
    name === "word/footnotes.xml" ||
    name === "word/endnotes.xml" ||
    /^word\/(?:header|footer)\d*\.xml$/i.test(name)
  );
}

interface ZipEntryMeta {
  name: string;
  compMethod: number;
  crc32: number;
  compSize: number;
  uncompSize: number;
  dataStart: number;
  dataEnd: number;
}

function inflateZipEntry(docxBuf: Buffer, meta: ZipEntryMeta): Buffer | null {
  const rawSlice = docxBuf.subarray(meta.dataStart, meta.dataEnd);
  if (meta.compMethod === 0) return rawSlice;
  if (meta.compMethod === 8) return zlib.inflateRawSync(rawSlice);
  return null;
}

function rewriteDocxDocumentXml(
  docxBuf: Buffer,
  transformXml: (xml: string, entryName: string) => string
): Buffer {
  const minEocd = 22;
  if (docxBuf.length < minEocd || docxBuf.readUInt32LE(0) !== 0x04034b50) {
    return docxBuf;
  }

  let eocdOffset = -1;
  const searchStart = Math.max(0, docxBuf.length - 65557);
  for (let i = docxBuf.length - minEocd; i >= searchStart; i -= 1) {
    if (docxBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return docxBuf;

  const cdSize = docxBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = docxBuf.readUInt32LE(eocdOffset + 16);
  const cdEnd = Math.min(docxBuf.length, cdOffset + cdSize);

  const entriesMeta: ZipEntryMeta[] = [];
  let ptr = cdOffset;

  while (ptr + 46 <= cdEnd) {
    if (docxBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compMethod = docxBuf.readUInt16LE(ptr + 10);
    const crc32 = docxBuf.readUInt32LE(ptr + 16);
    const compSize = docxBuf.readUInt32LE(ptr + 20);
    const uncompSize = docxBuf.readUInt32LE(ptr + 24);
    const nameLen = docxBuf.readUInt16LE(ptr + 28);
    const extraLen = docxBuf.readUInt16LE(ptr + 30);
    const commentLen = docxBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = docxBuf.readUInt32LE(ptr + 42);

    const name = docxBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > docxBuf.length) return docxBuf;
    const localNameLen = docxBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = docxBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > docxBuf.length) return docxBuf;

    entriesMeta.push({ name, compMethod, crc32, compSize, uncompSize, dataStart, dataEnd });
  }

  // 第一遍：仅解压目标 XML 部件（跳过 word/media/* 等大文件）并收集改动
  const patchedByIndex = new Map<number, Buffer>();
  let hasPatchedMath = false;
  for (let i = 0; i < entriesMeta.length; i += 1) {
    const meta = entriesMeta[i];
    if (!isDocxMathTargetXml(meta.name)) continue;
    const uncompressed = inflateZipEntry(docxBuf, meta);
    if (!uncompressed) return docxBuf;
    const xml = uncompressed.toString("utf8");
    if (!xml.includes("oMath") && !(meta.name === "word/document.xml" && (xml.includes(":chart") || xml.includes("<chart")))) {
      continue;
    }
    const nextXml = transformXml(xml, meta.name);
    if (nextXml !== xml) {
      hasPatchedMath = true;
      patchedByIndex.set(i, Buffer.from(nextXml, "utf8"));
    }
  }

  // 无任何目标 XML 改动时原样返回，避免无谓解压媒体与重新打包
  if (!hasPatchedMath) return docxBuf;

  // 第二遍：仅改动条目重新以 Store 模式写入；未改动条目直传原始压缩流与目录校验信息
  const entries: ZipBuildEntry[] = [];
  for (let i = 0; i < entriesMeta.length; i += 1) {
    const meta = entriesMeta[i];
    const patched = patchedByIndex.get(i);
    if (patched) {
      entries.push({ name: meta.name, data: patched });
      continue;
    }
    // 非 Store/Deflate 压缩方式保持原有保守策略，原样返回避免产出非常规 ZIP 头
    if (meta.compMethod !== 0 && meta.compMethod !== 8) return docxBuf;
    entries.push({
      name: meta.name,
      compressedData: docxBuf.subarray(meta.dataStart, meta.dataEnd),
      compMethod: meta.compMethod,
      crc32: meta.crc32,
      compSize: meta.compSize,
      uncompSize: meta.uncompSize
    });
  }

  return buildZipBuffer(entries);
}

function collectXmlTags(node: XmlNode | undefined, tagName: string, out: XmlNode[] = []): XmlNode[] {
  if (!node || !node.children) return out;
  for (const child of node.children) {
    if (child.type === "tag") {
      if (localTag(child.name) === tagName) out.push(child);
      collectXmlTags(child, tagName, out);
    }
  }
  return out;
}

function normalizeZipTarget(baseDir: string, relTarget: string): string {
  if (relTarget.startsWith("/")) return relTarget.slice(1);
  const stack = baseDir.split("/").filter(Boolean);
  for (const seg of relTarget.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") stack.pop();
    else stack.push(seg);
  }
  return stack.join("/");
}

/**
 * 仅解压 `word/_rels/document.xml.rels` 与关联的 `chart*.xml` 提取统计图表，
 * 跳过 `word/media/*` 等大体积媒体条目，避免全量 ZIP 解压抖动。
 */
function extractDocxChartSvgFiltered(docxBuf: Buffer): Map<string, RenderedChartItem> {
  const result = new Map<string, RenderedChartItem>();
  const relsName = "word/_rels/document.xml.rels";
  const relsBuf = readZipEntriesMap(docxBuf, (name) => name === relsName).get(relsName);
  if (!relsBuf) return result;

  const relsDoc = parseDocument(relsBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
  const chartTargets: Array<[string, string]> = [];
  const chartPaths = new Set<string>();
  for (const rel of collectXmlTags(relsDoc, "Relationship")) {
    const id = rel.attribs?.Id;
    const target = rel.attribs?.Target;
    if (!id || !target || !/chart/i.test(target)) continue;
    const chartPath = normalizeZipTarget("word", target);
    chartTargets.push([id, chartPath]);
    chartPaths.add(chartPath);
  }
  if (chartPaths.size === 0) return result;

  const chartEntries = readZipEntriesMap(docxBuf, (name) => chartPaths.has(name));
  for (const [rId, chartPath] of chartTargets) {
    const chartBuf = chartEntries.get(chartPath);
    if (!chartBuf) continue;
    const spec = parseOoxmlChartXml(chartBuf.toString("utf8"));
    if (spec) {
      result.set(rId, {
        title: spec.title,
        chartType: spec.kind,
        svg: renderStatisticalChartSvg(spec)
      });
    }
  }
  return result;
}

/**
 * 纯文本检索用预处理：将正文、脚注、尾注、页眉页脚中的 `oMath` 公式与原生图表标题转换为可读 `<w:r>` 节点。
 */
export function preprocessDocxOmmlBuffer(docxBuf: Buffer): Buffer {
  let chartMap: Map<string, RenderedChartItem> | null = null;
  return rewriteDocxDocumentXml(docxBuf, (xml, entryName) => {
    let next = patchDocumentXmlOmml(xml);
    if (entryName === "word/document.xml" && (next.includes(":chart") || next.includes("<chart"))) {
      chartMap ??= extractDocxChartSvgFiltered(docxBuf);
      if (chartMap.size > 0) {
        next = next.replace(
          /<w:drawing\b[\s\S]*?<c:chart\b[^>]*?(?:r:id|id)=["']([^"']+)["'][\s\S]*?<\/w:drawing>/g,
          (full, rId: string) => {
            const chart = chartMap!.get(rId);
            if (!chart) return full;
            return `<w:r><w:t xml:space="preserve">[统计图表: ${escapeXml(chart.title)}]</w:t></w:r>`;
          }
        );
      }
    }
    return next;
  });
}

/**
 * HTML 富预览专用预处理：用唯一占位令牌替换 `oMathPara` / `oMath` 与 `<w:drawing><c:chart>` 以穿透 `mammoth`，
 * 并在 `mammoth.convertToHtml` 净化完成后回填原生 `<math>` MathML 与矢量 `<svg>` 统计图表节点。
 */
export function preprocessDocxOmmlForHtml(docxBuf: Buffer): {
  buffer: Buffer;
  mathMap: Map<string, string>;
} {
  const mathMap = new Map<string, string>();
  let chartMap: Map<string, RenderedChartItem> | null = null;
  let seq = 0;

  const buffer = rewriteDocxDocumentXml(docxBuf, (xml, entryName) => {
    let patched = xml;

    if (entryName === "word/document.xml" && (patched.includes(":chart") || patched.includes("<chart"))) {
      chartMap ??= extractDocxChartSvgFiltered(docxBuf);
      if (chartMap.size > 0) {
        patched = patched.replace(
          /<w:drawing\b[\s\S]*?<c:chart\b[^>]*?(?:r:id|id)=["']([^"']+)["'][\s\S]*?<\/w:drawing>/g,
          (full, rId: string) => {
            const chart = chartMap!.get(rId);
            if (!chart) return full;
            const token = `@@MYVIBE_OMML_${seq}@@`;
            seq += 1;
            mathMap.set(token, `<figure class="doc-chart-figure">${chart.svg}</figure>`);
            return `<w:r><w:t xml:space="preserve">${token}</w:t></w:r>`;
          }
        );
      }
    }

    if (patched.includes("oMath")) {
      patched = patched.replace(/<m:oMathPara\b[\s\S]*?<\/m:oMathPara>/g, (match) => {
        const mathMl = convertOmmlFragmentToMathMl(match, "block");
        if (!mathMl) return "";
        const token = `@@MYVIBE_OMML_${seq}@@`;
        seq += 1;
        mathMap.set(token, mathMl);
        return `<w:r><w:t xml:space="preserve">${token}</w:t></w:r>`;
      });

      patched = patched.replace(/<m:oMath\b[\s\S]*?<\/m:oMath>/g, (match) => {
        const mathMl = convertOmmlFragmentToMathMl(match, "inline");
        if (!mathMl) return "";
        const token = `@@MYVIBE_OMML_${seq}@@`;
        seq += 1;
        mathMap.set(token, mathMl);
        return `<w:r><w:t xml:space="preserve"> ${token} </w:t></w:r>`;
      });
    }

    return patched;
  });

  return { buffer, mathMap };
}
