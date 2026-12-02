import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildProgressiveIndex,
  checkOutboundRedLight,
  closeAllDatabases,
  exportMyVibeBundle,
  getBrick,
  getCompanionNote,
  getVaultFileDetail,
  ingestVaultFile,
  listVaultFiles,
  publishBrick,
  readFileChunk,
  recallContext,
  relocateVaultFile,
  saveCompanionNote,
  saveLightTextContent,
  saveNote,
  searchVault
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * Create a minimal valid stored-method ZIP (.docx) in pure Node without external deps
 * so mammoth.extractRawText() exercises real DOCX parsing in tests.
 */
function buildMinimalDocxBuffer(textContent: string): Buffer {
  const entries = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          "</Types>",
        "utf8"
      )
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          "</Relationships>",
        "utf8"
      )
    },
    {
      name: "word/document.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          `<w:body><w:p><w:r><w:t>${textContent}</w:t></w:r></w:p></w:body></w:document>`,
        "utf8"
      )
    }
  ];

  // Standard CRC32 table for ZIP headers
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (const byte of buf) {
      crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8
    localHeader.writeUInt16LE(0, 8); // store
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(entry.data.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(entry.data.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, entry.data);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + entry.data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@myvibe/core v0.1.0", () => {
  it("Module 1 uses soft warnings + confirmation switch instead of hard-blocking local saves", () => {
    const root = makeTempDir("myvibe-core-m1-");

    const preCheck = publishBrick(root, {
      id: "utils/api-client",
      title: "本地调试脚本",
      summary: "包含临时密钥的本地积木",
      brickMd: "# Local Client\n\nLocal demo.",
      files: [{ path: "client.ts", content: "export const token = 'sk-ant-1234567890abcdefghij1234';\n" }],
      allowSensitive: false
    });
    assert.equal(preCheck.saved, false);
    assert.equal(preCheck.requiresConfirmation, true);
    assert.ok(preCheck.securityWarnings.length >= 1);
    assert.equal(fs.existsSync(path.join(root, "bricks", "utils", "api-client")), false);

    const confirmed = publishBrick(root, {
      id: "utils/api-client",
      title: "本地调试脚本",
      summary: "包含临时密钥的本地积木",
      brickMd: "# Local Client\n\nLocal demo.",
      files: [{ path: "client.ts", content: "export const token = 'sk-ant-1234567890abcdefghij1234';\n" }],
      allowSensitive: true
    });
    assert.equal(confirmed.saved, true);
    assert.equal(confirmed.hasSensitiveHint, true);
    assert.ok(confirmed.securityWarnings.length >= 1);
    assert.equal(getBrick(root, "utils/api-client").meta.hasSensitiveHint, true);

    const noteRes = saveNote(root, {
      id: "pitfalls/debug-token",
      title: "本地调试令牌笔记",
      summary: "允许本地保留调试记录",
      tags: ["debug-token"],
      content: "temp token = ghp_1234567890abcdefghijklmnop"
    });
    assert.equal(noteRes.saved, true);
    assert.equal(noteRes.hasSensitiveHint, true);
  });

  it("Module 2 manages dual-source files without secret blocking, extracts docx/html/md, and supports companion notes + FTS5", async () => {
    const root = makeTempDir("myvibe-core-vault-");
    const externalDir = makeTempDir("myvibe-ext-");

    // 1. Linked Markdown file containing suspected secret -> zero warnings, zero pollution in externalDir
    const extMd = path.join(externalDir, "本地备忘.md");
    fs.writeFileSync(extMd, "# 项目交接备忘\napi_key = 'sk-ant-1234567890abcdefghij1234'\n部署节点: Fuzhou\n", "utf8");
    const mdAsset = await ingestVaultFile(root, {
      sourcePath: extMd,
      sourceMode: "linked",
      tags: ["交接", "markdown"],
      companionNote: "我的本地项目交接文档"
    });
    assert.equal(mdAsset.sourceMode, "linked");
    assert.equal(mdAsset.openMode, "inline_edit");
    assert.equal(mdAsset.subKind, "light_text");
    assert.deepEqual(fs.readdirSync(externalDir), ["本地备忘.md"]);

    // Inline edit updates external linked file & FTS index
    await saveLightTextContent(root, mdAsset.id, "# 项目交接备忘\n新增关键词：拾叶工作台\n");
    assert.ok(fs.readFileSync(extMd, "utf8").includes("拾叶工作台"));

    // 2. Managed DOCX file via mammoth extraction + companion note + external_app openMode
    const srcDocx = path.join(externalDir, "需求说明书.docx");
    fs.writeFileSync(srcDocx, buildMinimalDocxBuffer("拾叶双核工作台全栈 TypeScript 架构评审纪要"));
    const docxAsset = await ingestVaultFile(root, {
      sourcePath: srcDocx,
      sourceMode: "managed",
      tags: ["架构", "word"]
    });
    assert.equal(docxAsset.sourceMode, "managed");
    assert.equal(docxAsset.openMode, "external_app");
    assert.equal(docxAsset.subKind, "heavy_doc");
    assert.equal(docxAsset.indexStatus, "ready");
    assert.ok(docxAsset.chunkCount >= 1);

    const updatedDocx = saveCompanionNote(root, docxAsset.id, "关键结论：全栈采用 TypeScript 与 node:sqlite。", [
      "架构",
      "评审"
    ]);
    assert.ok(updatedDocx.companionPreview.includes("全栈采用"));
    assert.equal(getCompanionNote(root, docxAsset.id).markdown.includes("node:sqlite"), true);

    // 3. Managed HTML file strips <script> and captures <title>
    const srcHtml = path.join(externalDir, "report.html");
    fs.writeFileSync(
      srcHtml,
      "<html><head><title>前端性能报告</title><script>console.log('ignoreMeScript')</script></head><body><h1>首屏加载 420ms</h1></body></html>",
      "utf8"
    );
    const htmlAsset = await ingestVaultFile(root, {
      sourcePath: srcHtml,
      sourceMode: "managed"
    });
    assert.equal(htmlAsset.title, "前端性能报告");
    const htmlChunk = readFileChunk(root, htmlAsset.id, 0);
    assert.ok(htmlChunk.rawText.includes("420ms"));
    assert.equal(htmlChunk.rawText.includes("ignoreMeScript"), false);

    // 4. FTS5 Chinese + technical search works across extracted body and companion notes
    const ftsHits = searchVault(root, { query: "架构评审 node sqlite" });
    assert.ok(ftsHits.length >= 1);
    assert.equal(ftsHits[0].id, docxAsset.id);

    // 5. Missing source detection & relocate for linked files
    const movedMd = path.join(externalDir, "本地备忘-renamed.md");
    fs.renameSync(extMd, movedMd);
    const missingDetail = getVaultFileDetail(root, mdAsset.id);
    assert.equal(missingDetail.asset.indexStatus, "missing_source");
    assert.ok(missingDetail.companionMarkdown.includes("交接文档"));

    const relocated = await relocateVaultFile(root, mdAsset.id, movedMd);
    assert.equal(relocated.indexStatus, "ready");
    assert.equal(listVaultFiles(root).allTotal, 3);
  });

  it("enforces Outbound Red-Light Gate on share exports while allowing exclude or force", async () => {
    const root = makeTempDir("myvibe-core-export-");
    const exportDirBlocked = makeTempDir("myvibe-exp-blocked-");
    const exportDirClean = makeTempDir("myvibe-exp-clean-");
    const exportDirForce = makeTempDir("myvibe-exp-force-");

    publishBrick(root, {
      id: "utils/clean-helper",
      title: "干净工具",
      summary: "无任何密钥",
      brickMd: "# Clean",
      files: [{ path: "index.ts", content: "export const ok = true;\n" }]
    });
    publishBrick(root, {
      id: "utils/secret-helper",
      title: "含密钥工具",
      summary: "含测试密钥",
      brickMd: "# Secret",
      files: [{ path: "index.ts", content: "export const key = 'sk-ant-1234567890abcdefghij1234';\n" }],
      allowSensitive: true
    });

    const securityReport = checkOutboundRedLight(root);
    assert.equal(securityReport.passed, false);
    assert.equal(securityReport.alerts.length, 1);

    // Blocked by Red Light on share mode
    const blocked = exportMyVibeBundle(root, { destDir: exportDirBlocked, mode: "share" });
    assert.equal(blocked.exported, false);
    assert.equal(blocked.redLightBlocked, true);

    // Exclude sensitive items exports only clean assets
    const excluded = exportMyVibeBundle(root, {
      destDir: exportDirClean,
      mode: "share",
      excludeSensitive: true
    });
    assert.equal(excluded.exported, true);
    assert.equal(excluded.exportedCounts.bricks, 1);
    assert.deepEqual(excluded.excludedIds, ["brick:utils/secret-helper"]);

    // Force export overrides red light explicitly
    const forced = exportMyVibeBundle(root, {
      destDir: exportDirForce,
      mode: "share",
      forceExportSensitive: true
    });
    assert.equal(forced.exported, true);
    assert.equal(forced.exportedCounts.bricks, 2);

    // Progressive index includes Vault summary when files exist
    const dummyTxt = path.join(makeTempDir("myvibe-txt-"), "note.txt");
    fs.writeFileSync(dummyTxt, "hello vault", "utf8");
    await ingestVaultFile(root, { sourcePath: dummyTxt, sourceMode: "linked" });
    const indexStr = buildProgressiveIndex(root);
    assert.ok(indexStr.includes("[Local Catalog (2 assets"), indexStr);
    assert.ok(indexStr.includes("[Document Vault (1 local files"), indexStr);

    // Precision recallContext remains accurate
    const recall = recallContext(root, { query: "干净工具" });
    assert.ok(recall.bricks.some((b) => b.id === "utils/clean-helper"));
  });
});
