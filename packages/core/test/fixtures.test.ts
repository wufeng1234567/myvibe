/**
 * 75 项多格式边缘夹具全量回归测试网：
 * - 本地存在 `fixtures/samples/` 时，直接对全部 75 个真实样板文件并发跑通 `extractFileText` + `buildVaultRichPreview`
 * - CI 或无二进制样板环境时，按 `fixtures/manifest.json` 在临时目录纯 Node 动态合成等价样板并执行同一套严格断言
 * - 额外覆盖：损坏文件结构化 `errorMessage`、恶意 HTML/SVG 脚本剥离、Word OMML 公式保留、单文件 `.gz` 清单与 300 条目归档截断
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

function buildDocxWithOptionalOmml(bodyText: string, includeOmml: boolean): Buffer {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const ommlXml = includeOmml
    ? `<m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>x+y</m:t></m:r></m:num><m:den><m:r><m:t>z</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara>`
    : "";

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    <w:p><w:r><w:t>${bodyText}</w:t></w:r></w:p>
    <w:p>${ommlXml}</w:p>
  </w:body>
</w:document>`;

  return buildZipBuffer([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rels, "utf8") },
    { name: "word/document.xml", data: Buffer.from(docXml, "utf8") }
  ]);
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
    const hasEq = id.includes("-eq");
    fs.writeFileSync(destPath, buildDocxWithOptionalOmml("拾叶 Word 回归测试正文段落", hasEq));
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
    const wb = XLSX.utils.book_new();
    if (item.expectStatus === "scanned_no_text") {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Blank");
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

describe("75-Fixture Multi-Format Regression Suite", () => {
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

  it("matches manifest count (75) and satisfies every expectKind / expectStatus / security / formula contract", async () => {
    assert.equal(manifest.items.length, 75);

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
