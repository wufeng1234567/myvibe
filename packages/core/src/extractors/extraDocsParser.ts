/**
 * 扩展办公与电子文档零依赖解析器：
 * - 补齐 `.docx` 页眉/页脚/脚注/SmartArt 遗漏文本
 * - 支持 `.odt`（OpenDocument 文本）、`.epub`（电子书按章节抽取）与 `.eml`（RFC822 邮件头与正文）
 */
import fs from "node:fs";
import path from "node:path";
import { parseDocument } from "htmlparser2";
import { readZipEntriesMap } from "./chartParser.js";
import { sanitizePreviewHtml } from "./htmlSanitizer.js";
import { decodeTextBufferSmart } from "./officeHelpers.js";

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

/** 补充提取 `mammoth.extractRawText` 易漏掉的 `.docx` 脚注、页眉页脚与 SmartArt 文本 */
export function extractDocxSupplementaryText(docxBuf: Buffer): string {
  const entries = readZipEntriesMap(docxBuf, (name) => {
    const low = name.toLowerCase();
    return (
      /^word\/(?:footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(low) ||
      /^word\/diagrams\/data\d*\.xml$/.test(low)
    );
  });
  if (entries.size === 0) return "";

  const lines: string[] = [];
  const seen = new Set<string>();
  const pushLine = (raw: string) => {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      lines.push(clean);
    }
  };

  for (const [name, xmlBuf] of entries.entries()) {
    const doc = parseDocument(xmlBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    if (name.toLowerCase().includes("diagrams/")) {
      for (const tNode of collectByLocal(doc, "t")) {
        pushLine(collectText(tNode));
      }
    } else {
      for (const pNode of collectByLocal(doc, "p")) {
        const segs = collectByLocal(pNode, "t").map(collectText).join("");
        pushLine(segs);
      }
    }
  }

  return lines.join("\n").trim();
}

/** 解析 `.odt` OpenDocument 文本文档 */
export function extractOdtDocument(filePath: string): {
  detectedTitle?: string;
  text: string;
  html: string;
} {
  const buf = fs.readFileSync(filePath);
  const entries = readZipEntriesMap(buf, (name) => name === "content.xml" || name === "meta.xml");
  let detectedTitle: string | undefined;
  const metaBuf = entries.get("meta.xml");
  if (metaBuf) {
    const metaDoc = parseDocument(metaBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const t = collectText(findFirstByLocal(metaDoc, "title")).replace(/\s+/g, " ").trim();
    if (t) detectedTitle = t;
  }

  const contentBuf = entries.get("content.xml");
  if (!contentBuf) return { text: "", html: "" };

  const doc = parseDocument(contentBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
  const body = findFirstByLocal(doc, "text") || doc;

  const textBlocks: string[] = [];
  const htmlBlocks: string[] = [];

  const walk = (container: XmlNode) => {
    for (const child of container.children || []) {
      if (child.type !== "tag") continue;
      const tag = localTag(child.name);
      if (tag === "h") {
        const line = collectText(child).replace(/\s+/g, " ").trim();
        if (line) {
          const level = Math.min(4, Math.max(1, Number(child.attribs?.["text:outline-level"] || 2)));
          textBlocks.push(line);
          htmlBlocks.push(`<h${level}>${escapeHtml(line)}</h${level}>`);
        }
      } else if (tag === "p") {
        const line = collectText(child).replace(/\s+/g, " ").trim();
        if (line) {
          textBlocks.push(line);
          htmlBlocks.push(`<p>${escapeHtml(line)}</p>`);
        }
      } else if (tag === "table") {
        const rows: string[][] = [];
        for (const tr of collectByLocal(child, "table-row")) {
          const cells = collectByLocal(tr, "table-cell").map((c) =>
            collectText(c).replace(/\s+/g, " ").trim()
          );
          if (cells.some(Boolean)) rows.push(cells);
        }
        if (rows.length > 0) {
          rows.forEach((r) => textBlocks.push(r.filter(Boolean).join(" | ")));
          const trHtml = rows
            .map((r, rIdx) => {
              const cellTag = rIdx === 0 ? "th" : "td";
              return `<tr>${r.map((c) => `<${cellTag}>${escapeHtml(c)}</${cellTag}>`).join("")}</tr>`;
            })
            .join("");
          htmlBlocks.push(`<table><tbody>${trHtml}</tbody></table>`);
        }
      } else {
        walk(child);
      }
    }
  };
  walk(body);

  return {
    ...(detectedTitle ? { detectedTitle } : {}),
    text: textBlocks.join("\n\n").trim(),
    html: sanitizePreviewHtml(htmlBlocks.join("\n"))
  };
}

function stripXhtmlToCleanText(rawHtml: string): { title?: string; text: string; bodyHtml: string } {
  const cleanHtml = sanitizePreviewHtml(rawHtml);
  const doc = parseDocument(cleanHtml, { xmlMode: false }) as unknown as XmlNode;
  const h1 = findFirstByLocal(doc, "h1") || findFirstByLocal(doc, "h2");
  const title = h1 ? collectText(h1).replace(/\s+/g, " ").trim() : undefined;

  const blockTags = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "blockquote"]);
  const out: string[] = [];
  const walk = (n: XmlNode) => {
    if (n.type === "text") {
      const txt = String(n.data || "").replace(/\s+/g, " ");
      if (txt.trim()) out.push(txt);
      return;
    }
    if (n.type === "tag" && n.name) {
      const tag = n.name.toLowerCase();
      for (const ch of n.children || []) walk(ch);
      if (blockTags.has(tag) || tag === "br") out.push("\n");
      return;
    }
    for (const ch of n.children || []) walk(ch);
  };
  walk(doc);

  const text = out
    .join(" ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { ...(title ? { title } : {}), text, bodyHtml: cleanHtml };
}

/** 解析 `.epub` 电子书（按 OPF spine 顺序抽取最多 80 章正文与目录） */
export function extractEpubDocument(filePath: string): {
  detectedTitle?: string;
  chapters: Array<{ locator: string; text: string }>;
  html: string;
  fullText: string;
} {
  const buf = fs.readFileSync(filePath);
  const metaEntries = readZipEntriesMap(buf, (name) => {
    const low = name.toLowerCase();
    return low === "meta-inf/container.xml" || low.endsWith(".opf");
  });

  let opfPath = "";
  const containerBuf = metaEntries.get("META-INF/container.xml") || metaEntries.get("meta-inf/container.xml");
  if (containerBuf) {
    const cDoc = parseDocument(containerBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const rootFile = findFirstByLocal(cDoc, "rootfile");
    opfPath = rootFile?.attribs?.["full-path"] || "";
  }
  if (!opfPath) {
    opfPath = [...metaEntries.keys()].find((k) => k.toLowerCase().endsWith(".opf")) || "";
  }

  let detectedTitle: string | undefined;
  let chapterPaths: string[] = [];

  if (opfPath && metaEntries.has(opfPath)) {
    const opfDoc = parseDocument(metaEntries.get(opfPath)!.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
    const dcTitle = findFirstByLocal(opfDoc, "title");
    const t = collectText(dcTitle).replace(/\s+/g, " ").trim();
    if (t) detectedTitle = t;

    const opfDir = path.posix.dirname(opfPath);
    const idToHref = new Map<string, string>();
    for (const item of collectByLocal(opfDoc, "item")) {
      const id = item.attribs?.id || "";
      const href = item.attribs?.href || "";
      const mediaType = item.attribs?.["media-type"] || "";
      if (id && href && (/html/i.test(mediaType) || /\.(x?html?|htm)$/i.test(href))) {
        const resolved = opfDir === "." ? href : path.posix.normalize(path.posix.join(opfDir, href));
        idToHref.set(id, resolved);
      }
    }
    const spineIds = collectByLocal(opfDoc, "itemref")
      .map((ref) => ref.attribs?.idref || "")
      .filter(Boolean);
    chapterPaths = spineIds.map((id) => idToHref.get(id)).filter((x): x is string => Boolean(x));
  }

  const wanted = new Set(chapterPaths.slice(0, 80));
  const contentEntries = readZipEntriesMap(buf, (name) =>
    wanted.size > 0 ? wanted.has(name) : /\.(x?html?|htm)$/i.test(name)
  );
  if (chapterPaths.length === 0) {
    chapterPaths = [...contentEntries.keys()].sort().slice(0, 80);
  } else {
    chapterPaths = chapterPaths.slice(0, 80);
  }

  const chapters: Array<{ locator: string; text: string }> = [];
  const htmlSections: string[] = [];

  for (let i = 0; i < chapterPaths.length; i += 1) {
    const rawBuf = contentEntries.get(chapterPaths[i]);
    if (!rawBuf) continue;
    const parsed = stripXhtmlToCleanText(decodeTextBufferSmart(rawBuf));
    if (!parsed.text) continue;
    const locator = parsed.title ? `Chapter ${chapters.length + 1} · ${parsed.title}` : `Chapter ${chapters.length + 1}`;
    chapters.push({ locator, text: parsed.text });
    if (htmlSections.length < 25) {
      htmlSections.push(`<section><h2>${escapeHtml(locator)}</h2>${parsed.bodyHtml}</section>`);
    }
  }

  return {
    ...(detectedTitle ? { detectedTitle } : {}),
    chapters,
    html: sanitizePreviewHtml(htmlSections.join("\n")),
    fullText: chapters.map((c) => `[${c.locator}]\n${c.text}`).join("\n\n").trim()
  };
}

function decodeRfc2047Word(raw: string): string {
  return raw.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, enc, payload) => {
    try {
      const upperEnc = String(enc).toUpperCase();
      let bytes: Buffer;
      if (upperEnc === "B") {
        bytes = Buffer.from(payload, "base64");
      } else {
        const q = String(payload).replace(/_/g, " ");
        const arr: number[] = [];
        for (let i = 0; i < q.length; i += 1) {
          if (q[i] === "=" && /^[0-9a-f]{2}$/i.test(q.slice(i + 1, i + 3))) {
            arr.push(Number.parseInt(q.slice(i + 1, i + 3), 16));
            i += 2;
          } else {
            arr.push(q.charCodeAt(i) & 0xff);
          }
        }
        bytes = Buffer.from(arr);
      }
      const normCharset = String(charset).toLowerCase();
      if (normCharset.includes("gb")) {
        return new TextDecoder("gb18030").decode(bytes);
      }
      return bytes.toString("utf8");
    } catch {
      return payload;
    }
  });
}

function decodeQuotedPrintable(raw: string): Buffer {
  const unfolded = raw.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < unfolded.length; i += 1) {
    if (unfolded[i] === "=" && /^[0-9a-f]{2}$/i.test(unfolded.slice(i + 1, i + 3))) {
      out.push(Number.parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(out);
}

function parseHeadersMap(rawHeaderBlock: string): Map<string, string> {
  const unfolded = rawHeaderBlock.replace(/\r?\n[ \t]+/g, " ");
  const map = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = decodeRfc2047Word(line.slice(idx + 1).trim());
    if (key && !map.has(key)) map.set(key, val);
  }
  return map;
}

function decodeEmailBodyPart(headers: Map<string, string>, rawBody: string): { isHtml: boolean; text: string } {
  const cType = (headers.get("content-type") || "text/plain").toLowerCase();
  const cte = (headers.get("content-transfer-encoding") || "").toLowerCase();
  const charsetMatch = cType.match(/charset=["']?([^"';\s]+)/i);
  const charset = (charsetMatch?.[1] || "utf-8").toLowerCase();

  let buf: Buffer;
  if (cte.includes("base64")) {
    buf = Buffer.from(rawBody.replace(/\s+/g, ""), "base64");
  } else if (cte.includes("quoted-printable")) {
    buf = decodeQuotedPrintable(rawBody);
  } else {
    buf = Buffer.from(rawBody, "latin1");
  }

  let decoded: string;
  if (charset.includes("gb")) {
    try {
      decoded = new TextDecoder("gb18030").decode(buf);
    } catch {
      decoded = decodeTextBufferSmart(buf);
    }
  } else {
    decoded = decodeTextBufferSmart(buf);
  }

  return { isHtml: cType.includes("text/html"), text: decoded.trim() };
}

/**
 * 递归拆分 `multipart/*` MIME 正文（最多 6 层），
 * 收集首个非空 `text/plain` 与 `text/html` 正文，兼容 `multipart/mixed` 内嵌 `multipart/alternative`。
 */
function extractMimeBodyParts(
  headers: Map<string, string>,
  body: string,
  depth = 0
): { plainBody: string; htmlBody: string } {
  const result = { plainBody: "", htmlBody: "" };
  if (depth > 6) return result;

  const cType = headers.get("content-type") || "text/plain";
  const boundaryMatch = cType.match(/boundary=["']?([^"';\r\n]+)/i);
  if (!boundaryMatch) {
    const decoded = decodeEmailBodyPart(headers, body);
    if (decoded.isHtml) result.htmlBody = decoded.text;
    else result.plainBody = decoded.text;
    return result;
  }

  const boundary = boundaryMatch[1].trim();
  const parts = body.split(`--${boundary}`).slice(1);
  for (const part of parts) {
    if (part.startsWith("--")) break;
    const cleanPart = part.replace(/^\r?\n/, "");
    const pSplit = cleanPart.search(/\r?\n\r?\n/);
    if (pSplit < 0) continue;
    const pHeaders = parseHeadersMap(cleanPart.slice(0, pSplit));
    const partBody = cleanPart.slice(pSplit).replace(/^\r?\n\r?\n/, "");
    const pType = (pHeaders.get("content-type") || "text/plain").toLowerCase();

    if (pType.includes("multipart/")) {
      const nested = extractMimeBodyParts(pHeaders, partBody, depth + 1);
      if (!result.plainBody && nested.plainBody) result.plainBody = nested.plainBody;
      if (!result.htmlBody && nested.htmlBody) result.htmlBody = nested.htmlBody;
      continue;
    }
    if (!pType.includes("text/plain") && !pType.includes("text/html")) continue;

    const decoded = decodeEmailBodyPart(pHeaders, partBody);
    if (!decoded.text) continue;
    if (decoded.isHtml && !result.htmlBody) result.htmlBody = decoded.text;
    else if (!decoded.isHtml && !result.plainBody) result.plainBody = decoded.text;
  }
  return result;
}

/** 解析 `.eml` RFC822 邮件文件（兼容 multipart、Quoted-Printable、Base64 与 GBK/UTF-8 编码） */
export function extractEmlDocument(filePath: string): {
  detectedTitle?: string;
  text: string;
  html: string;
} {
  const raw = fs.readFileSync(filePath, "latin1");
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const rawHeader = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const rawBody = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, "") : "";

  const headers = parseHeadersMap(rawHeader);
  const subject = headers.get("subject") || "";
  const from = headers.get("from") || "";
  const to = headers.get("to") || "";
  const date = headers.get("date") || "";

  const { plainBody, htmlBody } = extractMimeBodyParts(headers, rawBody);

  const bodyText = plainBody || (htmlBody ? stripXhtmlToCleanText(htmlBody).text : "");
  const headerLines = [
    subject ? `主题：${subject}` : "",
    from ? `发件人：${from}` : "",
    to ? `收件人：${to}` : "",
    date ? `时间：${date}` : ""
  ].filter(Boolean);

  const fullText = [...headerLines, bodyText].filter(Boolean).join("\n\n").trim();
  const safeHtmlBody = htmlBody
    ? sanitizePreviewHtml(htmlBody)
    : plainBody
      ? plainBody
          .split(/\n{2,}/)
          .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`)
          .join("\n")
      : "";
  const metaHtml = headerLines.length
    ? `<div class="ppt-notes-box">${headerLines.map((h) => `<div>${escapeHtml(h)}</div>`).join("")}</div>`
    : "";

  return {
    ...(subject ? { detectedTitle: subject } : {}),
    text: fullText,
    html: sanitizePreviewHtml(`${metaHtml}\n${safeHtmlBody}`)
  };
}
