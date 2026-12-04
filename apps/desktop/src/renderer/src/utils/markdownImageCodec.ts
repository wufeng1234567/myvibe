/**
 * Markdown 编辑态内嵌 base64 图片无损折叠编解码器与插图清单提取器：
 * - 将数百行冗长的 `data:image/...;base64,...` 无损折叠为紧凑单行占位符 `inline-img://png-98KB-a1b2c3d4`，
 *   保证 `<textarea>` 编辑排版清晰、光标准确且保存/实时预览时无损还原原图
 * - 同时提取正文中所有插图（折叠内嵌图 / 外链图 / 本地相对路径图）供顶部缩略图栏展示、跳转与清理
 */

export interface MarkdownImageVault {
  tokenToDataUri: Map<string, string>;
  dataUriToToken: Map<string, string>;
}

export interface MarkdownEditorImageItem {
  index: number;
  alt: string;
  rawTarget: string;
  previewSrc: string;
  metaLabel: string;
  startOffset: number;
  endOffset: number;
}

const INLINE_IMG_DATA_URI_RE = /data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]{64,}/gi;
const INLINE_IMG_TOKEN_RE = /inline-img:\/\/([a-z0-9]+)-([0-9]+(?:KB|B))-([0-9a-f]{8})/g;
const MARKDOWN_IMAGE_SYNTAX_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export function createMarkdownImageVault(): MarkdownImageVault {
  return {
    tokenToDataUri: new Map<string, string>(),
    dataUriToToken: new Map<string, string>()
  };
}

function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function normalizeImageExt(rawSubtype: string): string {
  const low = rawSubtype.toLowerCase();
  if (low === "svg+xml") return "svg";
  if (low === "jpeg") return "jpg";
  return low;
}

function formatBase64SizeLabel(dataUri: string): string {
  const commaIdx = dataUri.indexOf(",");
  const b64Len = commaIdx >= 0 ? dataUri.length - commaIdx - 1 : dataUri.length;
  const approxBytes = Math.max(1, Math.floor((b64Len * 3) / 4));
  return approxBytes >= 1024 ? `${Math.round(approxBytes / 1024)}KB` : `${approxBytes}B`;
}

/** 将正文中冗长 base64 图片 URI 无损折叠为单行紧凑占位符 */
export function foldMarkdownInlineImages(rawMarkdown: string, vault: MarkdownImageVault): string {
  if (!rawMarkdown) return "";
  return rawMarkdown.replace(INLINE_IMG_DATA_URI_RE, (fullUri, subtype: string) => {
    const existing = vault.dataUriToToken.get(fullUri);
    if (existing) return existing;

    const fmt = normalizeImageExt(subtype);
    const sizeLabel = formatBase64SizeLabel(fullUri);
    const hash8 = fnv1a32Hex(fullUri);
    let token = `inline-img://${fmt}-${sizeLabel}-${hash8}`;

    // 极小概率 32-bit 哈希碰撞兜底：仅当同一 token 指向不同 URI 时后缀递增区分
    while (vault.tokenToDataUri.has(token) && vault.tokenToDataUri.get(token) !== fullUri) {
      const nextHex = ((parseInt(token.slice(-8), 16) + 1) >>> 0).toString(16).padStart(8, "0");
      token = `inline-img://${fmt}-${sizeLabel}-${nextHex}`;
    }

    vault.tokenToDataUri.set(token, fullUri);
    vault.dataUriToToken.set(fullUri, token);
    return token;
  });
}

/** 将编辑区中的单行占位符无损还原为完整 base64 图片 URI */
export function unfoldMarkdownInlineImages(editorText: string, vault: MarkdownImageVault): string {
  if (!editorText) return "";
  return editorText.replace(INLINE_IMG_TOKEN_RE, (token) => vault.tokenToDataUri.get(token) ?? token);
}

/** 提取编辑文本中的插图条目（含缩略图源、偏移范围与简明体积标签） */
export function extractMarkdownEditorImages(
  foldedText: string,
  vault: MarkdownImageVault,
  resolveRelativeSrc?: (src: string) => string
): MarkdownEditorImageItem[] {
  if (!foldedText) return [];
  const items: MarkdownEditorImageItem[] = [];
  const re = new RegExp(MARKDOWN_IMAGE_SYNTAX_RE.source, "g");
  let match: RegExpExecArray | null;

  while ((match = re.exec(foldedText)) !== null) {
    const rawAlt = match[1].trim();
    const rawTarget = match[2].trim();
    const startOffset = match.index;
    const endOffset = match.index + match[0].length;
    const index = items.length;
    const alt = rawAlt || `插图 ${index + 1}`;

    let previewSrc = "";
    let metaLabel = "图片";

    const inlineTokenMatch = /^inline-img:\/\/([a-z0-9]+)-([0-9]+(?:KB|B))-([0-9a-f]{8})$/.exec(
      rawTarget
    );
    if (inlineTokenMatch) {
      previewSrc = vault.tokenToDataUri.get(rawTarget) || "";
      metaLabel = `${inlineTokenMatch[1].toUpperCase()} · ${inlineTokenMatch[2]}`;
    } else if (/^data:image\//i.test(rawTarget)) {
      previewSrc = rawTarget;
      metaLabel = `内嵌图 · ${formatBase64SizeLabel(rawTarget)}`;
    } else if (/^(?:https?:|blob:|myvibe-asset:|\/)/i.test(rawTarget)) {
      previewSrc = rawTarget;
      metaLabel = /^https?:/i.test(rawTarget) ? "网络图片" : "本地资源";
    } else {
      previewSrc = resolveRelativeSrc ? resolveRelativeSrc(rawTarget) : rawTarget;
      metaLabel = "相对路径";
    }

    items.push({
      index,
      alt,
      rawTarget,
      previewSrc,
      metaLabel,
      startOffset,
      endOffset
    });
  }

  return items;
}

/** 从编辑文本安全删除指定插图区间并顺带整理多余空行 */
export function removeMarkdownImageRange(
  foldedText: string,
  startOffset: number,
  endOffset: number
): string {
  const before = foldedText.slice(0, startOffset);
  let after = foldedText.slice(endOffset);
  if (after.startsWith("\r\n\r\n")) {
    after = after.slice(4);
  } else if (after.startsWith("\n\n")) {
    after = after.slice(2);
  } else if (after.startsWith("\r\n")) {
    after = after.slice(2);
  } else if (after.startsWith("\n")) {
    after = after.slice(1);
  }
  return `${before}${after}`;
}

/** 选中编辑框中的插图 Markdown 语法区间，并将光标行滚动到可视区中上部 */
export function locateTextRangeInTextarea(
  ta: HTMLTextAreaElement | null,
  foldedText: string,
  startOffset: number,
  endOffset: number
): void {
  if (!ta) return;
  ta.focus();
  ta.setSelectionRange(startOffset, endOffset);
  const lineIndex = foldedText.slice(0, startOffset).split("\n").length - 1;
  const totalLines = Math.max(1, foldedText.split("\n").length);
  const ratio = lineIndex / totalLines;
  const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
  ta.scrollTop = Math.min(maxScroll, Math.max(0, Math.round(ratio * ta.scrollHeight - ta.clientHeight * 0.35)));
}
