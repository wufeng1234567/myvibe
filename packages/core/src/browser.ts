/**
 * `@myvibe/core/browser` 纯浏览器安全子出口：
 * 仅导出零 `node:*` 依赖的纯计算渲染模块（LaTeX → MathML 编译器与统计图表 SVG 渲染器），
 * 供桌面端渲染进程与 Web 调试模式直接按需引入。
 */
export {
  renderStatisticalChartSvg,
  type StatisticalChartKind,
  type StatisticalChartSeries,
  type StatisticalChartSpec
} from "./extractors/chartSvgRenderer.js";
export { convertLatexToMathMl } from "./extractors/latexToMathMl.js";
export {
  NOTE_DOMAINS,
  NOTE_DOMAIN_LABELS,
  formatNoteDomainLabel,
  inferNoteDomain,
  normalizeNoteDomain,
  normalizeNoteProjects,
  sanitizeNoteTags
} from "./bricks/noteTaxonomy.js";
