/**
 * 纯前端/Node 双端通用零依赖统计图表矢量 `<svg>` 渲染器：
 * 不引用任何 `node:*` 模块，可同时供 `@myvibe/core`（Word/Excel 原生图表）与 `@myvibe/desktop`（Markdown 图表块）直接调用。
 */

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

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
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
