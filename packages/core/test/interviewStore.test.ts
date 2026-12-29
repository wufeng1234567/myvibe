import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, describe, it } from "node:test";
import {
  BUILTIN_INTERVIEW_QUESTIONS,
  InterviewQuestionSchema,
  InterviewSessionSchema,
  InterviewSubmitTurnPayloadSchema,
  closeAllDatabases,
  deleteCustomInterviewQuestion,
  ensureInterviewInitialized,
  exportInterviewPitfall,
  getInterviewDir,
  getInterviewSettings,
  listInterviewQuestions,
  saveCustomInterviewQuestion,
  saveInterviewSettings,
  submitInterviewTurn,
  upsertInterviewSession,
  type InterviewEvaluation,
  type InterviewQuestion,
  type InterviewSession
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function builtinId(prefix: string): string {
  const found = BUILTIN_INTERVIEW_QUESTIONS.find((q) => q.id.startsWith(prefix));
  assert.ok(found, `missing builtin question with prefix ${prefix}`);
  return found.id;
}

function makeQuestion(overrides: Partial<InterviewQuestion> = {}): InterviewQuestion {
  return {
    id: "custom-rag-eval-gap",
    title: "自定义题：RAG 评测闭环怎么兜底",
    category: "ai_engineering",
    difficulty: "medium",
    sourceType: "ai_generated",
    tags: ["RAG", "Eval", "闭环"],
    prompt: "请说明离线评测与线上回流如何闭环，以及指标口径不一致时如何裁决。",
    targetAbility: "把评测指标、数据回流与发布门禁串成可执行的工程闭环。",
    answerSkeleton: ["先定义指标口径与黄金集，覆盖召回、忠实度与拒答率。", "再设计线上回流，采样失败会话滚动更新黄金集。"],
    followUpAngles: ["黄金集如何防过拟合？", "指标冲突时谁有最终裁决权？"],
    pitfalls: ["只跑离线基准不接线上回流，指标很快失真。"],
    createdAt: "2026-12-11T08:00:00.000Z",
    ...overrides
  };
}

function makeEvaluation(overrides: Partial<InterviewEvaluation> = {}): InterviewEvaluation {
  return {
    overallScore: 91,
    verdict: "pass",
    scores: { fundamentals: 5, boundaries: 4, tradeoffs: 5, clarity: 4 },
    strengths: ["边界清楚"],
    blindSpots: ["热点 key 兜底未量化", "缺少失败回滚演练"],
    modelAnswer: "先分桶再桶内小顶堆，最后跨桶归并并给出内存峰值预算。",
    evaluatedAt: "2026-12-11T10:05:00.000Z",
    model: "workbuddy/deepseek-v4.1-flash",
    ...overrides
  };
}

function makeSession(overrides: Partial<InterviewSession> = {}): InterviewSession {
  return {
    id: "ivs_test_session_1",
    questionId: builtinId("eng-boundary-topk-512m"),
    status: "in_progress",
    strictness: "pressure",
    turns: [{ id: "turn_1", role: "interviewer", content: "请开始回答第一题。", createdAt: "2026-12-11T10:00:00.000Z" }],
    startedAt: "2026-12-11T10:00:00.000Z",
    updatedAt: "2026-12-11T10:01:00.000Z",
    elapsedSeconds: 60,
    ...overrides
  };
}

/** A completed session on `questionId` carrying the given score/verdict. */
function completedSession(id: string, questionId: string, score: number, verdict: InterviewEvaluation["verdict"]): InterviewSession {
  return makeSession({ id, questionId, status: "completed", updatedAt: "2026-12-11T10:30:00.000Z", evaluation: makeEvaluation({ overallScore: score, verdict }) });
}


afterEach(() => closeAllDatabases());
after(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("interview builtin bank and interviewStore", () => {
  it("ships 50 schema-valid builtin questions with unique ids, 17 fullstack_core + 11 others, and 16/21/13 difficulty split", () => {
    const expectedByCategory: Record<string, number> = {
      engineering_boundary: 11,
      ai_engineering: 11,
      fullstack_core: 17,
      observability_security: 11
    };
    assert.equal(BUILTIN_INTERVIEW_QUESTIONS.length, 50);
    assert.equal(new Set(BUILTIN_INTERVIEW_QUESTIONS.map((q) => q.id)).size, 50);
    for (const question of BUILTIN_INTERVIEW_QUESTIONS) {
      const parsed = InterviewQuestionSchema.parse(question);
      assert.equal(parsed.sourceType, "builtin");
      assert.ok(parsed.answerSkeleton.length >= 2 && parsed.followUpAngles.length >= 2 && parsed.pitfalls.length >= 1);
    }
    for (const [category, expected] of Object.entries(expectedByCategory)) {
      assert.equal(BUILTIN_INTERVIEW_QUESTIONS.filter((q) => q.category === category).length, expected, category);
    }
    assert.equal(BUILTIN_INTERVIEW_QUESTIONS.filter((q) => q.difficulty === "easy").length, 16);
    assert.equal(BUILTIN_INTERVIEW_QUESTIONS.filter((q) => q.difficulty === "medium").length, 21);
    assert.equal(BUILTIN_INTERVIEW_QUESTIONS.filter((q) => q.difficulty === "hard").length, 13);
  });

  it("filters listInterviewQuestions by category, difficulty, status, and query", () => {
    const root = makeTempDir("myvibe-interview-filters-");
    assert.equal(listInterviewQuestions(root).length, 50);

    const byCategory = listInterviewQuestions(root, { category: "ai_engineering" });
    assert.equal(byCategory.length, 11);
    assert.ok(byCategory.every((q) => q.category === "ai_engineering"));

    const byEasy = listInterviewQuestions(root, { difficulty: "easy" });
    assert.equal(byEasy.length, 16);
    assert.ok(byEasy.every((q) => q.difficulty === "easy"));

    const byMedium = listInterviewQuestions(root, { difficulty: "medium" });
    assert.equal(byMedium.length, 21);
    assert.ok(byMedium.every((q) => q.difficulty === "medium"));

    const byDifficulty = listInterviewQuestions(root, { difficulty: "hard" });
    assert.equal(byDifficulty.length, 13);
    assert.ok(byDifficulty.every((q) => q.difficulty === "hard"));

    // Query matches title/targetAbility/tags, trimmed and case-insensitive
    const topK = listInterviewQuestions(root, { query: "  Top-K " });
    assert.equal(topK.length, 1);
    assert.equal(topK[0]?.id, builtinId("eng-boundary-topk-512m"));
    assert.ok(listInterviewQuestions(root, { query: "websocket" }).some((q) => q.id === builtinId("ai-eng-sse-vs-ws-streaming")));
    assert.equal(listInterviewQuestions(root, { query: "   " }).length, 50);
    assert.deepEqual(listInterviewQuestions(root, { query: "no-such-interview-topic-xyz" }), []);

    const target = builtinId("obs-sec-prompt-injection-sandbox");
    upsertInterviewSession(root, makeSession({ id: "ivs_filter_1", questionId: target }));
    const drilling = listInterviewQuestions(root, { status: "drilling" });
    assert.deepEqual([drilling.length, drilling[0]?.id], [1, target]);
    assert.equal(listInterviewQuestions(root, { status: "unseen" }).length, 49);

    // Combined filters intersect: 3 of the 6 engineering_boundary questions are hard and untouched
    const combined = listInterviewQuestions(root, { category: "engineering_boundary", difficulty: "hard", status: "unseen" });
    assert.equal(combined.length, 3);
    assert.ok(combined.every((q) => q.category === "engineering_boundary" && q.difficulty === "hard" && q.status === "unseen"));
  });

  it("persists interview settings atomically and recovers from corrupt settings.json", () => {
    const root = makeTempDir("myvibe-interview-settings-");
    const defaults = { defaultModel: "", reasoningEffort: "", strictness: "pressure", timerMinutes: 3 };
    assert.deepEqual(getInterviewSettings(root), defaults);

    const saved = saveInterviewSettings(root, {
      defaultModel: "  workbuddy/deepseek-v4.1-flash  ",
      reasoningEffort: "high",
      strictness: "standard",
      timerMinutes: 7
    });
    assert.deepEqual(saved, {
      defaultModel: "workbuddy/deepseek-v4.1-flash",
      reasoningEffort: "high",
      strictness: "standard",
      timerMinutes: 7
    });
    assert.deepEqual(getInterviewSettings(root), saved);
    // Partial patch preserves previously stored fields
    const patched = saveInterviewSettings(root, { timerMinutes: 12 });
    assert.deepEqual(getInterviewSettings(root), {
      defaultModel: "workbuddy/deepseek-v4.1-flash",
      reasoningEffort: "high",
      strictness: "standard",
      timerMinutes: 12
    });

    // Out-of-range values are rejected and never touch the stored file
    const settingsFile = path.join(getInterviewDir(root), "settings.json");
    const rawBefore = fs.readFileSync(settingsFile, "utf8");
    assert.throws(() => saveInterviewSettings(root, { timerMinutes: 0 }));
    assert.throws(() => saveInterviewSettings(root, { timerMinutes: 21 }));
    assert.throws(() => saveInterviewSettings(root, { strictness: "brutal" as unknown as "pressure" }));
    assert.equal(fs.readFileSync(settingsFile, "utf8"), rawBefore);
    assert.deepEqual(getInterviewSettings(root), patched);
    // Corrupt file falls back to schema defaults; a bare settings object still parses
    fs.writeFileSync(settingsFile, "{broken", "utf8");
    assert.deepEqual(getInterviewSettings(root), defaults);
    fs.writeFileSync(settingsFile, JSON.stringify({ defaultModel: "plain-model", strictness: "standard", timerMinutes: 5 }), "utf8");
    assert.deepEqual(getInterviewSettings(root), { defaultModel: "plain-model", reasoningEffort: "", strictness: "standard", timerMinutes: 5 });
  });

  it("persists custom questions, rejects builtin id collisions, and deletes cleanly", () => {
    const root = makeTempDir("myvibe-interview-custom-");
    const builtinTotal = BUILTIN_INTERVIEW_QUESTIONS.length;

    const saved = saveCustomInterviewQuestion(root, makeQuestion());
    assert.equal(saved.sourceType, "ai_generated");
    assert.equal(listInterviewQuestions(root).length, builtinTotal + 1);
    assert.equal(listInterviewQuestions(root, { category: "ai_engineering" }).length, 12);
    assert.equal(listInterviewQuestions(root, { query: "自定义题" })[0]?.id, "custom-rag-eval-gap");

    // Re-saving the same id upserts instead of duplicating
    const updated = saveCustomInterviewQuestion(root, makeQuestion({ title: "自定义题：RAG 评测闭环（修订版）", createdAt: "2026-12-12T08:00:00.000Z" }));
    assert.equal(updated.title, "自定义题：RAG 评测闭环（修订版）");
    assert.equal(listInterviewQuestions(root).length, builtinTotal + 1);
    assert.equal(listInterviewQuestions(root).filter((q) => q.id === "custom-rag-eval-gap").length, 1);

    // Persisted file stores newest custom question first
    saveCustomInterviewQuestion(root, makeQuestion({ id: "custom-second-newest", createdAt: "2026-12-13T08:00:00.000Z" }));
    const stored = JSON.parse(fs.readFileSync(path.join(getInterviewDir(root), "custom-questions.json"), "utf8")) as { version: number; items: InterviewQuestion[] };
    assert.equal(stored.version, 1);
    assert.deepEqual(stored.items.map((q) => q.id), ["custom-second-newest", "custom-rag-eval-gap"]);
    assert.equal(listInterviewQuestions(root).length, builtinTotal + 2);

    // Builtin id collisions are rejected and never overwrite builtin questions
    for (const builtin of BUILTIN_INTERVIEW_QUESTIONS.slice(0, 3)) {
      assert.throws(() => saveCustomInterviewQuestion(root, makeQuestion({ id: builtin.id })), /与内置题库冲突/);
    }
    assert.equal(listInterviewQuestions(root).filter((q) => q.id === builtinId("eng-boundary-topk-512m")).length, 1);
    assert.deepEqual(deleteCustomInterviewQuestion(root, "custom-rag-eval-gap"), { deleted: true });
    assert.deepEqual(deleteCustomInterviewQuestion(root, "custom-rag-eval-gap"), { deleted: false });
    assert.equal(listInterviewQuestions(root).length, builtinTotal + 1);

    // Corrupt custom store degrades to builtin-only instead of throwing
    ensureInterviewInitialized(root);
    fs.writeFileSync(path.join(getInterviewDir(root), "custom-questions.json"), "{not-valid-json", "utf8");
    assert.equal(listInterviewQuestions(root).length, builtinTotal);
  });

  it("advances progress unseen -> drilling -> needs_review -> mastered and tracks attempts and bestScore", () => {
    const root = makeTempDir("myvibe-interview-progress-");
    const questionId = builtinId("fs-core-event-loop-cpu");
    const recordOf = () => listInterviewQuestions(root).find((q) => q.id === questionId);
    const statusOf = (): string => recordOf()?.status ?? "missing";
    assert.equal(statusOf(), "unseen");

    // 1. no evaluation: unseen -> drilling, attempts=1, no bestScore yet
    const drilling = upsertInterviewSession(root, makeSession({ id: "ivs_p1", questionId }));
    assert.equal(InterviewSessionSchema.parse(drilling).id, "ivs_p1");
    assert.deepEqual([statusOf(), recordOf()?.attempts, recordOf()?.bestScore], ["drilling", 1, undefined]);

    // Re-upserting the same session id does not inflate attempts
    upsertInterviewSession(root, makeSession({ id: "ivs_p1", questionId, updatedAt: "2026-12-11T10:02:00.000Z" }));
    assert.deepEqual([statusOf(), recordOf()?.attempts], ["drilling", 1]);

    // 2. low score: drilling -> needs_review, attempts=2, bestScore=score
    upsertInterviewSession(root, completedSession("ivs_p2", questionId, 60, "fail"));
    assert.deepEqual([statusOf(), recordOf()?.attempts, recordOf()?.bestScore], ["needs_review", 2, 60]);

    // 3. high score but non-pass verdict stays needs_review; bestScore keeps the max
    upsertInterviewSession(root, completedSession("ivs_p3", questionId, 85, "borderline"));
    assert.deepEqual([statusOf(), recordOf()?.attempts, recordOf()?.bestScore], ["needs_review", 3, 85]);

    // 4. score >= 80 with verdict === "pass" promotes to mastered
    upsertInterviewSession(root, completedSession("ivs_p4", questionId, 88, "pass"));
    assert.deepEqual([statusOf(), recordOf()?.attempts, recordOf()?.bestScore], ["mastered", 4, 88]);

    // 5. passing verdict with score < 80 is still not enough for mastered
    const otherId = builtinId("obs-sec-ai-eval-pipeline");
    upsertInterviewSession(root, completedSession("ivs_low_pass", otherId, 79, "pass"));
    const lowPass = listInterviewQuestions(root).find((q) => q.id === otherId);
    assert.deepEqual([lowPass?.status, lowPass?.bestScore], ["needs_review", 79]);

    // 6. mastered is sticky: a weaker later attempt never downgrades it, attempts/bestScore still update
    upsertInterviewSession(root, completedSession("ivs_p5", questionId, 62, "fail"));
    assert.deepEqual([statusOf(), recordOf()?.attempts, recordOf()?.bestScore], ["mastered", 5, 88]);
    assert.equal(recordOf()?.lastPracticedAt, "2026-12-11T10:30:00.000Z");

    // Progress is read back from disk on a fresh query
    assert.deepEqual(
      [listInterviewQuestions(root, { status: "mastered" }).length, listInterviewQuestions(root, { status: "needs_review" }).length, listInterviewQuestions(root, { status: "drilling" }).length],
      [1, 1, 0]
    );
  });

  it("exports a pitfall note under notes/pitfalls with title, blind spots, and answer skeleton", () => {
    const root = makeTempDir("myvibe-interview-export-");
    const questionId = builtinId("eng-boundary-topk-512m");
    const builtin = BUILTIN_INTERVIEW_QUESTIONS.find((q) => q.id === questionId);
    assert.ok(builtin);

    const blindSpots = ["热点 key 导致桶内 map 溢出未兜底", "未给出内存峰值量化预算"];
    const session = upsertInterviewSession(root, makeSession({
      id: "ivs_export_1", questionId, status: "completed",
      evaluation: makeEvaluation({ overallScore: 71, verdict: "borderline", blindSpots })
    }));

    const result = exportInterviewPitfall(root, { sessionId: session.id, reflection: "  下次先把内存峰值算给面试官看。  " });
    assert.equal(result.saved, true);

    const notePath = path.join(root, "notes", "pitfalls", `interview-${questionId}`, "NOTE.md");
    assert.equal(fs.existsSync(notePath), true, `expected exported note at ${notePath}`);
    const body = fs.readFileSync(notePath, "utf8");

    // Title, blind spots, and answer skeleton are all present
    assert.ok(body.includes(builtin.title));
    assert.ok(body.includes("## 暴露的盲区与失分点"));
    for (const spot of blindSpots) assert.ok(body.includes(`- ${spot}`), `missing blind spot: ${spot}`);
    assert.ok(body.includes("## 参考满分答题骨架"));
    for (const step of builtin.answerSkeleton) assert.ok(body.includes(step), `missing skeleton: ${step.slice(0, 24)}`);

    // Score summary and trimmed reflection are included
    assert.ok(body.includes("71 / 100"));
    assert.ok(body.includes("下次先把内存峰值算给面试官看。"));
    assert.equal(body.includes("  下次先把内存峰值算给面试官看。  "), false);

    // Unknown sessions fail loudly instead of writing a half-empty note
    assert.throws(() => exportInterviewPitfall(root, { sessionId: "ivs_missing_session" }), /未找到面试记录/);
  });

  it("rejects submitInterviewTurn with AbortError when the signal is already aborted and leaves no session on disk", async () => {
    const root = makeTempDir("myvibe-interview-abort-");
    const questionId = builtinId("eng-boundary-topk-512m");
    const controller = new AbortController();
    controller.abort();

    const phases: string[] = [];
    await assert.rejects(
      submitInterviewTurn(
        root,
        { questionId, answer: "先按 key 分桶，再在每个桶内用 512MB 预算的小顶堆维护 Top-K。", elapsedSeconds: 15 },
        (progress) => phases.push(progress.phase),
        controller.signal
      ),
      (err: unknown) => err instanceof Error && err.name === "AbortError" && err.message === "已取消当前生成"
    );

    // 取消的请求不应落盘任何会话/进度，也不应继续广播流式进度
    const interviewDir = getInterviewDir(root);
    assert.equal(fs.existsSync(path.join(interviewDir, "sessions.json")), false);
    assert.equal(fs.existsSync(path.join(interviewDir, "progress.json")), false);
    assert.equal(listInterviewQuestions(root, { status: "drilling" }).length, 0);
    assert.deepEqual(phases, []);
  });

  it("validates replaceLastTurn flag on submit-turn payload schema", () => {
    const base = { questionId: builtinId("eng-boundary-topk-512m"), answer: "先分桶再桶内小顶堆维护 Top-K。" };
    assert.equal(InterviewSubmitTurnPayloadSchema.parse(base).replaceLastTurn, undefined);
    assert.equal(InterviewSubmitTurnPayloadSchema.parse({ ...base, replaceLastTurn: true }).replaceLastTurn, true);
    assert.equal(InterviewSubmitTurnPayloadSchema.parse({ ...base, replaceLastTurn: false }).replaceLastTurn, false);
    assert.throws(() => InterviewSubmitTurnPayloadSchema.parse({ ...base, replaceLastTurn: "yes" }));
  });
});
