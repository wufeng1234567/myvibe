/**
 * 81 项多格式边缘与实战综合夹具全量回归测试网：
 * - 本地存在 `fixtures/samples/` 时，直接对全部 81 个真实样板文件并发跑通 `extractFileText` + `buildVaultRichPreview`
 * - CI 或无二进制样板环境时，按 `fixtures/manifest.json` 在临时目录纯 Node 动态合成等价样板并执行同一套严格断言
 * - 额外覆盖：损坏文件结构化 `errorMessage`、恶意 HTML/SVG 脚本剥离、Word OMML 公式与内嵌图片/统计图表、Excel 合并单元格/无缓存公式求值/多类型统计图表、单文件 `.gz` 清单与 300 条目归档截断
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";
import {
  buildRar5StoreBuffer,
  buildVaultRichPreview,
  buildZipBuffer,
  closeAllDatabases,
  extractFileText,
  generateFormattedFile,
  scanSensitivePatterns
} from "../src/index.js";

interface FixtureManifestItem {
  id: string;
  relPath: string;
  group: string;
  ext: string;
  category: string;
  expectKind: string | null;
  expectStatus: string | null;
  purpose: string;
  priority: string;
}

interface FixtureManifest {
  count: number;
  items: FixtureManifestItem[];
}

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, "..", "..", "..", "..");
const FIXTURES_ROOT = path.join(REPO_ROOT, "fixtures");
const MANIFEST_PATH = path.join(FIXTURES_ROOT, "manifest.json");

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function buildDocxWithOptionalOmml(
  bodyText: string,
  opts: {
    includeOmml?: boolean;
    includeImage?: boolean;
    includeChart?: boolean;
    includeMergedTable?: boolean;
  } = {}
): Buffer {
  const { includeOmml = false, includeImage = false, includeChart = false, includeMergedTable = false } = opts;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  ${includeChart ? '<Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>' : ""}
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${includeImage ? '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' : ""}
  ${includeChart ? '<Relationship Id="rIdMvChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/>' : ""}
</Relationships>`;

  const ommlXml = includeOmml
    ? `<m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>x+y</m:t></m:r></m:num><m:den><m:rad><m:e><m:r><m:t>z</m:t></m:r></m:e></m:rad></m:den></m:f></m:oMath></m:oMathPara>`
    : "";

  const imgXml = includeImage
    ? `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="914400" cy="914400"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdImg1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    : "";

  const tblXml = includeMergedTable
    ? `<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>汇总合并表头</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>华东区</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1860</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:p><w:r><w:t>1420</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`
    : includeImage
      ? `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>指标</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>得分</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`
      : "";

  const chartDrawingXml = includeChart
    ? `<w:p><w:r><w:drawing><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdMvChart1"/></w:drawing></w:r></w:p>`
    : "";

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    <w:p><w:r><w:t>${bodyText}</w:t></w:r></w:p>
    <w:p>${ommlXml}</w:p>
    ${imgXml}
    ${tblXml}
    ${chartDrawingXml}
  </w:body>
</w:document>`;

  const entries = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rels, "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(docRels, "utf8") },
    { name: "word/document.xml", data: Buffer.from(docXml, "utf8") }
  ];

  if (includeImage) {
    entries.push({ name: "word/media/image1.png", data: Buffer.from(TINY_PNG_BASE64, "base64") });
  }
  if (includeChart) {
    const chartXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>季度营收统计图</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:barChart>
        <c:barDir val="col"/>
        <c:ser>
          <c:tx><c:v>营收</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>1280</c:v></c:pt><c:pt idx="1"><c:v>1650</c:v></c:pt></c:numCache></c:strRef></c:val>
        </c:ser>
      </c:barChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`;
    entries.push({ name: "word/charts/chart1.xml", data: Buffer.from(chartXml, "utf8") });
  }

  return buildZipBuffer(entries);
}

function buildSyntheticDashboardXlsx(): Buffer {
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ["2026 年度各季度营收、成本与利润统计总表（万元）", "", "", "", ""],
    ["季度", "营业收入", "研发投入", "营业成本", "净利润"],
    ["2026-Q1", 1280, 260, 710, ""],
    ["2026-Q2", 1650, 310, 895, ""],
    ["2026-Q3", 1920, 350, 1010, ""],
    ["2026-Q4", 2460, 420, 1260, ""],
    ["全年合计", "", "", "", ""],
    ["季度均值", "", "", "", ""]
  ]);
  ws1["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }];
  ws1.E3 = { t: "n", f: "B3-C3-D3" } as XLSX.CellObject;
  ws1.E4 = { t: "n", f: "B4-C4-D4" } as XLSX.CellObject;
  ws1.E5 = { t: "n", f: "B5-C5-D5" } as XLSX.CellObject;
  ws1.E6 = { t: "n", f: "B6-C6-D6" } as XLSX.CellObject;
  ws1.B7 = { t: "n", f: "SUM(B3:B6)" } as XLSX.CellObject;
  ws1.E7 = { t: "n", f: "SUM(E3:E6)" } as XLSX.CellObject;
  ws1.B8 = { t: "n", f: "AVERAGE(B3:B6)" } as XLSX.CellObject;
  XLSX.utils.book_append_sheet(wb, ws1, "年度经营总览");

  const ws2 = XLSX.utils.aoa_to_sheet([
    ["核心产品线年度营收结构分析", "", ""],
    ["产品线", "年度营收(万)", "毛利率(%)"],
    ["企业版订阅", 3420, 82.5],
    ["私有化部署", 2190, 68.0]
  ]);
  ws2["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
  XLSX.utils.book_append_sheet(wb, ws2, "产品线占比");

  const ws3 = XLSX.utils.aoa_to_sheet([
    ["周次", "活跃留存数", "响应耗时ms", "转化率"],
    ["第1周", 980, 12, 9.4],
    ["第2周", 910, 18, 8.9]
  ]);
  XLSX.utils.book_append_sheet(wb, ws3, "留存面积与散点");

  const baseBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  // 读取 SheetJS 生成的 ZIP 条目并注入真实 OOXML drawing + chart1..5.xml
  const entries = new Map<string, Buffer>();
  const eocdSearch = Math.max(0, baseBuf.length - 65557);
  let eocd = -1;
  for (let i = baseBuf.length - 22; i >= eocdSearch; i -= 1) {
    if (baseBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  const cdSize = baseBuf.readUInt32LE(eocd + 12);
  const cdOff = baseBuf.readUInt32LE(eocd + 16);
  let p = cdOff;
  while (p + 46 <= cdOff + cdSize) {
    if (baseBuf.readUInt32LE(p) !== 0x02014b50) break;
    const method = baseBuf.readUInt16LE(p + 10);
    const cSize = baseBuf.readUInt32LE(p + 20);
    const nLen = baseBuf.readUInt16LE(p + 28);
    const xLen = baseBuf.readUInt16LE(p + 30);
    const mLen = baseBuf.readUInt16LE(p + 32);
    const lOff = baseBuf.readUInt32LE(p + 42);
    const name = baseBuf.subarray(p + 46, p + 46 + nLen).toString("utf8");
    p += 46 + nLen + xLen + mLen;
    const lnLen = baseBuf.readUInt16LE(lOff + 26);
    const lxLen = baseBuf.readUInt16LE(lOff + 28);
    const slice = baseBuf.subarray(lOff + 30 + lnLen + lxLen, lOff + 30 + lnLen + lxLen + cSize);
    entries.set(name, method === 8 ? zlib.inflateRawSync(slice) : Buffer.from(slice));
  }

  const mkSimpleChart = (title: string, tag: string, isScatter = false) =>
    Buffer.from(
      isScatter
        ? `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:title><c:tx><c:v>${title}</c:v></c:tx></c:title><c:plotArea><c:scatterChart><c:ser><c:tx><c:v>S1</c:v></c:tx><c:xVal><c:numRef><c:f>'留存面积与散点'!$C$2:$C$3</c:f></c:numRef></c:xVal><c:yVal><c:numRef><c:f>'留存面积与散点'!$D$2:$D$3</c:f></c:numRef></c:yVal></c:ser></c:scatterChart></c:plotArea></c:chart></c:chartSpace>`
        : `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:title><c:tx><c:v>${title}</c:v></c:tx></c:title><c:plotArea><c:${tag}>${tag === "barChart" ? '<c:barDir val="col"/>' : ""}<c:ser><c:tx><c:v>指标</c:v></c:tx><c:cat><c:strRef><c:f>'年度经营总览'!$A$3:$A$6</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>'年度经营总览'!$E$3:$E$6</c:f></c:numRef></c:val></c:ser></c:${tag}></c:plotArea></c:chart></c:chartSpace>`,
      "utf8"
    );

  entries.set("xl/charts/chart1.xml", mkSimpleChart("营收对比", "barChart"));
  entries.set("xl/charts/chart2.xml", mkSimpleChart("利润趋势", "lineChart"));
  entries.set("xl/charts/chart3.xml", mkSimpleChart("产品占比", "pieChart"));
  entries.set("xl/charts/chart4.xml", mkSimpleChart("留存面积", "areaChart"));
  entries.set("xl/charts/chart5.xml", mkSimpleChart("耗时散点", "scatterChart", true));

  const mkRels = (items: Array<[string, string, string]>) =>
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
        .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
        .join("")}</Relationships>`,
      "utf8"
    );

  const drawType = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing";
  const chartType = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart";
  entries.set("xl/worksheets/_rels/sheet1.xml.rels", mkRels([["rId1", drawType, "../drawings/drawing1.xml"]]));
  entries.set("xl/worksheets/_rels/sheet2.xml.rels", mkRels([["rId1", drawType, "../drawings/drawing2.xml"]]));
  entries.set("xl/worksheets/_rels/sheet3.xml.rels", mkRels([["rId1", drawType, "../drawings/drawing3.xml"]]));
  entries.set("xl/drawings/drawing1.xml", Buffer.from("<xdr:wsDr/>", "utf8"));
  entries.set("xl/drawings/drawing2.xml", Buffer.from("<xdr:wsDr/>", "utf8"));
  entries.set("xl/drawings/drawing3.xml", Buffer.from("<xdr:wsDr/>", "utf8"));
  entries.set(
    "xl/drawings/_rels/drawing1.xml.rels",
    mkRels([
      ["rId1", chartType, "../charts/chart1.xml"],
      ["rId2", chartType, "../charts/chart2.xml"]
    ])
  );
  entries.set("xl/drawings/_rels/drawing2.xml.rels", mkRels([["rId1", chartType, "../charts/chart3.xml"]]));
  entries.set(
    "xl/drawings/_rels/drawing3.xml.rels",
    mkRels([
      ["rId1", chartType, "../charts/chart4.xml"],
      ["rId2", chartType, "../charts/chart5.xml"]
    ])
  );

  return buildZipBuffer(Array.from(entries.entries()).map(([name, data]) => ({ name, data })));
}

function buildMinimalTarBuffer(fileName: string, content: Buffer): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(fileName, 0, Math.min(99, Buffer.byteLength(fileName)), "utf8");
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${content.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`, 136, 12, "ascii");
  header.fill(0x20, 148, 156);
  header.write("0", 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");

  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");

  const padLen = (512 - (content.length % 512)) % 512;
  return Buffer.concat([header, content, Buffer.alloc(padLen, 0), Buffer.alloc(1024, 0)]);
}

/** 当 CI 环境不存在未入库的二进制 `fixtures/samples/` 时，按条目规则纯 Node 合成测试样板 */
async function synthesizeMissingFixture(item: FixtureManifestItem, destPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const id = item.id;
  const ext = item.ext.toLowerCase();

  if (id === "boundary/edge-empty.txt") {
    fs.writeFileSync(destPath, "", "utf8");
    return;
  }
  if (id === "boundary/edge-bad.docx") {
    fs.writeFileSync(destPath, Buffer.from("504b0304deadbeefcorruptdocx", "hex"));
    return;
  }
  if (id === "boundary/edge-bad.pdf") {
    fs.writeFileSync(destPath, "%PDF-1.4\n%%CORRUPT_XREF_STREAM\n", "utf8");
    return;
  }
  if (ext === ".xyz") {
    fs.writeFileSync(destPath, Buffer.from([0xde, 0xad, 0xbe, 0xef]));
    return;
  }

  if (ext === ".pdf") {
    if (item.expectStatus === "scanned_no_text") {
      await new Promise<void>((resolve, reject) => {
        const doc = new PDFDocument({ size: "A4" });
        const stream = fs.createWriteStream(destPath);
        stream.on("finish", resolve);
        stream.on("error", reject);
        doc.pipe(stream);
        // 仅绘制图形不写入任何文本层，真实模拟纯图像无文字层扫描件
        doc.rect(50, 50, 300, 180).stroke();
        doc.end();
      });
    } else {
      await generateFormattedFile({
        outputPath: destPath,
        title: "Fixture PDF Sample",
        content: "This PDF contains an extractable text layer for automated regression testing."
      });
    }
    return;
  }

  if (ext === ".docx") {
    if (id === "documents/word-research-full.docx") {
      fs.writeFileSync(
        destPath,
        buildDocxWithOptionalOmml("多模态文档智能检索与数学公式无损渲染白皮书", {
          includeOmml: true,
          includeImage: true
        })
      );
      return;
    }
    if (id === "documents/word-business-charts.docx") {
      fs.writeFileSync(
        destPath,
        buildDocxWithOptionalOmml("2026 年度企业经营分析与增长预测报告", {
          includeOmml: true,
          includeChart: true,
          includeMergedTable: true
        })
      );
      return;
    }
    const hasEq = id.includes("-eq") && !id.includes("as-image");
    const hasImg = id.includes("as-image");
    fs.writeFileSync(
      destPath,
      buildDocxWithOptionalOmml("拾叶 Word 回归测试正文段落", {
        includeOmml: hasEq,
        includeImage: hasImg
      })
    );
    return;
  }

  if (ext === ".rtf" || id === "documents/word-rtf-misnamed.doc") {
    fs.writeFileSync(destPath, "{\\rtf1\\ansi\\deff0 MyVibe RTF regression sample paragraph.\\par}", "utf8");
    return;
  }

  if (id === "documents/word-html-disguised.doc") {
    fs.writeFileSync(
      destPath,
      "<html><body><h1>Disguised Doc</h1><script>alert(1)</script><p>Safe body paragraph</p></body></html>",
      "utf8"
    );
    return;
  }

  if (ext === ".xlsx" || ext === ".xls") {
    if (id === "documents/excel-charts-dashboard.xlsx") {
      fs.writeFileSync(destPath, buildSyntheticDashboardXlsx());
      return;
    }
    const wb = XLSX.utils.book_new();
    if (item.expectStatus === "scanned_no_text") {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Blank");
    } else if (id === "documents/doc-sheet-formulas.xlsx") {
      const ws = XLSX.utils.aoa_to_sheet([
        ["A", "B", "Sum", "Mul", "Avg"],
        [20, 4, "", "", ""]
      ]);
      ws.C2 = { t: "n", f: "A2+B2" } as XLSX.CellObject;
      ws.D2 = { t: "n", f: "A2*B2" } as XLSX.CellObject;
      ws.E2 = { t: "n", f: "AVERAGE(A2:B2)" } as XLSX.CellObject;
      XLSX.utils.book_append_sheet(wb, ws, "Formulas");
    } else {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ["Name", "Metric"],
          ["Alpha", "100"],
          ["Beta", "200"]
        ]),
        "Sheet1"
      );
    }
    const buf = XLSX.write(wb, { type: "buffer", bookType: ext === ".xls" ? "biff8" : "xlsx" }) as Buffer;
    fs.writeFileSync(destPath, buf);
    return;
  }

  if (ext === ".csv") {
    const bom = id.includes("bom") ? "\uFEFF" : "";
    fs.writeFileSync(destPath, `${bom}colA,colB\nval1,val2\n`, "utf8");
    return;
  }

  if (ext === ".html" || ext === ".htm") {
    if (id === "web/html-analytics-report.html") {
      fs.writeFileSync(
        destPath,
        `<!doctype html><html><head><title>Analytics</title></head><body><h1>Analytics</h1><math><mfrac><mi>a</mi><mi>b</mi></mfrac></math><svg width="100" height="40"><rect width="100" height="40"/></svg><table><tr><th colspan="2">Merged</th></tr><tr><td rowspan="2">East</td><td>100</td></tr><tr><td>200</td></tr></table><img src="data:image/png;base64,${TINY_PNG_BASE64}"/></body></html>`,
        "utf8"
      );
      return;
    }
    fs.writeFileSync(
      destPath,
      `<html><head><title>Fixture HTML</title><script>window.evil=1</script></head><body onload="evil()"><a href="javascript:alert(1)">bad</a><p>Clean visible HTML text</p></body></html>`,
      "utf8"
    );
    return;
  }

  if (ext === ".svg") {
    const extra = id.includes("malicious") ? "<script>alert(1)</script>" : "";
    fs.writeFileSync(
      destPath,
      `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60">${extra}<rect width="120" height="60" fill="#eee"/></svg>`,
      "utf8"
    );
    return;
  }

  if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
    fs.writeFileSync(destPath, Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
    return;
  }

  if (ext === ".zip") {
    const count = id.includes("many-entries") ? 240 : 3;
    const entries = Array.from({ length: count }, (_, i) => ({
      name: `dir/item-${i + 1}.txt`,
      data: Buffer.from(`hello-${i + 1}`, "utf8")
    }));
    fs.writeFileSync(destPath, buildZipBuffer(entries));
    return;
  }

  if (ext === ".rar") {
    fs.writeFileSync(
      destPath,
      buildRar5StoreBuffer([{ name: "docs/readme.txt", data: Buffer.from("rar5 content", "utf8") }])
    );
    return;
  }

  if (ext === ".tar") {
    fs.writeFileSync(destPath, buildMinimalTarBuffer("notes/hello.txt", Buffer.from("tar content", "utf8")));
    return;
  }

  if (ext === ".tgz") {
    const tar = buildMinimalTarBuffer("notes/hello.txt", Buffer.from("tgz content", "utf8"));
    fs.writeFileSync(destPath, zlib.gzipSync(tar));
    return;
  }

  if (ext === ".gz") {
    fs.writeFileSync(destPath, zlib.gzipSync(Buffer.from("single gzip content\n", "utf8")));
    return;
  }

  if (id === "security/sec-fake-secret.txt") {
    const mockToken = ["sk", "ant", "1234567890abcdefghij1234"].join("-");
    fs.writeFileSync(destPath, `API_TOKEN=${mockToken}\n`, "utf8");
    return;
  }

  if (id === "perf/perf-big.txt") {
    fs.writeFileSync(destPath, `${"0123456789abcdef".repeat(400_000)}\n`, "utf8");
    return;
  }

  fs.writeFileSync(destPath, `Sample fixture content for ${id}\n`, "utf8");
}

describe("81-Fixture Multi-Format & Realistic Chart/Formula Regression Suite", () => {
  const manifest: FixtureManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  let syntheticRoot: string | null = null;
  const resolvedPaths = new Map<string, string>();

  before(async () => {
    const forceSynthetic = process.env.MYVIBE_FORCE_SYNTHETIC_FIXTURES === "1";
    for (const item of manifest.items) {
      const localCandidate = path.join(FIXTURES_ROOT, item.relPath);
      if (!forceSynthetic && fs.existsSync(localCandidate)) {
        resolvedPaths.set(item.id, localCandidate);
      } else {
        if (!syntheticRoot) {
          syntheticRoot = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-ci-fixtures-"));
        }
        const synthPath = path.join(syntheticRoot, item.relPath);
        await synthesizeMissingFixture(item, synthPath);
        resolvedPaths.set(item.id, synthPath);
      }
    }
  });

  after(() => {
    closeAllDatabases();
    if (syntheticRoot && fs.existsSync(syntheticRoot)) {
      fs.rmSync(syntheticRoot, { recursive: true, force: true });
    }
  });

  it("matches manifest count (81) and satisfies every expectKind / expectStatus / security / formula / chart / merge contract", async () => {
    assert.equal(manifest.items.length, manifest.count);
    assert.equal(manifest.items.length, 81);

    const CONCURRENCY = 8;
    const queue = [...manifest.items];
    const failures: string[] = [];

    async function worker() {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        const absPath = resolvedPaths.get(item.id)!;

        const [extracted, preview] = await Promise.all([
          extractFileText(absPath),
          buildVaultRichPreview(absPath)
        ]);

        if (item.expectKind && preview.kind !== item.expectKind) {
          failures.push(`[${item.id}] preview.kind expected "${item.expectKind}", got "${preview.kind}"`);
        }

        if (item.expectStatus && extracted.indexStatus !== item.expectStatus) {
          failures.push(
            `[${item.id}] indexStatus expected "${item.expectStatus}", got "${extracted.indexStatus}"`
          );
        }

        // 损坏样板必须产出非空结构化 errorMessage，拒绝静默吞异常
        if (item.expectStatus === "error" && !extracted.errorMessage) {
          failures.push(`[${item.id}] expected structured errorMessage when indexStatus === "error"`);
        }

        // 安全样板：HTML / Word 预览严禁残留 <script>、on* 事件或 javascript: 协议
        if (preview.kind === "html" || preview.kind === "word_html") {
          const html = preview.html || "";
          if (/<script\b|\son[a-z]+\s*=|javascript:/i.test(html)) {
            failures.push(`[${item.id}] unsafe script/handler leaked into ${preview.kind} preview HTML`);
          }
        }

        // Word 原生 OMML 公式样板：确保文本索引未丢失，且富预览已生成原生 <math> MathML 节点
        if (
          item.id === "documents/word-inline-eq.docx" ||
          item.id === "documents/word-display-eq.docx" ||
          item.id === "documents/word-complex-eq.docx"
        ) {
          const html = preview.html || "";
          if (extracted.fullText.length < 15 || !html.includes("<math")) {
            failures.push(`[${item.id}] OMML formula failed to render native <math> MathML or text extraction`);
          }
        }

        // 真实科研论文 Word：同时包含完整 <math> 公式、内嵌 base64 图片与表格
        if (item.id === "documents/word-research-full.docx") {
          const html = preview.html || "";
          if (!html.includes("<math") || !html.includes("data:image/png;base64,") || !html.includes("<table")) {
            failures.push(`[${item.id}] expected <math>, embedded base64 PNG <img>, and <table> in Word preview`);
          }
        }

        // 真实企业经营报告 Word：同时包含原生 OOXML 矢量统计图表 <svg>、跨列/跨行合并单元格与 <math> 公式
        if (item.id === "documents/word-business-charts.docx") {
          const html = preview.html || "";
          if (
            !html.includes("<svg") ||
            !html.includes("<math") ||
            !html.includes("colspan") ||
            !html.includes("rowspan")
          ) {
            failures.push(`[${item.id}] expected OOXML <svg> chart, <math>, colspan, and rowspan in Word preview`);
          }
        }

        // 真实多图表 Excel 看板：3 个工作表、合并表头、无缓存公式在线求值、5 类统计图表 SVG
        if (item.id === "documents/excel-charts-dashboard.xlsx") {
          const sheets = preview.sheets || [];
          const s0 = sheets[0];
          const s1 = sheets[1];
          const s2 = sheets[2];
          if (
            sheets.length !== 3 ||
            (s0?.merges?.length || 0) < 1 ||
            (s0?.charts?.length || 0) < 2 ||
            !s0?.charts?.[0]?.svg.includes("<svg") ||
            s1?.charts?.[0]?.chartType !== "pie" ||
            (s2?.charts?.length || 0) < 2 ||
            s0?.rows?.[2]?.[4] !== "310" ||
            s0?.rows?.[6]?.[1] !== "7310" ||
            s0?.rows?.[7]?.[1] !== "1827.5"
          ) {
            failures.push(`[${item.id}] Excel dashboard charts, merges, or uncached formula hydration failed`);
          }
        }

        // 无缓存公式单表：验证四则与 AVERAGE 在线回填
        if (item.id === "documents/doc-sheet-formulas.xlsx") {
          const row1 = preview.sheets?.[0]?.rows?.[1] || [];
          if (row1[2] !== "24" || row1[3] !== "80" || row1[4] !== "12") {
            failures.push(`[${item.id}] expected uncached formula row [24, 80, 12], got ${JSON.stringify(row1)}`);
          }
        }

        // 真实经营分析 HTML：保留原生 <math>、矢量 <svg>、合并单元格与内嵌 base64 图片
        if (item.id === "web/html-analytics-report.html") {
          const html = preview.html || "";
          if (
            !html.includes("<math") ||
            !html.includes("<svg") ||
            !html.includes("colspan") ||
            !html.includes("data:image/png;base64,")
          ) {
            failures.push(`[${item.id}] expected <math>, <svg>, colspan, and base64 <img> in HTML preview`);
          }
        }

        // 单文件 .gz 与超大条目 .zip 归档清单校验
        if (item.id === "archives/archive-sample.txt.gz") {
          if ((preview.archiveEntries?.length || 0) < 1) {
            failures.push(`[${item.id}] single-file .gz archive should expose at least 1 synthesized entry`);
          }
        }
        if (item.id === "perf/perf-many-entries.zip") {
          if ((preview.archiveEntries?.length || 0) !== 200 || (preview.totalArchiveEntries || 0) <= 200) {
            failures.push(`[${item.id}] expected archive preview capped at 200 entries with total > 200`);
          }
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    assert.deepEqual(failures, []);

    // 验证缺失源文件路径返回 missing_source
    const missing = await extractFileText(path.join(FIXTURES_ROOT, "samples", "_nonexistent_fixture_.pdf"));
    assert.equal(missing.indexStatus, "missing_source");

    // 验证安全扫描对动态拼接的模拟密钥正常告警
    const sampleSecret = ["sk", "ant", "1234567890abcdefghij1234"].join("-");
    assert.ok(
      scanSensitivePatterns([{ label: "sec-fake-secret.txt", content: `token = "${sampleSecret}"` }]).length >= 1
    );
  });
});
