/**
 * Markdown 安全渲染器：禁用原始 HTML 标签注入（html: false），用于规则笔记与轻文本预览。
 */
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true
});

export function renderMarkdown(source: string): string {
  return md.render(String(source || ""));
}
