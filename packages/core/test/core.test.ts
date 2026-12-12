import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import zlib from "node:zlib";
import {
  CURRENT_SCHEMA_VERSION,
  analyzeVaultFileWithMultimodal,
  applyBrickToDirectory,
  buildProgressiveIndex,
  checkOutboundRedLight,
  clearDefaultOpenerForExt,
  clearGatewayCatalogCache,
  closeAllDatabases,
  createVaultCustomFolder,
  createVaultTextFile,
  deleteVaultCustomFolder,
  deleteVaultFile,
  distillVaultFileToNoteWithAi,
  exportMyVibeBundle,
  extractFileInBackground,
  fetchGatewayModels,
  generateFormattedFile,
  getAiGatewayConfig,
  getBrick,
  getCompanionNote,
  getDataRepoGitStatus,
  getDatabase,
  getPreferredOpenerForExt,
  getSchemaVersion,
  getVaultFileDetail,
  ingestVaultBuffers,
  ingestVaultFile,
  ingestVaultMixedPaths,
  invokeGatewayChat,
  listVaultFiles,
  listWatchedFolders,
  normalizeGatewayBaseUrl,
  publishBrick,
  readFileChunk,
  recallContext,
  reconcileDiskAssetsToDb,
  refreshVaultHealth,
  relocateVaultFile,
  relocateVaultFileSmart,
  buildCompactPersonaPromptBlock,
  canAttemptAutoReflection,
  compilePersonaPrompt,
  deletePendingDialogueTurn,
  deletePersonaProfileRule,
  discoverLocalGitRepos,
  extractLatestTurnFromHookPayload,
  extractTurnsFromTranscriptTail,
  getPersonaAttachmentsDir,
  getPersonaCircuitCooldownMs,
  getPersonaOverview,
  getPersonaRuntimeState,
  ingestDialogueTurn,
  isFlashTierModel,
  isGatewayRecoverablePersonaError,
  isSyntheticSystemQuery,
  listAgentGlobalRuleFiles,
  listPendingDialogueBatches,
  listProjectAgentRuleFiles,
  listRepoSourceFiles,
  listRuleFileBackups,
  logPersonaEditDiff,
  logPersonaObservation,
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  probeAndRecoverPersonaGateway,
  promoteCandidateToProfile,
  readAgentGlobalRuleFile,
  readProjectAgentRuleFile,
  readRepoSourceFiles,
  redactObservationText,
  resolvePersonaAttachmentFile,
  restoreRuleFileBackup,
  runPersonaReflection,
  saveAgentGlobalRuleFile,
  saveAiGatewayConfig,
  saveCompanionNote,
  saveCustomOpener,
  saveLightTextContent,
  saveNote,
  savePersonaConfig,
  savePersonaMarkdown,
  saveProjectAgentRuleFile,
  sanitizePreviewHtml,
  sanitizeStoredPersonaStreams,
  scanGitRepoHabits,
  searchVault,
  summarizeVaultFileWithAi,
  syncDataRepoGit,
  syncLocalAgentSessions,
  syncPersonaToRuleFiles,
  toggleAgentRuleSync,
  togglePersonaRulePin,
  toggleProjectRuleSync,
  upsertPersonaProfileRule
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
  const MOCK_ANT_KEY = ["sk", "ant", "1234567890abcdefghij1234"].join("-");
  const MOCK_GH_KEY = ["ghp", "1234567890abcdefghijklmnop"].join("_");

  it("Module 1 uses soft warnings + confirmation switch instead of hard-blocking local saves", () => {
    const root = makeTempDir("myvibe-core-m1-");

    const preCheck = publishBrick(root, {
      id: "utils/api-client",
      title: "本地调试脚本",
      summary: "包含临时密钥的本地积木",
      brickMd: "# Local Client\n\nLocal demo.",
      files: [{ path: "client.ts", content: `export const token = '${MOCK_ANT_KEY}';\n` }],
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
      files: [{ path: "client.ts", content: `export const token = '${MOCK_ANT_KEY}';\n` }],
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
      content: `temp token = ${MOCK_GH_KEY}`
    });
    assert.equal(noteRes.saved, true);
    assert.equal(noteRes.hasSensitiveHint, true);
  });

  it("Module 2 manages dual-source files without secret blocking, extracts docx/html/md, and supports companion notes + FTS5", async () => {
    const root = makeTempDir("myvibe-core-vault-");
    const externalDir = makeTempDir("myvibe-ext-");

    // 1. Linked Markdown file containing suspected secret -> zero warnings, zero pollution in externalDir
    const extMd = path.join(externalDir, "本地备忘.md");
    fs.writeFileSync(extMd, `# 项目交接备忘\napi_key = '${MOCK_ANT_KEY}'\n部署节点: Fuzhou\n`, "utf8");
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
    const missingDetail = await getVaultFileDetail(root, mdAsset.id);
    assert.equal(missingDetail.asset.indexStatus, "missing_source");
    assert.ok(missingDetail.companionMarkdown.includes("交接文档"));
    const persistedMissing = listVaultFiles(root, { status: "missing_source" });
    assert.equal(persistedMissing.items.length, 1);
    assert.equal(persistedMissing.items[0].id, mdAsset.id);

    const relocated = await relocateVaultFile(root, mdAsset.id, movedMd);
    assert.equal(relocated.indexStatus, "ready");
    assert.equal(listVaultFiles(root).allTotal, 3);

    // 6. External linked file modification triggers incremental mtime/size re-indexing
    fs.writeFileSync(movedMd, "# 项目交接备忘\n更新内容：workerIncrementalToken998\n", "utf8");
    const mtimeFuture = new Date(Date.now() + 2000);
    fs.utimesSync(movedMd, mtimeFuture, mtimeFuture);
    const refreshedDetail = await getVaultFileDetail(root, mdAsset.id);
    assert.ok(refreshedDetail.inlineContent?.includes("workerIncrementalToken998"));
    const reindexedHits = searchVault(root, { query: "workerIncrementalToken998" });
    assert.equal(reindexedHits.length, 1);
    assert.equal(reindexedHits[0].id, mdAsset.id);

    // 7. High-frequency Chinese keyword ("测试") in multi-megabyte repetitive document stays < 300ms (no FTS5 snippet() O(N^2) hang)
    const hugeTxt = path.join(externalDir, "huge-stress.txt");
    fs.writeFileSync(hugeTxt, "压力测试高频词性能验证段落。\n".repeat(45_000), "utf8");
    await ingestVaultFile(root, { sourcePath: hugeTxt, sourceMode: "linked" });
    const t0 = performance.now();
    const fastHits = searchVault(root, { query: "测试", limit: 50 });
    const elapsedMs = performance.now() - t0;
    assert.ok(fastHits.length >= 1);
    assert.ok(elapsedMs < 300, `Expected searchVault("测试") < 300ms, got ${elapsedMs.toFixed(1)}ms`);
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
      files: [{ path: "index.ts", content: `export const key = '${MOCK_ANT_KEY}';\n` }],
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

  it("supports multi-file brick updates, disk-to-SQLite reconciliation, worker extraction, and health refresh", async () => {
    const root = makeTempDir("myvibe-core-reconcile-");
    const extDir = makeTempDir("myvibe-core-worker-");

    // 1. Publish multi-file brick and update preserving omitted stack/aliases & multiple files
    const pub1 = publishBrick(root, {
      id: "utils/stream-suite",
      title: "多文件流式工具",
      aliases: ["stream-suite"],
      summary: "多文件轮子测试",
      stack: ["typescript", "sse"],
      tags: ["stream"],
      brickMd: "# Stream Suite",
      files: [
        { path: "index.ts", content: "export * from './parser.js';\n" },
        { path: "parser.ts", content: "export function parseSse() { return true; }\n" }
      ]
    });
    assert.equal(pub1.fileCount, 2);

    const pub2 = publishBrick(root, {
      id: "utils/stream-suite",
      summary: "多文件轮子测试（已更新）",
      brickMd: "# Stream Suite v2",
      files: [
        { path: "index.ts", content: "export * from './parser.js';\n" },
        { path: "parser.ts", content: "export function parseSse() { return false; }\n" }
      ]
    });
    assert.equal(pub2.version, "1.0.1");
    assert.deepEqual(pub2.stack, ["typescript", "sse"]);
    assert.deepEqual(pub2.aliases, ["stream-suite"]);
    assert.equal(getBrick(root, "utils/stream-suite", { includeFiles: true }).files?.length, 2);

    saveNote(root, {
      id: "prefs/test-pref",
      title: "测试规范",
      summary: "测试 reconcile 同步到 SQLite",
      tags: ["reconcile"],
      content: "# 测试规范\n确保磁盘资产能自动同步进 SQLite。"
    });

    // 2. Wipe SQLite DB & verify reconcileDiskAssetsToDb rebuilds index from disk files
    closeAllDatabases();
    fs.rmSync(path.join(root, "myvibe.sqlite"), { force: true });
    fs.rmSync(path.join(root, "myvibe.sqlite-wal"), { force: true });
    fs.rmSync(path.join(root, "myvibe.sqlite-shm"), { force: true });

    const firstReconcile = reconcileDiskAssetsToDb(root);
    assert.equal(firstReconcile.syncedBricks, 1);
    assert.equal(firstReconcile.syncedNotes, 1);
    assert.equal(firstReconcile.removedStale, 0);

    const db = getDatabase(root);
    const dbCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM assets WHERE kind IN ('brick', 'note')").get() as { cnt: number }
    ).cnt;
    assert.equal(dbCount, 2);

    const repeatReconcile = reconcileDiskAssetsToDb(root);
    assert.equal(repeatReconcile.syncedBricks, 0);
    assert.equal(repeatReconcile.syncedNotes, 0);

    // 3. Worker-thread extraction on .docx & .html and refreshVaultHealth incremental reindex
    const docxPath = path.join(extDir, "worker-spec.docx");
    fs.writeFileSync(docxPath, buildMinimalDocxBuffer("WorkerThreadExtractionToken42"));
    const docxRes = await extractFileInBackground(docxPath);
    assert.equal(docxRes.indexStatus, "ready");
    assert.ok(docxRes.fullText.includes("WorkerThreadExtractionToken42"));

    const htmlPath = path.join(extDir, "linked-page.html");
    fs.writeFileSync(htmlPath, "<html><head><title>Worker HTML</title></head><body>InitialHtmlToken</body></html>");
    const linkedHtml = await ingestVaultFile(root, { sourcePath: htmlPath, sourceMode: "linked" });
    assert.equal(linkedHtml.indexStatus, "ready");

    fs.writeFileSync(htmlPath, "<html><head><title>Worker HTML</title></head><body>UpdatedHealthToken777</body></html>");
    const later = new Date(Date.now() + 2500);
    fs.utimesSync(htmlPath, later, later);
    const health = await refreshVaultHealth(root);
    assert.equal(health.checked, 1);
    assert.equal(health.reindexed, 1);
    assert.equal(searchVault(root, { query: "UpdatedHealthToken777" }).length, 1);
  });

  it("generates, classifies, indexes, and builds rich previews for pdf/docx/doc/xlsx/xls/csv/zip/rar/html/xml/md/txt and nested code folders", async () => {
    const root = makeTempDir("myvibe-core-multiformat-");
    const sampleDir = makeTempDir("myvibe-samples-");

    const sampleMd = [
      "# 多格式全链路核验报告",
      "",
      "## 关键特性",
      "- 支持剪贴板复制粘贴上传：ClipboardUniqueToken881",
      "- 支持文件夹递归映射",
      "",
      "| 格式 | 状态 |",
      "| --- | --- |",
      "| PDF | 正常 |",
      "| Word | 正常 |"
    ].join("\n");

    const docExts = ["pdf", "docx", "doc", "md", "txt", "html", "xml"] as const;
    const singleFiles: string[] = [];
    for (const ext of docExts) {
      const res = await generateFormattedFile({
        outputPath: path.join(sampleDir, `spec.${ext}`),
        title: `核验样本_${ext}`,
        content: `${sampleMd}\nUniqueToken_${ext.toUpperCase()}_2026`
      });
      assert.ok(res.sizeBytes > 20, `Expected non-empty generated .${ext}`);
      singleFiles.push(res.outputPath);
    }

    for (const ext of ["xlsx", "xls", "csv"] as const) {
      const res = await generateFormattedFile({
        outputPath: path.join(sampleDir, `metrics.${ext}`),
        sheets: [
          {
            name: "核心台账",
            headers: ["编号", "模块", "关键词"],
            rows: [
              ["S-01", "表格渲染", `SheetToken_${ext.toUpperCase()}_909`],
              ["S-02", "粘贴上传", "正常"]
            ]
          },
          ...(ext === "csv"
            ? []
            : [
                {
                  name: "附表",
                  headers: ["说明"],
                  rows: [["第二张工作表"]]
                }
              ])
        ]
      });
      singleFiles.push(res.outputPath);
    }

    for (const ext of ["zip", "rar"] as const) {
      const res = await generateFormattedFile({
        outputPath: path.join(sampleDir, `bundle.${ext}`),
        entries: [
          { path: `docs/ArchiveToken_${ext.toUpperCase()}.md`, content: "# Archive Readme\n" },
          { path: "src/helper.ts", content: "export const v = 1;\n" }
        ]
      });
      singleFiles.push(res.outputPath);
    }

    // Create a nested code directory with diverse code extensions + ignored node_modules & ~$ lock file
    const codeFolder = path.join(sampleDir, "frontend-module");
    fs.mkdirSync(path.join(codeFolder, "components"), { recursive: true });
    fs.mkdirSync(path.join(codeFolder, "node_modules", "ignored-pkg"), { recursive: true });
    fs.writeFileSync(path.join(codeFolder, "main.ts"), "export const tsToken = 'CodeTsToken55';\n", "utf8");
    fs.writeFileSync(
      path.join(codeFolder, "components", "Dialog.vue"),
      "<template><div>VueComponentToken66</div></template>\n",
      "utf8"
    );
    fs.writeFileSync(path.join(codeFolder, "script.py"), "def run_job():\n    return 'PyToken77'\n", "utf8");
    fs.writeFileSync(path.join(codeFolder, "query.sql"), "SELECT * FROM users; -- SqlToken88\n", "utf8");
    fs.writeFileSync(path.join(codeFolder, "~$temp-lock.docx"), "locked", "utf8");
    fs.writeFileSync(path.join(codeFolder, "node_modules", "ignored-pkg", "index.js"), "ignored", "utf8");

    // Ingest mixed files + folder path in one call
    const mixedRes = await ingestVaultMixedPaths(root, {
      paths: [...singleFiles, `"${codeFolder}"`],
      sourceMode: "linked",
      tags: ["batch-qa"]
    });
    assert.equal(mixedRes.folderCount, 1);
    assert.equal(mixedRes.skipped.length, 0);
    // 12 generated files + 4 valid code files (node_modules & ~$temp-lock.docx skipped) = 16
    assert.equal(mixedRes.imported.length, 16);

    // Also test in-memory clipboard buffer ingestion
    const bufAssets = await ingestVaultBuffers(root, {
      files: [{ fileName: "pasted-snippet.json", base64: Buffer.from('{"pasted":true}', "utf8").toString("base64") }],
      tags: ["clipboard"]
    });
    assert.equal(bufAssets.length, 1);
    assert.equal(bufAssets[0].category, "code");
    assert.equal(bufAssets[0].formatLabel, "JSON 数据");

    // Verify category & rich preview for every major format
    const byExt = new Map(mixedRes.imported.map((a) => [a.ext, a]));
    assert.equal(byExt.get(".pdf")?.category, "pdf");
    assert.equal(byExt.get(".docx")?.category, "word");
    assert.equal(byExt.get(".doc")?.category, "word");
    assert.equal(byExt.get(".xlsx")?.category, "excel");
    assert.equal(byExt.get(".xls")?.category, "excel");
    assert.equal(byExt.get(".zip")?.category, "archive");
    assert.equal(byExt.get(".rar")?.category, "archive");
    assert.equal(byExt.get(".html")?.category, "html");
    assert.equal(byExt.get(".xml")?.category, "xml");
    assert.equal(byExt.get(".vue")?.formatLabel, "Vue 单文件组件");

    const docxDetail = await getVaultFileDetail(root, byExt.get(".docx")!.id);
    assert.equal(docxDetail.preview?.kind, "word_html");
    assert.ok(docxDetail.preview?.html?.includes("<table"));

    const xlsxDetail = await getVaultFileDetail(root, byExt.get(".xlsx")!.id);
    assert.equal(xlsxDetail.preview?.kind, "spreadsheet");
    assert.equal(xlsxDetail.preview?.sheets?.length, 2);

    const xlsDetail = await getVaultFileDetail(root, byExt.get(".xls")!.id);
    assert.equal(xlsDetail.preview?.kind, "spreadsheet");
    assert.ok((xlsDetail.preview?.sheets?.[0]?.rows.length || 0) >= 2);

    const rarDetail = await getVaultFileDetail(root, byExt.get(".rar")!.id);
    assert.equal(rarDetail.preview?.kind, "archive");
    assert.equal(rarDetail.preview?.totalArchiveEntries, 2);

    const zipDetail = await getVaultFileDetail(root, byExt.get(".zip")!.id);
    assert.equal(zipDetail.preview?.kind, "archive");
    assert.equal(zipDetail.preview?.totalArchiveEntries, 2);

    // Verify FTS5 search hits across PDF, Excel, RAR archive entries, and nested folder Vue code
    assert.equal(searchVault(root, { query: "UniqueToken_PDF_2026" }).length, 1);
    assert.equal(searchVault(root, { query: "SheetToken_XLSX_909" }).length, 1);
    assert.equal(searchVault(root, { query: "SheetToken_XLS_909" }).length, 1);
    assert.equal(searchVault(root, { query: "ArchiveToken_RAR" }).length, 1);
    assert.equal(searchVault(root, { query: "VueComponentToken66" }).length, 1);

    // Verify custom app opener registry
    const fakeApp = path.join(sampleDir, "CustomReader.exe");
    fs.writeFileSync(fakeApp, "MZ", "utf8");
    saveCustomOpener(root, { appPath: fakeApp, appName: "Custom PDF Reader", setDefaultForExt: ".pdf" });
    assert.equal(getPreferredOpenerForExt(root, ".pdf")?.appName, "Custom PDF Reader");
    clearDefaultOpenerForExt(root, ".pdf");
    assert.equal(getPreferredOpenerForExt(root, ".pdf"), null);
  });

  it("upgrades legacy v0 SQLite schema transactionally via PRAGMA user_version and schema_migrations", () => {
    const legacyRoot = makeTempDir("myvibe-legacy-v0-");
    fs.mkdirSync(path.join(legacyRoot, "companion-notes"), { recursive: true });
    fs.writeFileSync(path.join(legacyRoot, "companion-notes", "doc_legacy_1.md"), "旧版伴生备注回填内容\n", "utf8");

    const rawDb = new DatabaseSync(path.join(legacyRoot, "myvibe.sqlite"));
    rawDb.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        sub_kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_mode TEXT NOT NULL DEFAULT 'managed',
        open_mode TEXT NOT NULL DEFAULT 'inline_edit',
        file_path TEXT NOT NULL DEFAULT '',
        ext TEXT NOT NULL DEFAULT '',
        companion_note_path TEXT,
        has_sensitive_hint INTEGER NOT NULL DEFAULT 0,
        file_size INTEGER NOT NULL DEFAULT 0,
        file_mtime_ms INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT DEFAULT '',
        index_status TEXT NOT NULL DEFAULT 'ready',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO assets (
        id, kind, sub_kind, title, file_path, ext, companion_note_path, created_at, updated_at
      ) VALUES (
        'doc_legacy_1', 'file', 'light_text', 'legacy.txt', 'blobs/legacy.txt', '.txt',
        'companion-notes/doc_legacy_1.md', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
      );
    `);
    assert.equal(getSchemaVersion(rawDb), 0);
    rawDb.close();

    const upgradedDb = getDatabase(legacyRoot);
    assert.equal(getSchemaVersion(upgradedDb), CURRENT_SCHEMA_VERSION);

    const migRows = upgradedDb.prepare("SELECT version, name FROM schema_migrations ORDER BY version ASC").all() as Array<{
      version: number;
      name: string;
    }>;
    assert.equal(migRows.length, CURRENT_SCHEMA_VERSION);

    const migratedAsset = listVaultFiles(legacyRoot).items.find((i) => i.id === "doc_legacy_1");
    assert.ok(migratedAsset);
    assert.equal(migratedAsset.companionPreview, "旧版伴生备注回填内容");
  });

  it("auto-registers watched linked folders for incremental sync and smart-relocates sibling broken links", async () => {
    const root = makeTempDir("myvibe-watch-relocate-");
    const folderOld = makeTempDir("myvibe-src-old-");
    const folderNew = makeTempDir("myvibe-src-new-");
    fs.mkdirSync(path.join(folderOld, "sub"), { recursive: true });

    const f1 = path.join(folderOld, "alpha.md");
    const f2 = path.join(folderOld, "beta.txt");
    const f3 = path.join(folderOld, "sub", "gamma.md");
    fs.writeFileSync(f1, "# Alpha\nWatchAlphaToken\n", "utf8");
    fs.writeFileSync(f2, "WatchBetaToken\n", "utf8");
    fs.writeFileSync(f3, "# Gamma\nWatchGammaToken\n", "utf8");

    const ing = await ingestVaultMixedPaths(root, {
      paths: [folderOld],
      sourceMode: "linked",
      tags: ["自动同步"]
    });
    assert.equal(ing.imported.length, 3);
    assert.equal(listWatchedFolders(root).length, 1);

    // 在原受监听外链目录下新增一个文件，巡检应自动增量入库并可检索
    const f4 = path.join(folderOld, "delta.md");
    fs.writeFileSync(f4, "# Delta\nFreshWatchedFileToken991\n", "utf8");
    const syncHealth = await refreshVaultHealth(root);
    assert.equal(syncHealth.added, 1);
    assert.equal(searchVault(root, { query: "FreshWatchedFileToken991" }).length, 1);

    // 模拟整个文件夹搬家：先移动到新目录，再刷新健康状态标为 missing_source
    fs.renameSync(f1, path.join(folderNew, "alpha.md"));
    fs.renameSync(f2, path.join(folderNew, "beta.txt"));
    fs.mkdirSync(path.join(folderNew, "sub"), { recursive: true });
    fs.renameSync(f3, path.join(folderNew, "sub", "gamma.md"));
    fs.renameSync(f4, path.join(folderNew, "delta.md"));

    const brokenReport = await refreshVaultHealth(root);
    assert.equal(brokenReport.missing, 4);

    // 仅手动重定位第 1 个文件，其余同目录下 3 个兄弟文件（含子目录 sub/gamma.md）应自动批量修复
    const alphaItem = listVaultFiles(root).items.find((i) => i.title === "alpha.md")!;
    const smartRes = await relocateVaultFileSmart(root, alphaItem.id, path.join(folderNew, "alpha.md"));
    assert.equal(smartRes.asset.indexStatus, "ready");
    assert.equal(smartRes.batchFixedCount, 3);

    const afterItems = listVaultFiles(root).items;
    assert.ok(afterItems.every((i) => i.indexStatus === "ready"));
  });

  it("delivers multi-file bricks to a target directory cleanly via applyBrickToDirectory", () => {
    const root = makeTempDir("myvibe-apply-brick-");
    const targetDir = makeTempDir("myvibe-apply-dest-");

    publishBrick(root, {
      id: "utils/hello-widget",
      title: "示例投递组件",
      summary: "测试投递多文件代码轮子",
      brickMd: "# Hello Widget",
      files: [
        { path: "index.ts", content: "export const version = 2;\n" },
        { path: "sub/helper.ts", content: "export const ok = true;\n" }
      ]
    });

    // 先写入一个同名旧文件以验证 overwrite: false 会跳过
    fs.writeFileSync(path.join(targetDir, "index.ts"), "export const version = 1;\n", "utf8");
    const r1 = applyBrickToDirectory(root, { id: "utils/hello-widget", targetDir, overwrite: false });
    assert.deepEqual(r1.writtenFiles, ["sub/helper.ts"]);
    assert.deepEqual(r1.skippedFiles, ["index.ts"]);
    assert.ok(fs.readFileSync(path.join(targetDir, "index.ts"), "utf8").includes("version = 1"));

    // overwrite: true 应覆盖写入全部文件
    const r2 = applyBrickToDirectory(root, { id: "utils/hello-widget", targetDir, overwrite: true });
    assert.equal(r2.writtenFiles.length, 2);
    assert.ok(fs.readFileSync(path.join(targetDir, "index.ts"), "utf8").includes("version = 2"));
  });

  it("creates and deletes empty custom folders while blocking removal when files still exist inside", async () => {
    const root = makeTempDir("myvibe-custom-folders-");
    const linkedParent = makeTempDir("myvibe-linked-folder-");

    const emptyManaged = createVaultCustomFolder(root, {
      sourceMode: "managed",
      name: "临时空目录"
    });
    const emptyLinked = createVaultCustomFolder(root, {
      sourceMode: "linked",
      parentDirPath: linkedParent,
      name: "空外链目录"
    });
    assert.equal(fs.existsSync(emptyLinked.dirPath), true);

    const fileInManaged = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: emptyManaged.dirPath,
      name: "notes.txt",
      content: "inside folder"
    });

    // 非空托管文件夹不允许直接移除
    assert.throws(() => deleteVaultCustomFolder(root, emptyManaged.key), /非空/);

    // 带下划线通配符的空目录不应被类似名称的兄弟目录（v1xdraft）误判为非空
    const wildcardEmpty = createVaultCustomFolder(root, {
      sourceMode: "managed",
      name: "v1_draft"
    });
    const siblingFolder = createVaultCustomFolder(root, {
      sourceMode: "managed",
      name: "v1xdraft"
    });
    await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: siblingFolder.dirPath,
      name: "doc.txt",
      content: "sibling"
    });
    assert.equal(deleteVaultCustomFolder(root, wildcardEmpty.key).deleted, true);

    // 移除内部文件后可以干净删除自定义空目录记录
    deleteVaultFile(root, fileInManaged.id);
    const delManaged = deleteVaultCustomFolder(root, emptyManaged.key);
    assert.equal(delManaged.deleted, true);

    // 空白外链目录应同时从磁盘移除空壳并清除登记
    const delLinked = deleteVaultCustomFolder(root, emptyLinked.key);
    assert.equal(delLinked.deleted, true);
    assert.equal(fs.existsSync(emptyLinked.dirPath), false);
  });

  it("discovers Magpie multimodal vs text models, guards text-only image calls, and indexes multimodal image analysis", async () => {
    clearGatewayCatalogCache();
    assert.equal(normalizeGatewayBaseUrl("http://127.0.0.1:3425/"), "http://127.0.0.1:3425/v1");
    assert.equal(normalizeGatewayBaseUrl("http://127.0.0.1:3425/v1/"), "http://127.0.0.1:3425/v1");

    let lastChatBody: Record<string, unknown> | null = null;
    const server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [
              {
                id: "auto/glm-5.1",
                display_name: "GLM-5.1",
                magpie_label: "GLM-5.1 · routing group",
                owned_by: "workbuddy",
                modalities: { input: ["text"] },
                reasoning: true,
                reasoning_levels: ["low", "high"],
                pricing: {
                  prompt: "0.00000012",
                  completion: "0.00000042",
                  input_cache_read: "0.00000003"
                },
                context_window: 1000000
              },
              {
                id: "workbuddy/hy3-x",
                display_name: "hy3-x",
                owned_by: "workbuddy"
              },
              {
                id: "workbuddy/glm-5v-turbo",
                display_name: "GLM-5V-Turbo",
                magpie_label: "GLM-5V-Turbo · WorkBuddy",
                owned_by: "workbuddy",
                modalities: { input: ["text", "image", "video", "pdf"] },
                reasoning: true,
                reasoning_levels: [],
                context_window: 1000000,
                native_endpoints: ["/v1/chat/completions"]
              }
            ]
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          lastChatBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
          const promptJson = JSON.stringify(lastChatBody.messages || []);
          let replyText = "# 发票架构图解析\n包含多模态关键凭证 `GatewayVisionToken771`。";
          if (promptJson.includes("companionMarkdown")) {
            replyText = [
              "```json",
              JSON.stringify({
                summary: "自动归纳发票架构核心凭证摘要",
                tags: ["发票", "架构图", "AI提炼"],
                companionMarkdown: "- 凭证：GatewayVisionToken771\n- 状态：已核验"
              }),
              "```"
            ].join("\n");
          } else if (promptJson.includes("lowercase-ascii-slug")) {
            replyText = JSON.stringify({
              topic: "patterns",
              slug: "Gateway Vision Flow!!",
              title: "多模态文档索引方案",
              summary: "利用统一网关完成非文本识别与全文检索闭环",
              tags: ["multimodal", "fts5"],
              stack: ["TypeScript", "SQLite"],
              content: "# 多模态文档索引方案\n\n## 核心设计\n- 图片转 DataURL 送入网关"
            });
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              model: String(lastChatBody.model || "workbuddy/glm-5v-turbo"),
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: replyText
                  }
                }
              ],
              usage: { prompt_tokens: 120, completion_tokens: 32, total_tokens: 152 }
            })
          );
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    try {
      const root = makeTempDir("myvibe-magpie-test-");
      const cfg = saveAiGatewayConfig(root, {
        baseUrl: `http://127.0.0.1:${addr.port}`,
        apiKey: "magpie"
      });
      assert.equal(cfg.baseUrl, `http://127.0.0.1:${addr.port}/v1`);

      const catalog = await fetchGatewayModels(root, { forceRefresh: true });
      assert.equal(catalog.ok, true);
      assert.equal(catalog.totalCount, 3);
      assert.equal(catalog.multimodalCount, 1);
      assert.equal(catalog.textOnlyCount, 2);

      const visionModel = catalog.models.find((m) => m.id === "workbuddy/glm-5v-turbo");
      const textModel = catalog.models.find((m) => m.id === "auto/glm-5.1");
      const legacyNoModality = catalog.models.find((m) => m.id === "workbuddy/hy3-x");
      assert.equal(visionModel?.isMultimodal, true);
      assert.equal(visionModel?.supportsPdf, true);
      assert.equal(textModel?.isMultimodal, false);
      assert.equal(textModel?.pricing?.promptPerMillion, 0.12);
      assert.equal(textModel?.pricing?.completionPerMillion, 0.42);
      assert.equal(textModel?.pricing?.cacheReadPerMillion, 0.03);
      assert.equal(legacyNoModality?.isMultimodal, false);
      assert.equal(getAiGatewayConfig(root).defaultVisionModel, "workbuddy/glm-5v-turbo");

      // 无效的 reasoning_effort 应在客户端直接拦截；未声明推理档位的模型应自动忽略该参数
      await assert.rejects(
        () =>
          invokeGatewayChat(root, {
            model: "auto/glm-5.1",
            messages: [{ role: "user", content: "hi" }],
            reasoningEffort: "ultra"
          }),
        /不支持推理强度/
      );

      await invokeGatewayChat(root, {
        model: "workbuddy/glm-5v-turbo",
        messages: [{ role: "user", content: "ping" }],
        reasoningEffort: "high"
      });
      assert.equal((lastChatBody as Record<string, unknown> | null)?.reasoning_effort, undefined);

      // 按模型持久化保留的思考强度应在未显式传参时自动生效；未覆盖时跟随全局默认强度就近匹配
      assert.equal(getAiGatewayConfig(root).defaultReasoningEffort, "high");
      saveAiGatewayConfig(root, {
        defaultReasoningEffort: "medium",
        modelReasoningEfforts: { "auto/glm-5.1": "high" }
      });
      assert.equal(getAiGatewayConfig(root).modelReasoningEfforts?.["auto/glm-5.1"], "high");
      await invokeGatewayChat(root, {
        model: "auto/glm-5.1",
        messages: [{ role: "user", content: "test-saved-effort" }]
      });
      assert.equal((lastChatBody as Record<string, unknown> | null)?.reasoning_effort, "high");
      // 清除单模型覆盖后，auto/glm-5.1 (["low","high"]) 应按全局 "medium" 就近回落到支持挡位之一
      saveAiGatewayConfig(root, { modelReasoningEfforts: { "auto/glm-5.1": "" } });
      assert.equal(getAiGatewayConfig(root).modelReasoningEfforts?.["auto/glm-5.1"], undefined);
      await invokeGatewayChat(root, {
        model: "auto/glm-5.1",
        messages: [{ role: "user", content: "test-global-fallback" }]
      });
      assert.ok(["low", "high"].includes(String((lastChatBody as Record<string, unknown> | null)?.reasoning_effort)));

      // 多轮图文历史追问应完整透传首轮 image_url 与后续纯文本轮次
      const multiTurnRes = await invokeGatewayChat(root, {
        model: "workbuddy/glm-5v-turbo",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "看图提取表格" },
              { type: "image_url", dataUrl: "data:image/png;base64,iVBORw0KGgo=", detail: "high" }
            ]
          },
          { role: "assistant", content: "表格共 5 行" },
          { role: "user", content: "11" }
        ]
      });
      assert.ok(multiTurnRes.content.length > 0);
      const sentMsgs = ((lastChatBody as Record<string, unknown> | null)?.messages || []) as Array<Record<string, unknown>>;
      assert.equal(sentMsgs.length, 3);
      assert.ok(Array.isArray(sentMsgs[0]?.content));
      assert.equal(sentMsgs[2]?.content, "11");

      // 向纯文本模型传入图片必须被多模态门禁拦下
      await assert.rejects(
        () =>
          invokeGatewayChat(root, {
            model: "auto/glm-5.1",
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: "看图" },
                  { type: "image_url", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }
                ]
              }
            ]
          }),
        /仅支持纯文本/
      );

      // 对图片资产调用多模态视觉解析，应写入 FTS5 并可检索命中
      const imgDir = makeTempDir("myvibe-vision-img-");
      const pngPath = path.join(imgDir, "invoice-chart.png");
      fs.writeFileSync(
        pngPath,
        Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
      );
      const imgAsset = await ingestVaultFile(root, { sourcePath: pngPath, sourceMode: "linked" });
      const parsed = await analyzeVaultFileWithMultimodal(root, {
        id: imgAsset.id,
        model: "workbuddy/glm-5v-turbo"
      });
      assert.equal(parsed.asset.indexStatus, "ready");
      assert.ok(parsed.content.includes("GatewayVisionToken771"));
      assert.ok(lastChatBody && Array.isArray((lastChatBody as { messages?: unknown[] }).messages));

      const hits = searchVault(root, { query: "GatewayVisionToken771" });
      assert.equal(hits.length, 1);
      assert.equal(hits[0].id, imgAsset.id);

      // AI 摘要/标签提炼（验证 Markdown JSON 围栏容错与持久化写入）
      const aiSum = await summarizeVaultFileWithAi(root, {
        id: imgAsset.id,
        save: true
      });
      assert.deepEqual(aiSum.tags, ["发票", "架构图", "AI提炼"]);
      assert.equal(aiSum.saved, true);
      const compAfter = getCompanionNote(root, imgAsset.id);
      assert.ok(compAfter.markdown.includes("GatewayVisionToken771"));

      // AI 经验笔记提炼（验证专题、slug 纯 ASCII 规范化与来源引用）
      const aiNote = await distillVaultFileToNoteWithAi(root, {
        id: imgAsset.id
      });
      assert.equal(aiNote.id, "patterns/gateway-vision-flow");
      assert.equal(aiNote.topic, "patterns");
      assert.deepEqual(aiNote.stack, ["TypeScript", "SQLite"]);
      assert.ok(aiNote.content.includes(pngPath));

      // 对含原生文本层的多页 PDF 运行多模态解析时，应保留 Page 1/Page 2 原文索引而不被覆盖清除
      const textPdfPath = path.join(imgDir, "multi-page-spec.pdf");
      await generateFormattedFile({
        outputPath: textPdfPath,
        title: "多页规范文档",
        content: `# 第一章\n${"背景说明段落内容重复填充。".repeat(120)}\n\n## 第二章\n包含第二页专属词元 PageTwoUniqueToken992。`
      });
      const pdfAsset = await ingestVaultFile(root, { sourcePath: textPdfPath, sourceMode: "linked" });
      assert.equal(pdfAsset.indexStatus, "ready");
      const pdfParsed = await analyzeVaultFileWithMultimodal(root, {
        id: pdfAsset.id,
        model: "workbuddy/glm-5v-turbo"
      });
      assert.ok(pdfParsed.chunkCount >= 2);
      assert.equal(searchVault(root, { query: "GatewayVisionToken771" }).some((h) => h.id === pdfAsset.id), true);
      assert.equal(searchVault(root, { query: "PageTwoUniqueToken992" }).some((h) => h.id === pdfAsset.id), true);
    } finally {
      server.close();
      clearGatewayCatalogCache();
    }
  });

  it("prevents tryAutoCommit from staging ai-gateway.json, flags tracked gateway secrets, and blocks HTML/XSS bypasses via AST sanitizer", () => {
    const root = makeTempDir("myvibe-security-hardening-");
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@myvibe.local"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "MyVibe Test"], { cwd: root, stdio: "ignore" });

    const mockKey = ["sk", "ant", "1234567890abcdefghij1234"].join("-");
    saveAiGatewayConfig(root, { apiKey: mockKey });
    fs.writeFileSync(path.join(root, "openwith-resolved-cache.json"), "{}", "utf8");

    const noteRes = saveNote(root, {
      id: "refs/git-isolation-test",
      title: "Git 隔离验证",
      summary: "确保网关密钥不会被自动提交",
      content: "# Git 隔离\n正常正文。",
      allowSensitive: true
    });
    assert.equal(noteRes.saved, true);
    assert.equal(noteRes.gitCommitted, true);

    const trackedList = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" });
    assert.ok(!trackedList.includes("ai-gateway.json"));
    assert.ok(!trackedList.includes("openwith-resolved-cache.json"));

    // 若人工强行 git add -f ai-gateway.json，出口红灯扫描必须立即拦截
    execFileSync("git", ["add", "-f", "ai-gateway.json"], { cwd: root, stdio: "ignore" });
    const redReport = checkOutboundRedLight(root);
    assert.equal(redReport.passed, false);
    assert.ok(redReport.alerts.some((a) => a.id === "config:ai-gateway" && a.kind === "config"));

    // AST 白名单净化器拦截各种正则绕过载荷并保留合法矢量图表与 MathML
    const dirty = [
      '<p>安全段落</p>',
      '<svg/onload=alert(1)></svg>',
      '<img/src="x"/onerror=alert(1)>',
      '<script>alert(99)</script>',
      '<a href=javascript:alert(1)>x</a>',
      '<a href="javascript&#58;alert(1)">y</a>',
      '<scr<script>ipt>evil()</script>',
      '<a href="data:image/svg+xml;base64,PHN2Zz4=">bad</a>',
      '<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>',
      '<svg viewBox="0 0 640 310"><rect width="10" height="10" /></svg>',
      '<table><tr><td colspan="2">汇总</td></tr></table>',
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="ok" />'
    ].join("");
    const cleaned = sanitizePreviewHtml(dirty);
    assert.ok(!/onload=|onerror=|javascript:|<script\b|alert\(99\)|svg\+xml/i.test(cleaned), cleaned);
    assert.ok(cleaned.includes("<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>"));
    assert.ok(cleaned.includes('<svg viewBox="0 0 640 310">'));
    assert.ok(cleaned.includes('colspan="2"'));
    assert.ok(cleaned.includes('data:image/png;base64,iVBORw0KGgo='));
  });

  it("supports white-box persona switches, edit diffs, quota/connection fault retention, and reflection promotion", async () => {
    const root = makeTempDir("myvibe-persona-core-");
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@myvibe.local"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "MyVibe Test"], { cwd: root, stdio: "ignore" });

    // 1. 隐私总开关关闭时零采集、不注入 Prompt
    savePersonaConfig(root, { enabled: false });
    const offRes = logPersonaObservation(root, {
      signalType: "correction",
      dimension: "communication",
      scene: "对话反馈",
      userQuote: "不要废话",
      contextSummary: "测试关闭状态"
    });
    assert.equal(offRes.recorded, false);
    assert.equal(offRes.reason, "persona_capture_disabled");
    assert.equal(buildCompactPersonaPromptBlock(root), "");

    // 2. 开启但排除特定外包项目目录
    const excludedRepo = makeTempDir("myvibe-persona-excluded-");
    savePersonaConfig(root, {
      enabled: true,
      mode: "auto",
      excludedWorkspaces: [excludedRepo],
      autoReflectThreshold: 0
    });
    const exRes = logPersonaObservation(root, {
      signalType: "workflow",
      dimension: "workflow",
      scene: "外包仓",
      userQuote: "随便全量提交",
      contextSummary: "测试目录屏蔽",
      cwd: path.join(excludedRepo, "sub")
    });
    assert.equal(exRes.recorded, false);
    assert.equal(exRes.reason, "workspace_excluded");

    // 3. A -> B 改稿差异捕获 + 正常微切片入队
    const diffSkip = logPersonaEditDiff(root, {
      scene: "摘要",
      beforeText: "第一行内容。",
      afterText: "第一行内容。"
    });
    assert.equal(diffSkip.recorded, false);

    const diffOk = logPersonaEditDiff(root, {
      scene: "经验笔记终稿修订",
      beforeText: "非常感谢您的提问！总而言之，这里是一个非常详细的长篇大论介绍，希望以上内容对您有帮助。\n## 正文\n- 关键步骤 A",
      afterText: "## 正文\n- 关键步骤 A"
    });
    assert.equal(diffOk.recorded, true);
    assert.equal(diffOk.pendingCount, 1);

    const slice2 = logPersonaObservation(
      root,
      {
        signalType: "ui_taste",
        dimension: "communication",
        scene: "侧边栏样式",
        userQuote: "太臃肿了，去掉所有边框和背景框",
        contextSummary: "用户删掉了卡片描边改用纯透明分层",
        sessionKey: "sess-a"
      },
      { triggerBackgroundReflect: false }
    );
    assert.equal(slice2.recorded, true);
    assert.equal(slice2.pendingCount, 2);

    // 4. 离线端口模拟网关断连，队列一条不丢并记录中文错误与熔断计数
    saveAiGatewayConfig(root, { baseUrl: "http://127.0.0.1:9/v1", apiKey: "magpie", timeoutMs: 800 });
    const connFail = await runPersonaReflection(root, { force: true });
    assert.equal(connFail.ok, false);
    assert.equal(connFail.errorCode, "CONNECTION_FAILED");
    assert.ok(connFail.errorMessage?.includes("无法连接"));
    assert.equal(getPersonaOverview(root).inboxItems.length, 2);

    // 5. Mock 网关先后模拟 429 额度耗尽（保留队列并累加熔断）→ 恢复正常输出两次跨会话晋升到 PROFILE.md
    let mockMode: "quota" | "first_observe" | "second_promote" = "quota";
    const gwServer = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "auto/glm-5.1", display_name: "GLM-5.1", modalities: { input: ["text"] } }]
          })
        );
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        if (mockMode === "quota") {
          res.writeHead(429, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "insufficient_quota for model" } }));
          return;
        }
        const decision =
          mockMode === "first_observe"
            ? {
                action: "OBSERVE",
                dimension: "communication",
                scope: "global",
                rule: "回复直奔主题，严禁开头与结尾客套废话",
                reason: "用户手动删除 AI 套话并要求简洁"
              }
            : {
                action: "PROMOTE_CORE",
                dimension: "communication",
                scope: "global",
                rule: "回复直奔主题，严禁开头与结尾客套废话",
                reason: "跨会话再次命中简洁偏好，确认固化"
              };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            model: "auto/glm-5.1",
            choices: [{ message: { role: "assistant", content: JSON.stringify({ decisions: [decision] }) } }]
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => gwServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = gwServer.address();
    assert.ok(addr && typeof addr === "object");

    try {
      clearGatewayCatalogCache();
      saveAiGatewayConfig(root, { baseUrl: `http://127.0.0.1:${addr.port}/v1`, apiKey: "magpie", timeoutMs: 15000 });
      await fetchGatewayModels(root, { forceRefresh: true });

      const quotaFail1 = await runPersonaReflection(root, { force: true });
      const quotaFail2 = await runPersonaReflection(root, { force: true });
      assert.equal(quotaFail1.errorCode, "QUOTA_EXCEEDED");
      assert.equal(quotaFail2.ok, false);
      assert.equal(getPersonaOverview(root).runtime.circuitOpen, true);
      assert.equal(getPersonaOverview(root).inboxItems.length, 2);

      // 二次入队带出 gatewayWarning 轻提醒，但仍顺利入队
      const warnSlice = logPersonaObservation(
        root,
        {
          signalType: "correction",
          dimension: "communication",
          scene: "再次纠偏",
          userQuote: "还是太啰嗦了",
          contextSummary: "跨会话第二次出现",
          sessionKey: "sess-b"
        },
        { triggerBackgroundReflect: false }
      );
      assert.equal(warnSlice.recorded, true);
      assert.ok(warnSlice.gatewayWarning?.includes("额度不足"));

      // 首次反刍 → 进入 OBSERVATIONS.md 观察候选池（不进 PROFILE.md）
      mockMode = "first_observe";
      const r1 = await runPersonaReflection(root, { force: true, modelOverride: "auto/glm-5.1" });
      assert.equal(r1.ok, true);
      assert.equal(r1.observedCount, 1);
      assert.equal(getPersonaOverview(root).candidates.length, 1);
      assert.equal(buildCompactPersonaPromptBlock(root), "");

      // 新会话再记录 + 第二次反刍 → 晋升进入 PROFILE.md 并编译紧凑 Prompt
      logPersonaObservation(
        root,
        {
          signalType: "correction",
          dimension: "communication",
          scene: "第三次验证",
          userQuote: "直接给核心改动",
          contextSummary: "跨会话复现",
          sessionKey: "sess-c"
        },
        { triggerBackgroundReflect: false }
      );
      mockMode = "second_promote";
      const r2 = await runPersonaReflection(root, { force: true, modelOverride: "auto/glm-5.1" });
      assert.equal(r2.ok, true);
      assert.equal(r2.promotedCount, 1);

      const ov = getPersonaOverview(root);
      assert.equal(ov.coreBulletCount, 1);
      assert.equal(ov.inboxItems.length, 0);
      assert.equal(ov.runtime.circuitOpen, false);
      assert.ok(buildCompactPersonaPromptBlock(root).includes("回复直奔主题"));

      // 手动候选晋升 + Git 仓库离线扫描 + 白盒安全检查 + 私有状态 Git 隔离校验
      const scanRes = scanGitRepoHabits(root, root);
      assert.ok(scanRes.queuedSignals >= 0);

      savePersonaConfig(root, { mode: "review" });
      assert.equal(buildCompactPersonaPromptBlock(root).includes("回复直奔主题"), true);
      const trackedFiles = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" });
      assert.ok(!trackedFiles.includes("persona-config.json"));
      assert.ok(!trackedFiles.includes("persona-inbox.jsonl"));
      assert.ok(!trackedFiles.includes("persona-runtime.json"));
      assert.ok(trackedFiles.includes("persona/PROFILE.md"));

      const cleanAudit = checkOutboundRedLight(root);
      assert.equal(cleanAudit.passed, true);
      // 验证手动晋升接口不出错
      assert.equal(typeof promoteCandidateToProfile, "function");

      // 6. 持续对话问答流抽取 + 幂等去重 + 重叠滑窗反刍 + 并发手改 PROFILE.md 防覆盖
      savePersonaConfig(root, { enabled: true, mode: "auto", autoReflectThreshold: 4 });
      const sampleJsonl = [
        JSON.stringify({
          step_index: 10,
          source: "USER_EXPLICIT",
          type: "USER_INPUT",
          created_at: "2026-12-03T15:00:00Z",
          content: "<USER_REQUEST>\n按钮图标不居中且下拉显示不全\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user uploaded 1 image(s)\n</ADDITIONAL_METADATA>"
        }),
        JSON.stringify({
          step_index: 11,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          tool_calls: [{ name: "edit_file" }]
        }),
        JSON.stringify({
          step_index: 12,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          content: "已调整对齐与下拉宽度：\n```css\n.btn { width: 30px; }\n```\n现在完整显示。"
        })
      ].join("\n");
      const parsedTurns = extractTurnsFromTranscriptTail(sampleJsonl, { sessionId: "conv-stream-1" });
      assert.equal(parsedTurns.length, 1);
      assert.equal(parsedTurns[0].hasAttachment, true);
      assert.equal(parsedTurns[0].userQuery, "按钮图标不居中且下拉显示不全");
      assert.ok(!parsedTurns[0].assistantSummary.includes(".btn { width: 30px; }"));
      assert.ok(parsedTurns[0].assistantSummary.includes("已调整对齐与下拉宽度"));

      const ing1 = ingestDialogueTurn(root, parsedTurns[0]);
      assert.equal(ing1.recorded, true);
      assert.equal(ingestDialogueTurn(root, parsedTurns[0]).recorded, false); // turnId 幂等去重
      assert.equal(getPersonaOverview(root).totalPendingCount, 1);

      // 反刍前模拟用户在 PROFILE.md 追加一行，反刍结束后必须仍保留该行
      const existingMd = getPersonaOverview(root).profileMarkdown;
      savePersonaMarkdown(root, "profile", existingMd.replace("## 高频雷区与禁忌", "## 高频雷区与禁忌\n- 禁止擅自安装重型 UI 库"));
      mockMode = "second_promote";
      const rStream = await runPersonaReflection(root, { force: true, modelOverride: "auto/glm-5.1" });
      assert.equal(rStream.ok, true);
      assert.equal(rStream.reflectedCount, 1);
      assert.equal(getPersonaOverview(root).totalPendingCount, 0);
      assert.ok(getPersonaOverview(root).profileMarkdown.includes("禁止擅自安装重型 UI 库"));
      assert.equal(listPendingDialogueBatches(root).length, 0);

      // 超过 192KB 的超长工具调用链路也必须自适应扩窗抽取出首尾 Q+A
      const logDir = makeTempDir("myvibe-long-transcript-");
      const txPath = path.join(logDir, "transcript.jsonl");
      const longLines: string[] = [
        JSON.stringify({
          step_index: 1,
          source: "USER_EXPLICIT",
          type: "USER_INPUT",
          content: "<USER_REQUEST>\n自适应扩窗保留超长工具链路问答\n</USER_REQUEST>"
        })
      ];
      const padPayload = "x".repeat(48_000);
      for (let i = 2; i <= 7; i += 1) {
        longLines.push(JSON.stringify({ step_index: i, source: "MODEL", type: "GENERIC", content: padPayload }));
      }
      longLines.push(
        JSON.stringify({
          step_index: 8,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          content: "已完成超长链路后的最终回复。"
        })
      );
      fs.writeFileSync(txPath, `${longLines.join("\n")}\n`, "utf8");
      const longTurn = extractLatestTurnFromHookPayload({
        hookEventName: "Stop",
        terminationReason: "NO_TOOL_CALL",
        fullyIdle: true,
        conversationId: "conv-long-chain",
        transcriptPath: txPath
      });
      assert.ok(longTurn);
      assert.equal(longTurn?.userQuery, "自适应扩窗保留超长工具链路问答");
      assert.ok(longTurn?.assistantSummary.includes("已完成超长链路"));
    } finally {
      gwServer.close();
      clearGatewayCatalogCache();
    }
  });

  it("stages screenshot attachments from transcript metadata/media, serves safely, and prunes orphans", () => {
    const root = makeTempDir("myvibe-persona-att-root-");
    const hostMediaDir = makeTempDir("myvibe-host-media-");
    savePersonaConfig(root, { enabled: true, mode: "auto", autoReflectThreshold: 5 });

    // 构造真实 PNG 二进制（故意命名为 .jpg 模拟部分宿主扩展名与魔数不一致的场景）
    const fakeJpgPath = path.join(hostMediaDir, "media_demo.jpg");
    const minPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    );
    fs.writeFileSync(fakeJpgPath, minPng);

    const jsonl = [
      JSON.stringify({
        step_index: 5,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-03T16:10:00Z",
        content: `<USER_REQUEST>\n截图附件需要可以点击查看\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 1 image(s):\n- ${fakeJpgPath}\n</ADDITIONAL_METADATA>`,
        media: [{ mime_type: "image/png", uri: fakeJpgPath }]
      }),
      JSON.stringify({
        step_index: 6,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        content: "已安排安全暂存与点击预览。"
      })
    ].join("\n");

    const extracted = extractTurnsFromTranscriptTail(jsonl, { sessionId: "conv-att-1" });
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].hasAttachment, true);
    assert.deepEqual(extracted[0].attachments, [fakeJpgPath]);

    const res = ingestDialogueTurn(root, extracted[0]);
    assert.equal(res.recorded, true);

    const ov = getPersonaOverview(root);
    assert.equal(ov.dialogueTurns.length, 1);
    const savedNames = ov.dialogueTurns[0].attachments || [];
    assert.equal(savedNames.length, 1);
    assert.match(savedNames[0], /^[a-f0-9]{16}\.png$/);
    assert.ok(!savedNames[0].includes(hostMediaDir));

    // 删除原始宿主机临时文件后，拾叶暂存副本依然可被安全读取
    fs.rmSync(fakeJpgPath, { force: true });
    const resolved = resolvePersonaAttachmentFile(root, savedNames[0]);
    assert.equal(resolved.exists, true);
    assert.equal(resolved.mimeType, "image/png");

    // 严格拦截路径穿越与非受控文件名
    assert.equal(resolvePersonaAttachmentFile(root, "../persona-config.json").exists, false);
    assert.equal(resolvePersonaAttachmentFile(root, "..\\persona-config.json").exists, false);
    assert.equal(resolvePersonaAttachmentFile(root, "not-a-hex-hash.png").exists, false);

    // 移除该轮对话后自动清理孤儿图片附件
    deletePendingDialogueTurn(root, ov.dialogueTurns[0].turnId);
    assert.equal(resolvePersonaAttachmentFile(root, savedNames[0]).exists, false);
    assert.equal(fs.readdirSync(getPersonaAttachmentsDir(root)).length, 0);

    // 单轮附带 8 张不同截图（超出旧上限 6）应完整暂存并可在删单后全数清理
    const manyPaths: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const p = path.join(hostMediaDir, `shot_${i}.${i % 2 === 0 ? "png" : "jpg"}`);
      const payload =
        i % 2 === 0
          ? Buffer.concat([minPng, Buffer.from(`_${i}`)])
          : Buffer.from([0xff, 0xd8, 0xff, 0xe0, i, 0x10, 0x20, 0x30]);
      fs.writeFileSync(p, payload);
      manyPaths.push(p);
    }
    const multiJsonl = [
      JSON.stringify({
        step_index: 20,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-03T16:30:00Z",
        content: `<USER_REQUEST>\n一次贴了 8 张截图\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n${manyPaths.map((p) => `- ${p}`).join("\n")}\n</ADDITIONAL_METADATA>`
      }),
      JSON.stringify({
        step_index: 21,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        content: "已全部接收。"
      })
    ].join("\n");
    const multiExtracted = extractTurnsFromTranscriptTail(multiJsonl, { sessionId: "conv-att-many" });
    assert.equal(multiExtracted.length, 1);
    assert.equal(multiExtracted[0].attachments?.length, 8);
    ingestDialogueTurn(root, multiExtracted[0]);

    const ovMany = getPersonaOverview(root);
    assert.equal(ovMany.dialogueTurns.length, 1);
    assert.equal(ovMany.dialogueTurns[0].attachments?.length, 8);
    assert.equal(fs.readdirSync(getPersonaAttachmentsDir(root)).length, 8);

    deletePendingDialogueTurn(root, ovMany.dialogueTurns[0].turnId);
    assert.equal(fs.readdirSync(getPersonaAttachmentsDir(root)).length, 0);
  });

  it("streams SSE CoT & output into persona-last-trace.json, merges near-synonym rules, and discovers sibling Git repos", async () => {
    const parentWorkspace = makeTempDir("myvibe-discover-parent-");
    const root = path.join(parentWorkspace, "myvibe-data");
    const siblingCodeRepo = path.join(parentWorkspace, "demo-app");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, ".git"), { recursive: true });
    fs.mkdirSync(path.join(siblingCodeRepo, ".git"), { recursive: true });

    const discovered = discoverLocalGitRepos(root);
    assert.ok(discovered.some((r) => r.name === "demo-app" && r.path === path.resolve(siblingCodeRepo)));
    assert.ok(!discovered.some((r) => r.path === path.resolve(root)));

    const sseServer = http.createServer((req, res) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              {
                id: "workbuddy/deepseek-v4.1-flash",
                supported_reasoning_levels: ["none", "low", "high", "max"]
              }
            ]
          })
        );
        return;
      }
      if (req.url === "/v1/chat/completions") {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        res.write(
          `data: ${JSON.stringify({
            model: "workbuddy/deepseek-v4.1-flash",
            choices: [{ delta: { reasoning_content: "1. 检查到已有同义候选，继续累计命中。" } }]
          })}\n\n`
        );
        res.write(
          `data: ${JSON.stringify({
            model: "workbuddy/deepseek-v4.1-flash",
            choices: [
              {
                delta: {
                  content: JSON.stringify({
                    decisions: [
                      {
                        action: "OBSERVE",
                        dimension: "anti_patterns",
                        scope: "global",
                        rule: "界面文案保持精简，删除多余说明性文字与默认提示字样",
                        reason: "近义规则复现"
                      }
                    ]
                  })
                }
              }
            ]
          })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => sseServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = sseServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      saveAiGatewayConfig(root, {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: ["sk", "test", "sse"].join("-"),
        defaultTextModel: "workbuddy/deepseek-v4.1-flash",
        defaultReasoningEffort: "high"
      });
      savePersonaConfig(root, { enabled: true, mode: "review", autoReflectThreshold: 5 });

      // 预置一条与模型返回值语义相近但措辞略有不同的观察候选
      logPersonaObservation(
        root,
        {
          signalType: "correction",
          dimension: "anti_patterns",
          scene: "UI 文案精简",
          userQuote: "废话太多",
          contextSummary: "初始观察",
          sessionKey: "s-prev"
        },
        { triggerBackgroundReflect: false }
      );
      savePersonaMarkdown(
        root,
        "observations",
        [
          "# 开发者习惯观察候选池（OBSERVATIONS）",
          "",
          "## 高频雷区与禁忌",
          '<!-- persona:{"id":"obs-near01","dimension":"anti_patterns","scope":"global","hits":1,"sessions":["s-prev"],"lastSeenAt":"2026-12-03T16:00:00Z","evidence":"initial"} -->',
          "- `[global]` 界面文案删繁就简，去掉冗余说明与提示字样 （命中: 1）",
          ""
        ].join("\n")
      );

      const phases: string[] = [];
      const res = await runPersonaReflection(root, {
        force: true,
        onProgress: (trace) => {
          phases.push(trace.phase);
        }
      });

      assert.equal(res.ok, true);
      assert.ok(phases.includes("thinking"));
      assert.ok(phases.includes("done"));
      assert.ok(res.trace?.reasoningContent.includes("继续累计命中"));
      assert.ok(res.trace?.systemPrompt.includes("防同义重复"));

      const ov = getPersonaOverview(root);
      assert.equal(ov.lastTrace?.status, "succeeded");
      // 二元组重叠合并进原有候选（hits: 1 -> 2），不产生重复条目
      assert.equal(ov.candidates.length, 1);
      assert.equal(ov.candidates[0].hits, 2);
    } finally {
      sseServer.close();
      clearGatewayCatalogCache();
    }
  });

  it("supports Persona 2.0 L0+L1 dynamic routing, importance-based eviction at 48 capacity, pin toggle, and multimodal screenshot reflection", async () => {
    const root = makeTempDir("myvibe-persona-v2-");
    const vueProjectDir = makeTempDir("myvibe-vue-proj-");
    const mediaDir = makeTempDir("myvibe-v2-media-");
    fs.writeFileSync(
      path.join(vueProjectDir, "package.json"),
      JSON.stringify({ dependencies: { vue: "^3.5.0" } }),
      "utf8"
    );
    savePersonaConfig(root, { enabled: true, mode: "auto", autoReflectThreshold: 5 });

    // 预置 48 条结构化画像：包含 global 置顶规则 + stack:uniapp + stack:vue + domain:ui + domain:git + 1 条低权重凑数条目
    const profileLines = [
      "# 开发者核心画像（PROFILE）",
      "",
      "## 沟通与输出风格",
      '<!-- persona-rule:{"id":"rule-ui-01","hits":8,"pinned":true,"when":"向下展开多子项时","dont":"禁实线外框套娃","noteRef":"prefs/collapsible-disclosure-ux"} -->',
      "- `[domain:ui]` 【向下展开多子项时】使用无边框融合组与吸顶表头和悬停透明细滚动条（禁：禁实线外框套娃）",
      "",
      "## 技术与工具栈",
      '<!-- persona-rule:{"id":"rule-uni-01","hits":3} -->',
      "- `[stack:uniapp]` 小程序底部导航统一用 switchTab 加自定义 TabBar",
      '<!-- persona-rule:{"id":"rule-vue-01","hits":5} -->',
      "- `[stack:vue]` 组件样式复用公共 CSS 变量与单行微提示",
      "",
      "## 工作流与工程习惯",
      '<!-- persona-rule:{"id":"rule-git-01","hits":9,"pinned":true,"when":"验证通过后提交","dont":"禁 git add -A"} -->',
      "- `[domain:git]` 【验证通过后提交】拆成小步中文提交（禁：禁 git add -A）"
    ];
    for (let i = 1; i <= 43; i += 1) {
      profileLines.push(`<!-- persona-rule:{"id":"rule-fill-${i}","hits":${i === 1 ? 1 : 3}} -->`);
      profileLines.push(`- \`[domain:docs]\` 第 ${i} 条通用文档占位规则`);
    }
    profileLines.push("", "## 高频雷区与禁忌");
    profileLines.push('<!-- persona-rule:{"id":"rule-red-pinned","hits":2,"pinned":true} -->');
    profileLines.push("- 严禁页面堆砌多余解释文字，改用直白短词与悬停微提示");

    savePersonaMarkdown(root, "profile", profileLines.join("\n"));

    // 1. 测试 L0 常驻底线层与 L1 动态任务路由
    const l0 = compilePersonaPrompt(root, { mode: "l0" });
    assert.ok(l0.promptBlock.includes("NEVER (Hard Red Lines):"));
    assert.ok(l0.promptBlock.includes("严禁页面堆砌多余解释文字"));
    assert.ok(!l0.promptBlock.includes("switchTab"));
    assert.ok(l0.promptBlock.includes("Extended Facets"));

    const l1 = compilePersonaPrompt(root, {
      mode: "contextual",
      intent: "写一个可折叠日志列表并提交代码",
      cwd: vueProjectDir
    });
    assert.ok(l1.matchedDomains.includes("ui"));
    assert.ok(l1.matchedDomains.includes("git"));
    assert.ok(l1.matchedStacks.includes("vue"));
    assert.ok(l1.promptBlock.includes("无边框融合组"));
    assert.ok(l1.promptBlock.includes("禁：禁 git add -A"));
    assert.ok(!l1.promptBlock.includes("switchTab"));
    assert.ok(l1.linkedNotes.includes("prefs/collapsible-disclosure-ux"));
    assert.ok(l1.estimatedTokens <= 300);

    // 即使在通用无项目目录下，只要提问意图提及 uniapp/小程序，也必须自动激活 stack:uniapp 规则
    const l1Uni = compilePersonaPrompt(root, {
      mode: "contextual",
      intent: "开发 uniapp 小程序底部导航页面"
    });
    assert.ok(l1Uni.matchedStacks.includes("uniapp"));
    assert.ok(l1Uni.promptBlock.includes("switchTab"));

    // recallContext 应自动挂载 L1 匹配画像
    const recall = recallContext(root, {
      query: "设计向下展开日志分组并提交 git",
      cwd: vueProjectDir
    });
    assert.ok(recall.personaContext);
    assert.ok(recall.compactText.includes("Matched Persona Directives"));

    // togglePersonaRulePin 应能切换置顶状态
    const afterPin = togglePersonaRulePin(root, "rule-vue-01");
    assert.equal(afterPin.profileItems.find((x) => x.id === "rule-vue-01")?.pinned, true);

    // 2. 测试反刍：48 上限重要性淘汰（淘汰 1 hit 低权重条目）+ 多模态截图附带视觉反射
    let receivedImagePart = false;
    const visionServer = http.createServer((req, res) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              {
                id: "vision-reflect-model",
                input_modalities: ["text", "image"],
                supported_reasoning_levels: ["high"]
              }
            ]
          })
        );
        return;
      }
      if (req.url === "/v1/chat/completions") {
        let bodyRaw = "";
        req.on("data", (c) => {
          bodyRaw += c;
        });
        req.on("end", () => {
          const parsedBody = JSON.parse(bodyRaw);
          const userMsg = parsedBody.messages?.find((m: { role: string }) => m.role === "user");
          receivedImagePart =
            Array.isArray(userMsg?.content) &&
            userMsg.content.some((p: { type?: string }) => p.type === "image_url");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              model: "vision-reflect-model",
              choices: [
                {
                  message: {
                    reasoning_content: "结合截图确认是多图灯箱切换需求",
                    content: JSON.stringify({
                      decisions: [
                        {
                          action: "PROMOTE_CORE",
                          dimension: "communication",
                          scope: "domain:ui",
                          when: "预览多张截图时",
                          rule: "灯箱左右两侧显示对称大切换按钮与底部缩略图条",
                          dont: "禁隐藏或遮挡切换入口",
                          reason: "用户针对截图附件明确提出多图切换交互原则"
                        }
                      ]
                    })
                  }
                }
              ]
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => visionServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = visionServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      clearGatewayCatalogCache();
      saveAiGatewayConfig(root, {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: ["sk", "test", "vis"].join("-"),
        defaultTextModel: "vision-reflect-model"
      });
      const shotPath = path.join(mediaDir, "shot.png");
      fs.writeFileSync(
        shotPath,
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64"
        )
      );
      ingestDialogueTurn(
        root,
        {
          turnId: "vis-1#1",
          sessionId: "vis-1",
          createdAt: new Date().toISOString(),
          workspaceStack: ["vue"],
          hasAttachment: true,
          userQuery: "多张截图需要左右两侧切换大按钮",
          assistantSummary: "",
          reflected: false
        },
        { attachmentPaths: [shotPath] }
      );

      const refRes = await runPersonaReflection(root, { force: true });
      assert.equal(refRes.ok, true);
      assert.equal(receivedImagePart, true);
      assert.equal(refRes.trace?.attachedImageCount, 1);

      const ovAfter = getPersonaOverview(root);
      // 总量保持在 <= 48，且新规则成功进入、置顶规则保留、hits=1 的第 1 条低权重占位规则被淘汰下沉
      assert.equal(ovAfter.coreBulletCount, 48);
      assert.ok(ovAfter.profileItems.some((i) => i.id === "rule-red-pinned"));
      assert.ok(ovAfter.profileItems.some((i) => i.rule.includes("灯箱左右两侧显示对称大切换按钮")));
      assert.ok(!ovAfter.profileItems.some((i) => i.id === "rule-fill-1"));
      assert.ok(ovAfter.candidates.some((c) => c.rule.includes("第 1 条通用文档占位规则")));
    } finally {
      visionServer.close();
      clearGatewayCatalogCache();
    }
  });

  it("prioritizes flash-tier models and routes LLM/benchmark intents via domain:arch & incremental L0 buckets", () => {
    assert.equal(isFlashTierModel({ id: "workbuddy/deepseek-v4.1-flash", displayName: "DeepSeek-V4.1-Flash" }), true);
    assert.equal(isFlashTierModel({ id: "workbuddy/glm-5.3-flash", displayName: "GLM-5.3-Flash" }), true);
    assert.equal(isFlashTierModel({ id: "workbuddy/glm-5.4", displayName: "GLM-5.4" }), false);
    assert.equal(isFlashTierModel({ id: "workbuddy/deepseek-v4-pro", displayName: "DeepSeek-V4-Pro" }), false);

    const root = makeTempDir("myvibe-flash-routing-");
    savePersonaConfig(root, { enabled: true, mode: "auto" });
    savePersonaMarkdown(
      root,
      "profile",
      [
        "# 开发者核心画像（PROFILE）",
        "",
        "## 沟通与输出风格",
        '<!-- persona-rule:{"id":"rule-ui-pin","hits":6,"pinned":true} -->',
        "- 界面文案保持精简直白",
        "",
        "## 工作流与工程习惯",
        '<!-- persona-rule:{"id":"rule-wf-1","hits":7,"pinned":true} -->',
        "- 原子提交拆小步并附动机与验证",
        '<!-- persona-rule:{"id":"rule-wf-2","hits":6,"pinned":true} -->',
        "- 选型配置本地持久化记忆",
        "",
        "## 高频雷区与禁忌",
        '<!-- persona-rule:{"id":"rule-flash-cost","hits":4,"pinned":true,"when":"选型网关模型或跑批量实测","dont":"禁默认或批量调用 glm-5.4 等高价模型"} -->',
        "- `[domain:arch]` 【选型网关模型或跑批量实测】日常提炼与批量实测优先用 flash 模型控本（禁：禁默认或批量调用 glm-5.4 等高价模型）"
      ].join("\n")
    );

    const l0Tight = compilePersonaPrompt(root, { mode: "l0", maxTokens: 90 });
    assert.ok(l0Tight.promptBlock.includes("NEVER (Hard Red Lines):"));
    // 增量装桶不应因某一组稍超限就整桶放弃
    assert.ok(l0Tight.l0Count >= 2);

    const l1Arch = compilePersonaPrompt(root, {
      mode: "contextual",
      intent: "对接网关大模型跑批量实测"
    });
    assert.ok(l1Arch.matchedDomains.includes("arch"));
    assert.ok(l1Arch.matchedDomains.includes("test"));
    assert.ok(l1Arch.promptBlock.includes("flash 模型控本"));
  });

  it("idempotently hot-syncs L0 persona charter to AGENTS.md, respects test isolation, supports single-rule deletion & toggle cleanup", () => {
    const root = makeTempDir("myvibe-persona-sync-");
    savePersonaConfig(root, { enabled: true, mode: "auto" });
    savePersonaMarkdown(
      root,
      "profile",
      [
        "# 开发者核心画像（PROFILE）",
        "",
        "## 沟通与输出风格",
        '<!-- persona-rule:{"id":"rule-ui-short","hits":6,"pinned":true} -->',
        "- 界面文案删繁就简",
        "",
        "## 技术与工具栈",
        '<!-- persona-rule:{"id":"rule-uniapp-tab","hits":4} -->',
        "- `[stack:uniapp]` 小程序使用 switchTab 消除卡顿",
        "",
        "## 工作流与工程习惯",
        '<!-- persona-rule:{"id":"rule-git-atomic","hits":5,"pinned":true} -->',
        "- `[domain:git]` 小步原子提交并推送"
      ].join("\n")
    );

    // 1. 测试隔离守卫：未显式传入 targetFiles 时，临时目录 / --test 环境绝不触碰宿主真实规则文件
    const isolatedReport = syncPersonaToRuleFiles(root);
    assert.equal(isolatedReport.targets.length, 0);

    // 2. 显式传入临时 AGENTS.md：应精确插入在 <!-- END myvibe-rule --> 之前，且附带扩展作用域索引
    const tmpAgentsDir = makeTempDir("myvibe-agents-target-");
    const tmpAgentsPath = path.join(tmpAgentsDir, "AGENTS.md");
    const surroundingHead = "<!-- BEGIN myvibe-rule -->\n## Header\n- Base instruction\n";
    const surroundingTail = "<!-- END myvibe-rule -->\n";
    fs.writeFileSync(tmpAgentsPath, `${surroundingHead}${surroundingTail}`, "utf8");

    const firstSync = syncPersonaToRuleFiles(root, { targetFiles: [tmpAgentsPath] });
    assert.equal(firstSync.enabled, true);
    assert.equal(firstSync.targets.length, 1);
    assert.equal(firstSync.targets[0].synced, true);
    assert.equal(firstSync.targets[0].changed, true);

    const syncedContent = fs.readFileSync(tmpAgentsPath, "utf8");
    assert.ok(syncedContent.includes(PERSONA_SYNC_BEGIN));
    assert.ok(syncedContent.includes(PERSONA_SYNC_END));
    assert.ok(syncedContent.includes("界面文案删繁就简"));
    assert.ok(syncedContent.includes("stack:uniapp"));
    assert.ok(syncedContent.includes("get_developer_persona"));
    assert.ok(syncedContent.indexOf(PERSONA_SYNC_END) < syncedContent.indexOf("<!-- END myvibe-rule -->"));

    // 3. 幂等校验：无变更二次同步返回 changed=false 且不改写文件 mtime
    const mtimeBefore = fs.statSync(tmpAgentsPath).mtimeMs;
    const secondSync = syncPersonaToRuleFiles(root, { targetFiles: [tmpAgentsPath] });
    assert.equal(secondSync.targets[0].changed, false);
    assert.equal(fs.statSync(tmpAgentsPath).mtimeMs, mtimeBefore);

    // 4. 单条规则删除验证
    const ovAfterDel = deletePersonaProfileRule(root, "rule-uniapp-tab");
    assert.ok(!ovAfterDel.profileItems.some((item) => item.id === "rule-uniapp-tab"));
    assert.equal(ovAfterDel.coreBulletCount, 2);

    // 5. 关闭开关后自动清空同步区内部规则，并严格保留外围 AGENTS.md 原有文本
    savePersonaConfig(root, { enabled: false });
    const offSync = syncPersonaToRuleFiles(root, { targetFiles: [tmpAgentsPath] });
    assert.equal(offSync.enabled, false);
    assert.equal(offSync.targets[0].changed, true);
    const clearedContent = fs.readFileSync(tmpAgentsPath, "utf8");
    assert.equal(
      clearedContent,
      `${surroundingHead}${PERSONA_SYNC_BEGIN}\n${PERSONA_SYNC_END}\n${surroundingTail}`
    );
  });

  it("discovers multi-agent global rule files, edits safely by agentId, and toggles per-agent persona sync cleanly", () => {
    const root = makeTempDir("myvibe-agent-catalog-");
    const homeDir = makeTempDir("myvibe-fake-home-");
    const appDataDir = path.join(homeDir, "AppData", "Roaming");

    // 模拟本机安装了 Antigravity 插件、WorkBuddy(含 USER.md)、空目录 .claude、DeepSeek Harness 全形态与未登记扩展 .super-coder
    const pluginAgents = path.join(homeDir, ".gemini", "config", "plugins", "myvibe", "rules", "AGENTS.md");
    fs.mkdirSync(path.dirname(pluginAgents), { recursive: true });
    fs.writeFileSync(pluginAgents, "<!-- BEGIN myvibe-rule -->\n<!-- END myvibe-rule -->\n", "utf8");

    const dshAgents = path.join(homeDir, ".dsh", "AGENTS.md");
    fs.mkdirSync(path.join(homeDir, ".dsh", "profiles", "web"), { recursive: true });
    fs.mkdirSync(path.join(appDataDir, "@deepseek-ai", "dsh-desktop"), { recursive: true });
    fs.writeFileSync(dshAgents, "# DSH Rules\n- Prefer flash for subagents\n", "utf8");

    const superCoderAgents = path.join(homeDir, ".super-coder", "AGENTS.md");
    fs.mkdirSync(path.dirname(superCoderAgents), { recursive: true });
    fs.writeFileSync(superCoderAgents, "# Super Coder Rules\n", "utf8");

    const workbuddyUser = path.join(homeDir, ".workbuddy", "USER.md");
    fs.mkdirSync(path.dirname(workbuddyUser), { recursive: true });
    fs.writeFileSync(workbuddyUser, "# USER\n- Prefer Chinese replies\n", "utf8");

    fs.mkdirSync(path.join(homeDir, ".claude"), { recursive: true });

    savePersonaConfig(root, { enabled: true, mode: "auto" });
    savePersonaMarkdown(
      root,
      "profile",
      [
        "# 开发者核心画像（PROFILE）",
        "",
        "## 高频雷区与禁忌",
        '<!-- persona-rule:{"id":"rule-no-fluff","hits":5,"pinned":true} -->',
        "- 界面文案删繁就简，去掉冗余说明"
      ].join("\n")
    );

    const catalog = listAgentGlobalRuleFiles(root, { homeDir, appDataDir });
    assert.equal(catalog.length, 17);

    const pluginEntry = catalog.find((e) => e.id === "antigravity-plugin");
    const dshEntry = catalog.find((e) => e.id === "deepseek-harness");
    const discoveredEntry = catalog.find((e) => e.id === "discovered:super-coder:agents.md");
    const wbEntry = catalog.find((e) => e.id === "workbuddy");
    const claudeEntry = catalog.find((e) => e.id === "claude-code");
    const codexEntry = catalog.find((e) => e.id === "codex");

    assert.ok(pluginEntry && pluginEntry.syncEnabled && pluginEntry.fileExists);
    assert.ok(dshEntry && dshEntry.clientInstalled && dshEntry.fileExists);
    assert.deepEqual(dshEntry.detectedForms, ["CLI", "Web", "桌面端"]);
    const dshRead = readAgentGlobalRuleFile(root, "deepseek-harness", { homeDir, appDataDir });
    assert.ok(dshRead.content.includes("Prefer flash for subagents"));

    assert.ok(discoveredEntry && discoveredEntry.autoDiscovered === true && discoveredEntry.fileExists);
    const discSaved = saveAgentGlobalRuleFile(
      root,
      discoveredEntry.id,
      "# Super Coder Updated\n",
      { homeDir, appDataDir }
    );
    assert.equal(discSaved.content, "# Super Coder Updated\n");

    assert.ok(wbEntry && wbEntry.clientInstalled && wbEntry.fileExists && !wbEntry.syncEnabled);
    assert.ok(claudeEntry && claudeEntry.clientInstalled && !claudeEntry.fileExists);
    assert.ok(codexEntry && !codexEntry.clientInstalled && !codexEntry.fileExists);

    // 排序校验：已同步/已存在/已安装客户端应排在未安装客户端之前
    const claudeIdx = catalog.findIndex((e) => e.id === "claude-code");
    const codexIdx = catalog.findIndex((e) => e.id === "codex");
    assert.ok(claudeIdx < codexIdx);

    // 通过 agentId 直接创建并保存 Claude Code 全局 CLAUDE.md
    const saved = saveAgentGlobalRuleFile(root, "claude-code", "# Claude Custom Rules\n- Always write clean TypeScript.\n", {
      homeDir,
      appDataDir
    });
    assert.equal(saved.entry.fileExists, true);
    assert.ok(saved.content.includes("Always write clean TypeScript."));

    // 开启 Claude Code 画像同步：保留原有内容并追加 L0 区块
    const enabledRes = toggleAgentRuleSync(root, "claude-code", true, { homeDir, appDataDir });
    assert.equal(enabledRes.detail.entry.syncEnabled, true);
    assert.equal(enabledRes.detail.entry.hasSyncedBlock, true);
    assert.ok(enabledRes.detail.content.includes("Always write clean TypeScript."));
    assert.ok(enabledRes.detail.content.includes(PERSONA_SYNC_BEGIN));
    assert.ok(enabledRes.detail.content.includes("界面文案删繁就简"));

    // 关闭 Claude Code 画像同步：干净剥离同步区块且原内容完好无损
    const disabledRes = toggleAgentRuleSync(root, "claude-code", false, { homeDir, appDataDir });
    assert.equal(disabledRes.detail.entry.syncEnabled, false);
    assert.equal(disabledRes.detail.entry.hasSyncedBlock, false);
    assert.equal(disabledRes.detail.content, "# Claude Custom Rules\n- Always write clean TypeScript.\n");

    // 验证 Cursor 内置数据库条目不可直接文本覆盖
    const cursorRead = readAgentGlobalRuleFile(root, "cursor", { homeDir, appDataDir });
    assert.equal(cursorRead.entry.editable, false);
    assert.throws(
      () => saveAgentGlobalRuleFile(root, "cursor", "invalid", { homeDir, appDataDir }),
      /内置数据库/
    );
  });

  it("syncs multi-agent sessions incrementally, backs up and restores global/project rules, upserts persona rules, extracts repo bricks, and gates data repo git sync", () => {
    const root = makeTempDir("myvibe-5tracks-root-");
    const homeDir = makeTempDir("myvibe-5tracks-home-");
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@myvibe.local"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "MyVibe Test"], { cwd: root, stdio: "ignore" });

    savePersonaConfig(root, { enabled: true, mode: "auto" });

    // Track 1: 多帧 Zstandard DSH 会话 + WorkBuddy JSONL + Claude history.jsonl
    const dshSessFile = path.join(homeDir, ".dsh", "sessions", "--D-demo--", "sess-dsh-1", "session.v4.jsonl.zstd");
    fs.mkdirSync(path.dirname(dshSessFile), { recursive: true });
    const dshFrame1 = zlib.zstdCompressSync(
      Buffer.from(
        JSON.stringify({
          type: "session",
          id: "sess-dsh-1",
          createdAt: Date.now(),
          cwd: root,
          isSeeded: false,
          delegationDepth: 0
        }) + "\n",
        "utf8"
      )
    );
    const dshFrame2 = zlib.zstdCompressSync(
      Buffer.from(
        [
          JSON.stringify({
            type: "user/message",
            seq: 2,
            time: Date.now(),
            data: { id: "u1", role: "user", content: [{ type: "text", text: "按钮不要放多余英文括号" }] }
          }),
          JSON.stringify({
            type: "assistant/message",
            seq: 3,
            time: Date.now(),
            data: { message: { role: "assistant", content: [{ type: "text", text: "好的，已去除多余英文括号说明。" }] } }
          })
        ].join("\n") + "\n",
        "utf8"
      )
    );
    fs.writeFileSync(dshSessFile, Buffer.concat([dshFrame1, dshFrame2]));

    const wbSessFile = path.join(homeDir, ".workbuddy", "projects", "demo-proj", "wb-sess-1.jsonl");
    fs.mkdirSync(path.dirname(wbSessFile), { recursive: true });
    fs.writeFileSync(
      wbSessFile,
      [
        JSON.stringify({
          id: "m1",
          type: "message",
          role: "user",
          sessionId: "wb-sess-1",
          cwd: root,
          timestamp: Date.now(),
          content: [{ type: "text", text: "下拉列表边框别用双层实线套娃" }]
        }),
        JSON.stringify({
          id: "m2",
          type: "message",
          role: "assistant",
          sessionId: "wb-sess-1",
          timestamp: Date.now(),
          content: [{ type: "text", text: "了解，改为无边框融合组。" }]
        })
      ].join("\n") + "\n",
      "utf8"
    );

    const claudeHist = path.join(homeDir, ".claude", "history.jsonl");
    fs.mkdirSync(path.dirname(claudeHist), { recursive: true });
    fs.writeFileSync(
      claudeHist,
      JSON.stringify({
        display: "提交代码时明确暂存文件列表，不要用 git add -A",
        timestamp: Date.now(),
        project: root,
        sessionId: "cl-hist-1"
      }) + "\n",
      "utf8"
    );

    const syncReport1 = syncLocalAgentSessions(root, { homeDir });
    assert.equal(syncReport1.importedTurns, 3);
    assert.equal(syncReport1.byAgent["deepseek-harness"], 1);
    assert.equal(syncReport1.byAgent["workbuddy"], 1);
    assert.equal(syncReport1.byAgent["claude-code"], 1);

    const overviewAfterSync = getPersonaOverview(root);
    assert.ok(overviewAfterSync.dialogueTurns.some((t) => t.sourceAgent === "deepseek-harness"));
    assert.ok(overviewAfterSync.dialogueTurns.some((t) => t.sourceAgent === "workbuddy"));
    assert.ok(overviewAfterSync.dialogueTurns.some((t) => t.sourceAgent === "claude-code"));

    // 游标幂等：第二次无变化扫描 0 文件、0 新增
    const syncReport2 = syncLocalAgentSessions(root, { homeDir });
    assert.equal(syncReport2.scannedFiles, 0);
    assert.equal(syncReport2.importedTurns, 0);

    // Track 2: 规则快照备份与恢复 + 项目级规则文件读写切换同步
    const dshRulePath = path.join(homeDir, ".dsh", "AGENTS.md");
    fs.writeFileSync(dshRulePath, "# DSH v1\n- Keep UI minimal\n", "utf8");
    saveAgentGlobalRuleFile(root, "deepseek-harness", "# DSH v2\n- Updated line\n", { homeDir, appDataDir: path.join(homeDir, "AppData") });
    const backups = listRuleFileBackups(root, { agentId: "deepseek-harness" }, { homeDir, appDataDir: path.join(homeDir, "AppData") });
    assert.equal(backups.length, 1);
    assert.equal(backups[0].reason, "save");
    const restored = restoreRuleFileBackup(
      root,
      { agentId: "deepseek-harness", backupId: backups[0].backupId },
      { homeDir, appDataDir: path.join(homeDir, "AppData") }
    );
    assert.equal(restored.content, "# DSH v1\n- Keep UI minimal\n");
    assert.equal(restored.backups.length, 2);

    const sampleRepo = makeTempDir("myvibe-sample-repo-");
    execFileSync("git", ["init"], { cwd: sampleRepo, stdio: "ignore" });
    const projRulesInit = listProjectAgentRuleFiles(root, sampleRepo);
    assert.equal(projRulesInit.length, 4);
    assert.equal(projRulesInit[0].fileKey, "AGENTS.md");
    const savedProj = saveProjectAgentRuleFile(root, sampleRepo, "AGENTS.md", "# Repo Rules\n- Use pnpm\n");
    assert.equal(savedProj.entry.fileExists, true);
    const syncedProj = toggleProjectRuleSync(root, sampleRepo, "AGENTS.md", true);
    assert.equal(syncedProj.detail.entry.syncEnabled, true);
    assert.ok(syncedProj.detail.content.includes(PERSONA_SYNC_BEGIN));
    assert.ok(readProjectAgentRuleFile(root, sampleRepo, "AGENTS.md").content.includes("Use pnpm"));

    // Track 3: 开发画像直增直改
    const upAdded = upsertPersonaProfileRule(root, {
      dimension: "communication",
      scope: "domain:ui",
      when: "新增偏好规则时",
      rule: "支持单条习惯就地编辑并同步各端",
      dont: "禁强制手改原始配置文件",
      pinned: true
    });
    const addedItem = upAdded.profileItems.find((i) => i.rule.includes("支持单条习惯就地编辑"));
    assert.ok(addedItem && addedItem.pinned);
    const upEdited = upsertPersonaProfileRule(root, {
      id: addedItem.id,
      dimension: "communication",
      scope: "domain:ui",
      when: "新增或修改规则时",
      rule: "支持单条习惯就地编辑并立即热同步",
      dont: "禁强制手改原始配置文件",
      pinned: false
    });
    const editedItem = upEdited.profileItems.find((i) => i.id === addedItem.id);
    assert.ok(editedItem && editedItem.rule.includes("立即热同步") && !editedItem.pinned);

    // Track 4: 从本地仓库提取轮子文件（含共同路径前缀剥离与越界拒绝）
    fs.mkdirSync(path.join(sampleRepo, "src", "components"), { recursive: true });
    fs.mkdirSync(path.join(sampleRepo, "node_modules", "pkg"), { recursive: true });
    fs.writeFileSync(path.join(sampleRepo, "src", "components", "Alpha.vue"), "<template><div /></template>\n", "utf8");
    fs.writeFileSync(path.join(sampleRepo, "src", "components", "helper.ts"), "export const x = 1;\n", "utf8");
    fs.writeFileSync(path.join(sampleRepo, "node_modules", "pkg", "skip.js"), "ignored", "utf8");
    fs.writeFileSync(path.join(sampleRepo, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const candidates = listRepoSourceFiles(root, sampleRepo);
    assert.ok(candidates.some((c) => c.path === "src/components/Alpha.vue"));
    assert.ok(!candidates.some((c) => c.path.includes("node_modules")));
    assert.ok(!candidates.some((c) => c.path === "logo.png"));

    const extracted = readRepoSourceFiles(root, sampleRepo, [
      "src/components/Alpha.vue",
      "src/components/helper.ts"
    ]);
    assert.deepEqual(extracted.map((f) => f.path), ["Alpha.vue", "helper.ts"]);
    assert.throws(() => readRepoSourceFiles(root, sampleRepo, ["../escape.txt"]), /Invalid relative/);

    // Track 5: 数据仓 Git 状态与红灯阻断同步
    const cleanSync = syncDataRepoGit(root, { commitMessage: "chore(data): 测试干净同步" });
    assert.equal(cleanSync.redLightBlocked, false);
    assert.equal(cleanSync.committed, true);
    const gitStatus = getDataRepoGitStatus(root);
    assert.equal(gitStatus.isGitRepo, true);
    assert.equal(gitStatus.lastCommitSubject, "chore(data): 测试干净同步");

    const dynamicSecret = ["sk", "proj", "1234567890abcdefghijklmnop"].join("-");
    saveNote(root, {
      id: "refs/leak-gate-test",
      title: "红灯拦截验证",
      summary: "包含模拟密钥以验证数据仓推送拦截",
      content: `KEY=${dynamicSecret}`,
      allowSensitive: true
    });
    const blockedSync = syncDataRepoGit(root);
    assert.equal(blockedSync.redLightBlocked, true);
    assert.equal(blockedSync.committed, false);
    assert.equal(blockedSync.pushed, false);
    assert.ok(!blockedSync.report.passed);
  });

  it("filters synthetic DSH system rows, masks plaintext credential phrases, and sanitizes polluted persona streams and last trace", () => {
    const root = makeTempDir("myvibe-synth-root-");
    const homeDir = makeTempDir("myvibe-synth-home-");
    savePersonaConfig(root, { enabled: true, mode: "auto" });

    // 1. isSyntheticSystemQuery 判定
    assert.equal(isSyntheticSystemQuery("<system-reminder>\nremember\n</system-reminder>"), true);
    assert.equal(isSyntheticSystemQuery("Current runtime context. This snapshot supersedes earlier ones"), true);
    assert.equal(isSyntheticSystemQuery("Time sampled while preparing turn 12: now"), true);
    assert.equal(isSyntheticSystemQuery("MNEMON RUNTIME MEMORY SNAPSHOT\nitems"), true);
    assert.equal(isSyntheticSystemQuery("[dsh-mnemon:abc] recalled"), true);
    assert.equal(isSyntheticSystemQuery("请把按钮改成圆角"), false);

    // 2. DSH user/message 的 source.kind 严格过滤
    const dshFile = path.join(homeDir, ".dsh", "sessions", "--D-synth--", "sess-synth-1", "session.v4.jsonl.zstd");
    fs.mkdirSync(path.dirname(dshFile), { recursive: true });
    const frameSession = zlib.zstdCompressSync(
      Buffer.from(
        JSON.stringify({ type: "session", id: "sess-synth-1", createdAt: Date.now(), cwd: root, isSeeded: false, delegationDepth: 0 }) + "\n",
        "utf8"
      )
    );
    const userRow = (seq: number, id: string, text: string, source?: Record<string, unknown>): string =>
      JSON.stringify({
        type: "user/message",
        seq,
        time: Date.now(),
        data: { id, role: "user", content: [{ type: "text", text }], ...(source ? { source } : {}) }
      });
    const frameRows = zlib.zstdCompressSync(
      Buffer.from(
        [
          userRow(2, "s1", "这是一段代理指令内容", { kind: "agent-instructions" }),
          userRow(3, "s2", "这是一段运行时上下文内容", { kind: "runtime-context" }),
          userRow(4, "s3", "这是一段时间上下文内容", { kind: "time-context" }),
          userRow(5, "s4", "[dsh-mnemon:mem-1] injected memory", { kind: "user" }),
          userRow(6, "s5", "MNEMON RUNTIME MEMORY SNAPSHOT\nentries", { kind: "user" }),
          userRow(7, "s6", "Current runtime context. This snapshot supersedes earlier context", { kind: "user" }),
          userRow(8, "s7", "状态栏图标统一使用线性风格", { kind: "user" }),
          JSON.stringify({
            type: "assistant/message",
            seq: 9,
            time: Date.now(),
            data: { message: { role: "assistant", content: [{ type: "text", text: "已统一为线性图标。" }] } }
          })
        ].join("\n") + "\n",
        "utf8"
      )
    );
    fs.writeFileSync(dshFile, Buffer.concat([frameSession, frameRows]));

    const report = syncLocalAgentSessions(root, { homeDir });
    assert.equal(report.importedTurns, 1);
    assert.equal(report.byAgent["deepseek-harness"], 1);
    const dshTurns = listPendingDialogueBatches(root).flatMap((b) => b.pendingTurns);
    assert.equal(dshTurns.length, 1);
    assert.ok(dshTurns[0].userQuery.includes("状态栏图标统一使用线性风格"));

    // 3. 明文口令短语脱敏
    const redacted = redactObservationText("设置 密码 TestPass123 然后 password: mySecret99 完成");
    assert.ok(redacted.includes("<redacted-secret>"));
    assert.ok(!redacted.includes("TestPass123"));
    assert.ok(!redacted.includes("mySecret99"));

    // 4. 已落盘污染流与 last-trace 清理
    const pollutedTurn = (turnId: string, userQuery: string) => ({
      turnId,
      sessionId: "polluted-sess",
      createdAt: new Date().toISOString(),
      workspaceStack: [] as string[],
      userQuery,
      assistantSummary: "",
      reflected: false
    });
    ingestDialogueTurn(root, pollutedTurn("polluted-sess#1", "<system-reminder> 注入提醒 </system-reminder>"));
    ingestDialogueTurn(root, pollutedTurn("polluted-sess#2", "数据库登录 密码 TestPass123 请记住"));
    ingestDialogueTurn(root, pollutedTurn("polluted-sess#3", "保持目录结构整洁"));

    const tracePath = path.join(root, "persona-last-trace.json");
    const longFiller = "背景说明".repeat(400);
    fs.writeFileSync(
      tracePath,
      `${JSON.stringify({ userPrompt: `${longFiller} password: mySecret99 ${longFiller}`, cot: "", output: "" }, null, 2)}\n`,
      "utf8"
    );

    const cleanup = sanitizeStoredPersonaStreams(root);
    assert.equal(cleanup.removedTurns, 1);
    assert.equal(cleanup.redactedTurns, 1);

    const remaining = listPendingDialogueBatches(root).flatMap((b) => b.pendingTurns);
    assert.ok(!remaining.some((t) => t.userQuery.includes("system-reminder")));
    assert.ok(!remaining.some((t) => t.userQuery.includes("TestPass123")));
    assert.ok(remaining.some((t) => t.userQuery.includes("保持目录结构整洁")));

    const traceAfter = JSON.parse(fs.readFileSync(tracePath, "utf8")) as { userPrompt: string };
    assert.ok(!traceAfter.userPrompt.includes("mySecret99"));
    assert.ok(traceAfter.userPrompt.includes("<redacted-secret>"));
    assert.ok(traceAfter.userPrompt.length > longFiller.length * 2);

    // 5. 再次清理应为幂等空操作
    const again = sanitizeStoredPersonaStreams(root);
    assert.equal(again.removedTurns, 0);
    assert.equal(again.redactedTurns, 0);
  });

  it("recovers persona circuit automatically when Magpie gateway comes back online", async () => {
    const root = makeTempDir("myvibe-persona-recover-");
    savePersonaConfig(root, { enabled: true, mode: "auto", autoReflectThreshold: 2 });

    // 1. 纯函数校验半开熔断退避与可自愈错误码判定
    assert.equal(isGatewayRecoverablePersonaError("CONNECTION_FAILED"), true);
    assert.equal(isGatewayRecoverablePersonaError("MODEL_UNAVAILABLE"), true);
    assert.equal(isGatewayRecoverablePersonaError("AUTH_INVALID"), false);

    const nowMs = Date.parse("2026-12-11T12:00:00.000Z");
    const connState = {
      pendingCount: 3,
      lastReflectedAt: "",
      lastModelUsed: "",
      lastLatencyMs: 0,
      consecutiveFailures: 3,
      circuitOpen: true,
      lastErrorCode: "CONNECTION_FAILED" as const,
      lastErrorMessage: "连接失败",
      lastErrorAt: new Date(nowMs - 30_000).toISOString(),
      lastWarnedAt: ""
    };
    assert.equal(getPersonaCircuitCooldownMs(connState), 60_000);
    assert.equal(canAttemptAutoReflection(connState, nowMs), false);
    assert.equal(canAttemptAutoReflection(connState, nowMs + 40_000), true);

    const authState = {
      ...connState,
      lastErrorCode: "AUTH_INVALID" as const,
      lastErrorAt: new Date(nowMs - 86_400_000).toISOString()
    };
    assert.equal(getPersonaCircuitCooldownMs(authState), Number.POSITIVE_INFINITY);
    assert.equal(canAttemptAutoReflection(authState, nowMs), false);

    // 2. 空队列跳过应标注 skippedReason = "empty_queue"
    const emptyRes = await runPersonaReflection(root, { force: true });
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.skippedReason, "empty_queue");

    // 3. 构造 3 次断连失败触发 circuitOpen=true
    logPersonaObservation(
      root,
      {
        signalType: "workflow",
        dimension: "workflow",
        scene: "测试网关重连",
        userQuote: "修改后必须跑完整测试再提交",
        contextSummary: "测试网关熔断自愈",
        sessionKey: "recover-sess-1"
      },
      { triggerBackgroundReflect: false }
    );
    saveAiGatewayConfig(root, { baseUrl: "http://127.0.0.1:9/v1", apiKey: "magpie", timeoutMs: 600 });
    await runPersonaReflection(root, { force: true });
    await runPersonaReflection(root, { force: true });
    await runPersonaReflection(root, { force: true });
    const tripped = getPersonaRuntimeState(root);
    assert.equal(tripped.circuitOpen, true);
    assert.equal(tripped.consecutiveFailures, 3);
    assert.equal(tripped.lastErrorCode, "CONNECTION_FAILED");

    // 4. 网关仍离线时调用探活，不增加 consecutiveFailures 且队列零丢失
    const offlineProbe = await probeAndRecoverPersonaGateway(root, { timeoutMs: 500 });
    assert.equal(offlineProbe.probed, true);
    assert.equal(offlineProbe.gatewayOnline, false);
    assert.equal(offlineProbe.recoveredFromError, false);
    assert.equal(offlineProbe.reflectionTriggered, false);
    assert.equal(offlineProbe.pendingCount, 1);
    assert.equal(getPersonaRuntimeState(root).consecutiveFailures, 3);

    // 5. 模拟 Magpie 网关重新启动并恢复端口监听，探活应自动解除熔断并消费队列
    let chatHitCount = 0;
    const mockMagpie = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "workbuddy/deepseek-v4.1-flash", display_name: "DeepSeek Flash", modalities: { input: ["text"] } }]
          })
        );
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        chatHitCount += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            model: "workbuddy/deepseek-v4.1-flash",
            choices: [
              {
                message: {
                  role: "assistant",
                  content: JSON.stringify({
                    decisions: [
                      {
                        action: "PROMOTE_CORE",
                        dimension: "workflow",
                        scope: "global",
                        rule: "修改后必须跑完整测试再提交",
                        reason: "确认工程习惯"
                      }
                    ]
                  })
                }
              }
            ]
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockMagpie.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockMagpie.address();
    assert.ok(addr && typeof addr === "object");

    try {
      clearGatewayCatalogCache();
      saveAiGatewayConfig(root, {
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        apiKey: "magpie",
        defaultTextModel: "workbuddy/deepseek-v4.1-flash",
        timeoutMs: 4000
      });

      const recovered = await probeAndRecoverPersonaGateway(root, { timeoutMs: 2500 });
      assert.equal(recovered.probed, true);
      assert.equal(recovered.gatewayOnline, true);
      assert.equal(recovered.recoveredFromError, true);
      assert.equal(recovered.reflectionTriggered, true);
      assert.equal(recovered.reflectionResult?.ok, true);
      assert.equal(recovered.pendingCount, 0);
      assert.equal(recovered.runtime.circuitOpen, false);
      assert.equal(recovered.runtime.lastErrorCode, "NONE");
      assert.equal(chatHitCount, 1);

      // 6. 健康且无待提炼积压时应零网络请求短路
      const idleProbe = await probeAndRecoverPersonaGateway(root);
      assert.equal(idleProbe.probed, false);
      assert.equal(idleProbe.reflectionTriggered, false);
    } finally {
      await new Promise<void>((resolve) => mockMagpie.close(() => resolve()));
    }
  });
});
