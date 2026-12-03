/**
 * Markdown 安全渲染器：禁用原始 HTML 标签注入（html: false），支持 GFM 表格与断行渲染。
 */
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: false
});

export function renderMarkdown(source: string): string {
  return md.render(String(source || ""));
}
