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
  it("registers all 25 tools, enforces soft local warnings, and exposes progressive vault, generator, AI gateway & outbound security tools", async () => {
    const dataRoot = makeTempDir("myvibe-mcp-data-");
    const extDir = makeTempDir("myvibe-mcp-ext-");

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
        MYVIBE_AI_API_KEY: "magpie"
      },
      stderr: "pipe"
    });
    const client = new Client({ name: "myvibe-mcp-test", version: "0.1.0" }, { capabilities: {} });

    try {
      await client.connect(transport);
      const instr = client.getInstructions() || "";
      assert.ok(instr.includes("Layer 1 (Catalog Scan)"), instr);
      assert.ok(instr.includes("[Document Vault (1 local files"), instr);

      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name).sort();
      assert.equal(names.length, 25);
      assert.deepEqual(names, [
        "analyze_vault_multimodal",
        "bricks_status",
        "check_outbound_security",
        "delete_brick",
        "delete_note",
        "generate_file",
        "get_brick",
        "get_companion_note",
        "get_developer_persona",
        "get_note",
        "ingest_vault_path",
        "list_ai_models",
        "list_bricks",
        "list_notes",
        "list_vault_files",
        "log_habit_observation",
        "publish_brick",
        "read_file_chunk",
        "recall_context",
        "reflect_developer_persona",
        "save_companion_note",
        "save_note",
        "save_persona_rule",
        "search_vault",
        "sync_dialogue_turn"
      ]);

      const status = parseJson(await client.callTool({ name: "bricks_status", arguments: {} }));
      assert.equal(status.serverVersion, "0.1.6");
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

      // Verify MCP Magpie model discovery & multimodal image indexing
      const modelCatalog = parseJson(
        await client.callTool({
          name: "list_ai_models",
          arguments: { modality: "multimodal", forceRefresh: true }
        })
      );
      assert.equal(modelCatalog.ok, true);
      assert.equal(modelCatalog.totalCount, 2);
      assert.equal(modelCatalog.filteredCount, 1);
      assert.equal(modelCatalog.models[0].isMultimodal, true);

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

      const persona = parseJson(
        await client.callTool({ name: "get_developer_persona", arguments: { includeObservations: true } })
      );
      assert.equal(persona.coreBulletCount, 1);
      assert.ok(persona.profileMarkdown.includes("始终采用小步原子提交与显式 git add"));

      // Verify sync_dialogue_turn ingests (Q, slim A) cleanly into continuous stream
      const syncedTurn = parseJson(
        await client.callTool({
          name: "sync_dialogue_turn",
          arguments: {
            sessionId: "mcp-stream-test",
            userQuery: "下回文本框别预填废话了，下拉要显示齐全",
            assistantReply: "已优化文本框占位符与宽度限制。"
          }
        })
      );
      assert.equal(syncedTurn.recorded, true);
      assert.equal(syncedTurn.pendingTurnCount, 1);

      // Verify save_persona_rule creates, then updates in place by id, writing white-box PROFILE.md
      const created = parseJson(
        await client.callTool({
          name: "save_persona_rule",
          arguments: {
            dimension: "anti_patterns",
            scope: "ui",
            rule: "列表折叠面板默认收起，不要预展开全部分组",
            when: "编写侧边栏或折叠列表时",
            pinned: true
          }
        })
      );
      assert.equal(created.saved, true);
      assert.ok(created.coreBulletCount >= 1);
      assert.ok(created.estimatedTokens > 0);
      const createdItem = (created.profileItems as Array<{ id: string; rule: string; scope: string }>).find((i) =>
        i.rule.includes("列表折叠面板默认收起")
      );
      assert.ok(createdItem, JSON.stringify(created.profileItems));
      assert.equal(createdItem.scope, "ui");

      const updated = parseJson(
        await client.callTool({
          name: "save_persona_rule",
          arguments: {
            id: createdItem.id,
            dimension: "anti_patterns",
            scope: "ui",
            rule: "折叠列表默认全部收起，仅展开当前激活项"
          }
        })
      );
      assert.equal(updated.saved, true);
      const items = updated.profileItems as Array<{ id: string; rule: string }>;
      assert.equal(items.filter((i) => i.id === createdItem.id).length, 1);
      assert.ok(items.some((i) => i.id === createdItem.id && i.rule.includes("仅展开当前激活项")));
      assert.ok(!items.some((i) => i.rule.includes("列表折叠面板默认收起")));

      const afterSave = parseJson(await client.callTool({ name: "get_developer_persona", arguments: {} }));
      assert.ok(afterSave.profileMarkdown.includes("仅展开当前激活项"));
      assert.ok(!afterSave.profileMarkdown.includes("列表折叠面板默认收起"));

      const badRule = (await client.callTool({
        name: "save_persona_rule",
        arguments: { dimension: "workflow", rule: "" }
      })) as { isError?: boolean };
      assert.equal(badRule.isError, true);
    } finally {
      await client.close().catch(() => {});
      mockGateway.close();
    }
  });
});
