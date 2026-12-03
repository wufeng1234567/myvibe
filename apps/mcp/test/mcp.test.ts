import assert from "node:assert/strict";
import fs from "node:fs";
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
  it("registers all 18 tools, enforces soft local warnings, and exposes progressive vault, generator & outbound security tools", async () => {
    const dataRoot = makeTempDir("myvibe-mcp-data-");
    const extDir = makeTempDir("myvibe-mcp-ext-");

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
      env: { ...process.env, MYVIBE_HOME: dataRoot },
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
      assert.equal(names.length, 18);
      assert.deepEqual(names, [
        "bricks_status",
        "check_outbound_security",
        "delete_brick",
        "delete_note",
        "generate_file",
        "get_brick",
        "get_companion_note",
        "get_note",
        "ingest_vault_path",
        "list_bricks",
        "list_notes",
        "list_vault_files",
        "publish_brick",
        "read_file_chunk",
        "recall_context",
        "save_companion_note",
        "save_note",
        "search_vault"
      ]);

      const status = parseJson(await client.callTool({ name: "bricks_status", arguments: {} }));
      assert.equal(status.serverVersion, "0.1.4");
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
    } finally {
      await client.close().catch(() => {});
    }
  });
});
