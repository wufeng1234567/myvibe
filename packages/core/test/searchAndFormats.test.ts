import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  CURRENT_SCHEMA_VERSION,
  backfillDialogueHistoryFromStreams,
  buildZipBuffer,
  cleanUserQueryForTransport,
  closeAllDatabases,
  extractEmlDocument,
  extractPptxSlideImageDataUrls,
  generateFormattedFile,
  getDatabase,
  getSchemaVersion,
  getVaultFileDetail,
  ingestDialogueTurn,
  ingestVaultFile,
  listBricks,
  listNotes,
  markDialogueTurnsReflected,
  preprocessDocxOmmlBuffer,
  publishBrick,
  recallContext,
  refreshVaultHealth,
  saveNote,
  searchDialogues,
  searchVault
} from "../src/index.js";
import { readZipEntriesMap } from "../src/extractors/chartParser.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("extended document formats, FTS5 ranking fixes & permanent cross-session dialogues", () => {
  it("extracts, previews, searches and multimodal-scans .pptx/.odp/.odt/.ods/.tsv/.epub/.eml, GBK text, Excel >4000 chars and .docx SmartArt/footnotes", async () => {
    const root = makeTempDir("myvibe-fmt-root-");
    const extDir = makeTempDir("myvibe-fmt-src-");

    // 1. .pptx（含标题、正文表格、演讲备注、SmartArt、超16KB 纯图片页）
    const fakePng = Buffer.concat([
      Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
      Buffer.alloc(17 * 1024, 0x41)
    ]);
    const pptxPath = path.join(extDir, "海狮育才中心_高校交流分享_2026.pptx");
    fs.writeFileSync(
      pptxPath,
      buildZipBuffer([
        {
          name: "docProps/core.xml",
          data: Buffer.from('<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>海狮育才分享 Deck</dc:title></cp:coreProperties>')
        },
        {
          name: "ppt/presentation.xml",
          data: Buffer.from('<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>')
        },
        {
          name: "ppt/_rels/presentation.xml.rels",
          data: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>')
        },
        {
          name: "ppt/slides/slide1.xml",
          data: Buffer.from('<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>媒体运营与自媒体宣推组</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:r><a:t>帕尼日化联合培训方案</a:t></a:r></a:p></p:txBody></p:sp><p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>岗位</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>指标</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>媒体运营</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>日更双平台</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>')
        },
        {
          name: "ppt/slides/_rels/slide1.xml.rels",
          data: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>')
        },
        {
          name: "ppt/notesSlides/notesSlide1.xml",
          data: Buffer.from('<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>999</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:r><a:t>讲稿补充PptxNoteToken88</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>')
        },
        {
          name: "ppt/slides/slide2.xml",
          data: Buffer.from('<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree></p:spTree></p:cSld></p:sld>')
        },
        {
          name: "ppt/slides/_rels/slide2.xml.rels",
          data: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>')
        },
        { name: "ppt/media/image1.png", data: fakePng }
      ])
    );

    const slideImgs = extractPptxSlideImageDataUrls(pptxPath, { maxImages: 4 });
    assert.equal(slideImgs.length, 1);
    assert.ok(slideImgs[0].startsWith("data:image/png;base64,"));

    const pptxAsset = await ingestVaultFile(root, { sourcePath: pptxPath, sourceMode: "linked" });
    assert.equal(pptxAsset.category, "presentation");
    assert.equal(pptxAsset.indexStatus, "ready");
    const pptxDetail = await getVaultFileDetail(root, pptxAsset.id);
    assert.equal(pptxDetail.preview?.kind, "presentation");
    assert.ok((pptxDetail.preview?.html || "").includes("ppt-slide-card"));
    assert.ok((pptxDetail.preview?.html || "").includes("ppt-notes-box"));
    assert.ok((pptxDetail.preview?.html || "").includes("ppt-image-placeholder"));

    // 验证生僻未登录词/长标题/演讲备注均可在 Search 中命中并准确标注位置
    for (const q of ["帕尼日化", "自媒体宣推组", "PptxNoteToken88", "媒体运营"]) {
      const hits = searchVault(root, { query: q, category: "presentation" });
      assert.equal(hits.length, 1, `Expected 1 hit for "${q}"`);
      assert.ok(String(hits[0].matchedLocator).startsWith("Slide 1"), hits[0].matchedLocator);
      assert.ok(hits[0].snippet.length > 0);
    }
    const titleHits = searchVault(root, { query: "海狮育才中心_高校交流分享_2026", category: "presentation" });
    assert.equal(titleHits.length, 1);
    assert.equal(titleHits[0].matchedIn, "title");

    // 2. .odp / .odt / .ods / .epub / .tsv / .eml / GBK text & csv
    const odpPath = path.join(extDir, "deck.odp");
    fs.writeFileSync(
      odpPath,
      buildZipBuffer([
        {
          name: "content.xml",
          data: Buffer.from('<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:presentation><draw:page draw:name="Intro"><text:p>OdpSlideToken2026</text:p></draw:page></office:presentation></office:body></office:document-content>')
        }
      ])
    );
    const odtPath = path.join(extDir, "memo.odt");
    fs.writeFileSync(
      odtPath,
      buildZipBuffer([
        {
          name: "content.xml",
          data: Buffer.from('<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h>ODT 标题</text:h><text:p>OdtBodyToken2026</text:p></office:text></office:body></office:document-content>')
        }
      ])
    );
    const odsPath = path.join(extDir, "budget.ods");
    fs.writeFileSync(
      odsPath,
      buildZipBuffer([
        {
          name: "content.xml",
          data: Buffer.from('<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="指标"><table:table-row><table:table-cell office:value-type="string"><text:p>条目</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>标识</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell office:value-type="string"><text:p>行1</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>OdsSheetToken2026</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>')
        }
      ])
    );
    const epubPath = path.join(extDir, "handbook.epub");
    fs.writeFileSync(
      epubPath,
      buildZipBuffer([
        {
          name: "META-INF/container.xml",
          data: Buffer.from('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')
        },
        {
          name: "OEBPS/content.opf",
          data: Buffer.from('<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>运营手册</dc:title></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>')
        },
        {
          name: "OEBPS/ch1.xhtml",
          data: Buffer.from('<html><body><h1>第一章</h1><p>EpubChapterToken2026 内容正文</p></body></html>')
        }
      ])
    );
    const tsvPath = path.join(extDir, "table.tsv");
    fs.writeFileSync(tsvPath, "colA\tcolB\nv1\tTsvCellToken2026\n", "utf8");

    const emlB64Body = Buffer.from("您好，附件含 EmlBodyToken2026 会议纪要。", "utf8").toString("base64");
    const emlPath = path.join(extDir, "notice.eml");
    fs.writeFileSync(
      emlPath,
      [
        "Subject: =?UTF-8?B?5rWL6K+V6YKu5Lu2?= EmlSubjToken2026",
        "From: alice@example.com",
        "Date: Mon, 7 Dec 2026 09:00:00 +0800",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        emlB64Body
      ].join("\r\n"),
      "utf8"
    );

    // GBK/GB2312 中文文件 ("测试中文" = B2 E2 CA D4 D6 D0 CE C4)
    const gbkCsvPath = path.join(extDir, "legacy-gbk.csv");
    fs.writeFileSync(
      gbkCsvPath,
      Buffer.concat([
        Buffer.from("name,note\nrow1,", "ascii"),
        Buffer.from([0xb2, 0xe2, 0xca, 0xd4, 0xd6, 0xd0, 0xce, 0xc4]),
        Buffer.from(" GbkCsvToken2026\n", "ascii")
      ])
    );

    for (const [fp, query, expectedCat] of [
      [odpPath, "OdpSlideToken2026", "presentation"],
      [odtPath, "OdtBodyToken2026", "word"],
      [odsPath, "OdsSheetToken2026", "excel"],
      [epubPath, "EpubChapterToken2026", "word"],
      [tsvPath, "TsvCellToken2026", "excel"],
      [emlPath, "EmlBodyToken2026", "text"],
      [gbkCsvPath, "测试中文", "excel"]
    ] as const) {
      const a = await ingestVaultFile(root, { sourcePath: fp, sourceMode: "linked" });
      assert.equal(a.indexStatus, "ready", `Expected ready for ${path.basename(fp)}`);
      assert.equal(a.category, expectedCat);
      assert.equal(searchVault(root, { query }).length, 1, `Expected hit for ${query}`);
    }

    // 3. 修复 Excel 4000 字符截断 & .docx 脚注/SmartArt 遗漏
    const longXlsxPath = path.join(extDir, "long-rows.xlsx");
    const longRows = Array.from({ length: 130 }, (_, idx) => [
      `R-${idx + 1}`,
      idx === 120 ? "LateExcelToken991" : `填充较长单元格内容占位字符串第${idx + 1}行abcdefghijklmnopqrstuvwxyz`
    ]);
    await generateFormattedFile({
      outputPath: longXlsxPath,
      sheets: [{ name: "超长台账", headers: ["编号", "详情"], rows: longRows }]
    });
    await ingestVaultFile(root, { sourcePath: longXlsxPath, sourceMode: "linked" });
    const xlsxLateHits = searchVault(root, { query: "LateExcelToken991", category: "excel" });
    assert.equal(xlsxLateHits.length, 1);
    assert.ok(xlsxLateHits[0].snippet.includes("LateExcelToken991"));

    // 向真实生成的 .docx 注入脚注与 SmartArt XML 验证补充抽取
    const baseDocxPath = path.join(extDir, "with-suppl.docx");
    await generateFormattedFile({ outputPath: baseDocxPath, title: "补充测试", content: "# 主体\n基础段落" });
    const docxAsset = await ingestVaultFile(root, { sourcePath: baseDocxPath, sourceMode: "linked" });
    assert.equal(docxAsset.indexStatus, "ready");

    // 构造含脚注和 SmartArt 的最小 OOXML docx
    const customDocxPath = path.join(extDir, "suppl-ooxml.docx");
    fs.writeFileSync(
      customDocxPath,
      buildZipBuffer([
        {
          name: "word/document.xml",
          data: Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>主体文本</w:t></w:r></w:p></w:body></w:document>')
        },
        {
          name: "word/footnotes.xml",
          data: Buffer.from('<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>DocxFootnoteToken77</w:t></w:r></w:p></w:footnote></w:footnotes>')
        },
        {
          name: "word/diagrams/data1.xml",
          data: Buffer.from('<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt><dgm:t><a:p><a:r><a:t>DocxSmartArtToken88</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>')
        }
      ])
    );
    await ingestVaultFile(root, { sourcePath: customDocxPath, sourceMode: "linked" });
    assert.equal(searchVault(root, { query: "DocxFootnoteToken77" }).length, 1);
    assert.equal(searchVault(root, { query: "DocxSmartArtToken88" }).length, 1);

    // 4. 旧版本标为 unsupported_binary 的 .pptx 在 refreshVaultHealth 时应自动重索引恢复 ready
    const db = getDatabase(root);
    db.prepare("UPDATE assets SET index_status = 'unsupported_binary' WHERE id = ?").run(pptxAsset.id);
    const healed = await refreshVaultHealth(root);
    assert.ok(healed.reindexed >= 1);
    assert.equal((await getVaultFileDetail(root, pptxAsset.id)).asset.indexStatus, "ready");
  });

  it("handles deep-chunk locators, full companion notes, pre-LIMIT category filter, v4->v5 migration & permanent dialogue search", async () => {
    const root = makeTempDir("myvibe-v5-mig-");
    const extDir = makeTempDir("myvibe-deep-src-");

    // 构造深层 12+ 页 .pptx（词元仅在第 12 页）与超长 300 字伴生笔记
    const slideXmlEntries: Array<{ name: string; data: Buffer }> = [];
    const rels: string[] = [];
    const sldIds: string[] = [];
    for (let i = 1; i <= 12; i += 1) {
      const idNum = 255 + i;
      sldIds.push(`<p:sldId id="${idNum}" r:id="rId${i}"/>`);
      rels.push(`<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i}.xml"/>`);
      const text = i === 12 ? "DeepSlide12Token2026 高校媒体考核表" : `常规页面_${i}`;
      slideXmlEntries.push({
        name: `ppt/slides/slide${i}.xml`,
        data: Buffer.from(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`)
      });
    }
    const deepPptx = path.join(extDir, "deep-deck.pptx");
    fs.writeFileSync(
      deepPptx,
      buildZipBuffer([
        {
          name: "ppt/presentation.xml",
          data: Buffer.from(`<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst>${sldIds.join("")}</p:sldIdLst></p:presentation>`)
        },
        {
          name: "ppt/_rels/presentation.xml.rels",
          data: Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`)
        },
        ...slideXmlEntries
      ])
    );

    const deepAsset = await ingestVaultFile(root, {
      sourcePath: deepPptx,
      sourceMode: "linked",
      companionNote: `${"前置常规说明文字。".repeat(20)}\n尾部记录：DeepRemarkToken300`
    });
    const deepHit = searchVault(root, { query: "DeepSlide12Token2026" });
    assert.equal(deepHit.length, 1);
    assert.ok(String(deepHit[0].matchedLocator).startsWith("Slide 12"));

    const remarkHit = searchVault(root, { query: "DeepRemarkToken300" });
    assert.equal(remarkHit.length, 1);
    assert.equal(remarkHit[0].matchedIn, "remark");
    assert.ok(remarkHit[0].snippet.includes("DeepRemarkToken300"));

    // Pre-LIMIT category 过滤：即使存在大量匹配的高排位 markdown 文档，limit=1 filter category='presentation' 仍应返回 pptx
    for (let i = 0; i < 6; i += 1) {
      const mdFp = path.join(extDir, `note-${i}.md`);
      fs.writeFileSync(mdFp, `# CategoryFilterSharedToken2026 ${i}\n海狮培训内容 ${i}`, "utf8");
      await ingestVaultFile(root, { sourcePath: mdFp, sourceMode: "linked" });
    }
    const mdCompPath = path.join(extDir, "shared-target.md");
    fs.writeFileSync(mdCompPath, "# DeepSlide12Token2026 文本撞车对比", "utf8");
    await ingestVaultFile(root, { sourcePath: mdCompPath, sourceMode: "linked" });

    const catFiltered = searchVault(root, {
      query: "DeepSlide12Token2026",
      category: "presentation",
      limit: 1
    });
    assert.equal(catFiltered.length, 1);
    assert.equal(catFiltered[0].id, deepAsset.id);

    // 测试 Schema v4 -> v5 自动迁移 + persona-streams 裁剪后对话永久可检索 + 脱敏路径保留文件名检索
    const migRoot = makeTempDir("myvibe-v4-mig-");
    const oldDb = new DatabaseSync(path.join(migRoot, "myvibe.sqlite"));
    oldDb.exec(`
      PRAGMA user_version = 4;
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE assets (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, sub_kind TEXT NOT NULL, title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '', source_mode TEXT NOT NULL DEFAULT 'managed',
        open_mode TEXT NOT NULL DEFAULT 'inline_edit', file_path TEXT NOT NULL DEFAULT '',
        ext TEXT NOT NULL DEFAULT '', companion_note_path TEXT, companion_preview TEXT NOT NULL DEFAULT '',
        has_sensitive_hint INTEGER NOT NULL DEFAULT 0, file_size INTEGER NOT NULL DEFAULT 0,
        file_mtime_ms INTEGER NOT NULL DEFAULT 0, content_hash TEXT DEFAULT '',
        index_status TEXT NOT NULL DEFAULT 'ready', index_error TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0, pinned_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE extracted_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT NOT NULL, chunk_index INTEGER NOT NULL,
        locator TEXT NOT NULL, raw_text TEXT NOT NULL, token_estimate INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
      CREATE TABLE asset_tags (asset_id TEXT NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (asset_id, tag_id));
      CREATE VIRTUAL TABLE fts_assets USING fts5(asset_id UNINDEXED, title_tokens, tags_tokens, companion_tokens, body_tokens);
      INSERT INTO assets (id, kind, sub_kind, title, file_path, ext, created_at, updated_at)
      VALUES ('doc_v4_1', 'file', 'heavy_doc', '海狮育才中心_高校交流分享_2026.pptx', 'x.pptx', '.pptx', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate)
      VALUES ('doc_v4_1', 0, 'Slide 1', '媒体运营 帕尼日化 自媒体宣推组', 10);
    `);
    oldDb.close();

    const upgraded = getDatabase(migRoot);
    assert.equal(getSchemaVersion(upgraded), CURRENT_SCHEMA_VERSION);
    assert.equal(searchVault(migRoot, { query: "帕尼日化" }).length, 1);

    // cleanUserQueryForTransport 在对本地路径脱敏前应安全保留文件名 basename
    const cleaned = cleanUserQueryForTransport(
      "请查看 C:\\Users\\demo\\Desktop\\培训材料\\海狮育才中心_高校交流分享_2026.pptx 里关于媒体运营的内容"
    );
    assert.ok(cleaned.text.includes("<local-path>"));
    assert.ok(cleaned.mentionedFiles.includes("海狮育才中心_高校交流分享_2026.pptx"));

    // 写入多轮对话后执行 markDialogueTurnsReflected 裁剪，仍应可被 searchDialogues 与 recallContext 检出
    const sid = "b2c3d4e5-f6a7-4890-8bcd-ef0123456789";
    for (let i = 1; i <= 4; i += 1) {
      ingestDialogueTurn(
        migRoot,
        {
          turnId: `turn-${i}`,
          sessionId: sid,
          sourceAgent: "antigravity",
          workspaceLabel: "media-ops",
          workspaceStack: [],
          userQuery:
            i === 1
              ? cleaned.text
              : `常规跟进问题 ${i}`,
          assistantSummary:
            i === 1
              ? "已梳理媒体运营与帕尼日化首周高校宣推指标"
              : `常规回答 ${i}`,
          mentionedFiles: i === 1 ? cleaned.mentionedFiles : [],
          hasAttachment: false,
          reflected: false,
          createdAt: `2026-12-07T10:0${i}:00.000Z`
        },
        { cwd: migRoot }
      );
    }

    // 模拟旧 turn-1 已被反刍窗口裁剪出 persona-streams JSON
    markDialogueTurnsReflected(migRoot, new Set(["turn-1", "turn-2", "turn-3", "turn-4"]));
    const streamJson = JSON.parse(
      fs.readFileSync(path.join(migRoot, "persona-streams", `${sid}.json`), "utf8")
    ) as Array<{ turnId: string }>;
    assert.ok(!streamJson.some((t) => t.turnId === "turn-1"));

    // 尽管 turn-1 已离开滑窗 JSON，SQLite dialogue_history 仍可命中文件名与关键词
    const dlgByFile = searchDialogues(migRoot, { query: "海狮育才中心_高校交流分享_2026.pptx" });
    assert.equal(dlgByFile.length, 1);
    assert.equal(dlgByFile[0].turnId, "turn-1");
    assert.equal(dlgByFile[0].conversationUri, `conversation://${sid}`);

    const dlgByTopic = searchDialogues(migRoot, { query: "媒体运营 宣推" });
    assert.equal(dlgByTopic.length, 1);

    // 验证历史 JSON 回填 + 笔记/轮子 CJK 复合词检索 + recallContext 跨源兜底
    const backfill = backfillDialogueHistoryFromStreams(migRoot);
    assert.equal(backfill.imported, 0);

    saveNote(migRoot, {
      id: "refs/media-ops-checklist",
      title: "海狮媒体运营准备清单",
      summary: "包含校园交流宣推考核口径",
      domain: "personal",
      tags: ["media"],
      content: "# 清单\n- 对齐帕尼日化产品卖点与自媒体宣推组排期\n"
    });
    publishBrick(migRoot, {
      id: "utils/cjk-search-helper",
      title: "中文媒体运营分词检索器",
      summary: "处理海狮培训_媒体运营_2026 下划线词元切分",
      brickMd: "# Helper\n",
      files: [{ path: "index.ts", content: "export const ok = true;\n" }]
    });

    assert.equal(listNotes(migRoot, { query: "校园宣推考核" }).length >= 1, true);
    assert.equal(listBricks(migRoot, { query: "海狮培训_媒体运营_2026" }).length, 1);

    const recalled = recallContext(migRoot, {
      query: "媒体运营 帕尼日化",
      includeVault: true,
      includeDialogues: true
    });
    assert.ok((recalled.vaultHits?.length || 0) >= 1);
    assert.ok((recalled.dialogueHits?.length || 0) >= 1);
    assert.ok(recalled.compactText.includes("[Vault File]"));
    assert.ok(recalled.compactText.includes("[Past Dialogue]"));

    // 即使语料库仅 1 个文件且未命中 note/brick，多词 Tier 3 高重合检索也应给出有效 score 兜底命中
    const tier3Recall = recallContext(migRoot, {
      query: "媒体运营 帕尼日化 不存在第四词",
      maxBricks: 0,
      maxNotes: 0,
      includeVault: true,
      includeDialogues: false
    });
    assert.equal(tier3Recall.vaultHits?.length, 1);
  });

  it("extracts nested multipart EML bodies and patches OMML in non-document DOCX parts without re-zipping untouched files", () => {
    const root = makeTempDir("myvibe-regression-");

    // (a) multipart/mixed 内嵌 multipart/alternative：应同时抽出纯文本与 HTML 正文
    const plainToken = "EmlNestedPlainToken2027";
    const htmlToken = "EmlNestedHtmlToken2027";
    const nestedEmlPath = path.join(root, "nested.eml");
    const plainB64 = Buffer.from(`嵌套邮件正文 ${plainToken}`, "utf8").toString("base64");
    const htmlB64 = Buffer.from(`<p>嵌套邮件 HTML 预览 ${htmlToken}</p>`, "utf8").toString("base64");
    fs.writeFileSync(
      nestedEmlPath,
      [
        "Subject: Nested MIME EmlSubjectToken2027",
        "From: alice@example.com",
        "To: bob@example.com",
        "Date: Mon, 7 Dec 2026 09:00:00 +0800",
        "MIME-Version: 1.0",
        'Content-Type: multipart/mixed; boundary="mix-boundary-2027"',
        "",
        "--mix-boundary-2027",
        'Content-Type: multipart/alternative; boundary="alt-boundary-2027"',
        "",
        "--alt-boundary-2027",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        plainB64,
        "--alt-boundary-2027",
        "Content-Type: text/html; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        htmlB64,
        "--alt-boundary-2027--",
        "--mix-boundary-2027",
        'Content-Type: application/octet-stream; name="blob.bin"',
        "Content-Transfer-Encoding: base64",
        "",
        "AAECAwQ=",
        "--mix-boundary-2027--",
        ""
      ].join("\r\n"),
      "utf8"
    );

    const eml = extractEmlDocument(nestedEmlPath);
    assert.equal(eml.detectedTitle, "Nested MIME EmlSubjectToken2027");
    assert.ok(eml.text.includes(plainToken), eml.text);
    assert.ok(eml.html.includes(htmlToken), eml.html);
    assert.ok(!eml.text.includes("multipart/alternative"));
    assert.ok(!eml.html.includes("multipart/alternative"));

    // (b) 脚注内的 OMML 也应转换；无 OMML/图表的 DOCX 应原样返回同一 Buffer 引用
    const docxWithFootnoteMath = buildZipBuffer([
      {
        name: "word/document.xml",
        data: Buffer.from(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>正文无公式</w:t></w:r></w:p></w:body></w:document>'
        )
      },
      {
        name: "word/footnotes.xml",
        data: Buffer.from(
          '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:footnote w:id="1"><w:p><w:r><w:t>脚注说明</w:t></w:r><m:oMath><m:r><m:t>FootnoteMathToken2027</m:t></m:r></m:oMath></w:p></w:footnote></w:footnotes>'
        )
      }
    ]);
    const patchedDocx = preprocessDocxOmmlBuffer(docxWithFootnoteMath);
    assert.notStrictEqual(patchedDocx, docxWithFootnoteMath);
    const patchedFootnotes = readZipEntriesMap(patchedDocx, (name) => name === "word/footnotes.xml")
      .get("word/footnotes.xml")
      ?.toString("utf8");
    assert.ok(patchedFootnotes?.includes("FootnoteMathToken2027"), patchedFootnotes);
    assert.ok(patchedFootnotes?.includes("<w:t"), patchedFootnotes);
    assert.ok(!patchedFootnotes?.includes("oMath"), patchedFootnotes);

    const plainDocx = buildZipBuffer([
      {
        name: "word/document.xml",
        data: Buffer.from(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>普通文档 PlainDocxToken2027</w:t></w:r></w:p></w:body></w:document>'
        )
      },
      {
        name: "word/media/image1.png",
        data: Buffer.alloc(8 * 1024, 0x42)
      }
    ]);
    assert.strictEqual(preprocessDocxOmmlBuffer(plainDocx), plainDocx);
  });
});
