/**
 * 安全零 XSS 关键词高亮与 DOM 文本节点定位工具：
 * - `highlightPlainTextToHtml`：用于左侧列表标题、正文摘要与代码行的纯文本转义高亮
 * - `applyDomTextHighlights`：用于右侧 Word / Markdown / 表格 / 代码 / 分段容器的真实 DOM 高亮与上下处跳转
 */

export function escapeHtml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const CJK_TOKEN_RE = /^[\u4e00-\u9fff]+$/;
const CJK_OR_ASCII_PART_RE = /[\u4e00-\u9fff]+|[a-zA-Z0-9]+/g;
const CJK_WORD_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh-CN", { granularity: "word" })
    : null;

export function extractSearchTerms(query: string): string[] {
  const trimmed = String(query || "").trim();
  if (!trimmed) return [];
  const rawParts = trimmed
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const termSet = new Set<string>();
  for (const rawPart of rawParts) {
    termSet.add(rawPart);
    const subParts = rawPart.match(CJK_OR_ASCII_PART_RE) || [];
    for (const sp of subParts) {
      if (CJK_TOKEN_RE.test(sp)) {
        if (sp.length < 4 || !CJK_WORD_SEGMENTER) {
          if (sp.length >= 2 && sp !== rawPart) termSet.add(sp);
          continue;
        }
        const words: string[] = [];
        for (const seg of CJK_WORD_SEGMENTER.segment(sp)) {
          if (!seg.isWordLike) continue;
          const w = seg.segment.trim();
          if (w) words.push(w);
        }
        let singleBuf = "";
        const flushSingleBuf = (nextWord?: string) => {
          if (!singleBuf) return;
          if (singleBuf.length >= 2) {
            for (let i = 0; i <= singleBuf.length - 2; i += 1) {
              termSet.add(singleBuf.slice(i, i + 2));
            }
          } else if (nextWord && nextWord.length >= 1) {
            termSet.add(`${singleBuf}${nextWord[0]}`);
          }
          singleBuf = "";
        };
        for (const w of words) {
          if (w.length === 1) {
            singleBuf += w;
          } else {
            flushSingleBuf(w);
            if (w.length >= 2) termSet.add(w);
          }
        }
        flushSingleBuf();
      } else if (sp.length >= 2 && sp !== rawPart) {
        termSet.add(sp);
      }
    }
  }

  const unique = [...termSet];
  unique.sort((a, b) => b.length - a.length);
  return unique;
}

export function buildSearchRegex(query: string): RegExp | null {
  const terms = extractSearchTerms(query);
  if (terms.length === 0) return null;
  return new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
}

/** 将纯文本安全转义并用 `<mark class="hl-mark">` 包裹所有匹配词（100% 防范 HTML/代码标签注入） */
export function highlightPlainTextToHtml(text: string, query: string): string {
  const raw = String(text || "");
  if (!raw) return "";
  const regex = buildSearchRegex(query);
  if (!regex) return escapeHtml(raw);

  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    const idx = match.index;
    const matchedText = match[0];
    if (!matchedText) {
      regex.lastIndex += 1;
      continue;
    }
    if (idx > lastIndex) {
      result += escapeHtml(raw.slice(lastIndex, idx));
    }
    result += `<mark class="hl-mark">${escapeHtml(matchedText)}</mark>`;
    lastIndex = idx + matchedText.length;
  }

  if (lastIndex < raw.length) {
    result += escapeHtml(raw.slice(lastIndex));
  }
  return result;
}

/** 清理容器内已注入的动态高亮节点并合并相邻文本节点 */
export function clearDomTextHighlights(container: HTMLElement | null): void {
  if (!container) return;
  const marks = container.querySelectorAll("mark.hl-dom-mark");
  if (marks.length === 0) return;
  const parents = new Set<Node>();
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (parent) {
      parents.add(parent);
      parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
    }
  });
  parents.forEach((p) => p.normalize());
}

/** 在已渲染的富文本/表格/代码 DOM 容器内遍历纯文本节点注入高亮标签，返回按文档顺序排列的 `<mark>` 列表 */
export function applyDomTextHighlights(
  container: HTMLElement | null,
  query: string,
  maxMarks = 600
): HTMLElement[] {
  clearDomTextHighlights(container);
  if (!container) return [];
  const regex = buildSearchRegex(query);
  if (!regex) return [];

  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEXTAREA" || tag === "MARK") {
        return NodeFilter.FILTER_REJECT;
      }
      if (parent.closest(".code-gutter, .sheet-row-idx, .code-more-bar, .card-top, .file-tabs")) {
        return NodeFilter.FILTER_REJECT;
      }
      return node.nodeValue && node.nodeValue.trim()
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    }
  });

  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    textNodes.push(cur as Text);
  }

  const createdMarks: HTMLElement[] = [];

  for (const textNode of textNodes) {
    if (createdMarks.length >= maxMarks) break;
    const val = textNode.nodeValue || "";
    regex.lastIndex = 0;
    if (!regex.test(val)) continue;

    regex.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let lastIdx = 0;
    let m: RegExpExecArray | null;

    while ((m = regex.exec(val)) !== null) {
      if (createdMarks.length >= maxMarks) break;
      const idx = m.index;
      const hit = m[0];
      if (!hit) {
        regex.lastIndex += 1;
        continue;
      }
      if (idx > lastIdx) {
        frag.appendChild(document.createTextNode(val.slice(lastIdx, idx)));
      }
      const markEl = document.createElement("mark");
      markEl.className = "hl-mark hl-dom-mark";
      markEl.textContent = hit;
      frag.appendChild(markEl);
      createdMarks.push(markEl);
      lastIdx = idx + hit.length;
    }

    if (lastIdx < val.length) {
      frag.appendChild(document.createTextNode(val.slice(lastIdx)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  return createdMarks;
}
