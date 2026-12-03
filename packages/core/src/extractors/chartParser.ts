/**
 * OOXML DrawingML 统计图表解析与零依赖矢量 SVG 渲染引擎：
 * - 支持解析 Word (`word/charts/chart*.xml`) 与 Excel (`xl/charts/chart*.xml`) 原生图表
 * - 同时兼容 MS Office/WPS 写入的 `<c:numCache>/<c:strCache>` 缓存值与 `openpyxl` 写入的 `<c:f>` 单元格区域引用
 * - 支持柱状图 (bar)、横向条形图 (hbar)、折线图 (line)、面积图 (area)、饼图/环形图 (pie/doughnut) 与散点图 (scatter)
 */
import zlib from "node:zlib";
import { parseDocument } from "htmlparser2";

export type StatisticalChartKind = "bar" | "hbar" | "line" | "area" | "pie" | "doughnut" | "scatter";

export interface StatisticalChartSeries {
  name: string;
  values: number[];
  xValues?: number[];
  kindOverride?: "bar" | "line";
}

export interface StatisticalChartSpec {
  title: string;
  kind: StatisticalChartKind;
  categories: string[];
  series: StatisticalChartSeries[];
}

export interface RenderedChartItem {
  title: string;
  chartType: StatisticalChartKind;
  svg: string;
}

interface XmlNode {
  type?: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: XmlNode[];
}

const CHART_PALETTE = [
  "#1e293b",
  "#2563eb",
  "#0d9488",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0284c7",
  "#4f46e5"
];

function escapeSvg(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function localTag(name = ""): string {
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function findFirst(node: XmlNode | undefined, targetLocal: string): XmlNode | undefined {
  if (!node || !node.children) return undefined;
  for (const child of node.children) {
    if (child.type === "tag") {
      if (localTag(child.name) === targetLocal) return child;
      const nested = findFirst(child, targetLocal);
      if (nested) return nested;
    }
  }
  return undefined;
}

function findDirectChildren(node: XmlNode | undefined, targetLocal: string): XmlNode[] {
  if (!node || !node.children) return [];
  return node.children.filter((c) => c.type === "tag" && localTag(c.name) === targetLocal);
}

function collectAllByTag(node: XmlNode | undefined, targetLocal: string, out: XmlNode[] = []): XmlNode[] {
  if (!node || !node.children) return out;
  for (const child of node.children) {
    if (child.type === "tag") {
      if (localTag(child.name) === targetLocal) out.push(child);
      collectAllByTag(child, targetLocal, out);
    }
  }
  return out;
}

function collectText(node: XmlNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.data || "";
  return (node.children || []).map(collectText).join("");
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

/** 从 ZIP 二进制 Buffer 解压全部文本条目（纯内存零落盘） */
export function readZipEntriesMap(zipBuf: Buffer): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  const minEocd = 22;
  if (zipBuf.length < minEocd || zipBuf.readUInt32LE(0) !== 0x04034b50) return map;

  let eocdOffset = -1;
  const searchStart = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - minEocd; i >= searchStart; i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return map;

  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const cdEnd = Math.min(zipBuf.length, cdOffset + cdSize);

  let ptr = cdOffset;
  while (ptr + 46 <= cdEnd) {
    if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compMethod = zipBuf.readUInt16LE(ptr + 10);
    const compSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localOffset = zipBuf.readUInt32LE(ptr + 42);

    const name = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > zipBuf.length) continue;
    const lNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const lExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuf.length) continue;

    const slice = zipBuf.subarray(dataStart, dataEnd);
    try {
      if (compMethod === 0) {
        map.set(name, slice);
      } else if (compMethod === 8) {
        map.set(name, zlib.inflateRawSync(slice));
      }
    } catch {
      // 跳过损坏的单条目
    }
  }
  return map;
}

export type CellRangeResolver = (formulaRef: string) => string[];

function readCachePoints(cacheNode: XmlNode | undefined): string[] {
  if (!cacheNode) return [];
  const pts = collectAllByTag(cacheNode, "pt");
  if (pts.length === 0) return [];
  const indexed: Array<{ idx: number; val: string }> = [];
  pts.forEach((pt, i) => {
    const idxAttr = Number(pt.attribs?.idx ?? i);
    const vNode = findFirst(pt, "v");
    indexed.push({ idx: Number.isNaN(idxAttr) ? i : idxAttr, val: collectText(vNode).trim() });
  });
  indexed.sort((a, b) => a.idx - b.idx);
  return indexed.map((p) => p.val);
}

function resolveDataSequence(container: XmlNode | undefined, resolver?: CellRangeResolver): string[] {
  if (!container) return [];
  const strCache = findFirst(container, "strCache");
  if (strCache) {
    const vals = readCachePoints(strCache);
    if (vals.length > 0) return vals;
  }
  const numCache = findFirst(container, "numCache");
  if (numCache) {
    const vals = readCachePoints(numCache);
    if (vals.length > 0) return vals;
  }
  const lit = findFirst(container, "strLit") || findFirst(container, "numLit");
  if (lit) {
    const vals = readCachePoints(lit);
    if (vals.length > 0) return vals;
  }
  if (resolver) {
    const fNode = findFirst(container, "f");
    const ref = collectText(fNode).trim();
    if (ref) return resolver(ref);
  }
  return [];
}

/** 解析单个 OOXML `chart*.xml` 内容为统一图表模型 */
export function parseOoxmlChartXml(xml: string, resolver?: CellRangeResolver): StatisticalChartSpec | null {
  const doc = parseDocument(xml, { xmlMode: true }) as unknown as XmlNode;
  const chartNode = findFirst(doc, "chart");
  if (!chartNode) return null;

  const titleNode = findFirst(chartNode, "title");
  const titleTexts = collectAllByTag(titleNode, "t")
    .map((t) => collectText(t))
    .join("")
    .trim();

  const plotArea = findFirst(chartNode, "plotArea");
  if (!plotArea || !plotArea.children) return null;

  const chartTagMap: Record<string, StatisticalChartKind> = {
    barChart: "bar",
    bar3DChart: "bar",
    lineChart: "line",
    line3DChart: "line",
    areaChart: "area",
    area3DChart: "area",
    pieChart: "pie",
    pie3DChart: "pie",
    doughnutChart: "doughnut",
    scatterChart: "scatter"
  };

  let primaryKind: StatisticalChartKind | null = null;
  let categories: string[] = [];
  const series: StatisticalChartSeries[] = [];

  for (const child of plotArea.children) {
    if (child.type !== "tag") continue;
    const lName = localTag(child.name);
    const mapped = chartTagMap[lName];
    if (!mapped) continue;

    let subKind: StatisticalChartKind = mapped;
    if (mapped === "bar") {
      const barDir = findFirst(child, "barDir");
      const dirVal = barDir?.attribs?.val || barDir?.attribs?.["c:val"] || "col";
      if (dirVal === "bar") subKind = "hbar";
    }
    if (!primaryKind) primaryKind = subKind;

    const serNodes = findDirectChildren(child, "ser");
    serNodes.forEach((ser, sIdx) => {
      const txNode = findFirst(ser, "tx");
      let serName = resolveDataSequence(txNode, resolver)[0] || "";
      if (!serName && txNode) {
        const vNode = findFirst(txNode, "v");
        serName = collectText(vNode).trim();
      }
      if (!serName) serName = `系列 ${series.length + sIdx + 1}`;

      if (subKind === "scatter") {
        const xRaw = resolveDataSequence(findFirst(ser, "xVal"), resolver);
        const yRaw = resolveDataSequence(findFirst(ser, "yVal"), resolver);
        const xValues = xRaw.map((v, i) => {
          const n = Number(v);
          return Number.isFinite(n) ? n : i + 1;
        });
        const values = yRaw.map((v) => {
          const n = Number(v);
          return Number.isFinite(n) ? n : 0;
        });
        if (values.length > 0) {
          series.push({ name: serName, values, xValues });
        }
        return;
      }

      const catRaw = resolveDataSequence(findFirst(ser, "cat"), resolver);
      if (categories.length === 0 && catRaw.length > 0) {
        categories = catRaw;
      }
      const valRaw = resolveDataSequence(findFirst(ser, "val"), resolver);
      const values = valRaw.map((v) => {
        const n = Number(String(v).replace(/[,%]/g, ""));
        return Number.isFinite(n) ? n : 0;
      });
      if (values.length > 0) {
        series.push({
          name: serName,
          values,
          kindOverride: subKind === "line" ? "line" : subKind === "bar" ? "bar" : undefined
        });
      }
    });
  }

  if (!primaryKind || series.length === 0) return null;
  const maxPoints = Math.max(...series.map((s) => s.values.length));
  if (categories.length === 0) {
    categories = Array.from({ length: maxPoints }, (_, i) => `${i + 1}`);
  }

  return {
    title: titleTexts || series[0]?.name || "统计图表",
    kind: primaryKind,
    categories,
    series
  };
}

/** 将统一统计图表模型渲染为高清晰度响应式矢量 `<svg>` */
export function renderStatisticalChartSvg(spec: StatisticalChartSpec): string {
  const width = 640;
  const height = spec.kind === "hbar" ? Math.max(260, spec.categories.length * 34 + 90) : 310;
  const title = escapeSvg(spec.title || "统计图表");

  if (spec.kind === "pie" || spec.kind === "doughnut") {
    const vals = spec.series[0]?.values.map((v) => Math.max(0, v)) || [];
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = 195;
    const cy = 168;
    const r = 92;
    const innerR = spec.kind === "doughnut" ? 48 : 0;

    let angle = -Math.PI / 2;
    const slices: string[] = [];
    const legends: string[] = [];

    vals.forEach((v, idx) => {
      const frac = v / total;
      const sweep = frac * Math.PI * 2;
      const endAngle = angle + sweep;
      const color = CHART_PALETTE[idx % CHART_PALETTE.length];
      const label = escapeSvg(spec.categories[idx] || `项 ${idx + 1}`);
      const pct = `${(frac * 100).toFixed(1)}%`;

      if (vals.length === 1 || frac >= 0.9999) {
        slices.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />`);
      } else if (frac > 0) {
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(endAngle);
        const y2 = cy + r * Math.sin(endAngle);
        const largeArc = sweep > Math.PI ? 1 : 0;
        slices.push(
          `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}" stroke="#ffffff" stroke-width="1.5" />`
        );
      }

      if (idx < 8) {
        const ly = 74 + idx * 26;
        legends.push(
          `<rect x="342" y="${ly - 9}" width="10" height="10" rx="2" fill="${color}" />`,
          `<text x="358" y="${ly}" font-size="12" fill="#1e293b">${label}</text>`,
          `<text x="606" y="${ly}" font-size="12" fill="#64748b" text-anchor="end">${formatNum(v)} (${pct})</text>`
        );
      }
      angle = endAngle;
    });

    if (innerR > 0) {
      slices.push(
        `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#ffffff" />`,
        `<text x="${cx}" y="${cy + 4}" font-size="12" font-weight="600" fill="#1e293b" text-anchor="middle">总计 ${formatNum(total)}</text>`
      );
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="myvibe-chart-svg">
      <rect width="${width}" height="${height}" rx="10" fill="#ffffff" stroke="#e6e8ec" />
      <text x="22" y="32" font-size="14" font-weight="600" fill="#121721">${title}</text>
      ${slices.join("")}
      ${legends.join("")}
    </svg>`;
  }

  if (spec.kind === "hbar") {
    const padL = 112;
    const padR = 52;
    const padT = 52;
    const plotW = width - padL - padR;
    const vals = spec.series[0]?.values || [];
    const maxVal = Math.max(1, ...vals.map((v) => Math.abs(v)));
    const rowH = 28;
    const bars = vals.map((v, i) => {
      const y = padT + i * (rowH + 6);
      const w = Math.max(2, (Math.max(0, v) / maxVal) * plotW);
      const label = escapeSvg((spec.categories[i] || `${i + 1}`).slice(0, 14));
      const color = CHART_PALETTE[0];
      return [
        `<text x="${padL - 10}" y="${y + 16}" font-size="11.5" fill="#475569" text-anchor="end">${label}</text>`,
        `<rect x="${padL}" y="${y + 3}" width="${w.toFixed(1)}" height="18" rx="4" fill="${color}" />`,
        `<text x="${(padL + w + 6).toFixed(1)}" y="${y + 16}" font-size="11" fill="#334155">${formatNum(v)}</text>`
      ].join("");
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="myvibe-chart-svg">
      <rect width="${width}" height="${height}" rx="10" fill="#ffffff" stroke="#e6e8ec" />
      <text x="22" y="30" font-size="14" font-weight="600" fill="#121721">${title}</text>
      <line x1="${padL}" y1="${padT - 4}" x2="${padL}" y2="${height - 20}" stroke="#cbd5e1" />
      ${bars.join("")}
    </svg>`;
  }

  // 直角坐标系：bar / line / area / scatter（含柱线组合图）
  const padL = 56;
  const padR = 26;
  const padT = 56;
  const padB = 48;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allY = spec.series.flatMap((s) => s.values);
  const rawMin = Math.min(0, ...allY);
  const rawMax = Math.max(1, ...allY);
  const ySpan = rawMax - rawMin || 1;
  const yMax = rawMax + ySpan * 0.1;
  const yMin = rawMin < 0 ? rawMin - ySpan * 0.08 : 0;
  const toY = (v: number) => padT + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;
  const zeroY = toY(0);

  const grids: string[] = [];
  const ticks = 4;
  for (let t = 0; t <= ticks; t += 1) {
    const val = yMin + ((yMax - yMin) * t) / ticks;
    const y = toY(val);
    grids.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#eef0f4" stroke-dasharray="${t === 0 ? "none" : "3 3"}" />`,
      `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" font-size="10.5" fill="#64748b" text-anchor="end">${formatNum(val)}</text>`
    );
  }

  const legendItems = spec.series.slice(0, 5).map((s, idx) => {
    const lx = width - padR - (spec.series.slice(0, 5).length - idx) * 96;
    const color = CHART_PALETTE[idx % CHART_PALETTE.length];
    return `<g><rect x="${lx}" y="19" width="10" height="10" rx="2" fill="${color}" /><text x="${lx + 14}" y="28" font-size="11" fill="#475569">${escapeSvg(s.name.slice(0, 9))}</text></g>`;
  });

  if (spec.kind === "scatter") {
    const allX = spec.series.flatMap((s) => s.xValues || s.values.map((_, i) => i + 1));
    const xMin = Math.min(...allX, 0);
    const xMax = Math.max(...allX, 1);
    const toX = (v: number) => padL + ((v - xMin) / (xMax - xMin || 1)) * plotW;

    const dots = spec.series.flatMap((s, sIdx) => {
      const color = CHART_PALETTE[sIdx % CHART_PALETTE.length];
      return s.values.map((yv, i) => {
        const xv = s.xValues?.[i] ?? i + 1;
        return `<circle cx="${toX(xv).toFixed(1)}" cy="${toY(yv).toFixed(1)}" r="4.2" fill="${color}" fill-opacity="0.82" stroke="#ffffff" stroke-width="1" />`;
      });
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="myvibe-chart-svg">
      <rect width="${width}" height="${height}" rx="10" fill="#ffffff" stroke="#e6e8ec" />
      <text x="22" y="30" font-size="14" font-weight="600" fill="#121721">${title}</text>
      ${legendItems.join("")}
      ${grids.join("")}
      ${dots.join("")}
    </svg>`;
  }

  const nCats = Math.max(1, spec.categories.length);
  const groupW = plotW / nCats;
  const xLabels = spec.categories.map((cat, idx) => {
    const skip = nCats > 12 ? Math.ceil(nCats / 10) : 1;
    if (idx % skip !== 0) return "";
    const cx = padL + groupW * (idx + 0.5);
    return `<text x="${cx.toFixed(1)}" y="${height - 18}" font-size="10.5" fill="#475569" text-anchor="middle">${escapeSvg(String(cat).slice(0, 10))}</text>`;
  });

  const shapes: string[] = [];
  const barSeries = spec.series.filter((s) => (s.kindOverride || spec.kind) === "bar");
  const barCount = Math.max(1, barSeries.length);

  let barRank = 0;
  spec.series.forEach((s, sIdx) => {
    const color = CHART_PALETTE[sIdx % CHART_PALETTE.length];
    const mode = s.kindOverride || spec.kind;

    if (mode === "bar") {
      const usableW = Math.min(groupW * 0.72, barCount * 28);
      const singleW = Math.max(4, usableW / barCount - 2);
      const startOffset = (groupW - usableW) / 2 + barRank * (singleW + 2);
      barRank += 1;

      s.values.forEach((v, i) => {
        if (i >= nCats) return;
        const x = padL + i * groupW + startOffset;
        const y = v >= 0 ? toY(v) : zeroY;
        const h = Math.max(1.5, Math.abs(zeroY - toY(v)));
        shapes.push(
          `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${singleW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${color}" />`
        );
        if (nCats <= 10 && barCount <= 2) {
          shapes.push(
            `<text x="${(x + singleW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" font-size="10" fill="#475569" text-anchor="middle">${formatNum(v)}</text>`
          );
        }
      });
      return;
    }

    const pts = s.values
      .slice(0, nCats)
      .map((v, i) => ({ x: padL + groupW * (i + 0.5), y: toY(v), v }));
    if (pts.length === 0) return;

    const polyPoints = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    if (mode === "area" && pts.length >= 2) {
      const areaPath = `M ${pts[0].x.toFixed(1)} ${zeroY.toFixed(1)} L ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L ")} L ${pts[pts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} Z`;
      shapes.push(`<path d="${areaPath}" fill="${color}" fill-opacity="0.14" />`);
    }
    shapes.push(
      `<polyline fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${polyPoints}" />`
    );
    pts.forEach((p) => {
      shapes.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#ffffff" stroke="${color}" stroke-width="2" />`);
    });
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="myvibe-chart-svg">
    <rect width="${width}" height="${height}" rx="10" fill="#ffffff" stroke="#e6e8ec" />
    <text x="22" y="30" font-size="14" font-weight="600" fill="#121721">${title}</text>
    ${legendItems.join("")}
    ${grids.join("")}
    ${shapes.join("")}
    ${xLabels.join("")}
  </svg>`;
}

function parseRelsMap(relsXml: string): Map<string, string> {
  const map = new Map<string, string>();
  const doc = parseDocument(relsXml, { xmlMode: true }) as unknown as XmlNode;
  const rels = collectAllByTag(doc, "Relationship");
  for (const r of rels) {
    const id = r.attribs?.Id;
    const target = r.attribs?.Target;
    if (id && target) {
      map.set(id, target);
    }
  }
  return map;
}

function normalizeZipPath(baseDir: string, relTarget: string): string {
  if (relTarget.startsWith("/")) return relTarget.slice(1);
  const stack = baseDir.split("/").filter(Boolean);
  for (const seg of relTarget.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") stack.pop();
    else stack.push(seg);
  }
  return stack.join("/");
}

/** 提取 `.docx` 中关联在 `word/document.xml` 内的全部统计图表，按 `rId` 返回渲染好的 SVG 映射 */
export function extractDocxChartSvgByRelId(docxBuf: Buffer): Map<string, RenderedChartItem> {
  const result = new Map<string, RenderedChartItem>();
  const entries = readZipEntriesMap(docxBuf);
  const relsBuf = entries.get("word/_rels/document.xml.rels");
  if (!relsBuf) return result;

  const rels = parseRelsMap(relsBuf.toString("utf8"));
  for (const [rId, target] of rels.entries()) {
    if (!/chart/i.test(target)) continue;
    const chartPath = normalizeZipPath("word", target);
    const chartBuf = entries.get(chartPath);
    if (!chartBuf) continue;
    const spec = parseOoxmlChartXml(chartBuf.toString("utf8"));
    if (spec) {
      result.set(rId, {
        title: spec.title,
        chartType: spec.kind,
        svg: renderStatisticalChartSvg(spec)
      });
    }
  }
  return result;
}

/** 提取 `.xlsx` 各工作表内嵌的统计图表，自动回溯 `<c:f>` 工作表单元格范围或缓存数值 */
export function extractXlsxChartsBySheetName(
  xlsxBuf: Buffer,
  resolver?: CellRangeResolver
): Map<string, RenderedChartItem[]> {
  const sheetCharts = new Map<string, RenderedChartItem[]>();
  const entries = readZipEntriesMap(xlsxBuf);
  const wbBuf = entries.get("xl/workbook.xml");
  const wbRelsBuf = entries.get("xl/_rels/workbook.xml.rels");
  if (!wbBuf || !wbRelsBuf) return sheetCharts;

  const wbRels = parseRelsMap(wbRelsBuf.toString("utf8"));
  const wbDoc = parseDocument(wbBuf.toString("utf8"), { xmlMode: true }) as unknown as XmlNode;
  const sheetNodes = collectAllByTag(wbDoc, "sheet");

  for (const sh of sheetNodes) {
    const sheetName = sh.attribs?.name;
    const rId = sh.attribs?.["r:id"] || sh.attribs?.id;
    if (!sheetName || !rId) continue;

    const sheetTarget = wbRels.get(rId);
    if (!sheetTarget) continue;
    const sheetXmlPath = normalizeZipPath("xl", sheetTarget);
    const sheetDir = sheetXmlPath.slice(0, sheetXmlPath.lastIndexOf("/"));
    const sheetFile = sheetXmlPath.slice(sheetXmlPath.lastIndexOf("/") + 1);
    const sheetRelsBuf = entries.get(`${sheetDir}/_rels/${sheetFile}.rels`);
    if (!sheetRelsBuf) continue;

    const sheetRels = parseRelsMap(sheetRelsBuf.toString("utf8"));
    const items: RenderedChartItem[] = [];

    for (const [, drawTarget] of sheetRels.entries()) {
      if (!/drawing/i.test(drawTarget)) continue;
      const drawPath = normalizeZipPath(sheetDir, drawTarget);
      const drawDir = drawPath.slice(0, drawPath.lastIndexOf("/"));
      const drawFile = drawPath.slice(drawPath.lastIndexOf("/") + 1);
      const drawRelsBuf = entries.get(`${drawDir}/_rels/${drawFile}.rels`);
      if (!drawRelsBuf) continue;

      const drawRels = parseRelsMap(drawRelsBuf.toString("utf8"));
      for (const [, chartTarget] of drawRels.entries()) {
        if (!/chart/i.test(chartTarget)) continue;
        const chartPath = normalizeZipPath(drawDir, chartTarget);
        const chartBuf = entries.get(chartPath);
        if (!chartBuf) continue;
        const spec = parseOoxmlChartXml(chartBuf.toString("utf8"), resolver);
        if (spec) {
          items.push({
            title: spec.title,
            chartType: spec.kind,
            svg: renderStatisticalChartSvg(spec)
          });
        }
      }
    }

    if (items.length > 0) {
      sheetCharts.set(sheetName, items);
    }
  }

  return sheetCharts;
}
