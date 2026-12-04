/**
 * Markdown 增强安全渲染器：
 * - 禁用原始 HTML 注入（`html: false`），杜绝脚本风险
 * - 支持行内公式 `$...$` / `\(...\)` 与块级公式 `$$...$$` / `\[...\]` 编译为原生 W3C `<math>` MathML
 * - 支持 ` ```chart ` 统计图表代码块（JSON 描述柱状/条形/折线/面积/饼图/环形/散点图）直出矢量 `<svg>`
 * - 放行安全的 `data:image/(png|jpeg|gif|webp|svg+xml)` 内嵌图片并保持 GFM 表格完整渲染
 */
import {
  convertLatexToMathMl,
  renderStatisticalChartSvg,
  type StatisticalChartSpec
} from "@myvibe/core/browser";
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: false
});

const defaultValidateLink = md.validateLink.bind(md);
md.validateLink = (url: string): boolean => {
  const trimmed = String(url || "").trim();
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(trimmed)) {
    return true;
  }
  return defaultValidateLink(trimmed);
};

// 仅允许内嵌 <img> 消费安全 base64 位图，禁止 <a> 超链接携带任何 data: 协议
const defaultLinkOpen =
  md.renderer.rules.link_open ||
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const href = String(token.attrGet("href") || "");
  if (/^\s*data:/i.test(href)) {
    token.attrSet("href", "#");
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const defaultImage =
  md.renderer.rules.image ||
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const src = String(token.attrGet("src") || "").trim();
  const resolver = (env as { resolveImageSrc?: (src: string) => string } | undefined)?.resolveImageSrc;
  if (
    src &&
    !/^(?:data:|https?:|myvibe-asset:|blob:|\/)/i.test(src) &&
    typeof resolver === "function"
  ) {
    const resolved = resolver(src);
    if (resolved) {
      token.attrSet("src", resolved);
    }
  }
  return defaultImage(tokens, idx, options, env, self);
};

const defaultFence =
  md.renderer.rules.fence ||
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const info = (token.info || "").trim().toLowerCase();
  if (info === "chart" || info === "json chart" || info === "myvibe-chart") {
    try {
      const parsed = JSON.parse(token.content) as Partial<StatisticalChartSpec>;
      if (parsed && Array.isArray(parsed.series) && parsed.series.length > 0) {
        const spec: StatisticalChartSpec = {
          title: String(parsed.title || "统计图表"),
          kind: parsed.kind || "bar",
          categories: Array.isArray(parsed.categories) ? parsed.categories.map(String) : [],
          series: parsed.series
        };
        return `<figure class="doc-chart-figure">${renderStatisticalChartSvg(spec)}</figure>`;
      }
    } catch {
      // JSON 语法未写完时回退普通代码块显示，避免编辑实时预览报错闪烁
    }
  }
  return defaultFence(tokens, idx, options, env, self);
};

export interface RenderMarkdownOptions {
  /** 可选：将相对路径图片（如 `./assets/chart.png`）改写为受控本地流 URL */
  resolveImageSrc?: (src: string) => string;
}

/** 在不触碰代码块与行内代码的前提下提取公式占位符，渲染完成后回填 MathML */
export function renderMarkdown(source: string, opts?: RenderMarkdownOptions): string {
  const raw = String(source || "");
  if (!raw.trim()) return "";

  const mathPlaceholders = new Map<string, string>();
  const codeProtections = new Map<string, string>();
  let codeSeq = 0;
  let mathSeq = 0;

  // 1. 先保护围栏代码块与行内反引号代码，避免代码中的 `$` 被误判为数学公式
  let staged = raw.replace(/```[\s\S]*?```|`[^`\n]+`/g, (codeSegment) => {
    const key = `@@MV_CODE_HOLD_${codeSeq++}@@`;
    codeProtections.set(key, codeSegment);
    return key;
  });

  // 2. 提取块级公式 $$...$$ 与 \[...\]
  staged = staged.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_, g1, g2) => {
    const expr = String(g1 ?? g2 ?? "").trim();
    if (!expr) return "";
    const key = `@@MV_MATH_BLOCK_${mathSeq++}@@`;
    mathPlaceholders.set(key, `<div class="md-math-block">${convertLatexToMathMl(expr, "block")}</div>`);
    return `\n\n${key}\n\n`;
  });

  // 3. 提取行内公式 \(...\) 与严格边界的 $...$（排除 $100 等货币数字）
  staged = staged.replace(/\\\(([^\n]+?)\\\)|(?<!\$)\$(?!\s)([^\n$]+?)(?<!\s)\$(?!\d)/g, (_, p1, p2) => {
    const expr = String(p1 ?? p2 ?? "").trim();
    if (!expr) return "";
    const key = `@@MV_MATH_INLINE_${mathSeq++}@@`;
    mathPlaceholders.set(key, convertLatexToMathMl(expr, "inline"));
    return key;
  });

  // 4. 还原受保护的代码块交给 markdown-it 正常高亮转义
  if (codeProtections.size > 0) {
    staged = staged.replace(/@@MV_CODE_HOLD_\d+@@/g, (k) => codeProtections.get(k) || k);
  }

  let html = md.render(staged, opts?.resolveImageSrc ? { resolveImageSrc: opts.resolveImageSrc } : {});

  // 5. 回填安全编译后的原生 MathML 节点
  if (mathPlaceholders.size > 0) {
    html = html.replace(/<p>\s*(@@MV_MATH_BLOCK_\d+@@)\s*<\/p>/g, "$1");
    html = html.replace(/@@MV_MATH_(?:BLOCK|INLINE)_\d+@@/g, (k) => mathPlaceholders.get(k) || "");
  }

  return html;
}
