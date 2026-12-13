import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { closeAllDatabases, createQuickNote } from "@myvibe/core";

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
  return JSON.parse(res.content?.[0]?.text || "");
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@myvibe/mcp quick notes & full vault CRUD workflow", () => {
  it("surfaces pending quick notes in Layer-1 instructions and executes full Vault CRUD & export over stdio MCP", async () => {
    const dataRoot = makeTempDir("myvibe-mcp-crud-data-");
    const exportDir = makeTempDir("myvibe-mcp-crud-out-");

    const seeded = await createQuickNote(dataRoot, {
      title: "预设待整理随手记",
      content: "# 预设想法\n先做索引提示，再按需读正文",
      tags: ["随手记"]
    });
    closeAllDatabases();

    const transport = new StdioClientTransport({
      command: "node",
      args: ["--no-warnings=ExperimentalWarning", SERVER_ENTRY],
      env: {
        ...process.env,
        MYVIBE_HOME: dataRoot,
        MYVIBE_SKIP_STARTUP_PROBE: "1"
      },
      stderr: "pipe"
    });
    const client = new Client({ name: "myvibe-mcp-crud-test", version: "0.1.0" }, { capabilities: {} });

    try {
      await client.connect(transport);
      const instr = client.getInstructions() || "";
      assert.ok(instr.includes('1 pending quick note(s) in "速记/"'), instr);
      assert.ok(instr.includes("list_quick_notes"), instr);
      assert.ok(instr.includes("get_vault_file"), instr);
      assert.ok(instr.includes("archive_quick_note"), instr);

      // 1. 新建与列举随手记
      const createdQuick = parseJson(
        await client.callTool({
          name: "create_quick_note",
          arguments: {
            title: "MCP 新增随手记",
            content: "这是一段需要被截断测试的长内容。" + "细节补充内容。".repeat(60),
            tags: ["灵感"]
          }
        })
      );
      const quickList = parseJson(await client.callTool({ name: "list_quick_notes", arguments: {} }));
      assert.equal(quickList.pendingCount, 2);
      assert.equal(quickList.archivedCount, 0);
      assert.equal(quickList.items.length, 2);

      // 2. get_vault_file 无预览 HTML 且支持 maxChars 截断
      const detailSliced = parseJson(
        await client.callTool({
          name: "get_vault_file",
          arguments: { id: createdQuick.id, includeContent: true, maxChars: 200 }
        })
      );
      assert.equal(detailSliced.truncated, true);
      assert.equal(detailSliced.content.length, 200);
      assert.equal("preview" in detailSliced, false);

      // 3. create_vault_file + list_vault_files(folder)
      const doc = parseJson(
        await client.callTool({
          name: "create_vault_file",
          arguments: {
            name: "架构备忘.md",
            folder: "学习笔记",
            content: "# 第一章",
            tags: ["架构"]
          }
        })
      );
      const folderFiltered = parseJson(
        await client.callTool({ name: "list_vault_files", arguments: { folder: "学习笔记" } })
      );
      assert.equal(folderFiltered.items.length, 1);
      assert.equal(folderFiltered.items[0].id, doc.id);

      // 4. update_vault_file（追加、重命名、移动、标签、置顶）
      const updatedDoc = parseJson(
        await client.callTool({
          name: "update_vault_file",
          arguments: {
            id: doc.id,
            content: "# 第二章",
            mode: "append",
            newName: "正式笔记.md",
            targetFolder: "归档笔记",
            tags: ["架构", "已确认"],
            pinned: true
          }
        })
      );
      assert.equal(updatedDoc.title, "归档笔记/正式笔记.md");
      assert.equal(updatedDoc.pinned, true);
      assert.deepEqual(updatedDoc.tags.sort(), ["已确认", "架构"]);

      const afterAppend = parseJson(
        await client.callTool({ name: "get_vault_file", arguments: { id: doc.id } })
      );
      assert.equal(afterAppend.content, "# 第一章\n# 第二章");

      // 5. manage_vault_folder（create -> list -> rename -> delete empty）
      await client.callTool({
        name: "manage_vault_folder",
        arguments: { action: "create", name: "临时目录" }
      });
      const renamedFolder = parseJson(
        await client.callTool({
          name: "manage_vault_folder",
          arguments: { action: "rename", dirPath: "临时目录", newName: "空目录重命名" }
        })
      );
      assert.equal(renamedFolder.newDirPath, "空目录重命名");

      const folderList = parseJson(
        await client.callTool({ name: "manage_vault_folder", arguments: { action: "list" } })
      );
      assert.ok(folderList.managedFolders.includes("归档笔记"));
      assert.ok(folderList.managedFolders.includes("空目录重命名"));

      const deletedFolder = parseJson(
        await client.callTool({
          name: "manage_vault_folder",
          arguments: { action: "delete", dirPath: "空目录重命名" }
        })
      );
      assert.equal(deletedFolder.deleted, true);

      // 6. archive_quick_note -> 移入「速记/已整理」
      const archived = parseJson(
        await client.callTool({
          name: "archive_quick_note",
          arguments: { id: seeded.id, noteSummary: `已整理为 ${updatedDoc.title}` }
        })
      );
      assert.equal(archived.moved, true);
      assert.ok(String(archived.newTitle).startsWith("速记/已整理/"));

      const pendingAfterArchive = parseJson(
        await client.callTool({ name: "list_quick_notes", arguments: { includeArchived: false } })
      );
      assert.equal(pendingAfterArchive.pendingCount, 1);
      assert.equal(pendingAfterArchive.archivedCount, 1);
      assert.equal(pendingAfterArchive.items.length, 1);

      const allQuickAfterArchive = parseJson(
        await client.callTool({ name: "list_quick_notes", arguments: { includeArchived: true } })
      );
      assert.equal(allQuickAfterArchive.items.length, 2);

      // 7. export_vault_file（单文件导出 + 覆盖保护 + 目录导出）
      const singleExportPath = path.join(exportDir, "single.md");
      const singleExport = parseJson(
        await client.callTool({
          name: "export_vault_file",
          arguments: { id: doc.id, outputPath: singleExportPath }
        })
      );
      assert.equal(singleExport.exportedPath, singleExportPath);
      assert.equal(fs.readFileSync(singleExportPath, "utf8"), "# 第一章\n# 第二章");

      const overwriteGuard = await client.callTool({
        name: "export_vault_file",
        arguments: { id: doc.id, outputPath: singleExportPath, overwrite: false }
      });
      assert.equal(overwriteGuard.isError, true);

      const folderExportDir = path.join(exportDir, "folder-out");
      const folderExport = parseJson(
        await client.callTool({
          name: "export_vault_file",
          arguments: { folder: "归档笔记", outputDir: folderExportDir }
        })
      );
      assert.equal(folderExport.exportedFiles.length, 1);
      assert.ok(fs.existsSync(path.join(folderExportDir, "正式笔记.md")));

      // 8. delete_vault_file
      const deletedFile = parseJson(
        await client.callTool({ name: "delete_vault_file", arguments: { id: doc.id } })
      );
      assert.equal(deletedFile.deleted, doc.id);
    } finally {
      await client.close().catch(() => {});
    }
  });
});
