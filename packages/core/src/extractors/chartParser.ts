/**
 * OOXML DrawingML 统计图表解析与零依赖矢量 SVG 渲染引擎：
 * - 支持解析 Word (`word/charts/chart*.xml`) 与 Excel (`xl/charts/chart*.xml`) 原生图表
 * - 同时兼容 MS Office/WPS 写入的 `<c:numCache>/<c:strCache>` 缓存值与 `openpyxl` 写入的 `<c:f>` 单元格区域引用
 * - 支持柱状图 (bar)、横向条形图 (hbar)、折线图 (line)、面积图 (area)、饼图/环形图 (pie/doughnut) 与散点图 (scatter)
 */
import zlib from "node:zlib";
import { parseDocument } from "htmlparser2";
import {
  renderStatisticalChartSvg,
  type StatisticalChartKind,
  type StatisticalChartSeries,
  type StatisticalChartSpec
} from "./chartSvgRenderer.js";

export {
  renderStatisticalChartSvg,
  type StatisticalChartKind,
  type StatisticalChartSeries,
  type StatisticalChartSpec
};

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

/** 从 ZIP 二进制 Buffer 按需解压条目（纯内存零落盘；传入 filter 时跳过未匹配大体积二进制条目） */
export function readZipEntriesMap(
  zipBuf: Buffer,
  filter?: (name: string) => boolean
): Map<string, Buffer> {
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

    const flags = zipBuf.readUInt16LE(ptr + 8);
    const rawNameBuf = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen);
    const name =
      (flags & 0x0800) !== 0
        ? rawNameBuf.toString("utf8")
        : (() => {
            const u8 = rawNameBuf.toString("utf8");
            if (!u8.includes("\ufffd")) return u8;
            try {
              return new TextDecoder("gbk").decode(rawNameBuf);
            } catch {
              return u8;
            }
          })();
    ptr += 46 + nameLen + extraLen + commentLen;

    if (filter && !filter(name)) continue;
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
