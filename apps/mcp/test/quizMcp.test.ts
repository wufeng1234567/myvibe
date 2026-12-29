import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, "../../dist/index.js");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function parseJson(res: unknown): any {
  const content = (res as { content?: Array<{ type?: string; text?: string }> }).content ?? [];
  const text = content.find((c) => c.type === "text")?.text ?? "";
  return JSON.parse(text);
}

describe("myvibe mcp quiz tools", () => {
  it("exposes 13 quiz tools and completes import -> round -> answer -> short self-assess -> append -> update -> progress -> delete", async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-quiz-mcp-"));
    tempDirs.push(dataRoot);
    const transport = new StdioClientTransport({
      command: "node",
      args: ["--no-warnings=ExperimentalWarning", SERVER_ENTRY],
      env: { ...process.env, MYVIBE_HOME: dataRoot, MYVIBE_SKIP_STARTUP_PROBE: "1" },
      stderr: "pipe"
    });
    const client = new Client({ name: "myvibe-quiz-mcp-test", version: "0.1.0" }, { capabilities: {} });
    await client.connect(transport);
    try {
      const tools = await client.listTools();
      const quizTools = tools.tools.map((t) => t.name).filter((n) => n.startsWith("quiz_")).sort();
      assert.deepEqual(quizTools, [
        "quiz_append_questions",
        "quiz_delete_bank",
        "quiz_get_bank",
        "quiz_get_progress",
        "quiz_import_bank",
        "quiz_list_banks",
        "quiz_manage_bank",
        "quiz_reset_progress",
        "quiz_self_assess_short",
        "quiz_start_round",
        "quiz_submit_answer",
        "quiz_submit_short_answer",
        "quiz_update_question"
      ]);

      const imported = parseJson(
        await client.callTool({
          name: "quiz_import_bank",
          arguments: {
            bankId: "mcp-quiz",
            name: "MCP 刷题测试",
            questions: [
              { type: "单选", stem: "1. 1+1 等于几？", options: ["A. 1", "B. 2"], answer: "B" },
              { type: "多选", stem: "选出偶数", options: ["A. 1", "B. 2", "C. 4"], answer: "BC" },
              { type: "判断", stem: "天空是蓝的。", answer: "对" },
              { type: "填空", stem: "一加一等于___。", answer: "2|二" },
              { type: "简答题", stem: "简述软件测试的基本原则。", answer: "测试显示缺陷存在。", tags: ["简答题"] },
              {
                type: "填空题",
                stem: "北京简称___，上海简称___。",
                answer: ["京|京城", "沪|申"],
                fillBlanks: 2
              }
            ]
          }
        })
      );
      assert.equal(imported.imported, 6);
      assert.equal(imported.dropped, 0);

      const banks = parseJson(await client.callTool({ name: "quiz_list_banks", arguments: {} }));
      assert.equal(banks.count, 1);
      assert.equal(banks.banks[0].id, "mcp-quiz");

      const detail = parseJson(
        await client.callTool({ name: "quiz_get_bank", arguments: { bankId: "mcp-quiz" } })
      );
      assert.equal(detail.questions.length, 6);
      assert.deepEqual(detail.questions[0].answer, ["B"]);
      assert.equal(detail.questions[5].fillBlanks, 2);

      const round = parseJson(
        await client.callTool({
          name: "quiz_start_round",
          arguments: { bankId: "mcp-quiz", seed: 123, limit: 3 }
        })
      );
      assert.equal(round.questionIds.length, 3);
      assert.equal(new Set(round.questionIds).size, 3);

      const right = parseJson(
        await client.callTool({
          name: "quiz_submit_answer",
          arguments: { bankId: "mcp-quiz", questionId: "q-001", response: "B" }
        })
      );
      assert.equal(right.correct, true);
      assert.equal(right.progress.attempts, 1);

      const wrong = parseJson(
        await client.callTool({
          name: "quiz_submit_answer",
          arguments: { bankId: "mcp-quiz", questionId: "q-002", response: "B" }
        })
      );
      assert.equal(wrong.correct, false);

      const progress = parseJson(
        await client.callTool({ name: "quiz_get_progress", arguments: { bankId: "mcp-quiz" } })
      );
      assert.equal(progress.answered, 2);
      assert.deepEqual(progress.wrongQuestionIds, ["q-002"]);

      // 多空填空：response 按空传入 string[]，每空内部按 | 匹配备选写法
      const blanksOut = parseJson(
        await client.callTool({
          name: "quiz_submit_answer",
          arguments: { bankId: "mcp-quiz", questionId: "q-006", response: ["京城", "申"] }
        })
      );
      assert.equal(blanksOut.correct, true);
      const blanksWrong = parseJson(
        await client.callTool({
          name: "quiz_submit_answer",
          arguments: { bankId: "mcp-quiz", questionId: "q-006", response: ["京城", "粤"] }
        })
      );
      assert.equal(blanksWrong.correct, false);

      // 主观题：提交只记录不判分，自评可反复改评且不增加 attempts
      const shortSubmit = parseJson(
        await client.callTool({
          name: "quiz_submit_short_answer",
          arguments: { bankId: "mcp-quiz", questionId: "q-005", response: "我的作答文本" }
        })
      );
      assert.equal(shortSubmit.progress.lastCorrect, null);
      assert.equal(shortSubmit.progress.attempts, 1);
      assert.deepEqual(shortSubmit.progress.lastResponse, ["我的作答文本"]);
      assert.ok(shortSubmit.referenceAnswer.length > 0);

      const assessed = parseJson(
        await client.callTool({
          name: "quiz_self_assess_short",
          arguments: { bankId: "mcp-quiz", questionId: "q-005", correct: true }
        })
      );
      assert.equal(assessed.correct, true);
      assert.equal(assessed.progress.correctCount, 1);
      assert.equal(assessed.progress.attempts, 1);
      assert.deepEqual(assessed.progress.lastResponse, ["我的作答文本"]);

      const reAssessed = parseJson(
        await client.callTool({
          name: "quiz_self_assess_short",
          arguments: { bankId: "mcp-quiz", questionId: "q-005", correct: false }
        })
      );
      assert.equal(reAssessed.correct, false);
      assert.equal(reAssessed.progress.correctCount, 0);
      assert.equal(reAssessed.progress.attempts, 1);
      assert.deepEqual(reAssessed.progress.lastResponse, ["我的作答文本"]);

      // 追加题目：指纹重复的跳过，新增题追加到队尾且不动已有进度
      const appended = parseJson(
        await client.callTool({
          name: "quiz_append_questions",
          arguments: {
            bankId: "mcp-quiz",
            questions: [
              { type: "单选", stem: "1. 1+1 等于几？", options: ["A. 1", "B. 2"], answer: "B" },
              { type: "单选题", stem: "追加题：2+2 等于几？", options: ["A. 3", "B. 4"], answer: "B" }
            ]
          }
        })
      );
      assert.equal(appended.imported, 1);
      assert.equal(appended.duplicates, 1);
      assert.equal(appended.bank.questionCount, 7);

      const updated = parseJson(
        await client.callTool({
          name: "quiz_update_question",
          arguments: {
            bankId: "mcp-quiz",
            questionId: "q-002",
            patch: { explanation: "2 和 4 都是偶数", answer: "BC" }
          }
        })
      );
      assert.equal(updated.explanation, "2 和 4 都是偶数");
      assert.deepEqual(updated.answer, ["B", "C"]);

      const progressAfter = parseJson(
        await client.callTool({ name: "quiz_get_progress", arguments: { bankId: "mcp-quiz" } })
      );
      assert.equal(progressAfter.answered, 4);
      assert.ok(progressAfter.wrongQuestionIds.includes("q-006"));
      assert.ok(progressAfter.wrongQuestionIds.includes("q-005"));
      assert.deepEqual(progressAfter.favoriteQuestionIds, []);

      const reset = parseJson(
        await client.callTool({ name: "quiz_reset_progress", arguments: { bankId: "mcp-quiz" } })
      );
      assert.equal(reset.reset, 4);

      const del = parseJson(
        await client.callTool({ name: "quiz_delete_bank", arguments: { bankId: "mcp-quiz" } })
      );
      assert.equal(del.deleted, true);
      const after = parseJson(await client.callTool({ name: "quiz_list_banks", arguments: {} }));
      assert.equal(after.count, 0);
    } finally {
      await client.close();
    }
  });

  it("supports allowMissingAnswer import, keeps pending answers out of the wrong list, and backfills answers via quiz_update_question", async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-quiz-mcp-pending-"));
    tempDirs.push(dataRoot);
    const transport = new StdioClientTransport({
      command: "node",
      args: ["--no-warnings=ExperimentalWarning", SERVER_ENTRY],
      env: { ...process.env, MYVIBE_HOME: dataRoot, MYVIBE_SKIP_STARTUP_PROBE: "1" },
      stderr: "pipe"
    });
    const client = new Client({ name: "myvibe-quiz-mcp-pending-test", version: "0.1.0" }, { capabilities: {} });
    await client.connect(transport);
    try {
      // 默认行为：缺答案题仍被丢弃
      const strict = parseJson(
        await client.callTool({
          name: "quiz_import_bank",
          arguments: {
            bankId: "strict-bank",
            name: "严格导入",
            questions: [
              { type: "单选题", stem: "正常题", options: ["A. 1", "B. 2"], answer: "B" },
              { type: "单选题", stem: "缺答案题", options: ["A. 1", "B. 2"] }
            ]
          }
        })
      );
      assert.equal(strict.imported, 1);
      assert.equal(strict.dropped, 1);

      // allowMissingAnswer=true：缺答案题以 answer:[] 入库并提示「待补答案」
      const imported = parseJson(
        await client.callTool({
          name: "quiz_import_bank",
          arguments: {
            bankId: "no-key-bank",
            name: "无答案卷",
            allowMissingAnswer: true,
            questions: [
              { type: "单选题", stem: "有答案题", options: ["A. 甲", "B. 乙"], answer: "A" },
              { type: "单选题", stem: "待补题", options: ["A. 甲", "B. 乙"] },
              { type: "判断题", stem: "待补判断题" }
            ]
          }
        })
      );
      assert.equal(imported.imported, 3);
      assert.equal(imported.dropped, 0);
      assert.ok(imported.issues.some((i: { message: string }) => i.message.includes("待补答案")));

      const detail = parseJson(await client.callTool({ name: "quiz_get_bank", arguments: { bankId: "no-key-bank" } }));
      assert.deepEqual(detail.questions[1].answer, []);
      assert.deepEqual(detail.questions[2].answer, []);

      // 待补答案题提交：不抛错、correct=false、lastCorrect=null、不进错题本
      const pendingOut = parseJson(
        await client.callTool({
          name: "quiz_submit_answer",
          arguments: { bankId: "no-key-bank", questionId: detail.questions[1].id, response: "A" }
        })
      );
      assert.equal(pendingOut.correct, false);
      assert.deepEqual(pendingOut.expected, []);
      assert.equal(pendingOut.progress.lastCorrect, null);
      const pendingProgress = parseJson(
        await client.callTool({ name: "quiz_get_progress", arguments: { bankId: "no-key-bank" } })
      );
      assert.equal(pendingProgress.wrong, 0);
      assert.deepEqual(pendingProgress.wrongQuestionIds, []);

      // 回填答案后恢复正常判分
      const backfilled = parseJson(
        await client.callTool({
          name: "quiz_update_question",
          arguments: { bankId: "no-key-bank", questionId: detail.questions[1].id, patch: { answer: "B" } }
        })
      );
      assert.deepEqual(backfilled.answer, ["B"]);
      const right = parseJson(
        await client.callTool({
          name: "quiz_submit_answer",
          arguments: { bankId: "no-key-bank", questionId: detail.questions[1].id, response: "B" }
        })
      );
      assert.equal(right.correct, true);
      assert.equal(right.progress.lastCorrect, true);

      // quiz_append_questions 同样透传 allowMissingAnswer
      const appended = parseJson(
        await client.callTool({
          name: "quiz_append_questions",
          arguments: {
            bankId: "no-key-bank",
            allowMissingAnswer: true,
            questions: [{ type: "单选题", stem: "追加待补题", options: ["A. 甲", "B. 乙"] }]
          }
        })
      );
      assert.equal(appended.imported, 1);
      assert.ok(appended.issues.some((i: { message: string }) => i.message.includes("待补答案")));
    } finally {
      await client.close();
    }
  });
});
