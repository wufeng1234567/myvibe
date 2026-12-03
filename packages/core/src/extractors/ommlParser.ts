/**
 * Word (`.docx`) 原生 OMML 数学公式（`<m:oMath>` / `<m:oMathPara>`）无损转写预处理器：
 * `mammoth` 默认会静默丢弃所有 `m:oMath` 节点，导致公式文档提取文本与 HTML 预览全部空白。
 * 本模块在内存 ZIP 层解析 `word/document.xml` 中的 OMML 语法树（分式、上下标、根式、求和/积分、矩阵、括号等），
 * 转换为高可读的数学表达式文本节点 `<w:r>`，同时保留原文档中的表格、样式与内嵌图片完全不受影响。
 */
import zlib from "node:zlib";
import { parseDocument } from "htmlparser2";
import { buildZipBuffer } from "./archiveParser.js";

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

/**
 * 读取 `.docx` ZIP 中央目录：若 `word/document.xml` 含有 `oMath` 公式节点，
 * 则在内存中将其转换为可读 `<w:r>` 节点并重新打包返回新 Buffer；不含公式时原样零拷贝返回。
 */
export function preprocessDocxOmmlBuffer(docxBuf: Buffer): Buffer {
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

  const entries: Array<{ name: string; data: Buffer }> = [];
  let hasPatchedMath = false;
  let ptr = cdOffset;

  while (ptr + 46 <= cdEnd) {
    if (docxBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compMethod = docxBuf.readUInt16LE(ptr + 10);
    const compSize = docxBuf.readUInt32LE(ptr + 20);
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

    const rawSlice = docxBuf.subarray(dataStart, dataEnd);
    let uncompressed: Buffer;
    if (compMethod === 0) {
      uncompressed = rawSlice;
    } else if (compMethod === 8) {
      uncompressed = zlib.inflateRawSync(rawSlice);
    } else {
      return docxBuf;
    }

    if (name === "word/document.xml") {
      const xml = uncompressed.toString("utf8");
      if (!xml.includes("oMath")) {
        return docxBuf;
      }
      const nextXml = patchDocumentXmlOmml(xml);
      if (nextXml !== xml) {
        hasPatchedMath = true;
        uncompressed = Buffer.from(nextXml, "utf8");
      }
    }
    entries.push({ name, data: uncompressed });
  }

  return hasPatchedMath ? buildZipBuffer(entries) : docxBuf;
}
