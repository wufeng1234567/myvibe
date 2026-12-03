/**
 * 基于 `htmlparser2` 真实 DOM AST 的白名单 HTML 净化器：
 * - 彻底取代易被 `<svg/onload=...>`、无引号属性或 HTML 实体绕过的正则黑名单
 * - 仅放行语义排版标签、表格、安全基线图片（含 base64 PNG/JPEG/GIF/WebP）、矢量 `<svg>` 图表及原生 `<math>` MathML 节点
 */
import { textContent } from "domutils";
import { parseDocument } from "htmlparser2";

type AstNode = ReturnType<typeof parseDocument>["children"][number];
type AstElement = AstNode & {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: AstNode[];
  data?: string;
};

/** 整棵子树直接丢弃的危险或交互标签 */
const DROP_SUBTREE_TAGS = new Set([
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "foreignobject",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
  "portal",
  "template",
  "noscript",
  "form",
  "input",
  "button",
  "select",
  "option",
  "textarea",
  "base",
  "meta",
  "link",
  "audio",
  "video"
]);

/** 允许保留的语义 HTML、SVG 图表与 MathML 标签 */
const ALLOWED_TAGS = new Set([
  "p",
  "div",
  "span",
  "br",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "ins",
  "mark",
  "small",
  "sub",
  "sup",
  "code",
  "pre",
  "kbd",
  "samp",
  "blockquote",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "colgroup",
  "col",
  "figure",
  "figcaption",
  "img",
  "a",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "nav",
  "aside",
  "details",
  "summary",
  "time",
  "abbr",
  // 统计图表矢量 SVG
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "clippath",
  "mask",
  "pattern",
  "desc",
  "title",
  // W3C 原生 MathML
  "math",
  "mrow",
  "mfrac",
  "msqrt",
  "mroot",
  "msup",
  "msub",
  "msubsup",
  "munder",
  "mover",
  "munderover",
  "mtable",
  "mtr",
  "mtd",
  "mi",
  "mn",
  "mo",
  "mtext",
  "mspace",
  "mpadded",
  "mphantom",
  "mfenced",
  "menclose",
  "semantics",
  "annotation"
]);

const DOCUMENT_SHELL_TAGS = new Set(["html", "head", "body"]);
const VOID_TAGS = new Set(["br", "hr", "img", "col"]);
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "poster"]);
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;

function escapeHtmlText(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttr(raw: string): string {
  return escapeHtmlText(raw).replace(/"/g, "&quot;");
}

function sanitizeInlineStyle(rawCss: string): string {
  return String(rawCss || "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/(?:javascript|vbscript)\s*:/gi, "")
    .replace(/-moz-binding\s*:[^;"]*/gi, "")
    .replace(/<\/style/gi, "")
    .trim();
}

function isSafeUrlAttribute(tagLower: string, attrLower: string, rawValue: string): boolean {
  const compact = String(rawValue || "").replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (!compact) return true;
  if (compact.startsWith("javascript:") || compact.startsWith("vbscript:") || compact.startsWith("file:")) {
    return false;
  }
  if (compact.startsWith("data:")) {
    return tagLower === "img" && attrLower === "src" && SAFE_DATA_IMAGE_RE.test(rawValue.trim());
  }
  return true;
}

function serializeAllowedAttrs(tagLower: string, attribs: Record<string, string> | undefined): string {
  if (!attribs) return "";
  const parts: string[] = [];
  for (const [attrName, rawVal] of Object.entries(attribs)) {
    const attrLower = attrName.toLowerCase();
    if (!/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(attrName)) continue;
    if (attrLower.startsWith("on") || attrLower === "srcdoc" || attrLower === "formaction") {
      continue;
    }
    const val = String(rawVal ?? "");
    if (URL_ATTRS.has(attrLower) && !isSafeUrlAttribute(tagLower, attrLower, val)) {
      continue;
    }
    if (attrLower === "style") {
      const safeCss = sanitizeInlineStyle(val);
      if (safeCss) parts.push(`style="${escapeHtmlAttr(safeCss)}"`);
      continue;
    }
    parts.push(`${attrName}="${escapeHtmlAttr(val)}"`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function serializeChildren(nodes: AstNode[] | undefined, allowStyleTag: boolean): string {
  if (!nodes || nodes.length === 0) return "";
  return nodes.map((child) => serializeNode(child, allowStyleTag)).join("");
}

function serializeNode(node: AstNode, allowStyleTag: boolean): string {
  const n = node as unknown as AstElement;
  if (n.type === "script" || n.type === "comment") {
    return "";
  }
  if (n.type === "style") {
    if (!allowStyleTag) return "";
    const css = sanitizeInlineStyle(textContent(node));
    return css ? `<style>${css}</style>` : "";
  }
  if (n.type === "directive") {
    if (allowStyleTag && /^!doctype\s+html$/i.test(String(n.data || "").trim())) {
      return "<!DOCTYPE html>";
    }
    return "";
  }
  if (n.type === "text") {
    return escapeHtmlText(n.data || "");
  }
  if (n.type === "tag" && n.name) {
    const tagLower = n.name.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(tagLower)) {
      return "";
    }
    const isAllowed = ALLOWED_TAGS.has(tagLower) || (allowStyleTag && DOCUMENT_SHELL_TAGS.has(tagLower));
    if (!isAllowed) {
      // 非危险未知包装标签（如 Word 残留字体包装节点）做安全拆壳，保留合法内部文本
      return serializeChildren(n.children, allowStyleTag);
    }
    const attrs = serializeAllowedAttrs(tagLower, n.attribs);
    if (VOID_TAGS.has(tagLower)) {
      return `<${n.name}${attrs} />`;
    }
    const inner = serializeChildren(n.children, allowStyleTag);
    return `<${n.name}${attrs}>${inner}</${n.name}>`;
  }
  return serializeChildren(n.children, allowStyleTag);
}

/** 白名单 AST 净化富文本预览 HTML，彻底消除正则黑名单绕过与脚本注入风险 */
export function sanitizePreviewHtml(
  dirtyHtml: string,
  { allowStyleTag = false }: { allowStyleTag?: boolean } = {}
): string {
  const raw = String(dirtyHtml || "");
  if (!raw.trim()) return "";
  const doc = parseDocument(raw, {
    lowerCaseTags: false,
    lowerCaseAttributeNames: false,
    recognizeSelfClosing: true
  });
  return serializeChildren(doc.children, allowStyleTag);
}
