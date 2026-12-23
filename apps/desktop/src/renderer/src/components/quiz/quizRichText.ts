/**
 * 题库共用富文本渲染：$$...$$ 块级公式、$...$ 行内公式、Markdown 表格、
 * 围栏代码块、行内代码、加粗、无序/有序列表。所有原始文本严格 HTML 转义防 XSS。
 */
import { convertLatexToMathMl } from "@myvibe/core/browser";

export function escapeQuizHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function mathHtml(latex: string, display: "block" | "inline"): string {
  try {
    return convertLatexToMathMl(latex.trim(), display);
  } catch {
    return `<code>${escapeQuizHtml(latex)}</code>`;
  }
}

/** 行内渲染：先切出行内代码/行内公式/加粗 token，其余片段纯转义 */
function renderInline(raw: string): string {
  const s = String(raw ?? "");
  const re = /(`[^`\n]+`|\$[^$\n]{1,600}\$|\*\*[^*\n]+\*\*)/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null = null;
  while ((m = re.exec(s)) !== null) {
    out += escapeQuizHtml(s.slice(last, m.index));
    const token = m[0];
    if (token.startsWith("`")) {
      out += `<code class="quiz-inline-code">${escapeQuizHtml(token.slice(1, -1))}</code>`;
    } else if (token.startsWith("$")) {
      out += mathHtml(token.slice(1, -1), "inline");
    } else {
      out += `<strong>${escapeQuizHtml(token.slice(2, -2))}</strong>`;
    }
    last = m.index + token.length;
  }
  return out + escapeQuizHtml(s.slice(last));
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  if (!t.includes("-")) return false;
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(t);
}

function isTableRow(line: string): boolean {
  return line.trim().startsWith("|") && line.trim().endsWith("|") && line.trim().length > 1;
}

function renderMarkdownLines(chunk: string): string {
  const lines = chunk.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    // Markdown 表格
    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const heads = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i]) && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${heads.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${heads.map((_, ci) => `<td>${renderInline(r[ci] ?? "")}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<div class="quiz-table-wrap"><table class="quiz-table">${thead}${tbody}</table></div>`);
      continue;
    }
    // 无序列表
    if (/^\s*[-*]\s+\S/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+\S/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i += 1;
      }
      out.push(`<ul class="quiz-list">${items.map((it) => `<li>${renderInline(it)}</li>`).join("")}</ul>`);
      continue;
    }
    // 有序列表
    if (/^\s*\d+[.、)]\s+\S/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.、)]\s+\S/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.、)]\s+/, ""));
        i += 1;
      }
      out.push(`<ol class="quiz-list">${items.map((it) => `<li>${renderInline(it)}</li>`).join("")}</ol>`);
      continue;
    }
    // 普通段落：聚合连续非空普通行，行间保留换行
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*[-*]\s+\S/.test(lines[i]) &&
      !/^\s*\d+[.、)]\s+\S/.test(lines[i]) &&
      !(isTableRow(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      para.push(lines[i]);
      i += 1;
    }
    out.push(`<p class="quiz-para">${para.map(renderInline).join("<br/>")}</p>`);
  }
  return out.join("");
}

/**
 * 题干/选项/解析/参考答案统一入口。块级代码与块级公式先独立切块，
 * 其余文本按行解析 Markdown 块，行内再做公式/代码/加粗解析。
 */
export function quizRichHtml(text: string): string {
  const source = String(text ?? "");
  const blockRe = /(```[^\n`]*\n?[\s\S]*?```|\$\$[\s\S]*?\$\$)/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null = null;
  while ((m = blockRe.exec(source)) !== null) {
    out += renderMarkdownLines(source.slice(last, m.index));
    const token = m[0];
    if (token.startsWith("```")) {
      const rawBody = token.slice(3, -3);
      const firstNl = rawBody.indexOf("\n");
      const head = firstNl === -1 ? rawBody : rawBody.slice(0, firstNl);
      const langLike = firstNl !== -1 && /^[ \t]*[A-Za-z0-9_+#.-]*[ \t]*$/.test(head);
      const body = (langLike ? rawBody.slice(firstNl + 1) : rawBody).replace(/\n$/, "");
      out += `<pre class="quiz-code-block"><code>${escapeQuizHtml(body)}</code></pre>`;
    } else {
      const latex = token.slice(2, -2);
      out += `<div class="quiz-math-block">${mathHtml(latex, "block")}</div>`;
    }
    last = m.index + token.length;
  }
  out += renderMarkdownLines(source.slice(last));
  return out || `<p class="quiz-para"></p>`;
}
