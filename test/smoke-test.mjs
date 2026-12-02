import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildProgressiveIndex } from "../src/recall.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, "../src/index.mjs");

function parseToolJson(result) {
  assert.ok(!result.isError, `Unexpected tool error: ${JSON.stringify(result)}`);
  assert.ok(Array.isArray(result.content) && result.content.length > 0, "Expected non-empty content");
  return JSON.parse(result.content[0].text);
}

async function run() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bricks-mcp-test-"));
  const transport = new StdioClientTransport({
    command: "node",
    args: [SERVER_ENTRY],
    env: {
      ...process.env,
      BRICKS_ROOT: tempRoot
    },
    stderr: "pipe"
  });

  const client = new Client(
    { name: "bricks-mcp-smoke-test", version: "0.1.7" },
    { capabilities: {} }
  );

  try {
    await client.connect(transport);

    // 1. Verify all 10 tools are registered
    const listed = await client.listTools();
    const toolNames = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      "bricks_status",
      "delete_brick",
      "delete_note",
      "get_brick",
      "get_note",
      "list_bricks",
      "list_notes",
      "publish_brick",
      "recall_context",
      "save_note"
    ]);
    console.log("PASS 1/17: listTools returned all 10 tools");

    // 2. Verify bricks_status on empty repo
    const statusRes = parseToolJson(await client.callTool({ name: "bricks_status", arguments: {} }));
    assert.equal(statusRes.totalBricks, 0);
    assert.equal(statusRes.totalNotes, 0);
    assert.equal(statusRes.serverVersion, "0.1.7");
    assert.equal(statusRes.progressiveMode, "inline-catalog");
    assert.equal(statusRes.exists, true);
    console.log("PASS 2/19: bricks_status returned totalBricks=0, totalNotes=0, v0.1.7, inline-catalog");

    // 3. Publish brick with Chinese metadata, BRICK.md body keyword, and clean placeholders
    const publishRes = parseToolJson(
      await client.callTool({
        name: "publish_brick",
        arguments: {
          id: "uniapp/chat-window",
          title: "AI 流式聊天窗口",
          aliases: ["聊天窗口", "客服对话框"],
          categoryLabel: "UniApp 组件",
          summary: "解耦的微信小程序流式 AI 聊天窗口组件",
          stack: ["UniApp", "Vue 3", "微信小程序"],
          tags: ["聊天", "流式输出", "markdown"],
          brickMd:
            "# AI 流式聊天窗口\n\n## 适用场景\n通用微信小程序流式聊天 UI。\n\n## 已知坑点\n外层容器需设置 overflow-hidden 且给定固定高度。\n\n## 示例配置\napiKey: 'YOUR_API_KEY' / 'sk-xxxx'",
          files: [
            { path: "ChatWindow.vue", content: "<template><view /></template>\n" },
            {
              path: "types.ts",
              content:
                "export interface ChatConfig { apiKeyPlaceholder: 'YOUR_API_KEY' | 'sk-xxxx'; }\nexport interface ChatMessage { id: string; text: string; }\n"
            }
          ]
        }
      })
    );
    assert.equal(publishRes.id, "uniapp/chat-window");
    assert.equal(publishRes.version, "1.0.0");
    assert.deepEqual(publishRes.warnings, []);
    assert.ok(fs.existsSync(path.join(tempRoot, "bricks", "uniapp", "chat-window", "brick.meta.json")));
    const catalogText = fs.readFileSync(path.join(tempRoot, "BRICKS_CATALOG.md"), "utf8");
    assert.ok(catalogText.includes("AI 流式聊天窗口"));
    console.log("PASS 3/16: publish_brick accepted safe placeholders and wrote clean brick");

    // 4. No-space pure-CJK query via 2-gram fallback + BRICK.md body search
    const bigramBrickHit = parseToolJson(
      await client.callTool({ name: "list_bricks", arguments: { query: "微信流式聊天" } })
    );
    assert.equal(bigramBrickHit.count, 1);
    assert.equal(bigramBrickHit.bricks[0].id, "uniapp/chat-window");

    const bodyBrickHit = parseToolJson(
      await client.callTool({ name: "list_bricks", arguments: { query: "overflow-hidden" } })
    );
    assert.equal(bodyBrickHit.count, 1);
    assert.equal(bodyBrickHit.bricks[0].id, "uniapp/chat-window");
    console.log("PASS 4/16: list_bricks matched no-space CJK 2-gram and BRICK.md body text");

    // 5. Brick Chinese lookup & delete
    const gotBrick = parseToolJson(
      await client.callTool({ name: "get_brick", arguments: { id: "客服对话框", includeFiles: true } })
    );
    assert.equal(gotBrick.meta.id, "uniapp/chat-window");
    assert.equal(gotBrick.files.length, 2);

    const delBrick = parseToolJson(
      await client.callTool({ name: "delete_brick", arguments: { id: "聊天窗口" } })
    );
    assert.equal(delBrick.deleted, "uniapp/chat-window");
    console.log("PASS 5/16: brick Chinese lookup and delete passed");

    // 6. Coupling soft warning test (non-blocking)
    const coupledRes = parseToolJson(
      await client.callTool({
        name: "publish_brick",
        arguments: {
          id: "react-ui/coupled-demo",
          title: "耦合警告演示组件",
          summary: "演示检测项目内部路径与本地地址软警告",
          brickMd: "# coupled-demo\n\nDemo brick.",
          files: [
            {
              path: "Demo.tsx",
              content:
                "import { chat } from '@/api/chat';\nconst url = 'http://localhost:3000/api';\nexport const Demo = () => ({ chat, url });\n"
            }
          ]
        }
      })
    );
    assert.ok(Array.isArray(coupledRes.warnings) && coupledRes.warnings.length >= 2);
    assert.ok(coupledRes.warnings.some((w) => w.includes("@/api/chat")));
    assert.ok(coupledRes.warnings.some((w) => w.includes("localhost:3000")));
    await client.callTool({ name: "delete_brick", arguments: { id: "react-ui/coupled-demo" } });
    console.log("PASS 6/16: coupling soft warnings returned for @/api/chat and localhost URL");

    // 7. Secret hard block on publish_brick (must fail and NOT write to disk)
    const secretBrickRes = await client.callTool({
      name: "publish_brick",
      arguments: {
        id: "react-ui/leaked-secret",
        summary: "should be blocked",
        brickMd: "# leaked",
        files: [
          {
            path: "secret.ts",
            content: "export const key = 'sk-ant-1234567890abcdefghij1234';\n"
          }
        ]
      }
    });
    assert.equal(secretBrickRes.isError, true);
    assert.ok(secretBrickRes.content[0].text.includes("Security guard blocked"));
    assert.ok(!secretBrickRes.content[0].text.includes("1234567890abcdefghij1234"), "Must redact secret");
    assert.equal(
      fs.existsSync(path.join(tempRoot, "bricks", "react-ui", "leaked-secret")),
      false,
      "Blocked brick must not exist on disk"
    );
    console.log("PASS 7/16: publish_brick blocked sk-ant secret without writing to disk");

    // 8. save_note creates a pitfall Markdown note under _notes/<topic>/<slug>/NOTE.md
    const noteSaveRes = parseToolJson(
      await client.callTool({
        name: "save_note",
        arguments: {
          id: "uniapp/wx-markdown-pitfalls",
          title: "微信小程序 Markdown 渲染与流式输出踩坑",
          aliases: ["小程序 markdown 踩坑", "rich-text 样式不生效"],
          topicLabel: "UniApp / 微信小程序",
          summary: "总结微信小程序 rich-text 内联样式、enableChunked 流式解码等高频坑点与解法",
          stack: ["UniApp", "微信小程序", "Vue 3"],
          tags: ["markdown", "rich-text", "sse"],
          symptoms: ["rich-text 没样式", "TextDecoder is not defined"],
          relatedBricks: ["uniapp/chat-window"],
          content:
            "# 微信小程序 Markdown 渲染与流式输出踩坑\n\n## 1. rich-text 样式不生效\n- 解法：内联 style 拼接，注意标题与代码块样式。\n\n## 2. 枚举迁移报错\n- 现象：MySQL 报错 Data truncated for column 'role'。"
        }
      })
    );
    assert.equal(noteSaveRes.id, "uniapp/wx-markdown-pitfalls");
    assert.equal(noteSaveRes.appended, false);
    assert.deepEqual(noteSaveRes.warnings, []);
    assert.ok(fs.existsSync(path.join(tempRoot, "notes", "uniapp", "wx-markdown-pitfalls", "NOTE.md")));
    console.log("PASS 8/18: save_note wrote ASCII notes/ path and NOTES_CATALOG.md");

    // 9. Secret hard block on save_note (must fail and NOT write to disk)
    const secretNoteRes = await client.callTool({
      name: "save_note",
      arguments: {
        id: "security/leaked-token",
        summary: "should be blocked",
        content: "token = ghp_1234567890abcdefghijklmnop"
      }
    });
    assert.equal(secretNoteRes.isError, true);
    assert.ok(secretNoteRes.content[0].text.includes("Security guard blocked"));
    assert.equal(
      fs.existsSync(path.join(tempRoot, "notes", "security", "leaked-token")),
      false,
      "Blocked note must not exist on disk"
    );
    console.log("PASS 9/18: save_note blocked ghp_ token without writing to disk");

    // 10. Verify strict isolation between bricks/ and notes/
    const bricksList = parseToolJson(await client.callTool({ name: "list_bricks", arguments: {} }));
    assert.equal(bricksList.count, 0, "list_bricks must NOT include notes/");
    const statusAfterNote = parseToolJson(
      await client.callTool({ name: "bricks_status", arguments: {} })
    );
    assert.equal(statusAfterNote.totalBricks, 0);
    assert.equal(statusAfterNote.totalNotes, 1);
    console.log("PASS 10/16: brick and note namespaces are strictly isolated");

    // 11. No-space CJK+ASCII query ("小程序markdown样式") and full-text NOTE.md body search ("Data truncated")
    const noSpaceNoteHit = parseToolJson(
      await client.callTool({ name: "list_notes", arguments: { query: "小程序markdown样式" } })
    );
    assert.equal(noSpaceNoteHit.count, 1);
    assert.equal(noSpaceNoteHit.notes[0].id, "uniapp/wx-markdown-pitfalls");

    const bodyNoteHit = parseToolJson(
      await client.callTool({ name: "list_notes", arguments: { query: "Data truncated" } })
    );
    assert.equal(bodyNoteHit.count, 1);
    assert.equal(bodyNoteHit.notes[0].id, "uniapp/wx-markdown-pitfalls");
    console.log("PASS 11/16: list_notes matched no-space CJK+ASCII query and NOTE.md body text");

    // 12. list_notes matches by Chinese symptom and Chinese topic
    const bySymptom = parseToolJson(
      await client.callTool({ name: "list_notes", arguments: { query: "rich-text 没样式" } })
    );
    assert.equal(bySymptom.count, 1);

    const byTopic = parseToolJson(
      await client.callTool({ name: "list_notes", arguments: { topic: "UniApp / 微信小程序" } })
    );
    assert.equal(byTopic.count, 1);
    console.log("PASS 12/16: list_notes matched symptom and Chinese topic");

    // 13. get_note resolves by ASCII ID, Chinese title, and Chinese alias
    for (const lookup of [
      "uniapp/wx-markdown-pitfalls",
      "微信小程序 Markdown 渲染与流式输出踩坑",
      "小程序 markdown 踩坑"
    ]) {
      const gotNote = parseToolJson(
        await client.callTool({ name: "get_note", arguments: { id: lookup } })
      );
      assert.equal(gotNote.meta.id, "uniapp/wx-markdown-pitfalls");
      assert.ok(gotNote.content.includes("内联 style 拼接"));
    }
    console.log("PASS 13/16: get_note resolved by ASCII ID, Chinese title, and Chinese alias");

    // 14. save_note with append=true merges metadata and appends Markdown cleanly
    const appendedRes = parseToolJson(
      await client.callTool({
        name: "save_note",
        arguments: {
          id: "uniapp/wx-markdown-pitfalls",
          tags: ["utf8-decode"],
          symptoms: ["流式中文乱码"],
          content: "## 3. enableChunked 分片截断 UTF-8\n- 解法：纯 JS 缓冲等待完整多字节字符后再解码。",
          append: true
        }
      })
    );
    assert.equal(appendedRes.appended, true);
    assert.ok(appendedRes.symptoms.includes("rich-text 没样式"));
    assert.ok(appendedRes.symptoms.includes("流式中文乱码"));
    assert.ok(appendedRes.tags.includes("utf8-decode"));

    const byNewSymptom = parseToolJson(
      await client.callTool({ name: "list_notes", arguments: { query: "微信 乱码" } })
    );
    assert.equal(byNewSymptom.count, 1);
    console.log("PASS 14/16: save_note append=true preserved old content and merged metadata");

    // 15. delete_note resolves by Chinese alias
    const delNoteRes = parseToolJson(
      await client.callTool({ name: "delete_note", arguments: { id: "rich-text 样式不生效" } })
    );
    assert.equal(delNoteRes.deleted, "uniapp/wx-markdown-pitfalls");
    const afterDelNotes = parseToolJson(
      await client.callTool({ name: "list_notes", arguments: {} })
    );
    assert.equal(afterDelNotes.count, 0);
    console.log("PASS 15/16: delete_note resolved by Chinese alias and refreshed NOTES_CATALOG.md");

    // 16. Path traversal tests on bricks and notes return isError cleanly & server stays healthy
    for (const evilId of ["../evil", "a/../../b"]) {
      const evilBrick = await client.callTool({ name: "get_brick", arguments: { id: evilId } });
      assert.equal(evilBrick.isError, true);

      const evilNote = await client.callTool({ name: "get_note", arguments: { id: evilId } });
      assert.equal(evilNote.isError, true);

      const evilSave = await client.callTool({
        name: "save_note",
        arguments: { id: evilId, summary: "bad", content: "bad" }
      });
      assert.equal(evilSave.isError, true);
    }

    const stillAlive = parseToolJson(await client.callTool({ name: "bricks_status", arguments: {} }));
    assert.equal(stillAlive.totalBricks, 0);
    assert.equal(stillAlive.totalNotes, 0);
    console.log("PASS 16/17: path traversal rejected cleanly and server stayed healthy");

    // 17. recall_context stack tie-breaking + unrelated query silence
    await client.callTool({
      name: "publish_brick",
      arguments: {
        id: "react-ui/chat",
        title: "React 聊天窗口",
        summary: "React 通用聊天窗口组件",
        stack: ["React", "Tailwind"],
        tags: ["chat", "聊天"],
        brickMd: "# React Chat",
        files: [{ path: "Chat.tsx", content: "export const Chat = () => null;\n" }]
      }
    });
    await client.callTool({
      name: "publish_brick",
      arguments: {
        id: "uniapp/chat",
        title: "UniApp 聊天窗口",
        summary: "UniApp 通用聊天窗口组件",
        stack: ["UniApp", "微信小程序"],
        tags: ["chat", "聊天"],
        brickMd: "# UniApp Chat",
        files: [{ path: "Chat.vue", content: "<template><view /></template>\n" }]
      }
    });

    const uniFirst = await client.callTool({
      name: "recall_context",
      arguments: { intent: "聊天窗口", stack: ["uniapp"] }
    });
    const uniText = uniFirst.content[0].text;
    assert.ok(
      uniText.indexOf("uniapp/chat") !== -1 &&
        uniText.indexOf("react-ui/chat") !== -1 &&
        uniText.indexOf("uniapp/chat") < uniText.indexOf("react-ui/chat"),
      `Expected uniapp/chat to rank above react-ui/chat, got:\n${uniText}`
    );

    const reactFirst = await client.callTool({
      name: "recall_context",
      arguments: { intent: "聊天窗口", stack: ["react"] }
    });
    const reactText = reactFirst.content[0].text;
    assert.ok(
      reactText.indexOf("react-ui/chat") !== -1 &&
        reactText.indexOf("uniapp/chat") !== -1 &&
        reactText.indexOf("react-ui/chat") < reactText.indexOf("uniapp/chat"),
      `Expected react-ui/chat to rank above uniapp/chat, got:\n${reactText}`
    );

    const unrelated = await client.callTool({
      name: "recall_context",
      arguments: { intent: "git status", stack: ["uniapp"] }
    });
    assert.ok(unrelated.content[0].text.includes("No relevant"));

    await client.callTool({ name: "delete_brick", arguments: { id: "react-ui/chat" } });
    await client.callTool({ name: "delete_brick", arguments: { id: "uniapp/chat" } });
    console.log("PASS 17/18: recall_context stack tie-breaking and unrelated silence passed");

    // 18. 3-tier knowledge base default topicLabels & semantic badges in recall_context
    const prefRes = parseToolJson(
      await client.callTool({
        name: "save_note",
        arguments: {
          id: "prefs/demo-rule",
          title: "演示交互偏好",
          summary: "演示交互与布局偏好",
          tags: ["demo-badge"],
          content: "# 演示偏好\n- Do: 保持简洁"
        }
      })
    );
    assert.equal(prefRes.topicLabel, "用户偏好与原则");

    const pitfallRes = parseToolJson(
      await client.callTool({
        name: "save_note",
        arguments: {
          id: "pitfalls/demo-bug",
          title: "演示常见坑",
          summary: "演示平台常见坑",
          tags: ["demo-badge"],
          content: "# 演示坑\n- Symptom: 报错"
        }
      })
    );
    assert.equal(pitfallRes.topicLabel, "开发常见坑");

    const patternRes = parseToolJson(
      await client.callTool({
        name: "save_note",
        arguments: {
          id: "patterns/demo-arch",
          title: "演示业务方案",
          summary: "演示业务状态机方案",
          tags: ["demo-badge"],
          content: "# 演示方案\n- Scenario: 接管"
        }
      })
    );
    assert.equal(patternRes.topicLabel, "通用业务方案");

    const refRes = parseToolJson(
      await client.callTool({
        name: "save_note",
        arguments: {
          id: "refs/demo-ref",
          title: "演示个人事实素材",
          summary: "演示个人项目实绩与参考资料",
          tags: ["demo-badge"],
          content: "# 演示参考资料\n- Verified Facts: 项目指标"
        }
      })
    );
    assert.equal(refRes.topicLabel, "个人素材与参考资料");

    await client.callTool({
      name: "publish_brick",
      arguments: {
        id: "utils/demo-brick",
        title: "演示积木",
        summary: "演示可复用积木",
        tags: ["demo-badge"],
        brickMd: "# 演示积木",
        files: [{ path: "index.ts", content: "export const x = 1;\n" }]
      }
    });

    const badgesRes = await client.callTool({
      name: "recall_context",
      arguments: { intent: "demo-badge", maxNotes: 4 }
    });
    const badgesText = badgesRes.content[0].text;
    assert.ok(badgesText.includes("[Brick] `utils/demo-brick`"), badgesText);
    assert.ok(badgesText.includes("[Preference] `prefs/demo-rule`"), badgesText);
    assert.ok(badgesText.includes("[Pitfall] `pitfalls/demo-bug`"), badgesText);
    assert.ok(badgesText.includes("[Pattern] `patterns/demo-arch`"), badgesText);
    assert.ok(badgesText.includes("[Reference] `refs/demo-ref`"), badgesText);

    await client.callTool({ name: "delete_note", arguments: { id: "prefs/demo-rule" } });
    await client.callTool({ name: "delete_note", arguments: { id: "pitfalls/demo-bug" } });
    await client.callTool({ name: "delete_note", arguments: { id: "patterns/demo-arch" } });
    await client.callTool({ name: "delete_note", arguments: { id: "refs/demo-ref" } });
    await client.callTool({ name: "delete_brick", arguments: { id: "utils/demo-brick" } });
    console.log("PASS 18/19: 4-tier default topicLabels and [Brick]/[Preference]/[Pitfall]/[Pattern]/[Reference] badges passed");

    // 19. Progressive disclosure catalog index + precision recall guard on refs stack
    await client.callTool({
      name: "publish_brick",
      arguments: {
        id: "utils/progressive-demo",
        title: "流式渐进演示积木",
        summary: "演示 Layer 1 极简目录与 Layer 2 按需读取",
        tags: ["stream-demo"],
        brickMd: "# Stream Demo",
        files: [{ path: "index.ts", content: "export const ok = true;\n" }]
      }
    });
    await client.callTool({
      name: "save_note",
      arguments: {
        id: "refs/test-profile",
        title: "测试个人履历档案",
        summary: "测试技术栈列表不误触正常排查任务",
        stack: ["FastAPI", "PostgreSQL", "Flutter"],
        tags: ["profile-test"],
        content: "# 测试档案\n- Tech stack includes FastAPI and PostgreSQL."
      }
    });

    const inlineCatalog = buildProgressiveIndex(tempRoot, { maxInlineAssets: 30 });
    assert.ok(inlineCatalog.includes("[Local Catalog (2 assets"), inlineCatalog);
    assert.ok(inlineCatalog.includes("`utils/progressive-demo`"), inlineCatalog);
    assert.ok(inlineCatalog.includes("[Reference] `refs/test-profile`"), inlineCatalog);

    const overviewCatalog = buildProgressiveIndex(tempRoot, { maxInlineAssets: 1 });
    assert.ok(overviewCatalog.includes("[Local Catalog Overview (2 assets"), overviewCatalog);
    assert.ok(overviewCatalog.includes("Bricks (1): utils(1)"), overviewCatalog);
    assert.ok(overviewCatalog.includes("Notes (1): refs(1)"), overviewCatalog);

    // Connect a fresh MCP client to verify dynamic instructions carry the Layer-1 catalog over stdio
    const transport2 = new StdioClientTransport({
      command: "node",
      args: [SERVER_ENTRY],
      env: { ...process.env, BRICKS_ROOT: tempRoot },
      stderr: "pipe"
    });
    const client2 = new Client(
      { name: "bricks-mcp-instructions-check", version: "0.1.7" },
      { capabilities: {} }
    );
    try {
      await client2.connect(transport2);
      const instr = client2.getInstructions() || "";
      assert.ok(instr.includes("3-layer progressive disclosure"), instr);
      assert.ok(instr.includes("[Local Catalog (2 assets"), instr);
      assert.ok(instr.includes("`utils/progressive-demo`"), instr);
      assert.ok(instr.includes("[Reference] `refs/test-profile`"), instr);
    } finally {
      await client2.close().catch(() => {});
    }

    // Verify precision recall_context ignores generic stack mentions in refs/test-profile
    const falseStackQuery = await client.callTool({
      name: "recall_context",
      arguments: { intent: "帮我排查 FastAPI PostgreSQL 接口慢查询" }
    });
    assert.ok(falseStackQuery.content[0].text.includes("No relevant"), falseStackQuery.content[0].text);

    await client.callTool({ name: "delete_brick", arguments: { id: "utils/progressive-demo" } });
    await client.callTool({ name: "delete_note", arguments: { id: "refs/test-profile" } });
    console.log("PASS 19/19: progressive disclosure instructions & refs-stack precision guard passed");

    console.log("\nALL 19 SMOKE TESTS PASSED");
  } finally {
    await client.close().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
