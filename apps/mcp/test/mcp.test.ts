import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { closeAllDatabases, ingestVaultFile } from "@myvibe/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, "../../dist/index.js");
const tempDirs: string[] = [];

function createMinimalZipBuffer(entries: Array<{ name: string; data: Buffer | string }>): Buffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, dataBuf);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function parseJson(raw: unknown) {
  const res = raw as { isError?: boolean; content?: Array<{ type: string; text?: string }> };
  assert.ok(!res.isError, `Unexpected MCP tool error: ${JSON.stringify(res)}`);
  const text = res.content?.[0]?.text || "";
  return JSON.parse(text);
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@myvibe/mcp v0.1.0", () => {
  it("registers all 61 tools, enforces soft local warnings, and exposes progressive vault, dialogue search, generator, AI gateway, DSH offload, quiz, interview, practice & outbound security tools", async () => {
    const dataRoot = makeTempDir("myvibe-mcp-data-");
    const extDir = makeTempDir("myvibe-mcp-ext-");
    const mockDshPath = path.join(extDir, "mock-dsh.mjs");
    fs.writeFileSync(
      mockDshPath,
      `
import fs from "node:fs";
const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("0.2.1-mcp-mock"); process.exit(0); }
if (args.includes("--dump-config")) {
  console.log(\`
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: magpie
    model: workbuddy/deepseek-v4.1-flash
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      magpie:
        displayName: Magpie
        models:
          - id: workbuddy/deepseek-v4.1-flash
            name: Deepseek-V4.1-Flash
            input: [text, image]
            reasoningEfforts:
              low: low
              high: high
          - id: workbuddy/glm-5.3-flash
            name: GLM-5.3-Flash
            input: [text, image]
            reasoningEfforts:
              low: low
              high: high
- id: mcp-myvibe
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: myvibe
\`);
  process.exit(0);
}
let stdinText = "";
for await (const chunk of process.stdin) stdinText += chunk.toString("utf8");
const patchIdx = args.indexOf("--patch");
const patchContent = patchIdx >= 0 && fs.existsSync(args[patchIdx + 1]) ? fs.readFileSync(args[patchIdx + 1], "utf8") : "";
const runEmit = () => {
  console.log(JSON.stringify({ type: "session", sessionId: "session-mcp-dsh-1", cwd: process.cwd() }));
  console.log(JSON.stringify({ type: "status", phase: "step_start", turn: 1, step: 1 }));
  console.log(JSON.stringify({ type: "final", text: patchContent }));
  process.exit(0);
};
if (stdinText.includes("BG_DELAY")) setTimeout(runEmit, 120);
else runEmit();
`,
      "utf8"
    );

    // 启动轻量 Mock Magpie 统一网关验证 MCP 多模态工具契约
    const mockGateway = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [
              {
                id: "workbuddy/glm-5v-turbo",
                display_name: "GLM-5V-Turbo",
                owned_by: "workbuddy",
                modalities: { input: ["text", "image", "pdf"] }
              },
              {
                id: "auto/glm-5.1",
                display_name: "GLM-5.1",
                owned_by: "workbuddy",
                modalities: { input: ["text"] }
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
          const rawBody = Buffer.concat(chunks).toString("utf8");
          const body = JSON.parse(rawBody) as { model?: string; messages?: Array<{ content?: unknown }> };
          const isReflect =
            Array.isArray(body.messages) &&
            body.messages.some((m) => typeof m.content === "string" && m.content.includes('"decisions"'));
          const content = isReflect
            ? JSON.stringify({
                decisions: [
                  {
                    action: "PROMOTE_CORE",
                    dimension: "workflow",
                    scope: "global",
                    rule: "始终采用小步原子提交与显式 git add",
                    reason: "用户跨轮反复要求原子提交"
                  }
                ]
              })
            : "# 图像识别结果\n检测到关键标识 `McpVisionIndexedToken2026`。";
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              model: body.model || "workbuddy/glm-5v-turbo",
              choices: [
                {
                  message: {
                    role: "assistant",
                    content
                  }
                }
              ],
              usage: { prompt_tokens: 80, completion_tokens: 24, total_tokens: 104 }
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockGateway.listen(0, "127.0.0.1", () => resolve()));
    const gwAddr = mockGateway.address();
    assert.ok(gwAddr && typeof gwAddr === "object");

    const sampleMd = path.join(extDir, "方案评审.md");
    fs.writeFileSync(sampleMd, "# 拾叶架构方案\n采用 Node 22 原生 sqlite FTS5 与 Electron 桌面端。\n", "utf8");
    const docAsset = await ingestVaultFile(dataRoot, {
      sourcePath: sampleMd,
      sourceMode: "linked",
      tags: ["architecture"],
      companionNote: "重要评审归档"
    });
    closeAllDatabases();

    const transport = new StdioClientTransport({
      command: "node",
      args: ["--no-warnings=ExperimentalWarning", SERVER_ENTRY],
      env: {
        ...process.env,
        MYVIBE_HOME: dataRoot,
        MYVIBE_AI_BASE_URL: `http://127.0.0.1:${gwAddr.port}/v1`,
        MYVIBE_AI_API_KEY: "magpie",
        MYVIBE_DSH_BIN: mockDshPath
      },
      stderr: "pipe"
    });
    const client = new Client({ name: "myvibe-mcp-test", version: "0.1.0" }, { capabilities: {} });

    try {
      await client.connect(transport);
      const instr = client.getInstructions() || "";
      assert.ok(instr.includes("Layer 1 (Catalog Scan & Local-First Lookup)"), instr);
      assert.ok(instr.includes("search_dialogues"), instr);
      assert.ok(instr.includes("Cross-Agent Idle LLM Offload"), instr);
      assert.ok(instr.includes("[Document Vault (1 local files"), instr);

      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name).sort();
      assert.equal(names.length, 61);
      assert.deepEqual(names, [
        "analyze_vault_multimodal", "archive_quick_note", "bricks_status", "check_outbound_security",
        "create_quick_note", "create_vault_file", "delegate_to_dsh", "delete_brick",
        "delete_note", "delete_vault_file", "dsh_status", "export_vault_file",
        "generate_file", "get_brick", "get_companion_note", "get_developer_persona",
        "get_dsh_task", "get_note", "get_vault_file", "ingest_vault_path",
        "interview_evaluate_session", "interview_get_detail", "interview_list_questions", "interview_manage",
        "interview_submit_turn", "list_ai_models", "list_bricks", "list_notes",
        "list_quick_notes", "list_vault_files", "log_habit_observation", "manage_persona_rules",
        "manage_vault_folder", "practice_get_problem", "practice_list_problems", "practice_manage_and_run",
        "publish_brick", "quiz_append_questions", "quiz_delete_bank", "quiz_get_bank",
        "quiz_get_progress", "quiz_import_bank", "quiz_list_banks", "quiz_manage_bank",
        "quiz_reset_progress", "quiz_self_assess_short", "quiz_start_round", "quiz_submit_answer",
        "quiz_submit_short_answer", "quiz_update_question", "read_file_chunk", "recall_context",
        "reflect_developer_persona", "save_companion_note", "save_note", "save_persona_rule",
        "search_dialogues", "search_vault", "sync_dialogue_turn", "update_vault_file",
        "vault_maintain"
      ]);
      const call = async (name: string, args: Record<string, unknown> = {}) =>
        parseJson(await client.callTool({ name, arguments: args }));

      const status = parseJson(await client.callTool({ name: "bricks_status", arguments: {} }));
      assert.equal(status.serverVersion, "0.1.8");
      assert.equal(status.totalVaultFiles, 1);

      // Soft warning on local brick save (not hard-blocked)
      const mockSecret = ["sk", "ant", "1234567890abcdefghij1234"].join("-");
      const pub = parseJson(
        await client.callTool({
          name: "publish_brick",
          arguments: {
            id: "utils/soft-warn-brick",
            title: "软警告测试积木",
            summary: "本地保留测试密钥",
            brickMd: "# Soft Warn",
            files: [{ path: "index.ts", content: `export const k = '${mockSecret}';\n` }]
          }
        })
      );
      assert.equal(pub.saved, true);
      assert.equal(pub.hasSensitiveHint, true);
      assert.ok(pub.securityWarnings.length >= 1);

      // Progressive disclosure: get_brick defaults includeFiles=false and returns filePaths
      const brickMetaOnly = await call("get_brick", { id: "utils/soft-warn-brick" });
      assert.equal("files" in brickMetaOnly, false);
      assert.deepEqual(brickMetaOnly.filePaths, ["index.ts"]);
      const brickWithFiles = await call("get_brick", { id: "utils/soft-warn-brick", includeFiles: true });
      assert.equal(brickWithFiles.files.length, 1);
      assert.equal(brickWithFiles.files[0].path, "index.ts");

      // Outbound red-light flags it
      const outbound = parseJson(await client.callTool({ name: "check_outbound_security", arguments: {} }));
      assert.equal(outbound.passed, false);
      assert.equal(outbound.alerts[0].id, "utils/soft-warn-brick");

      // Search vault & read progressive chunk & save companion note
      const vaultSearch = parseJson(
        await client.callTool({ name: "search_vault", arguments: { query: "FTS5 Electron" } })
      );
      assert.equal(vaultSearch.count, 1);
      assert.equal(vaultSearch.hits[0].id, docAsset.id);

      const chunk = parseJson(
        await client.callTool({ name: "read_file_chunk", arguments: { id: docAsset.id, chunkIndex: 0 } })
      );
      assert.ok(chunk.rawText.includes("拾叶架构方案"));

      const compUpdate = parseJson(
        await client.callTool({
          name: "save_companion_note",
          arguments: { id: docAsset.id, markdown: "更新后的伴生便签内容" }
        })
      );
      assert.ok(compUpdate.companionPreview.includes("更新后的伴生便签内容"));

      // Generate a real PDF via MCP generate_file tool and ingest into Vault
      const genPdfPath = path.join(extDir, "mcp-generated.pdf");
      const genRes = parseJson(
        await client.callTool({
          name: "generate_file",
          arguments: {
            outputPath: genPdfPath,
            title: "MCP 自动生成报告",
            content: "# 摘要\n包含检索词 McpGeneratedPdfToken2026",
            ingestToVault: true
          }
        })
      );
      assert.equal(genRes.format, "pdf");
      assert.ok(genRes.sizeBytes > 100);
      assert.equal(genRes.vaultAsset.category, "pdf");

      const pdfSearch = parseJson(
        await client.callTool({ name: "search_vault", arguments: { query: "McpGeneratedPdfToken2026" } })
      );
      assert.equal(pdfSearch.count, 1);

      // Verify MCP Magpie model discovery (with pagination & query) & multimodal image indexing
      const modelCatalog = await call("list_ai_models", { modality: "multimodal", forceRefresh: true });
      assert.equal(modelCatalog.ok, true);
      assert.equal(modelCatalog.totalCount, 2);
      assert.equal(modelCatalog.filteredCount, 1);
      assert.equal(modelCatalog.hasMore, false);
      assert.equal(modelCatalog.models[0].isMultimodal, true);

      const pagedModels = await call("list_ai_models", { query: "glm", offset: 0, limit: 1 });
      assert.equal(pagedModels.filteredCount, 2);
      assert.equal(pagedModels.offset, 0);
      assert.equal(pagedModels.limit, 1);
      assert.equal(pagedModels.hasMore, true);
      assert.equal(pagedModels.models.length, 1);

      const pngPath = path.join(extDir, "diagram.png");
      fs.writeFileSync(
        pngPath,
        Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
      );
      const imgIngest = parseJson(
        await client.callTool({
          name: "ingest_vault_path",
          arguments: { paths: [pngPath], sourceMode: "linked" }
        })
      );
      const imgId = imgIngest.imported[0].id as string;
      const visionRes = parseJson(
        await client.callTool({
          name: "analyze_vault_multimodal",
          arguments: { id: imgId, mode: "transcribe" }
        })
      );
      assert.ok(visionRes.content.includes("McpVisionIndexedToken2026"));

      const visionSearch = parseJson(
        await client.callTool({ name: "search_vault", arguments: { query: "McpVisionIndexedToken2026" } })
      );
      assert.equal(visionSearch.count, 1);

      // Verify Persona silent observation, gateway sleep reflection, and white-box PROFILE.md update
      const obsLog = parseJson(
        await client.callTool({
          name: "log_habit_observation",
          arguments: {
            signalType: "workflow",
            dimension: "workflow",
            scene: "git-workflow",
            userQuote: "不要堆一个大 commit，按逻辑原子提交",
            contextSummary: "User corrected batch git commit behavior"
          }
        })
      );
      assert.equal(obsLog.recorded, true);
      assert.equal(obsLog.pendingCount, 1);

      const reflected = parseJson(
        await client.callTool({ name: "reflect_developer_persona", arguments: { force: true } })
      );
      assert.equal(reflected.ok, true);
      assert.equal(reflected.promotedCount, 1);

      const persona = await call("get_developer_persona", { includeObservations: true });
      assert.equal(persona.coreBulletCount, 1);
      assert.ok(persona.profileMarkdown.includes("始终采用小步原子提交与显式 git add"));

      // Progressive disclosure: get_developer_persona with intent omits profileMarkdown unless includeProfile=true
      const compactPersona = await call("get_developer_persona", { intent: "refactor sidebar list" });
      assert.equal("profileMarkdown" in compactPersona, false);
      assert.ok(String(compactPersona.profileHint || "").includes("includeProfile:true"));
      const fullPersona = await call("get_developer_persona", { intent: "refactor sidebar list", includeProfile: true });
      assert.ok(fullPersona.profileMarkdown.includes("始终采用小步原子提交与显式 git add"));

      // Verify sync_dialogue_turn ingests (Q, slim A) cleanly into continuous stream
      const syncedTurn = await call("sync_dialogue_turn", {
        sessionId: "mcp-stream-test",
        userQuery: "下回文本框别预填废话了，下拉要显示齐全",
        assistantReply: "已优化文本框占位符与宽度限制。"
      });
      assert.equal(syncedTurn.recorded, true);
      assert.equal(syncedTurn.pendingTurnCount, 1);

      // Verify save_persona_rule returns compact summary & manage_persona_rules lists/deletes rules
      const created = await call("save_persona_rule", {
        dimension: "anti_patterns",
        scope: "ui",
        rule: "列表折叠面板默认收起，不要预展开全部分组",
        when: "编写侧边栏或折叠列表时",
        pinned: true
      });
      assert.equal(created.saved, true);
      assert.equal("profileItems" in created, false);
      assert.ok(typeof created.id === "string" && created.id.length > 0);
      assert.equal(created.category, "anti_patterns");
      assert.ok(created.coreBulletCount >= 1);
      assert.ok(created.estimatedTokens > 0);

      const updated = await call("save_persona_rule", {
        id: created.id,
        dimension: "anti_patterns",
        scope: "ui",
        rule: "折叠列表默认全部收起，仅展开当前激活项"
      });
      assert.equal(updated.saved, true);
      assert.equal(updated.id, created.id);
      assert.equal("profileItems" in updated, false);

      const listedRules = await call("manage_persona_rules", { action: "list" });
      const rules = listedRules.rules as Array<{ id: string; rule: string; scope: string }>;
      assert.equal(rules.filter((i) => i.id === created.id).length, 1);
      assert.ok(rules.some((i) => i.id === created.id && i.rule.includes("仅展开当前激活项")));
      assert.ok(!rules.some((i) => i.rule.includes("列表折叠面板默认收起")));

      const afterSave = await call("get_developer_persona", {});
      assert.ok(afterSave.profileMarkdown.includes("仅展开当前激活项"));
      assert.ok(!afterSave.profileMarkdown.includes("列表折叠面板默认收起"));

      const deletedRule = await call("manage_persona_rules", { action: "delete", id: created.id });
      assert.equal(deletedRule.deleted, true);

      const badRule = (await client.callTool({
        name: "save_persona_rule",
        arguments: { dimension: "workflow", rule: "" }
      })) as { isError?: boolean };
      assert.equal(badRule.isError, true);

      // Verify DSH offload MCP tools: dsh_status, sync/default delegate_to_dsh, async model override & get_dsh_task
      const dshStatus = parseJson(await client.callTool({ name: "dsh_status", arguments: { forceRefresh: true } }));
      assert.equal(dshStatus.installed, true);
      assert.equal(dshStatus.effectiveDefault.provider, "magpie");
      assert.equal(dshStatus.effectiveDefault.model, "workbuddy/deepseek-v4.1-flash");

      const dshSync = parseJson(
        await client.callTool({
          name: "delegate_to_dsh",
          arguments: { cwd: extDir, task: "Inspect sample", permissionMode: "read-only" }
        })
      );
      assert.equal(dshSync.status, "completed");
      assert.equal(dshSync.model, "workbuddy/deepseek-v4.1-flash");
      assert.ok((dshSync.finalText as string).includes('model: "workbuddy/deepseek-v4.1-flash"'));

      const dshBg = parseJson(
        await client.callTool({
          name: "delegate_to_dsh",
          arguments: {
            cwd: extDir,
            task: "BG_DELAY override check",
            model: "workbuddy/glm-5.3-flash",
            reasoningEffort: "low",
            background: true,
            label: "MCP async test"
          }
        })
      );
      assert.equal(dshBg.status, "running");

      const dshDone = parseJson(
        await client.callTool({
          name: "get_dsh_task",
          arguments: { jobId: dshBg.jobId, waitSeconds: 5 }
        })
      );
      assert.equal(dshDone.status, "completed");
      assert.equal(dshDone.model, "workbuddy/glm-5.3-flash");
      assert.ok((dshDone.finalText as string).includes('model: "workbuddy/glm-5.3-flash"'));
      assert.ok((dshDone.finalText as string).includes('reasoningEffort: "low"'));

      const dshList = parseJson(await client.callTool({ name: "get_dsh_task", arguments: {} }));
      assert.equal(dshList.runningCount, 0);
      assert.ok(dshList.jobs.length >= 2);

      // Verify PPTX ingestion, presentation category filtering, slide locator, search_dialogues & recall_context fallbacks
      const pptxPath = path.join(extDir, "媒体运营实战课.pptx");
      const pptxBuf = createMinimalZipBuffer([
        {
          name: "ppt/presentation.xml",
          data: '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>'
        },
        {
          name: "ppt/_rels/presentation.xml.rels",
          data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>'
        },
        {
          name: "ppt/slides/slide1.xml",
          data: '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>媒体运营实战课</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:r><a:t>聚焦高校交流与内容传播矩阵</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
        },
        {
          name: "ppt/slides/_rels/slide1.xml.rels",
          data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>'
        },
        {
          name: "ppt/notesSlides/notesSlide1.xml",
          data: '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>内部口播提醒</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>'
        }
      ]);
      fs.writeFileSync(pptxPath, pptxBuf);

      const pptxIngest = parseJson(
        await client.callTool({
          name: "ingest_vault_path",
          arguments: { paths: [pptxPath], sourceMode: "linked" }
        })
      );
      assert.equal(pptxIngest.imported.length, 1);
      const pptxAssetId = pptxIngest.imported[0].id as string;
      assert.equal(pptxIngest.imported[0].category, "presentation");

      const pptxSearch = parseJson(
        await client.callTool({
          name: "search_vault",
          arguments: { query: "媒体运营实战课 内部口播提醒", category: "presentation" }
        })
      );
      assert.equal(pptxSearch.count, 1);
      assert.equal(pptxSearch.hits[0].id, pptxAssetId);
      assert.ok(String(pptxSearch.hits[0].matchedLocator).startsWith("Slide 1"), String(pptxSearch.hits[0].matchedLocator));
      assert.ok(pptxSearch.hits[0].snippet.length > 0);

      const pptxChunk = parseJson(
        await client.callTool({
          name: "read_file_chunk",
          arguments: { id: pptxAssetId, chunkIndex: 0 }
        })
      );
      assert.ok(pptxChunk.rawText.includes("媒体运营实战课"));
      assert.ok(pptxChunk.rawText.includes("内部口播提醒"));

      const antigravitySessionId = "a1b2c3d4-e5f6-4789-8abc-def012345678";
      const fileMentionSync = parseJson(
        await client.callTool({
          name: "sync_dialogue_turn",
          arguments: {
            sessionId: antigravitySessionId,
            sourceAgent: "antigravity",
            workspace: "media-ops-prep",
            userQuery: "帮我查一下 C:\\Users\\demo\\Desktop\\海狮育才中心_高校交流分享_2026.pptx 的媒体运营准备",
            assistantReply: "已总结媒体运营考核要点与自媒体宣推组分工。"
          }
        })
      );
      assert.equal(fileMentionSync.recorded, true);

      const dialogueByFile = parseJson(
        await client.callTool({
          name: "search_dialogues",
          arguments: { query: "海狮育才中心_高校交流分享_2026.pptx" }
        })
      );
      assert.equal(dialogueByFile.count, 1);
      assert.equal(dialogueByFile.hits[0].sessionId, antigravitySessionId);
      assert.equal(dialogueByFile.hits[0].conversationUri, `conversation://${antigravitySessionId}`);
      assert.ok((dialogueByFile.hits[0].mentionedFiles as string[]).includes("海狮育才中心_高校交流分享_2026.pptx"));

      const recallAllRes = (await client.callTool({
        name: "recall_context",
        arguments: { intent: "媒体运营", includeVault: true, includeDialogues: true }
      })) as { isError?: boolean; content?: Array<{ type: string; text?: string }> };
      assert.ok(!recallAllRes.isError);
      const recallAllText = recallAllRes.content?.[0]?.text || "";
      assert.ok(recallAllText.includes("[Vault File]"), recallAllText);
      assert.ok(recallAllText.includes("媒体运营实战课.pptx"), recallAllText);
      assert.ok(recallAllText.includes("[Past Dialogue]"), recallAllText);
      assert.ok(recallAllText.includes(`conversation://${antigravitySessionId}`), recallAllText);

      // 回归：quiz_start_round 支持 missingAnswerOnly 并仅返回待补答案题
      const missingAnswerImport = parseJson(
        await client.callTool({
          name: "quiz_import_bank",
          arguments: {
            bankId: "mcp-missing-answer-regression",
            name: "MCP Missing Answer Regression",
            allowMissingAnswer: true,
            questions: [
              { type: "single", stem: "Which number is prime?", options: ["A. 4", "B. 5"], answer: "B" },
              { type: "single", stem: "Pending-answer question", options: ["A. alpha", "B. beta"] }
            ]
          }
        })
      );
      assert.equal(missingAnswerImport.imported, 2);
      const missingBank = parseJson(
        await client.callTool({
          name: "quiz_get_bank",
          arguments: { bankId: "mcp-missing-answer-regression" }
        })
      );
      const pendingQuestion = (missingBank.questions as Array<{ id: string; answer: unknown[] }>).find(
        (q) => Array.isArray(q.answer) && q.answer.length === 0
      );
      assert.ok(pendingQuestion, JSON.stringify(missingBank.questions));
      const pendingRound = parseJson(
        await client.callTool({
          name: "quiz_start_round",
          arguments: { bankId: "mcp-missing-answer-regression", missingAnswerOnly: true, mode: "ordered" }
        })
      );
      assert.deepEqual(pendingRound.questionIds, [pendingQuestion.id]);

      // 回归：重型文档 includeContent=false 时不泄露 content/totalChars 字段
      const heavyFileDetail = parseJson(
        await client.callTool({
          name: "get_vault_file",
          arguments: { id: pptxAssetId, includeContent: false }
        })
      );
      assert.equal(Object.prototype.hasOwnProperty.call(heavyFileDetail, "content"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(heavyFileDetail, "totalChars"), false);
      assert.ok(String(heavyFileDetail.readHint || "").includes("read_file_chunk"));

      // 回归：list_vault_files 的 folder 过滤同时支持托管前缀与外链路径，且 total 与 items 数一致
      const folderDoc = parseJson(
        await client.callTool({
          name: "create_vault_file",
          arguments: { name: "regression-note.md", content: "# Folder Filter Regression\n", folder: "回归测试/子目录" }
        })
      );
      const managedFolderList = parseJson(
        await client.callTool({ name: "list_vault_files", arguments: { folder: "回归测试" } })
      );
      assert.ok(managedFolderList.items.some((it: { id: string }) => it.id === folderDoc.id));
      assert.equal(managedFolderList.total, managedFolderList.items.length);

      const linkedFolderList = parseJson(
        await client.callTool({ name: "list_vault_files", arguments: { folder: path.basename(extDir) } })
      );
      assert.ok(linkedFolderList.items.some((it: { id: string }) => it.id === docAsset.id));
      assert.ok(linkedFolderList.items.every((it: { sourceMode: string }) => it.sourceMode === "linked"));
      assert.equal(linkedFolderList.total, linkedFolderList.items.length);

      // Vault maintenance: refresh_health & copy_file
      const health = await call("vault_maintain", { action: "refresh_health" });
      assert.equal(health.action, "refresh_health");
      assert.ok(health.checked >= 1);
      const copied = await call("vault_maintain", { action: "copy_file", id: folderDoc.id, targetDirPath: "副本目录" });
      assert.equal(copied.action, "copy_file");
      assert.ok(String(copied.asset.title).startsWith("副本目录/"));

      // Quiz pagination + quiz_manage_bank full lifecycle
      const page1 = await call("quiz_get_bank", { bankId: "mcp-missing-answer-regression", offset: 0, limit: 1 });
      assert.equal(page1.totalQuestions, 2);
      assert.equal(page1.hasMore, true);
      assert.equal(page1.questions.length, 1);
      const metaOnly = await call("quiz_get_bank", { bankId: "mcp-missing-answer-regression", includeQuestions: false });
      assert.equal(metaOnly.totalQuestions, 2);
      assert.equal("questions" in metaOnly, false);

      const q1Id = (page1.questions as Array<{ id: string }>)[0].id;
      const metaUpd = await call("quiz_manage_bank", {
        action: "update_meta",
        bankId: "mcp-missing-answer-regression",
        name: "Renamed Regression Bank",
        tags: ["regression"]
      });
      assert.equal(metaUpd.meta.name, "Renamed Regression Bank");
      const fav = await call("quiz_manage_bank", { action: "toggle_favorite", bankId: "mcp-missing-answer-regression", questionId: q1Id, favorite: true });
      assert.equal(fav.favorite, true);
      await call("quiz_submit_answer", { bankId: "mcp-missing-answer-regression", questionId: q1Id, response: "A" });
      const clearedWrong = await call("quiz_manage_bank", { action: "clear_wrong_book", bankId: "mcp-missing-answer-regression" });
      assert.equal(clearedWrong.cleared, 1);
      assert.equal(clearedWrong.remaining, 0);
      const qSettings = await call("quiz_manage_bank", { action: "get_settings" });
      assert.equal(qSettings.settings.answerMode, "practice");
      const qSaved = await call("quiz_manage_bank", { action: "save_settings", settings: { answerMode: "exam", roundLimit: 25 } });
      assert.equal(qSaved.settings.answerMode, "exam");
      assert.equal(qSaved.settings.roundLimit, 25);
      const qExport = await call("quiz_manage_bank", { action: "export_bank", bankId: "mcp-missing-answer-regression" });
      assert.equal(qExport.data.questions.length, 2);
      const qDel = await call("quiz_manage_bank", { action: "delete_question", bankId: "mcp-missing-answer-regression", questionId: q1Id });
      assert.equal(qDel.deleted, true);
      assert.equal(qDel.questionCount, 1);

      // Interview tools: list, detail, manage (mastery, settings, create/delete question)
      const ivList = await call("interview_list_questions", { limit: 5, offset: 0 });
      assert.ok(ivList.total >= 1);
      assert.ok(ivList.items.length >= 1 && ivList.items.length <= 5);
      const firstIvId = ivList.items[0].id as string;
      const ivDetail = await call("interview_get_detail", { questionId: firstIvId, includeSessions: true, maxSessions: 3 });
      assert.equal(ivDetail.question.id, firstIvId);
      assert.equal(ivDetail.totalSessions, 0);
      const ivMastery = await call("interview_manage", { action: "update_mastery", questionId: firstIvId, status: "mastered" });
      assert.equal(ivMastery.progress.status, "mastered");
      const ivSet0 = await call("interview_manage", { action: "get_settings" });
      assert.ok(ivSet0.settings.timerMinutes >= 1);
      const ivSet1 = await call("interview_manage", { action: "save_settings", settings: { strictness: "guided", timerMinutes: 5 } });
      assert.equal(ivSet1.settings.strictness, "guided");
      assert.equal(ivSet1.settings.timerMinutes, 5);
      const ivCreate = await call("interview_manage", {
        action: "create_question",
        question: {
          id: "custom-mcp-test-q",
          title: "MCP Custom Interview Question",
          category: "ai_engineering",
          difficulty: "medium",
          tags: ["mcp"],
          prompt: "Explain how you bound concurrent tool calls in an agent runtime.",
          targetAbility: "Concurrency bounds and backpressure",
          answerSkeleton: ["Queue with bounded concurrency", "Timeout and cancellation"],
          followUpAngles: ["What happens under bursts?", "How to avoid starvation?"],
          pitfalls: ["Unbounded Promise.all"]
        }
      });
      assert.equal(ivCreate.question.id, "custom-mcp-test-q");
      const ivDelete = await call("interview_manage", { action: "delete_question", questionId: "custom-mcp-test-q" });
      assert.equal(ivDelete.deleted, true);

      // Practice tools: list, get (default omits solution), scratchpad
      const prList = await call("practice_list_problems", { limit: 5, offset: 0 });
      assert.ok(prList.total >= 1);
      assert.ok(prList.items.length >= 1 && prList.items.length <= 5);
      const firstPrId = prList.items[0].id as string;
      const prDetail = await call("practice_get_problem", { problemId: firstPrId });
      assert.equal(prDetail.problem.id, firstPrId);
      assert.equal("referenceSolution" in prDetail.problem, false);
      assert.ok(String(prDetail.solutionHint || "").includes("includeSolution:true"));
      const prScratch = await call("practice_manage_and_run", {
        action: "scratchpad",
        language: "ts",
        code: "const x: number = 21 * 2; console.log(x);"
      });
      assert.equal(prScratch.ok, true);
      assert.ok(String(prScratch.stdout).includes("42"));
    } finally {
      await client.close().catch(() => {});
      mockGateway.close();
    }
  });
});
