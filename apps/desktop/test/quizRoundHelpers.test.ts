import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ref, shallowRef } from "vue";
import type { QuizAnswerOutcome, QuizBankDetail, QuizBankProgressSummary, QuizProgressRecord, QuizQuestion, QuizSettings } from "@myvibe/core";
import {
  buildMistakesMarkdown,
  buildOptionExplainRows,
  computeSheetStatus,
  computeWeakTagInsights,
  computeWrongBookStats,
  expectedDisplayLabels,
  findNextUnansweredIndex,
  formatElapsed,
  isQuestionAnswered,
  matchesKeyword,
  mergePreservedRoundState,
  optionStateClass,
  questionWrongCount,
  questionWrongStatus,
  reconcileSnapshotAnswers,
  reconcileSnapshotOptionKeys,
  reconcileSnapshotOutcomes,
  stepMatchingIndex,
  userAnswerDisplay
} from "../src/renderer/src/components/quiz/quizRoundHelpers.js";
import { collectMistakeItems } from "../src/renderer/src/components/quiz/quizIOActions.js";
import { formatExamCountdown } from "../src/renderer/src/components/quiz/quizExamAndExport.js";
import { nextQuizShuffleSeed, reshuffleOptionKeys } from "../src/renderer/src/components/quizViewHelpers.js";
import { applySessionSnapshot, buildSessionSnapshot, type SnapshotRefs } from "../src/renderer/src/components/quiz/quizSnapshotStore.js";
import { openBankById } from "../src/renderer/src/components/quiz/quizBankActions.js";

function makeQuestion(overrides: Partial<QuizQuestion> = {}): QuizQuestion {
  return {
    id: "q1",
    type: "single",
    stem: "测试题干",
    options: [
      { key: "A", text: "甲" },
      { key: "B", text: "乙" },
      { key: "C", text: "丙" }
    ],
    answer: ["B"],
    explanation: "解析说明",
    images: [],
    source: "示例来源",
    tags: ["章节1"],
    order: 0,
    ...overrides
  };
}

function makeOutcome(overrides: Partial<QuizAnswerOutcome> = {}): QuizAnswerOutcome {
  return {
    bankId: "b1",
    questionId: "q1",
    correct: false,
    expected: ["B"],
    normalizedResponse: ["A"],
    explanation: "解析说明",
    progress: {
      questionId: "q1",
      attempts: 1,
      correctCount: 0,
      lastCorrect: false
    },
    ...overrides
  };
}

describe("quizRoundHelpers", () => {
  it("formats elapsed seconds properly for both under and over one hour", () => {
    assert.equal(formatElapsed(0), "00:00");
    assert.equal(formatElapsed(65), "01:05");
    assert.equal(formatElapsed(3661), "1:01:01");
  });

  it("highlights correct answers directly in review mode and ignores missing-answer questions", () => {
    const single = makeQuestion({ type: "single", answer: ["B"] });
    assert.equal(optionStateClass(single, "B", [], undefined, false, true), "right");
    assert.equal(optionStateClass(single, "A", ["A"], undefined, false, true), "");

    const multi = makeQuestion({ type: "multiple", answer: ["A", "C"] });
    assert.equal(optionStateClass(multi, "A", [], undefined, false, true), "selected-right");
    assert.equal(optionStateClass(multi, "B", [], undefined, false, true), "");
    assert.equal(
      optionStateClass(multi, "C", ["A"], makeOutcome({ expected: ["A", "C"], normalizedResponse: ["A"] }), true),
      "missed"
    );

    const pending = makeQuestion({ answer: [] });
    assert.equal(optionStateClass(pending, "A", [], undefined, false, true), "");
    assert.equal(optionStateClass(pending, "A", ["A"], makeOutcome({ pendingAnswer: true }), true), "selected");
  });

  it("checks answered state for single, multi-blank fill, and short questions", () => {
    const fill = makeQuestion({ type: "fill", fillBlanks: 2, answer: ["x", "y"] });
    assert.equal(isQuestionAnswered(fill, {}, { "q1#0": "x" }), false);
    assert.equal(isQuestionAnswered(fill, {}, { "q1#0": "x", "q1#1": "y" }), true);

    const short = makeQuestion({ type: "short", answer: ["参考"] });
    assert.equal(isQuestionAnswered(short, {}, { q1: "   " }), false);
    assert.equal(isQuestionAnswered(short, {}, { q1: "回答" }), true);
  });

  it("matches multi-term keyword queries across stem, options, tags, and explanation", () => {
    const q = makeQuestion({ stem: "边界值分析法", tags: ["黑盒"], explanation: "关注 0 和 101" });
    assert.equal(matchesKeyword(q, "边界 101"), true);
    assert.equal(matchesKeyword(q, "边界 999"), false);
  });

  it("excludes pending-answer questions from exported mistake notes and builds markdown", () => {
    const qWrong = makeQuestion({ id: "q1", answer: ["B"] });
    const qPending = makeQuestion({ id: "q2", answer: [] });
    const items = collectMistakeItems({
      questions: [qWrong, qPending],
      fallbackWrongIds: ["q1", "q2"],
      outcomes: {
        q1: makeOutcome({ questionId: "q1", correct: false }),
        q2: makeOutcome({ questionId: "q2", correct: false, pendingAnswer: true })
      },
      answers: { q1: ["A"], q2: ["A"] },
      fillAnswers: {},
      optionKeys: { q1: ["A", "B", "C"], q2: ["A", "B", "C"] }
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].q.id, "q1");

    const md = buildMistakesMarkdown("软测", "test.docx", items);
    assert.match(md, /# 刷题错题复盘：软测/);
    assert.match(md, /正确答案 \/ 参考答案.*B/);
  });

  it("steps through matched indices during keyword search and finds next unanswered question", () => {
    assert.equal(stepMatchingIndex([2, 5, 8], 0, 1, 10), 2);
    assert.equal(stepMatchingIndex([2, 5, 8], 2, 1, 10), 5);
    assert.equal(stepMatchingIndex([2, 5, 8], 5, -1, 10), 2);
    assert.equal(stepMatchingIndex([2, 5, 8], 8, 1, 10), 10);

    const status: Record<string, string> = {
      a: "correct",
      b: "pending",
      c: "todo",
      d: "wrong"
    };
    const queue = ["a", "b", "c", "d"];
    assert.equal(findNextUnansweredIndex(queue, 0, (id) => status[id] ?? "todo"), 2);
    assert.equal(findNextUnansweredIndex(queue, 2, (id) => status[id] ?? "todo"), -1);
    assert.equal(findNextUnansweredIndex(["todo-0", "done-1"], 2, (id) => (id.startsWith("todo") ? "todo" : "correct")), 0);
  });

  it("preserves local state and hydrates progress records when changing round limit", () => {
    const q1 = makeQuestion({ id: "q1", type: "single", answer: ["B"] });
    const q2 = makeQuestion({ id: "q2", type: "fill", fillBlanks: 2, answer: ["x", "y"] });
    const q3 = makeQuestion({ id: "q3", type: "short", answer: ["参考"] });
    const byId = new Map<string, QuizQuestion>([["q1", q1], ["q2", q2], ["q3", q3]]);

    const merged = mergePreservedRoundState({
      bankId: "b1",
      nextQueue: ["q1", "q2", "q3"],
      prevQueue: ["q1"],
      prevCursor: 0,
      nextOptionKeys: { q1: ["C", "B", "A"] },
      prevOptionKeys: { q1: ["B", "A", "C"] },
      prevAnswers: { q1: ["A"] },
      prevFillAnswers: {},
      prevOutcomes: { q1: makeOutcome({ questionId: "q1", correct: false }) },
      prevShortSubmittedIds: [],
      questionById: byId,
      progressRecords: {
        q2: {
          attempts: 1,
          correctCount: 1,
          lastCorrect: true,
          lastResponse: ["x", "y"],
          lastOutcome: { correct: true, expected: ["x", "y"], normalizedResponse: ["x", "y"], explanation: "填空解析" }
        },
        q3: {
          attempts: 1,
          correctCount: 0,
          lastCorrect: null,
          lastResponse: ["第一行", "第二行"]
        }
      }
    });

    assert.equal(merged.cursor, 0);
    assert.deepEqual(merged.optionKeys.q1, ["B", "A", "C"]);
    assert.deepEqual(merged.answers.q1, ["A"]);
    assert.equal(merged.outcomes.q1.correct, false);
    assert.equal(merged.fillAnswers["q2#0"], "x");
    assert.equal(merged.fillAnswers["q2#1"], "y");
    assert.equal(merged.outcomes.q2.correct, true);
    assert.equal(merged.fillAnswers.q3, "第一行\n第二行");
    assert.deepEqual(merged.shortSubmittedIds, ["q3"]);
  });

  it("computes answer sheet status strictly from current round state and syncs overrides on wrong-drill exit", () => {
    const q1 = makeQuestion({ id: "q1", type: "single", answer: ["B"] });
    const q2 = makeQuestion({ id: "q2", type: "single", answer: [] });
    // 未作答的新轮次/错题专练必须是 todo，绝不回退题库旧错题标红
    assert.equal(
      computeSheetStatus({
        q: q1,
        qid: "q1",
        outcomes: {},
        shortSubmittedIds: [],
        isExam: false,
        examSubmitted: false,
        answers: {},
        fillAnswers: {}
      }),
      "todo"
    );
    assert.equal(
      computeSheetStatus({
        q: q2,
        qid: "q2",
        outcomes: {},
        shortSubmittedIds: [],
        isExam: false,
        examSubmitted: false,
        answers: {},
        fillAnswers: {}
      }),
      "pending"
    );
    assert.equal(
      computeSheetStatus({
        q: q1,
        qid: "q1",
        outcomes: { q1: makeOutcome({ questionId: "q1", correct: true }) },
        shortSubmittedIds: [],
        isExam: false,
        examSubmitted: false,
        answers: { q1: ["B"] },
        fillAnswers: {}
      }),
      "correct"
    );
    assert.equal(
      computeSheetStatus({
        q: q1,
        qid: "q1",
        outcomes: {},
        shortSubmittedIds: [],
        isExam: true,
        examSubmitted: false,
        answers: { q1: ["A"] },
        fillAnswers: {}
      }),
      "submitted"
    );

    const byId = new Map<string, QuizQuestion>([["q1", q1]]);
    const exited = mergePreservedRoundState({
      bankId: "b1",
      nextQueue: ["q1"],
      prevQueue: ["q1"],
      prevCursor: 0,
      nextOptionKeys: { q1: ["A", "B", "C"] },
      prevOptionKeys: { q1: ["A", "B", "C"] },
      prevAnswers: { q1: ["A"] },
      prevFillAnswers: {},
      prevOutcomes: { q1: makeOutcome({ questionId: "q1", correct: false }) },
      prevShortSubmittedIds: [],
      questionById: byId,
      overrideIds: new Set(["q1"]),
      progressRecords: {
        q1: {
          attempts: 2,
          correctCount: 1,
          lastCorrect: true,
          lastResponse: ["B"],
          lastOutcome: { correct: true, expected: ["B"], normalizedResponse: ["B"], explanation: "已订正" }
        }
      }
    });
    assert.deepEqual(exited.answers.q1, ["B"]);
    assert.equal(exited.outcomes.q1.correct, true);
  });

  it("displays canonical T/F judge labels directly and highlights T without dual mapping", () => {
    const judge = makeQuestion({
      id: "qj",
      type: "judge",
      options: [
        { key: "T", text: "对" },
        { key: "F", text: "错" }
      ],
      answer: ["T"]
    });
    assert.deepEqual(expectedDisplayLabels(judge, ["F", "T"], ["T"]), ["对"]);
    assert.deepEqual(expectedDisplayLabels(judge, ["F", "T"], ["F"]), ["错"]);
    assert.equal(
      optionStateClass(
        judge,
        "T",
        ["T"],
        makeOutcome({ questionId: "qj", correct: true, expected: ["T"], normalizedResponse: ["T"] }),
        true
      ),
      "selected right"
    );
  });

  it("reconciles stale snapshot optionKeys, answers, and outcomes while preserving valid shuffled order", () => {
    const qStale = makeQuestion({
      id: "q1",
      options: [
        { key: "A", text: "甲" },
        { key: "B", text: "乙" },
        { key: "C", text: "丙" },
        { key: "D", text: "丁" }
      ],
      answer: ["A"]
    });
    const qShuffled = makeQuestion({
      id: "q2",
      options: [
        { key: "A", text: "甲" },
        { key: "B", text: "乙" },
        { key: "C", text: "丙" },
        { key: "D", text: "丁" }
      ],
      answer: ["B"]
    });
    const qJudge = makeQuestion({
      id: "qj",
      type: "judge",
      options: [
        { key: "T", text: "对" },
        { key: "F", text: "错" }
      ],
      answer: ["T"]
    });
    const byId = new Map<string, QuizQuestion>([["q1", qStale], ["q2", qShuffled], ["qj", qJudge]]);

    const reconciledKeys = reconcileSnapshotOptionKeys(
      {
        q1: ["K", "E", "F", "G"],
        q2: ["B", "A", "D", "C"],
        qj: ["A", "B"]
      },
      byId,
      ["q1", "q2", "qj"]
    );
    assert.deepEqual(reconciledKeys.q1, ["A", "B", "C", "D"]);
    assert.deepEqual(reconciledKeys.q2, ["B", "A", "D", "C"]);
    assert.deepEqual(reconciledKeys.qj, ["T", "F"]);

    assert.deepEqual(
      reconcileSnapshotAnswers({ q1: ["K", "A"], qj: ["A"] }, byId),
      { q1: ["A"] }
    );
    const outcomes = reconcileSnapshotOutcomes(
      {
        q1: makeOutcome({ questionId: "q1", expected: ["A"], normalizedResponse: ["A"], correct: true }),
        qj: makeOutcome({ questionId: "qj", expected: ["A"], normalizedResponse: ["A"], correct: true })
      },
      byId
    );
    assert.deepEqual(Object.keys(outcomes), ["q1"]);
  });

  it("sorts shuffled choice labels in screen order for expected answers and user selections", () => {
    const multi = makeQuestion({
      type: "multiple",
      options: [
        { key: "A", text: "甲" },
        { key: "B", text: "乙" },
        { key: "C", text: "丙" },
        { key: "D", text: "丁" }
      ],
      answer: ["A", "B", "D"]
    });
    const shuffled = ["B", "D", "A", "C"];
    assert.deepEqual(expectedDisplayLabels(multi, shuffled, ["A", "B", "D"]), ["A", "B", "C"]);
    assert.deepEqual(expectedDisplayLabels(multi, shuffled, ["Z", "B"]), ["A", "Z"]);
    assert.equal(userAnswerDisplay(multi, ["A", "D", "B"], [], shuffled), "A、B、C");
  });

  it("builds option explain rows ordered by current screen letters and skips blanks", () => {
    const opt = (key: string, text: string, explain?: string) =>
      ({ key, text, ...(explain !== undefined ? { explain } : {}) }) as QuizQuestion["options"][number];
    const q = makeQuestion({
      type: "multiple",
      options: [
        opt("A", "甲", "  解析甲  "),
        opt("B", "乙", "解析乙"),
        opt("C", "丙", "   "),
        opt("D", "丁")
      ]
    });
    assert.deepEqual(buildOptionExplainRows(q, ["B", "D", "A", "C"]), [
      { key: "B", letter: "A", explain: "解析乙" },
      { key: "A", letter: "C", explain: "解析甲" }
    ]);
  });

  it("refreshes stale snapshot outcome explanation from the current question", () => {
    const q = makeQuestion({ id: "q1", explanation: "最新解析" });
    const byId = new Map<string, QuizQuestion>([["q1", q]]);
    const outcomes = reconcileSnapshotOutcomes(
      {
        q1: makeOutcome({ questionId: "q1", expected: ["B"], explanation: "旧快照解析" }),
        qMissing: makeOutcome({ questionId: "qMissing", expected: ["A"], explanation: "保留旧解析" })
      },
      byId
    );
    assert.equal(outcomes.q1.explanation, "最新解析");
    assert.equal(outcomes.qMissing.explanation, "保留旧解析");
  });

  it("aligns shuffled letters, option explains, and fresh explanations in mistake exports", () => {
    const opt = (key: string, text: string, explain?: string) =>
      ({ key, text, ...(explain !== undefined ? { explain } : {}) }) as QuizQuestion["options"][number];
    const q = makeQuestion({
      id: "q1",
      type: "multiple",
      options: [
        opt("A", "选项甲", "  甲解析  "),
        opt("B", "选项乙"),
        opt("C", "选项丙", "丙解析")
      ],
      answer: ["A", "C"],
      explanation: "题库新解析"
    });
    const shuffled = ["C", "B", "A"];
    const items = collectMistakeItems({
      questions: [q],
      fallbackWrongIds: ["q1"],
      outcomes: {
        q1: makeOutcome({
          questionId: "q1",
          correct: false,
          expected: ["A", "C"],
          normalizedResponse: ["B"],
          explanation: "快照旧解析"
        })
      },
      answers: { q1: ["B"] },
      fillAnswers: {},
      optionKeys: { q1: shuffled }
    });
    assert.equal(items.length, 1);
    assert.deepEqual(items[0].displayKeys, shuffled);
    assert.equal(items[0].userResponseText, "B");
    assert.equal(items[0].expectedText, "A / C");
    assert.equal(items[0].explanation, "题库新解析");

    const md = buildMistakesMarkdown("错题集", "bank.md", items);
    assert.match(md, /- A\. 选项丙\n  - 解析：丙解析\n- B\. 选项乙\n- C\. 选项甲\n  - 解析：甲解析\n/);
    assert.match(md, /- \*\*我的作答\*\*：B/);
    assert.match(md, /- \*\*正确答案 \/ 参考答案\*\*：A \/ C/);
    assert.match(md, /题库新解析/);
    assert.doesNotMatch(md, /快照旧解析/);
  });

  it("rotates shuffle seed and produces fresh option orders on repeated reshuffles", () => {
    // 即使随机数碰撞到旧 seed，也保证返回不同的非零 32 位种子
    const fixedSame = nextQuizShuffleSeed(12345, () => 12345 / 0x7fffffff);
    assert.notEqual(fixedSame, 12345);
    assert.ok(fixedSame > 0);

    const canonical = ["A", "B", "C", "D"];
    let seed = 1001;
    let prev: string[] = canonical;
    const seen = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      seed = nextQuizShuffleSeed(seed, () => ((i + 1) * 0.137) % 1);
      const next = reshuffleOptionKeys(canonical, seed, [canonical, prev]);
      assert.notDeepEqual(next, canonical);
      assert.notDeepEqual(next, prev);
      assert.deepEqual([...next].sort(), canonical);
      seen.add(next.join(","));
      prev = next;
    }
    assert.ok(seen.size >= 3, `expected varied permutations across toggles, got: ${[...seen].join(" | ")}`);

    // 2 选项判断题保持纯随机洗牌，不强行偏置为固定反转
    const twoA = reshuffleOptionKeys(["T", "F"], 7, [["T", "F"]]);
    assert.deepEqual([...twoA].sort(), ["F", "T"]);
  });

  it("formats exam countdown across unlimited, normal, warning, and overtime states", () => {
    assert.deepEqual(formatExamCountdown(65, 0), {
      text: "01:05",
      remainingSeconds: 0,
      isWarning: false,
      isOvertime: false
    });
    assert.deepEqual(formatExamCountdown(60, 30), {
      text: "剩 29:00",
      remainingSeconds: 1740,
      isWarning: false,
      isOvertime: false
    });
    assert.deepEqual(formatExamCountdown(1499, 30), {
      text: "剩 05:01",
      remainingSeconds: 301,
      isWarning: false,
      isOvertime: false
    });
    assert.deepEqual(formatExamCountdown(1500, 30), {
      text: "剩 05:00",
      remainingSeconds: 300,
      isWarning: true,
      isOvertime: false
    });
    assert.deepEqual(formatExamCountdown(1799, 30), {
      text: "剩 00:01",
      remainingSeconds: 1,
      isWarning: true,
      isOvertime: false
    });
    assert.deepEqual(formatExamCountdown(900, 15), {
      text: "超时 +00:00",
      remainingSeconds: 0,
      isWarning: false,
      isOvertime: true
    });
    assert.deepEqual(formatExamCountdown(965, 15), {
      text: "超时 +01:05",
      remainingSeconds: -65,
      isWarning: false,
      isOvertime: true
    });
  });

  it("computes weak tag insights sorted by lowest accuracy then highest wrong and answered counts", () => {
    const rec = (questionId: string, overrides: Partial<QuizProgressRecord>): QuizProgressRecord => ({
      questionId,
      attempts: 1,
      correctCount: 1,
      lastCorrect: true,
      ...overrides
    });

    const questions: QuizQuestion[] = [
      // "数据库": 1/1 wrong -> accuracy 0, wrong 1, answered 1; generic subtype tags must be ignored
      makeQuestion({ id: "q1", type: "short", tags: ["数据库", "简答题", "计算题", "设计题", "数据库"] }),
      // "算法": 2/4 wrong (lastCorrect=false & attempts>correctCount) -> accuracy 50, wrong 2, answered 4
      makeQuestion({ id: "q2", tags: ["算法"] }),
      makeQuestion({ id: "q3", tags: ["算法"] }),
      makeQuestion({ id: "q4", tags: ["算法"] }),
      makeQuestion({ id: "q5", tags: ["算法"] }),
      // "网络": 1/2 wrong (inWrongBook=true) -> accuracy 50, wrong 1, answered 2
      makeQuestion({ id: "q6", tags: ["网络"] }),
      makeQuestion({ id: "q7", tags: ["网络"] }),
      // "并发": 1/3 wrong -> accuracy 67, wrong 1, answered 3 (4th tag, capped by default maxTags=3)
      makeQuestion({ id: "q8", tags: ["并发"] }),
      makeQuestion({ id: "q9", tags: ["并发"] }),
      makeQuestion({ id: "q10", tags: ["并发"] }),
      // "基础": 0 wrong + 1 untouched favorite-only -> excluded
      makeQuestion({ id: "q11", tags: ["基础"] }),
      makeQuestion({ id: "q12", tags: ["基础"] })
    ];

    const records: Record<string, QuizProgressRecord> = {
      q1: rec("q1", { attempts: 1, correctCount: 0, lastCorrect: false }),
      q2: rec("q2", { attempts: 1, correctCount: 0, lastCorrect: false }),
      q3: rec("q3", { attempts: 2, correctCount: 1, lastCorrect: true }),
      q4: rec("q4", { attempts: 1, correctCount: 1, lastCorrect: true }),
      q5: rec("q5", { attempts: 1, correctCount: 1, lastCorrect: true }),
      q6: rec("q6", { attempts: 1, correctCount: 1, lastCorrect: true, inWrongBook: true }),
      q7: rec("q7", { attempts: 1, correctCount: 1, lastCorrect: true }),
      q8: rec("q8", { attempts: 1, correctCount: 0, lastCorrect: false }),
      q9: rec("q9", { attempts: 1, correctCount: 1, lastCorrect: true }),
      q10: rec("q10", { attempts: 1, correctCount: 1, lastCorrect: true }),
      q11: rec("q11", { attempts: 1, correctCount: 1, lastCorrect: true }),
      q12: rec("q12", { attempts: 0, correctCount: 0, lastCorrect: null, favorite: true })
    };

    assert.deepEqual(computeWeakTagInsights(questions, records), [
      { tag: "数据库", wrong: 1, answered: 1, accuracy: 0 },
      { tag: "算法", wrong: 2, answered: 4, accuracy: 50 },
      { tag: "网络", wrong: 1, answered: 2, accuracy: 50 }
    ]);

    assert.deepEqual(computeWeakTagInsights(questions, records, 2), [
      { tag: "数据库", wrong: 1, answered: 1, accuracy: 0 },
      { tag: "算法", wrong: 2, answered: 4, accuracy: 50 }
    ]);

    assert.deepEqual(computeWeakTagInsights(questions, records, 5).map((item) => item.tag), [
      "数据库",
      "算法",
      "网络",
      "并发"
    ]);
    assert.deepEqual(computeWeakTagInsights(questions, records, 0), []);
  });

  it("excludes generic question-type tags such as 单选题/多选题/判断题/填空题 from weak tag insights", () => {
    const wrongRec = (questionId: string): QuizProgressRecord => ({
      questionId,
      attempts: 2,
      correctCount: 0,
      lastCorrect: false,
      inWrongBook: true
    });

    const questions: QuizQuestion[] = [
      makeQuestion({ id: "g1", type: "single", tags: ["单选题", "选择题", "客观题", "操作系统"] }),
      makeQuestion({ id: "g2", type: "multiple", tags: ["多选题", "计算机网络"] }),
      makeQuestion({ id: "g3", type: "judge", tags: ["判断题"] }),
      makeQuestion({ id: "g4", type: "fill", tags: ["填空题", "主观题"] }),
      makeQuestion({ id: "g5", type: "short", tags: ["编程题", "论述题", "案例分析", "Servlet"] })
    ];

    const records: Record<string, QuizProgressRecord> = {
      g1: wrongRec("g1"),
      g2: wrongRec("g2"),
      g3: wrongRec("g3"),
      g4: wrongRec("g4"),
      g5: wrongRec("g5")
    };

    const insights = computeWeakTagInsights(questions, records, 10);
    assert.deepEqual(
      insights.map((item) => item.tag),
      ["操作系统", "计算机网络", "Servlet"]
    );
  });

  it("serializes and restores per-bank selectedTypes and clears stale filters when switching banks", async () => {
    const q1 = makeQuestion({ id: "q1", type: "single" });
    const q2 = makeQuestion({ id: "q2", type: "judge", options: [{ key: "T", text: "对" }, { key: "F", text: "错" }], answer: ["T"] });
    const makeDetail = (id: string): QuizBankDetail => ({
      meta: { id, name: id, description: "", sourceFile: "", tags: [], questionCount: 2, createdAt: "2027-01-01T00:00:00Z", updatedAt: "2027-01-01T00:00:00Z" },
      questions: [q1, q2]
    });
    const makeRefs = (bankId: string): SnapshotRefs => ({
      detail: shallowRef<QuizBankDetail | null>(makeDetail(bankId)),
      settings: ref<QuizSettings>({ shuffleQuestions: false, shuffleOptions: false, answerMode: "practice", viewMode: "waterfall", roundLimit: 0, selectedTypes: [], lastBankId: bankId }),
      questionById: ref(new Map<string, QuizQuestion>([["q1", q1], ["q2", q2]])),
      queue: ref(["q1", "q2"]),
      optionKeys: ref<Record<string, string[]>>({}),
      cursor: ref(0),
      answers: ref<Record<string, string[]>>({}),
      fillAnswers: ref<Record<string, string>>({}),
      outcomes: ref<Record<string, QuizAnswerOutcome>>({}),
      roundSeed: ref(1),
      shortSubmittedIds: ref<string[]>([]),
      examStartedAt: ref(""),
      examSubmitted: ref(false),
      wrongOnlyActive: ref(false),
      filters: {
        selectedTypes: ref<string[]>(["single"]),
        tagFilter: ref("章节1"),
        keyword: ref("边界"),
        untouchedOnly: ref(true),
        favoriteOnly: ref(true),
        missingAnswerOnly: ref(false)
      }
    });

    const refsA = makeRefs("bank-a");
    const snapA = buildSessionSnapshot(refsA);
    assert.ok(snapA);
    assert.deepEqual(snapA.filters?.selectedTypes, ["single"]);
    assert.equal(snapA.filters?.tagFilter, "章节1");
    assert.equal(snapA.filters?.keyword, "边界");

    // 切到没有 filters.selectedTypes 的旧快照 B：不得继承 A 的筛选
    const refsB = makeRefs("bank-b");
    applySessionSnapshot({ ...snapA, bankId: "bank-b", filters: { tagFilter: "章节B" } }, refsB);
    assert.deepEqual(refsB.filters!.selectedTypes!.value, []);
    assert.equal(refsB.filters!.tagFilter.value, "章节B");
    assert.equal(refsB.filters!.keyword.value, "");
    assert.equal(refsB.filters!.untouchedOnly.value, false);
    assert.equal(refsB.filters!.favoriteOnly.value, false);

    // openBankById 切到无快照新库时，必须在 restoreSnapshot/beginRound 前先重置上一库筛选
    const calls: string[] = [];
    const prevWindow = (globalThis as { window?: unknown }).window;
    const progressB: QuizBankProgressSummary = {
      ...makeDetail("bank-b").meta,
      answered: 0, correct: 0, wrong: 0, untouched: 2, accuracy: 0,
      wrongQuestionIds: [], favoriteQuestionIds: [], records: {}
    };
    (globalThis as { window?: unknown }).window = {
      myvibe: {
        getQuizBank: async (id: string) => makeDetail(id),
        getQuizProgress: async () => progressB
      }
    };
    try {
      const selectedBankId = ref<string | null>("bank-a");
      const detail = shallowRef<QuizBankDetail | null>(makeDetail("bank-a"));
      const progress = ref<QuizBankProgressSummary | null>(null);
      const settings = ref<QuizSettings>({ shuffleQuestions: false, shuffleOptions: false, answerMode: "practice", viewMode: "waterfall", roundLimit: 0, selectedTypes: [], lastBankId: "bank-a" });
      await openBankById("bank-b", {
        selectedBankId,
        detail,
        progress,
        settings,
        persistSettings: async () => {},
        resetFilters: () => { calls.push("reset"); refsA.filters!.selectedTypes!.value = []; refsA.filters!.tagFilter.value = ""; },
        restoreSnapshot: async () => { calls.push("restore"); return false; },
        beginRound: async () => { calls.push(`begin:${refsA.filters!.selectedTypes!.value.join(",")}`); },
        notify: () => {}
      });
      assert.deepEqual(calls, ["reset", "restore", "begin:"]);
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it("computes wrong-book counts, still/recovered split, type distribution, and round-trips wrongFilter/sortBy", () => {
    const qs = [
      makeQuestion({ id: "q1", type: "single" }),
      makeQuestion({ id: "q2", type: "single" }),
      makeQuestion({ id: "q3", type: "judge", options: [{ key: "T", text: "对" }, { key: "F", text: "错" }], answer: ["T"] }),
      makeQuestion({ id: "q4", type: "short", answer: ["参考"] })
    ];
    const recs: Record<string, QuizProgressRecord> = {
      q1: { questionId: "q1", attempts: 3, correctCount: 0, lastCorrect: false, inWrongBook: true },
      q2: { questionId: "q2", attempts: 2, correctCount: 1, lastCorrect: true, inWrongBook: true },
      q3: { questionId: "q3", attempts: 1, correctCount: 0, lastCorrect: false, inWrongBook: true },
      q4: { questionId: "q4", attempts: 1, correctCount: 0, lastCorrect: null }
    };
    assert.equal(questionWrongCount(recs.q1), 3);
    assert.equal(questionWrongCount(recs.q2), 1);
    assert.equal(questionWrongCount(recs.q4), 0);
    // 主观题曾经错 1 次后重交待自评（lastCorrect===null），不得多算 1 次
    assert.equal(
      questionWrongCount({ questionId: "q5", attempts: 2, correctCount: 0, lastCorrect: null, inWrongBook: true }),
      1
    );
    assert.equal(questionWrongStatus(recs.q1), "still");
    assert.equal(questionWrongStatus(recs.q2), "recovered");
    assert.equal(questionWrongStatus(recs.q4), "none");
    assert.deepEqual(computeWrongBookStats(qs, recs), {
      total: 3,
      stillWrong: 2,
      recovered: 1,
      byType: [
        { type: "single", label: "单选", count: 2 },
        { type: "judge", label: "判断", count: 1 }
      ]
    });

    const detail: QuizBankDetail = {
      meta: { id: "bank-w", name: "bank-w", description: "", sourceFile: "", tags: [], questionCount: 4, createdAt: "2027-01-01T00:00:00Z", updatedAt: "2027-01-01T00:00:00Z" },
      questions: qs
    };
    const mkRefs = (): SnapshotRefs => ({
      detail: shallowRef<QuizBankDetail | null>(detail),
      settings: ref<QuizSettings>({ shuffleQuestions: false, shuffleOptions: false, answerMode: "practice", viewMode: "waterfall", roundLimit: 0, selectedTypes: [], lastBankId: "bank-w" }),
      questionById: ref(new Map(qs.map((q) => [q.id, q]))),
      queue: ref(["q1", "q2", "q3"]),
      optionKeys: ref({}),
      cursor: ref(0),
      answers: ref({}),
      fillAnswers: ref({}),
      outcomes: ref({}),
      roundSeed: ref(1),
      shortSubmittedIds: ref([]),
      examStartedAt: ref(""),
      examSubmitted: ref(false),
      wrongOnlyActive: ref(true),
      filters: {
        selectedTypes: ref([]),
        tagFilter: ref(""),
        keyword: ref(""),
        untouchedOnly: ref(false),
        favoriteOnly: ref(false),
        missingAnswerOnly: ref(false),
        wrongFilter: ref<"still">("still"),
        sortBy: ref<"wrong-desc">("wrong-desc")
      }
    });
    const src = mkRefs();
    const snap = buildSessionSnapshot(src)!;
    assert.equal(snap.filters?.wrongFilter, "still");
    assert.equal(snap.filters?.sortBy, "wrong-desc");
    const dst = mkRefs();
    dst.filters!.wrongFilter!.value = "";
    dst.filters!.sortBy!.value = "";
    applySessionSnapshot(snap, dst);
    assert.equal(dst.filters!.wrongFilter!.value, "still");
    assert.equal(dst.filters!.sortBy!.value, "wrong-desc");
    applySessionSnapshot({ ...snap, filters: {} }, dst);
    assert.equal(dst.filters!.wrongFilter!.value, "");
    assert.equal(dst.filters!.sortBy!.value, "");
  });
});
