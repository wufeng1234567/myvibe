import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
  DEFAULT_MAGPIE_MODEL,
  PRACTICE_ID_RE,
  clearGatewayCatalogCache,
  closeAllDatabases,
  createVaultTextFile,
  generatePracticeFromSources,
  getDatabase,
  getPracticeProblem,
  ingestVaultBuffers,
  judgePracticeCode,
  listPracticeProblems,
  listPracticeSubmissions,
  recordPracticeSubmission,
  saveAiGatewayConfig,
  saveCompanionNote,
  saveCustomPracticeProblem,
  saveNote,
  shutdownPracticeJudgeJobs,
  type GeneratePracticeProgress
} from "../src/index.js";
import {
  MAX_PER_DOC_CHARS,
  MAX_TOTAL_DIGEST_CHARS,
  PRACTICE_GEN_SYSTEM_PROMPT,
  collectSourceDigest,
  extractPracticeJsonObject,
  verifyPracticeCandidate
} from "../src/practice/practiceGeneratorHelpers.js";

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];
const origEnv = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
let isolatedTmpDir = "";

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface CapturedChatRequest {
  model?: string;
  messages: Array<{ role: string; content: string }>;
}

async function startMockGateway(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, bodyText: string) => void
): Promise<{ baseUrl: string }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => handler(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  activeServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { baseUrl: `http://127.0.0.1:${port}/v1` };
}

async function startFlashChatGateway(
  onChat: (req: CapturedChatRequest, callIdx: number) => string
): Promise<{ baseUrl: string; chatRequests: CapturedChatRequest[] }> {
  const chatRequests: CapturedChatRequest[] = [];
  let callIdx = 0;
  const { baseUrl } = await startMockGateway((req, res, bodyText) => {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "workbuddy/deepseek-v4.1-flash", name: "DeepSeek Flash" }] }));
      return;
    }
    if (req.url === "/v1/chat/completions") {
      const parsed = JSON.parse(bodyText) as CapturedChatRequest;
      chatRequests.push(parsed);
      callIdx += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        model: "workbuddy/deepseek-v4.1-flash",
        choices: [{ message: { content: onChat(parsed, callIdx) } }]
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return { baseUrl, chatRequests };
}

function makeValidCandidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "计算指数退避延迟 (Exponential Backoff)",
    category: "ts_basics",
    difficulty: "medium",
    judgeMode: "function_cases",
    summary: "实现带封顶上限的纯函数指数退避延迟计算。",
    promptMarkdown: "### 题目描述\n实现 `calcBackoffDelay(attempt, baseMs, maxMs)`。\n示例：`calcBackoffDelay(0, 100, 1000) === 100`。",
    hints: ["对负数与非整数输入抛出 Error。", "使用 Math.min(maxMs, baseMs * 2 ** attempt) 封顶。"],
    tags: ["typescript", "backoff"],
    starterCode: "export function calcBackoffDelay(attempt: number, baseMs: number, maxMs: number): number {\n  throw new Error('Not implemented');\n}\n",
    entryExport: "calcBackoffDelay",
    forbidAny: true,
    testCases: [
      { id: "c0", name: "第 0 次返回 baseMs", args: [0, 100, 1000], expected: 100, hidden: false, explanation: "100*2^0=100" },
      { id: "c1", name: "超过上限封顶", args: [4, 100, 1000], expected: 1000, hidden: false, explanation: "1600 封顶 1000" },
      { id: "c2", name: "第 2 次翻倍", args: [2, 150, 1000], expected: 600, hidden: true },
      { id: "c3", name: "非法参数抛错", hidden: true, evalCode: "assert.throws(() => sol.calcBackoffDelay(-1, 100, 1000), Error);" }
    ],
    referenceSolution: [
      "export function calcBackoffDelay(attempt: number, baseMs: number, maxMs: number): number {",
      "  if (!Number.isInteger(attempt) || attempt < 0) throw new Error('Invalid attempt');",
      "  if (!Number.isFinite(baseMs) || baseMs < 0 || !Number.isFinite(maxMs) || maxMs < 0) throw new Error('Invalid delay');",
      "  return Math.min(maxMs, baseMs * (2 ** attempt));",
      "}"
    ].join("\n"),
    solutionNotes: "先校验非负整数与有限数值，再指数计算封顶。",
    slugHint: "exp-backoff",
    ...overrides
  };
}

before(() => {
  // 隔离本测试文件的临时判题目录，避免并行跑 practiceJudge.test.ts 时污染其 os.tmpdir() 快照断言
  isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-gen-sandbox-"));
  process.env.TEMP = isolatedTmpDir;
  process.env.TMP = isolatedTmpDir;
  process.env.TMPDIR = isolatedTmpDir;
});

afterEach(async () => {
  shutdownPracticeJudgeJobs();
  clearGatewayCatalogCache();
  closeAllDatabases();
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) {
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

after(() => {
  shutdownPracticeJudgeJobs();
  clearGatewayCatalogCache();
  closeAllDatabases();
  if (origEnv.TEMP === undefined) delete process.env.TEMP;
  else process.env.TEMP = origEnv.TEMP;
  if (origEnv.TMP === undefined) delete process.env.TMP;
  else process.env.TMP = origEnv.TMP;
  if (origEnv.TMPDIR === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = origEnv.TMPDIR;
  if (isolatedTmpDir) {
    fs.rmSync(isolatedTmpDir, { recursive: true, force: true });
    isolatedTmpDir = "";
  }
});

describe("practiceGenerator AI Doc-to-Problem pipeline", () => {
  it("selects flash-tier model, reads Vault + Note, streams SSE progress, verifies via real judge, and saves problem", async () => {
    const root = makeTempDir("myvibe-gen-happy-");
    const vaultAsset = await createVaultTextFile(root, {
      sourceMode: "managed",
      name: "backoff-guide.md",
      content: "# 退避策略文档\n在网络请求失败时按 baseMs * 2^attempt 递增等待，并设置 maxMs 上限。"
    });
    saveCompanionNote(root, vaultAsset.id, "伴生备注：重点考察严格类型边界与负数校验");
    saveNote(root, {
      id: "patterns/retry-backoff",
      title: "异步指数退避模式",
      summary: "纯函数退避延迟计算与边界保护",
      stack: ["typescript"],
      tags: ["retry", "backoff"],
      content: "当 attempt < 0 或非整数时必须抛出 Error，防止无界指数爆炸。"
    });

    const chatRequests: CapturedChatRequest[] = [];
    const candidateJson = JSON.stringify(makeValidCandidate());
    const mid = Math.floor(candidateJson.length / 2);

    const { baseUrl } = await startMockGateway((req, res, bodyText) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          data: [
            { id: "zhipu/glm-5.4", name: "GLM 5.4 Pro" },
            { id: "workbuddy/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" }
          ]
        }));
        return;
      }
      if (req.url === "/v1/chat/completions") {
        chatRequests.push(JSON.parse(bodyText) as CapturedChatRequest);
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        res.write(`data: ${JSON.stringify({ model: "workbuddy/deepseek-v4.1-flash", choices: [{ delta: { reasoning_content: "Analyzing backoff guide and note..." } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model: "workbuddy/deepseek-v4.1-flash", choices: [{ delta: { content: candidateJson.slice(0, mid) } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model: "workbuddy/deepseek-v4.1-flash", choices: [{ delta: { content: candidateJson.slice(mid) } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key", defaultTextModel: "zhipu/glm-5.4" });

    const events: GeneratePracticeProgress[] = [];
    const res = await generatePracticeFromSources(
      root,
      {
        count: 1,
        focusTopic: "指数退避计算",
        requestId: "req-happy-1",
        sourceRefs: [{ kind: "vault", id: vaultAsset.id }, { kind: "note", id: "patterns/retry-backoff" }]
      },
      (progress) => events.push(progress)
    );

    assert.equal(res.model, "workbuddy/deepseek-v4.1-flash");
    assert.equal(res.repairedCount, 0);
    assert.equal(res.problems.length, 1);
    assert.deepEqual(res.warnings, []);
    assert.equal(chatRequests.length, 1);
    assert.equal(chatRequests[0]?.model, "workbuddy/deepseek-v4.1-flash");

    const promptSent = chatRequests[0]?.messages.map((m) => m.content).join("\n") ?? "";
    assert.ok(promptSent.includes("在网络请求失败时按 baseMs * 2^attempt 递增等待"));
    assert.ok(promptSent.includes("重点考察严格类型边界与负数校验"));
    assert.ok(promptSent.includes("当 attempt < 0 或非整数时必须抛出 Error"));

    const phases = events.map((e) => e.phase);
    for (const expected of ["reading_docs", "thinking", "generating", "verifying", "saving"] as const) {
      assert.ok(phases.includes(expected));
    }
    assert.equal(phases[phases.length - 1], "done");
    assert.ok(events.every((e) => e.requestId === "req-happy-1"));

    const saved = res.problems[0]!;
    assert.match(saved.id, PRACTICE_ID_RE);
    assert.equal(saved.sourceType, "ai_generated");
    assert.deepEqual(saved.sourceRefs, [
      { kind: "vault", id: vaultAsset.id, title: "backoff-guide.md" },
      { kind: "note", id: "patterns/retry-backoff", title: "异步指数退避模式" }
    ]);
    assert.deepEqual(events[events.length - 1]?.problemIds, [saved.id]);

    const persisted = getPracticeProblem(root, saved.id);
    assert.ok(persisted);
    assert.equal(persisted.title, saved.title);

    const judgeCheck = await judgePracticeCode(root, { problemId: saved.id, code: saved.referenceSolution, strictTypeCheck: true });
    assert.equal(judgeCheck.passed, true);
  });

  it("auto-repairs broken first attempt (any/math + trivial starter) using real judge diagnostics and falls back to DEFAULT_MAGPIE_MODEL", async () => {
    const root = makeTempDir("myvibe-gen-repair-");
    saveNote(root, { id: "patterns/sum-pair", title: "数组校验", summary: "校验严格类型", content: "禁止使用 any，返回准确结果。" });

    const chatRequests: CapturedChatRequest[] = [];
    let callIdx = 0;

    const { baseUrl } = await startMockGateway((req, res, bodyText) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        // 仅返回高价非 Flash 模型，验证自动选型绝不静默退化为 glm-5.4
        res.end(JSON.stringify({ data: [{ id: "zhipu/glm-5.4", name: "GLM 5.4 Pro" }] }));
        return;
      }
      if (req.url === "/v1/chat/completions") {
        chatRequests.push(JSON.parse(bodyText) as CapturedChatRequest);
        callIdx += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        if (callIdx === 1) {
          const broken = makeValidCandidate({
            referenceSolution: "export function calcBackoffDelay(attempt: any, baseMs: number, maxMs: number): number { return -1; }\n"
          });
          res.end(JSON.stringify({
            model: DEFAULT_MAGPIE_MODEL,
            choices: [{ message: { content: `<think>draft</think>\nIntro {note}:\n\`\`\`json\n${JSON.stringify(broken)}\n\`\`\`\nTail {ignored}.` } }]
          }));
          return;
        }
        if (callIdx === 3) {
          const valid = makeValidCandidate();
          const trivialStarter = makeValidCandidate({ starterCode: valid.referenceSolution });
          res.end(JSON.stringify({ model: DEFAULT_MAGPIE_MODEL, choices: [{ message: { content: JSON.stringify(trivialStarter) } }] }));
          return;
        }
        res.end(JSON.stringify({ model: DEFAULT_MAGPIE_MODEL, choices: [{ message: { content: JSON.stringify(makeValidCandidate()) } }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key", defaultTextModel: "zhipu/glm-5.4" });

    const events1: GeneratePracticeProgress[] = [];
    const res1 = await generatePracticeFromSources(
      root,
      { sourceRefs: [{ kind: "vault", id: "missing-vault-doc" }, { kind: "note", id: "patterns/sum-pair" }] },
      (p) => events1.push(p)
    );

    assert.equal(res1.model, DEFAULT_MAGPIE_MODEL);
    assert.equal(res1.repairedCount, 1);
    assert.equal(res1.warnings.length, 1);
    assert.equal(chatRequests.length, 2);
    const repairFeedback1 = chatRequests[1]?.messages[chatRequests[1].messages.length - 1]?.content ?? "";
    assert.ok(repairFeedback1.includes("-9001") || repairFeedback1.includes("any"));
    assert.ok(events1.some((e) => e.phase === "repairing"));
    assert.equal(events1[events1.length - 1]?.phase, "done");

    const res2 = await generatePracticeFromSources(root, { focusTopic: "starter check" });
    assert.equal(res2.repairedCount, 1);
    assert.equal(chatRequests.length, 4);
    const repairFeedback2 = chatRequests[3]?.messages[chatRequests[3].messages.length - 1]?.content ?? "";
    assert.ok(repairFeedback2.includes("must NOT already pass all testCases"));
  });

  it("rejects and persists nothing when both initial and repair attempts fail verification", async () => {
    const root = makeTempDir("myvibe-gen-fail-");
    const broken = makeValidCandidate({
      referenceSolution: "export function calcBackoffDelay(attempt: number, baseMs: number, maxMs: number): number { return 0; }\n"
    });
    const { baseUrl } = await startFlashChatGateway(() => JSON.stringify(broken));
    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key" });

    const events: GeneratePracticeProgress[] = [];
    await assert.rejects(
      () => generatePracticeFromSources(root, { focusTopic: "退避算法" }, (p) => events.push(p)),
      /自动修复仍未通过/
    );

    const lastEvent = events[events.length - 1];
    assert.equal(lastEvent?.phase, "error");
    assert.ok(lastEvent?.errorMessage);
    assert.deepEqual(listPracticeProblems(root, { sourceType: "ai_generated" }), []);
  });

  it("rejects empty sources/topics without calling gateway and honors empty-string submission filter", async () => {
    const root = makeTempDir("myvibe-gen-guard-");
    let gatewayHits = 0;
    let chatHits = 0;

    const { baseUrl } = await startMockGateway((req, res) => {
      gatewayHits += 1;
      if (req.url === "/v1/chat/completions") chatHits += 1;
      res.writeHead(500);
      res.end();
    });
    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key" });

    await assert.rejects(
      () => generatePracticeFromSources(root, { sourceRefs: [], focusTopic: "   ", topicPrompt: "" }),
      /至少选择一篇知识文档|focusTopic/
    );
    assert.equal(gatewayHits, 0);

    const guardEvents: GeneratePracticeProgress[] = [];
    await assert.rejects(
      () => generatePracticeFromSources(root, { sourceRefs: [{ kind: "vault", id: "missing-only" }] }, (p) => guardEvents.push(p)),
      /缺失或无可用文本内容/
    );
    assert.equal(chatHits, 0);
    assert.equal(guardEvents[guardEvents.length - 1]?.phase, "error");

    // 顺带验证 listPracticeSubmissions(root, "") 返回空数组而非全部提交
    const saved = saveCustomPracticeProblem(root, {
      ...(makeValidCandidate() as Parameters<typeof saveCustomPracticeProblem>[1]),
      id: "guard-sub-check",
      sourceType: "ai_generated"
    });
    recordPracticeSubmission(root, {
      problemId: saved.id,
      code: saved.referenceSolution,
      judgeResult: {
        problemId: saved.id,
        status: "passed",
        passed: true,
        passedCount: 4,
        totalCount: 4,
        durationMs: 12,
        diagnostics: [],
        caseResults: [],
        stdout: "",
        stderr: "",
        judgedAt: new Date().toISOString()
      }
    });
    assert.deepEqual(listPracticeSubmissions(root, ""), []);
    assert.equal(listPracticeSubmissions(root).length, 1);
  });

  it("repairs starterCode compile_error, timeout, and missing hidden/visible testCases in 1-shot repair", async () => {
    const root = makeTempDir("myvibe-gen-starter-err-");
    const { baseUrl, chatRequests } = await startFlashChatGateway((_, callIdx) => {
      if (callIdx === 1) {
        return JSON.stringify(makeValidCandidate({
          starterCode: "export function calcBackoffDelay(attempt: any, baseMs: number, maxMs: number): number {\n  return 0;\n}\n"
        }));
      }
      if (callIdx === 3) {
        return JSON.stringify(makeValidCandidate({
          testCases: [{ id: "v0", name: "可见用例", args: [0, 100, 1000], expected: 100, hidden: false }]
        }));
      }
      if (callIdx === 5) {
        return JSON.stringify(makeValidCandidate({
          timeoutMs: 500,
          starterCode: "export function calcBackoffDelay(attempt: number, baseMs: number, maxMs: number): number {\n  while (true) {}\n}\n"
        }));
      }
      return JSON.stringify(makeValidCandidate());
    });
    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key" });

    const res1 = await generatePracticeFromSources(root, { focusTopic: "starter compile error" });
    assert.equal(res1.repairedCount, 1);
    assert.equal(res1.problems.length, 1);
    const fb1 = chatRequests[1]?.messages[chatRequests[1].messages.length - 1]?.content ?? "";
    assert.ok(fb1.includes("starterCode failed real judgePracticeCode verification"));
    assert.ok(fb1.includes("compile_error"));

    const res2 = await generatePracticeFromSources(root, { focusTopic: "hidden test case check" });
    assert.equal(res2.repairedCount, 1);
    const fb2 = chatRequests[3]?.messages[chatRequests[3].messages.length - 1]?.content ?? "";
    assert.ok(fb2.includes("at least 1 visible case"));

    const res3 = await generatePracticeFromSources(root, { focusTopic: "starter timeout check" });
    assert.equal(res3.repairedCount, 1);
    const fb3 = chatRequests[5]?.messages[chatRequests[5].messages.length - 1]?.content ?? "";
    assert.ok(fb3.includes("starterCode failed real judgePracticeCode verification"));
    assert.ok(fb3.includes("status=timeout"));
  });

  it("deduplicates sourceRefs, reads non-zero Vault chunkIndex, and enforces MAX_PER_DOC_CHARS / MAX_TOTAL_DIGEST_CHARS", async () => {
    const root = makeTempDir("myvibe-gen-budget-");
    const htmlBlocks = Array.from({ length: 6 }, (_, i) => `<p>CHUNK_MARK_${i} ${"x".repeat(950)}</p>`).join("\n");
    const [htmlAsset] = await ingestVaultBuffers(root, {
      files: [{ fileName: "chunked-guide.html", base64: Buffer.from(`<html><head><title>分片指南</title></head><body>${htmlBlocks}</body></html>`, "utf8").toString("base64") }]
    });
    assert.ok(htmlAsset);
    // 将 chunk_index 整体偏移 +10，验证 collectSourceDigest 使用 chunk.chunkIndex 而非顺序下标 i
    getDatabase(root).prepare("UPDATE extracted_chunks SET chunk_index = chunk_index + 10 WHERE asset_id = ?").run(htmlAsset.id);

    const bigBody = (tag: string): string => Array.from({ length: 60 }, (_, i) => `${tag}_LINE_${i}_${"a".repeat(85)}`).join("\n");
    saveNote(root, { id: "patterns/b1", title: "大笔记一", summary: "s1", content: bigBody("N1") });
    saveNote(root, { id: "patterns/b2", title: "大笔记二", summary: "s2", content: bigBody("N2") });
    saveNote(root, { id: "patterns/b3", title: "大笔记三", summary: "s3", content: bigBody("N3") });
    saveNote(root, { id: "patterns/b4", title: "超额被略过的大笔记四".padEnd(180, "Z"), summary: "s4", content: bigBody("N4") });

    const digest = await collectSourceDigest(
      root,
      [
        { kind: "vault", id: htmlAsset.id },
        { kind: "vault", id: htmlAsset.id },
        { kind: "note", id: "patterns/b1", title: "过期标题会被meta覆盖" },
        { kind: "note", id: "patterns/b2" },
        { kind: "note", id: "patterns/b3" },
        { kind: "note", id: "patterns/b4" }
      ],
      false
    );

    assert.ok(digest.digestText.includes("CHUNK_MARK_0"));
    assert.ok(digest.digestText.includes("...(truncated)"));
    assert.ok(digest.digestText.length <= MAX_TOTAL_DIGEST_CHARS);
    assert.equal(digest.resolvedRefs.filter((r) => r.kind === "vault").length, 1);
    assert.equal(digest.resolvedRefs.find((r) => r.id === "patterns/b1")?.title, "大笔记一");
    assert.ok(digest.digestText.split("### [").slice(1).every((sec) => sec.length <= MAX_PER_DOC_CHARS + 240));
    assert.ok(digest.warnings.some((w) => w.includes("Token/char budget reached")));
    assert.equal(digest.resolvedRefs.some((r) => r.id === "patterns/b4"), false);
  });

  it("extracts JSON containing nested markdown fences and leading unmatched quotes", async () => {
    const nestedCandidate = makeValidCandidate({
      promptMarkdown: "### 示例\n```json\n{}\n```\n请保持严格类型。"
    });
    const rawJson = JSON.stringify(nestedCandidate);
    const parsedDirect = extractPracticeJsonObject(rawJson) as Record<string, unknown>;
    assert.equal(parsedDirect.title, nestedCandidate.title);
    assert.ok(String(parsedDirect.promptMarkdown).includes("```json\n{}\n```"));

    const noisyOutput = `<think>consider "edge {cases</think>\nNote "alpha: {ignored}\n{"step": 1}\n\`\`\`json\n${rawJson}\n\`\`\`\nTail "end {ignored}.`;
    const parsedNoisy = extractPracticeJsonObject(noisyOutput) as Record<string, unknown>;
    assert.equal(parsedNoisy.title, nestedCandidate.title);
    assert.equal(parsedNoisy.referenceSolution, nestedCandidate.referenceSolution);

    const proseEmptyAndFence = `Prefix empty {} and {unclosed\n\`\`\`json\n${JSON.stringify(makeValidCandidate())}\n\`\`\`\n`;
    const parsedProseFence = extractPracticeJsonObject(proseEmptyAndFence) as Record<string, unknown>;
    assert.equal(parsedProseFence.title, nestedCandidate.title);

    const root = makeTempDir("myvibe-gen-nested-fence-");
    const { baseUrl } = await startFlashChatGateway(() => `Note "alpha: {ignored}\n${rawJson}`);
    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key" });

    const res = await generatePracticeFromSources(root, { focusTopic: "nested markdown fence" });
    assert.equal(res.repairedCount, 0);
    assert.ok(res.problems[0]?.promptMarkdown.includes("```json\n{}\n```"));
  });

  it("supports count: 2 batch generation with usedTitles deduplication and zero partial residue on batch failure", async () => {
    const root = makeTempDir("myvibe-gen-batch-");
    let mode: "happy" | "fail_second" = "happy";
    const { baseUrl, chatRequests } = await startFlashChatGateway((_, callIdx) => {
      if (mode === "happy") {
        return JSON.stringify(
          callIdx === 1
            ? makeValidCandidate({ title: "指数退避第一题", slugHint: "backoff-one" })
            : makeValidCandidate({ title: "指数退避第二题", slugHint: "backoff-two" })
        );
      }
      if (callIdx === 3) return JSON.stringify(makeValidCandidate({ title: "半途第一题" }));
      return JSON.stringify(makeValidCandidate({ referenceSolution: "export function calcBackoffDelay(): number { return 0; }" }));
    });
    saveAiGatewayConfig(root, { baseUrl, apiKey: "test-key" });

    const events: GeneratePracticeProgress[] = [];
    const batchRes = await generatePracticeFromSources(root, { count: 2, focusTopic: "批量出题" }, (p) => events.push(p));
    assert.equal(batchRes.problems.length, 2);
    assert.notEqual(batchRes.problems[0]?.id, batchRes.problems[1]?.id);
    assert.equal(batchRes.problems[0]?.title, "指数退避第一题");
    assert.equal(batchRes.problems[1]?.title, "指数退避第二题");
    const secondPrompt = chatRequests[1]?.messages.map((m) => m.content).join("\n") ?? "";
    assert.ok(secondPrompt.includes("指数退避第一题"));
    assert.deepEqual(events[events.length - 1]?.problemIds, batchRes.problems.map((p) => p.id));

    const rootRollback = makeTempDir("myvibe-gen-batch-rollback-");
    saveAiGatewayConfig(rootRollback, { baseUrl, apiKey: "test-key" });
    mode = "fail_second";
    await assert.rejects(() => generatePracticeFromSources(rootRollback, { count: 2, focusTopic: "半途失败" }), /自动修复仍未通过/);
    assert.deepEqual(listPracticeProblems(rootRollback, { sourceType: "ai_generated" }), []);
  });

  it("enforces beginner-friendly prompt rules and rejects missing or mismatched starterCode exports", async () => {
    assert.match(PRACTICE_GEN_SYSTEM_PROMPT, /everyday Chinese causal framing/i);
    assert.match(PRACTICE_GEN_SYSTEM_PROMPT, /使用场景/);
    assert.match(PRACTICE_GEN_SYSTEM_PROMPT, /为什么这么做/);
    assert.match(PRACTICE_GEN_SYSTEM_PROMPT, /readonly/i);
    assert.match(PRACTICE_GEN_SYSTEM_PROMPT, /`?starterCode`? and `?referenceSolution`? MUST export the exact same/i);

    const root = makeTempDir("myvibe-gen-parity-");
    const missingExport = await verifyPracticeCandidate(
      root,
      JSON.stringify(
        makeValidCandidate({
          starterCode: 'export function wrongName(attempt: number, baseMs: number, maxMs: number): number {\n  throw new Error("Not implemented");\n}\n'
        })
      ),
      [],
      { difficulty: "medium", category: "ts_basics" }
    );
    assert.equal(missingExport.ok, false);
    if (!missingExport.ok) assert.match(missingExport.feedback, /must export "calcBackoffDelay"/);

    const paramMismatch = await verifyPracticeCandidate(
      root,
      JSON.stringify(
        makeValidCandidate({
          starterCode: 'export function calcBackoffDelay(attempt: number): number {\n  throw new Error("Not implemented");\n}\n'
        })
      ),
      [],
      { difficulty: "medium", category: "ts_basics" }
    );
    assert.equal(paramMismatch.ok, false);
    if (!paramMismatch.ok) assert.match(paramMismatch.feedback, /signature parameter mismatch/);

    const validCheck = await verifyPracticeCandidate(
      root,
      JSON.stringify(makeValidCandidate()),
      [],
      { difficulty: "medium", category: "ts_basics" }
    );
    assert.equal(validCheck.ok, true);
  });
});
