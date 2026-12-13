import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  DEFAULT_MAGPIE_MODEL,
  QUICK_NOTE_ARCHIVED_TAG,
  QUICK_NOTE_ARCHIVE_DIR,
  applyQuickNoteOrganizePlan,
  clearGatewayCatalogCache,
  closeAllDatabases,
  createQuickNote,
  ensureNotesInitialized,
  ensureRepoInitialized,
  getAiGatewayConfig,
  getNote,
  getVaultFileDetail,
  listNotes,
  listQuickNotes,
  organizeQuickNotesPreview,
  parseQuickNoteOrganizePlan,
  resolveQuickNoteOrganizeModel,
  sanitizeOrganizeVaultFolder,
  saveAiGatewayConfig,
  type QuickNoteOrganizeProgress
} from "../src/index.js";

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];

function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-qn-org-"));
  tempDirs.push(dir);
  ensureRepoInitialized(dir);
  ensureNotesInitialized(dir);
  return dir;
}

async function startMockGateway(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
): Promise<string> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => handler(req, Buffer.concat(chunks).toString("utf8"), res));
  });
  activeServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind mock gateway");
  return `http://127.0.0.1:${addr.port}/v1`;
}

afterEach(async () => {
  clearGatewayCatalogCache();
  closeAllDatabases();
  await Promise.all(
    activeServers.splice(0).map(
      (srv) => new Promise<void>((resolve) => srv.close(() => resolve()))
    )
  );
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("quick note AI organize engine", () => {
  it("prioritizes explicit/persisted quickNoteModel and flash-tier models while rejecting silent expensive fallbacks", async () => {
    const root = makeTempRoot();
    const baseUrl = await startMockGateway((req, _body, res) => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              { id: "zhipu/glm-5.4", display_name: "GLM 5.4" },
              { id: "anthropic/claude-opus-5-5", display_name: "Claude Opus" },
              { id: "google/gemini-3-flash", display_name: "Gemini 3 Flash" },
              { id: "workbuddy/deepseek-v4.1-flash", display_name: "DeepSeek V4.1 Flash" }
            ]
          })
        );
        return;
      }
      res.writeHead(404).end();
    });

    // 即使 defaultTextModel 被设为高价 glm-5.4，未显式指定或持久化 quickNoteModel 时也优先选 DeepSeek Flash
    saveAiGatewayConfig(root, {
      baseUrl,
      defaultTextModel: "zhipu/glm-5.4",
      quickNoteModel: ""
    });
    assert.equal(await resolveQuickNoteOrganizeModel(root), "workbuddy/deepseek-v4.1-flash");

    // 用户显式持久化 quickNoteModel 后，读取保留用户选择
    const savedCfg = saveAiGatewayConfig(root, { quickNoteModel: "google/gemini-3-flash" });
    assert.equal(savedCfg.quickNoteModel, "google/gemini-3-flash");
    assert.equal(getAiGatewayConfig(root).quickNoteModel, "google/gemini-3-flash");
    assert.equal(await resolveQuickNoteOrganizeModel(root), "google/gemini-3-flash");

    // 显式传参优先级最高
    assert.equal(await resolveQuickNoteOrganizeModel(root, "zhipu/glm-5.4"), "zhipu/glm-5.4");

    // 网关离线且 defaultTextModel 为高价模型时，绝不静默选高价模型，安全退回 DEFAULT_MAGPIE_MODEL
    saveAiGatewayConfig(root, {
      baseUrl: "http://127.0.0.1:9/v1",
      defaultTextModel: "zhipu/glm-5.4",
      quickNoteModel: ""
    });
    clearGatewayCatalogCache();
    assert.equal(await resolveQuickNoteOrganizeModel(root), DEFAULT_MAGPIE_MODEL);
  });

  it("parses mixed targets, guards against writing back into 速记/, and falls back on plain markdown", () => {
    assert.equal(sanitizeOrganizeVaultFolder("速记"), "整理笔记");
    assert.equal(sanitizeOrganizeVaultFolder("速记/已整理"), "整理笔记");
    assert.equal(sanitizeOrganizeVaultFolder("项目方案/重构"), "项目方案/重构");

    const parsed = parseQuickNoteOrganizePlan(
      JSON.stringify({
        summary: "拆分为一份项目清单与一条避坑笔记",
        items: [
          {
            draftId: "d1",
            destination: "vault",
            title: "缓存重构清单",
            summary: "Redis TTL 与回源限流核对项",
            tags: ["redis", "清单"],
            sourceIds: ["doc_1"],
            vaultFolder: "速记/待办",
            vaultFileName: "缓存重构清单",
            content: "# 缓存重构清单\n\n- 校验空值穿透保护\n"
          },
          {
            draftId: "d2",
            destination: "note",
            title: "Windows Reg GBK 解码坑",
            summary: "中文系统 reg.exe 输出为 GBK",
            tags: ["windows", "encoding"],
            sourceIds: ["doc_2"],
            noteTopic: "pitfalls",
            noteSlug: "Win Reg GBK!!",
            noteStack: ["Node", "Windows"],
            noteDomain: "backend",
            content: "# Windows Reg GBK 解码坑\n\n优先按 fatal UTF-8 解码，失败回退 GBK。"
          }
        ]
      }),
      {
        sourceNotes: [
          { id: "doc_1", title: "速记/a.md", name: "a.md" },
          { id: "doc_2", title: "速记/b.md", name: "b.md" }
        ],
        targetMode: "auto"
      }
    );

    assert.equal(parsed.fallbackUsed, false);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0].vaultFolder, "整理笔记");
    assert.equal(parsed.items[0].vaultFileName, "缓存重构清单.md");
    assert.equal(parsed.items[1].destination, "note");
    assert.equal(parsed.items[1].noteTopic, "pitfalls");
    assert.equal(parsed.items[1].noteSlug, "win-reg-gbk");

    // 非 JSON 纯 Markdown 降级并尊重强制目标模式
    const fallback = parseQuickNoteOrganizePlan("# 零散汇总\n\n- 要点 1\n- 要点 2", {
      sourceNotes: [{ id: "doc_1", title: "速记/a.md", name: "a.md", tags: ["随手记"] }],
      targetMode: "note"
    });
    assert.equal(fallback.fallbackUsed, true);
    assert.equal(fallback.items[0].destination, "note");
    assert.equal(fallback.items[0].title, "零散汇总");
    assert.deepEqual(fallback.items[0].sourceIds, ["doc_1"]);
  });

  it("streams preview without mutating vault/notes and applies plan with auto-archive", async () => {
    const root = makeTempRoot();
    const noteA = await createQuickNote(root, {
      title: "接口超时排查",
      content: "测试环境超时 5000ms，需要把超时拉到 15000ms 并开启重试退避。",
      tags: ["调试"]
    });
    const noteB = await createQuickNote(root, {
      title: "发布前检查项",
      content: "1. 跑 pnpm run typecheck\n2. 跑 node scripts/check-file-lines.mjs",
      tags: ["发布"]
    });

    let capturedBody = "";
    const baseUrl = await startMockGateway((req, body, res) => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [{ id: "workbuddy/deepseek-v4.1-flash", display_name: "DeepSeek V4.1 Flash" }]
          })
        );
        return;
      }
      if (req.url?.endsWith("/chat/completions")) {
        capturedBody = body;
        const jsonPlan = JSON.stringify({
          summary: "已提炼 1 篇规范文档与 1 条避坑笔记",
          items: [
            {
              draftId: "doc-item",
              destination: "vault",
              title: "发布前核对清单",
              summary: "包含全仓类型检查与行数守卫",
              tags: ["发布", "工程规范"],
              sourceIds: [noteB.id],
              vaultFolder: "工程规范",
              vaultFileName: "发布前核对清单.md",
              content: "# 发布前核对清单\n\n- `pnpm run typecheck`\n- `node scripts/check-file-lines.mjs`"
            },
            {
              draftId: "note-item",
              destination: "note",
              title: "接口超时配置避坑",
              summary: "网关请求超时需从 5000ms 调至 15000ms 并加重试退避",
              tags: ["超时", "调试"],
              sourceIds: [noteA.id],
              noteTopic: "pitfalls",
              noteSlug: "api-timeout-backoff",
              noteStack: ["node"],
              noteDomain: "backend",
              content: "# 接口超时配置避坑\n\n测试环境超时 5000ms 过短，应调高至 15000ms 并开启退避。"
            }
          ]
        });

        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        res.write(
          `data: ${JSON.stringify({
            model: "workbuddy/deepseek-v4.1-flash",
            choices: [{ delta: { reasoning_content: "先分析两条速记主题差异..." } }]
          })}\n\n`
        );
        const half = Math.floor(jsonPlan.length / 2);
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: jsonPlan.slice(0, half) } }]
          })}\n\n`
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: jsonPlan.slice(half) } }],
            usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 }
          })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(404).end();
    });

    saveAiGatewayConfig(root, { baseUrl, quickNoteModel: "" });

    const phases: QuickNoteOrganizeProgress[] = [];
    const preview = await organizeQuickNotesPreview(
      root,
      { requestId: "req-1", targetMode: "auto" },
      (p) => phases.push(p)
    );

    assert.ok(capturedBody.includes('"stream":true'));
    assert.equal(preview.model, "workbuddy/deepseek-v4.1-flash");
    assert.equal(preview.items.length, 2);
    assert.ok(phases.some((p) => p.phase === "reading" && p.requestId === "req-1"));
    assert.ok(phases.some((p) => p.phase === "thinking" && p.reasoningContent.includes("分析")));
    assert.ok(phases.some((p) => p.phase === "generating"));
    assert.ok(phases.some((p) => p.phase === "parsing"));
    assert.equal(phases[phases.length - 1]?.phase, "done");

    // 预览阶段严格只读：原两条速记均仍处于待整理状态，且经验库未落盘
    assert.equal(listQuickNotes(root, { includeArchived: false }).pendingCount, 2);
    assert.equal(listNotes(root).some((n) => n.id === "pitfalls/api-timeout-backoff"), false);

    // 确认应用并自动归档至「速记/已整理」
    const applyRes = await applyQuickNoteOrganizePlan(root, {
      items: preview.items,
      autoArchive: true
    });
    assert.equal(applyRes.created.length, 2);
    assert.equal(applyRes.archived.length, 2);
    assert.equal(applyRes.archiveErrors.length, 0);

    const createdVault = applyRes.created.find((c) => c.destination === "vault");
    const createdNote = applyRes.created.find((c) => c.destination === "note");
    assert.ok(createdVault);
    assert.ok(createdNote);
    assert.equal(createdVault.title, "工程规范/发布前核对清单.md");
    assert.equal(createdNote.id, "pitfalls/api-timeout-backoff");

    const vaultDetail = await getVaultFileDetail(root, createdVault.id);
    assert.ok(vaultDetail.inlineContent?.includes("pnpm run typecheck"));
    assert.ok(vaultDetail.asset.tags.includes("工程规范"));

    const savedNote = getNote(root, createdNote.id);
    assert.ok(savedNote?.content.includes("15000ms"));

    // 第二次同 slug 写入时自动编号避让不覆盖
    const applyDup = await applyQuickNoteOrganizePlan(root, {
      items: [preview.items[1]],
      autoArchive: false
    });
    assert.equal(applyDup.created[0]?.id, "pitfalls/api-timeout-backoff-2");

    // 原始速记已全部移入「速记/已整理」并附转化记录
    const afterList = listQuickNotes(root, { includeArchived: false });
    assert.equal(afterList.pendingCount, 0);
    assert.equal(afterList.archivedCount, 2);

    const archivedDetail = await getVaultFileDetail(root, noteA.id);
    assert.ok(archivedDetail.asset.title.startsWith(`${QUICK_NOTE_ARCHIVE_DIR}/`));
    assert.ok(archivedDetail.asset.tags.includes(QUICK_NOTE_ARCHIVED_TAG));
    assert.ok(archivedDetail.companionMarkdown.includes("pitfalls/api-timeout-backoff"));
  });
});
