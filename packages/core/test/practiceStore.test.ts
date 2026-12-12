import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  AiGeneratedPracticeProblemSchema,
  BUILTIN_PRACTICE_PROBLEMS,
  PRACTICE_SUBMISSION_CAP,
  PracticeProblemDetailSchema,
  PracticeProblemSchema,
  PracticeSettingsSchema,
  closeAllDatabases,
  deleteCustomPracticeProblem,
  ensurePracticeInitialized,
  exportPracticePitfallNote,
  getDefaultPracticeSettings,
  getNote,
  getPracticeDir,
  getPracticeProblem,
  getPracticeProblemDetail,
  getPracticeProgress,
  getPracticeSettings,
  listPracticeProblems,
  listPracticeSubmissions,
  markPracticeSolutionViewed,
  recordPracticeSubmission,
  resetPracticeDraft,
  saveCustomPracticeProblem,
  savePracticeDraft,
  savePracticeSettings,
  startBlindRetry,
  type PracticeJudgeResult,
  type PracticeProblemInput
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeProblemInput(overrides: Partial<PracticeProblemInput> = {}): PracticeProblemInput {
  return {
    id: "two-sum-practice",
    title: "Two Sum Typed",
    category: "algorithm",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "ai_generated",
    summary: "Return indices of two numbers summing to target.",
    promptMarkdown: "Given an array of numbers and a target, return the two indices.",
    starterCode: "export function twoSum(nums: number[], target: number): [number, number] {\n  return [0, 1];\n}\n",
    entryExport: "twoSum",
    forbidAny: true,
    testCases: [
      {
        id: "case-visible",
        name: "Basic pair",
        args: [[2, 7, 11, 15], 9],
        expected: [0, 1],
        explanation: "2 + 7 = 9"
      },
      {
        id: "case-hidden",
        name: "Negative numbers",
        args: [[-3, 4, 3, 90], 0],
        stdin: "secret-stdin",
        evalCode: "twoSum([-3, 4, 3, 90], 0)",
        expected: [0, 2],
        expectedStdout: "[0,2]",
        hidden: true,
        explanation: "Hidden negative case explanation"
      }
    ],
    referenceSolution: "export function twoSum(nums: number[], target: number): [number, number] {\n  return [0, 1];\n}\n",
    solutionNotes: "Use a hash map for O(n) lookup.",
    ...overrides
  };
}

function makeJudgeResult(overrides: Partial<PracticeJudgeResult> = {}): PracticeJudgeResult {
  return {
    problemId: "two-sum-practice",
    status: "passed",
    passed: true,
    passedCount: 2,
    totalCount: 2,
    durationMs: 42,
    diagnostics: [],
    caseResults: [],
    stdout: "",
    stderr: "",
    judgedAt: "2026-12-11T10:00:00.000Z",
    ...overrides
  };
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("practice schemas and practiceStore", () => {
  it("validates Zod refinements for entryExport, forbidAny, and settings", () => {
    // Missing / whitespace / invalid entryExport fails in function_cases mode
    assert.equal(PracticeProblemSchema.safeParse(makeProblemInput({ entryExport: undefined })).success, false);
    assert.equal(PracticeProblemSchema.safeParse(makeProblemInput({ entryExport: "   " })).success, false);
    assert.equal(PracticeProblemSchema.safeParse(makeProblemInput({ entryExport: "123invalid" })).success, false);
    assert.equal(PracticeProblemSchema.safeParse(makeProblemInput({ entryExport: "bad-name" })).success, false);

    // Valid entryExport is trimmed cleanly
    const parsedFn = PracticeProblemSchema.parse(makeProblemInput({ entryExport: "  twoSum  " }));
    assert.equal(parsedFn.entryExport, "twoSum");

    // node_script does not require entryExport
    const parsedNode = PracticeProblemSchema.parse(
      makeProblemInput({
        judgeMode: "node_script",
        entryExport: undefined
      })
    );
    assert.equal(parsedNode.judgeMode, "node_script");

    // AiGeneratedPracticeProblemSchema inherits entryExport refinement & trim
    const aiInput = {
      title: "CLI parser",
      category: "node_engineering",
      difficulty: "medium",
      judgeMode: "function_cases",
      summary: "Parse argv flags cleanly.",
      promptMarkdown: "Implement parseFlags(argv) without using any.",
      starterCode: "export function parseFlags(argv: string[]) { return {}; }",
      entryExport: "  parseFlags ",
      testCases: [{ id: "c1", name: "empty", args: [[]], expected: {} }],
      referenceSolution: "export function parseFlags(argv: string[]) { return {}; }"
    };
    assert.equal(AiGeneratedPracticeProblemSchema.parse(aiInput).entryExport, "parseFlags");
    assert.equal(
      AiGeneratedPracticeProblemSchema.safeParse({ ...aiInput, entryExport: "   " }).success,
      false
    );

    // forbidAny defaults to true and validates boolean
    const { forbidAny: _omitted, ...withoutForbidAny } = makeProblemInput();
    assert.equal(PracticeProblemSchema.parse(withoutForbidAny).forbidAny, true);
    assert.equal(PracticeProblemSchema.parse(makeProblemInput({ forbidAny: false })).forbidAny, false);
    assert.equal(
      PracticeProblemSchema.safeParse({ ...makeProblemInput(), forbidAny: "yes" }).success,
      false
    );

    // PracticeSettingsSchema bounds & savePracticeSettings string guard
    const defaults = getDefaultPracticeSettings();
    assert.equal(defaults.defaultTimerMin, 30);
    assert.equal(defaults.defaultCount, 1);
    assert.equal(defaults.defaultTimeoutMs, 5000);
    assert.equal(defaults.editorFontSize, 14);
    assert.equal(PracticeSettingsSchema.safeParse({ defaultCount: 4 }).success, false);
    assert.equal(PracticeSettingsSchema.safeParse({ defaultTimeoutMs: 500 }).success, false);
    assert.equal(PracticeSettingsSchema.safeParse({ editorFontSize: 11 }).success, false);
    assert.equal(PracticeSettingsSchema.safeParse({ defaultTimerMin: 181 }).success, false);

    const root = makeTempDir("myvibe-practice-settings-");
    const saved = savePracticeSettings(root, {
      generationModel: "  workbuddy/deepseek-v4.1-flash  ",
      generationReasoningEffort: "  low "
    });
    assert.equal(saved.generationModel, "workbuddy/deepseek-v4.1-flash");
    assert.equal(saved.generationReasoningEffort, "low");
    assert.throws(
      () =>
        savePracticeSettings(root, {
          generationModel: 123 as unknown as string
        }),
      /expected string|Invalid input/i
    );
  });

  it("redacts hidden test cases and locks reference solutions in getPracticeProblemDetail", () => {
    const root = makeTempDir("myvibe-practice-redact-");
    saveCustomPracticeProblem(root, makeProblemInput());

    // Internal judge reader still sees full hidden fields
    const full = getPracticeProblem(root, "two-sum-practice");
    assert.ok(full);
    assert.equal(full.testCases[1]?.hidden, true);
    assert.deepEqual(full.testCases[1]?.args, [[-3, 4, 3, 90], 0]);

    // Locked detail hides referenceSolution, solutionNotes, and all sensitive hidden testcase fields
    const lockedDetail = getPracticeProblemDetail(root, "two-sum-practice");
    assert.ok(lockedDetail);
    assert.equal(PracticeProblemDetailSchema.safeParse(lockedDetail).success, true);
    assert.equal(lockedDetail.solutionLocked, true);
    assert.equal(lockedDetail.problem.referenceSolution, undefined);
    assert.equal(lockedDetail.problem.solutionNotes, undefined);
    assert.deepEqual(lockedDetail.problem.testCases[0], {
      id: "case-visible",
      name: "Basic pair",
      args: [[2, 7, 11, 15], 9],
      expected: [0, 1],
      explanation: "2 + 7 = 9"
    });
    assert.deepEqual(lockedDetail.problem.testCases[1], {
      id: "case-hidden",
      name: "Negative numbers",
      hidden: true
    });

    // Viewing solution unlocks solution fields, while hidden test cases remain redacted
    markPracticeSolutionViewed(root, "two-sum-practice");
    const viewedDetail = getPracticeProblemDetail(root, "two-sum-practice");
    assert.ok(viewedDetail);
    assert.equal(viewedDetail.solutionLocked, false);
    assert.ok(viewedDetail.problem.referenceSolution);
    assert.ok(viewedDetail.problem.solutionNotes);
    assert.deepEqual(viewedDetail.problem.testCases[1], {
      id: "case-hidden",
      name: "Negative numbers",
      hidden: true
    });

    // Starting blind retry locks solution back down until retry finishes
    startBlindRetry(root, "two-sum-practice");
    const retryDetail = getPracticeProblemDetail(root, "two-sum-practice");
    assert.ok(retryDetail);
    assert.equal(retryDetail.solutionLocked, true);
    assert.equal(retryDetail.problem.referenceSolution, undefined);
    assert.equal(retryDetail.problem.solutionNotes, undefined);
    assert.deepEqual(retryDetail.problem.testCases[1], {
      id: "case-hidden",
      name: "Negative numbers",
      hidden: true
    });
  });

  it("resists constructor and __proto__ key collisions across reads and writes", () => {
    const root = makeTempDir("myvibe-practice-proto-");

    // Cold lookups with prototype-colliding keys never return Object.prototype properties
    const ctorProg = getPracticeProgress(root, "constructor");
    assert.equal(ctorProg.problemId, "constructor");
    assert.equal(ctorProg.status, "unsolved");
    assert.deepEqual(listPracticeSubmissions(root, "constructor"), []);
    assert.equal(getPracticeProgress(root, "__proto__").status, "unsolved");
    assert.deepEqual(listPracticeSubmissions(root, "__proto__"), []);

    // Poisoned progress.json ignores __proto__ and mismatched problemId entries while keeping valid records
    ensurePracticeInitialized(root);
    fs.writeFileSync(
      path.join(getPracticeDir(root), "progress.json"),
      JSON.stringify({
        version: 1,
        records: {
          __proto__: { problemId: "__proto__", status: "solved", polluted: true },
          "mismatch-key": { problemId: "other-problem", status: "solved" },
          "valid-prob": { problemId: "valid-prob", status: "solved" }
        }
      }),
      "utf8"
    );
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(getPracticeProgress(root, "mismatch-key").status, "unsolved");
    assert.equal(getPracticeProgress(root, "valid-prob").status, "solved");

    // Even a valid custom problem whose id is literally "constructor" works safely end-to-end
    saveCustomPracticeProblem(root, makeProblemInput({ id: "constructor" }));
    assert.equal(listPracticeProblems(root).some((p) => p.id === "constructor"), true);
    savePracticeDraft(root, "constructor", "// draft", 12);
    recordPracticeSubmission(root, {
      problemId: "constructor",
      code: "// solved",
      judgeResult: makeJudgeResult({ problemId: "constructor" })
    });
    assert.equal(getPracticeProgress(root, "constructor").status, "solved");
    assert.equal(listPracticeSubmissions(root, "constructor").length, 1);
    assert.deepEqual(deleteCustomPracticeProblem(root, "constructor"), { deleted: true });
    assert.equal(getPracticeProgress(root, "constructor").status, "unsolved");
    assert.deepEqual(listPracticeSubmissions(root, "constructor"), []);
  });

  it("enforces blind-retry state machine transitions and draft reset rules", () => {
    const root = makeTempDir("myvibe-practice-fsm-");
    saveCustomPracticeProblem(root, makeProblemInput({ id: "fsm-peek-flow" }));

    // 1. unsolved -> solution_viewed -> passing without blind retry stays solution_viewed -> startBlindRetry -> blind_mastered
    const viewed = markPracticeSolutionViewed(root, "fsm-peek-flow");
    assert.equal(viewed.status, "solution_viewed");
    assert.equal(viewed.solutionViewed, true);
    assert.equal(viewed.blindRetryActive, false);

    const passWithoutBlind = recordPracticeSubmission(root, {
      problemId: "fsm-peek-flow",
      code: "// copied solution",
      judgeResult: makeJudgeResult({ problemId: "fsm-peek-flow" })
    });
    assert.equal(passWithoutBlind.progress.status, "solution_viewed");
    assert.equal(passWithoutBlind.submission.isBlindRetry, false);

    const startedBlind = startBlindRetry(root, "fsm-peek-flow");
    assert.equal(startedBlind.draftCode, makeProblemInput().starterCode);
    assert.equal(startedBlind.blindRetryActive, true);
    assert.equal(startedBlind.lastElapsedSeconds, 0);
    assert.equal(getPracticeProblemDetail(root, "fsm-peek-flow")?.solutionLocked, true);

    // Failed attempt during blind retry keeps blindRetryActive=true
    const failedRetry = recordPracticeSubmission(root, {
      problemId: "fsm-peek-flow",
      code: "// wrong attempt",
      judgeResult: makeJudgeResult({ problemId: "fsm-peek-flow", status: "wrong_answer", passed: false, passedCount: 1 })
    });
    assert.equal(failedRetry.progress.status, "solution_viewed");
    assert.equal(failedRetry.progress.blindRetryActive, true);

    const mastered = recordPracticeSubmission(root, {
      problemId: "fsm-peek-flow",
      code: "// blind pass",
      judgeResult: makeJudgeResult({ problemId: "fsm-peek-flow" })
    });
    assert.equal(mastered.progress.status, "blind_mastered");
    assert.equal(mastered.progress.blindRetryActive, false);
    assert.equal(mastered.submission.isBlindRetry, true);
    assert.equal(getPracticeProblemDetail(root, "fsm-peek-flow")?.solutionLocked, false);

    // 2. Peeking via markPracticeSolutionViewed during startBlindRetry clears blindRetryActive and locks out blind_mastered
    saveCustomPracticeProblem(root, makeProblemInput({ id: "fsm-abort-blind" }));
    startBlindRetry(root, "fsm-abort-blind");
    assert.equal(getPracticeProgress(root, "fsm-abort-blind").blindRetryActive, true);
    const peekedMidRetry = markPracticeSolutionViewed(root, "fsm-abort-blind");
    assert.equal(peekedMidRetry.status, "solution_viewed");
    assert.equal(peekedMidRetry.blindRetryActive, false);
    assert.equal(getPracticeProblemDetail(root, "fsm-abort-blind")?.solutionLocked, false);

    const passAfterPeek = recordPracticeSubmission(root, {
      problemId: "fsm-abort-blind",
      code: "// peeked then passed",
      judgeResult: makeJudgeResult({ problemId: "fsm-abort-blind" })
    });
    assert.equal(passAfterPeek.progress.status, "solution_viewed");
    assert.equal(passAfterPeek.submission.isBlindRetry, false);

    // 3. solved -> startBlindRetry locks solution during retry and promotes to blind_mastered on pass
    saveCustomPracticeProblem(root, makeProblemInput({ id: "fsm-solved-to-blind" }));
    const directSolve = recordPracticeSubmission(root, {
      problemId: "fsm-solved-to-blind",
      code: "// direct solve",
      judgeResult: makeJudgeResult({ problemId: "fsm-solved-to-blind" })
    });
    assert.equal(directSolve.progress.status, "solved");

    const retryFromSolved = startBlindRetry(root, "fsm-solved-to-blind");
    assert.equal(retryFromSolved.status, "solved");
    assert.equal(retryFromSolved.blindRetryActive, true);
    assert.equal(getPracticeProblemDetail(root, "fsm-solved-to-blind")?.solutionLocked, true);

    const masteredFromSolved = recordPracticeSubmission(root, {
      problemId: "fsm-solved-to-blind",
      code: "// blind solve",
      judgeResult: makeJudgeResult({ problemId: "fsm-solved-to-blind" })
    });
    assert.equal(masteredFromSolved.progress.status, "blind_mastered");
    assert.equal(masteredFromSolved.progress.blindRetryActive, false);

    // 4. resetPracticeDraft restores starterCode & timer while keeping solutionViewed
    savePracticeDraft(root, "fsm-abort-blind", "// modified draft", 95);
    assert.equal(
      listPracticeProblems(root).find((p) => p.id === "fsm-abort-blind")?.hasDraft,
      true
    );
    const reset = resetPracticeDraft(root, "fsm-abort-blind");
    assert.equal(reset.draftCode, makeProblemInput().starterCode);
    assert.equal(reset.lastElapsedSeconds, 0);
    assert.equal(reset.solutionViewed, true);
    assert.equal(
      listPracticeProblems(root).find((p) => p.id === "fsm-abort-blind")?.hasDraft,
      false
    );
  });

  it("enforces 20-submission cap, elapsedSeconds safety, atomic validation, deletion, and corrupt JSON recovery", () => {
    const root = makeTempDir("myvibe-practice-cap-");
    saveCustomPracticeProblem(root, makeProblemInput());

    // Record 25 submissions -> capped at 20 newest-first
    for (let i = 1; i <= 25; i += 1) {
      const ts = new Date(Date.UTC(2026, 11, 11, 10, 0, i)).toISOString();
      recordPracticeSubmission(root, {
        problemId: "two-sum-practice",
        code: `// attempt ${i}`,
        elapsedSeconds: i === 25 ? Number.NaN : i,
        judgeResult: makeJudgeResult({ judgedAt: ts, durationMs: 100 - i })
      });
    }
    const subs = listPracticeSubmissions(root, "two-sum-practice");
    assert.equal(subs.length, PRACTICE_SUBMISSION_CAP);
    assert.equal(PRACTICE_SUBMISSION_CAP, 20);
    assert.equal(subs[0]?.code, "// attempt 25");
    assert.equal(subs[0]?.elapsedSeconds, 24); // NaN fell back to prev.lastElapsedSeconds
    assert.equal(subs[19]?.code, "// attempt 6");
    assert.equal(getPracticeProgress(root, "two-sum-practice").attempts, 25);

    // Invalid submission fails before mutating either submissions.json or progress.json
    const subsRawBefore = fs.readFileSync(path.join(getPracticeDir(root), "submissions.json"), "utf8");
    const progRawBefore = fs.readFileSync(path.join(getPracticeDir(root), "progress.json"), "utf8");
    assert.throws(() =>
      recordPracticeSubmission(root, {
        problemId: "two-sum-practice",
        code: "// invalid",
        elapsedSeconds: Number.POSITIVE_INFINITY,
        judgeResult: makeJudgeResult({ durationMs: -5 })
      })
    );
    assert.equal(fs.readFileSync(path.join(getPracticeDir(root), "submissions.json"), "utf8"), subsRawBefore);
    assert.equal(fs.readFileSync(path.join(getPracticeDir(root), "progress.json"), "utf8"), progRawBefore);

    // Delete custom problem cascades to progress & submissions
    assert.deepEqual(deleteCustomPracticeProblem(root, "two-sum-practice"), { deleted: true });
    assert.equal(getPracticeProblem(root, "two-sum-practice"), null);
    assert.deepEqual(listPracticeSubmissions(root, "two-sum-practice"), []);
    assert.deepEqual(deleteCustomPracticeProblem(root, "two-sum-practice"), { deleted: false });

    // Corrupt JSON recovery + partial settings recovery
    ensurePracticeInitialized(root);
    const dir = getPracticeDir(root);
    fs.writeFileSync(path.join(dir, "custom-problems.json"), "{not-valid-json", "utf8");
    fs.writeFileSync(path.join(dir, "progress.json"), "[]", "utf8");
    fs.writeFileSync(path.join(dir, "submissions.json"), "corrupt", "utf8");
    fs.writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({
        version: 1,
        settings: {
          editorFontSize: 18,
          defaultCount: 99,
          defaultTimeoutMs: "invalid"
        }
      }),
      "utf8"
    );

    assert.deepEqual(listPracticeProblems(root, { sourceType: "ai_generated" }), []);
    assert.equal(listPracticeProblems(root).length, BUILTIN_PRACTICE_PROBLEMS.length);
    assert.equal(getPracticeProgress(root, "any-id").status, "unsolved");
    assert.deepEqual(listPracticeSubmissions(root), []);
    const recoveredSettings = getPracticeSettings(root);
    assert.equal(recoveredSettings.editorFontSize, 18);
    assert.equal(recoveredSettings.defaultCount, 1);
    assert.equal(recoveredSettings.defaultTimeoutMs, 5000);

    fs.writeFileSync(path.join(dir, "settings.json"), "{broken", "utf8");
    assert.deepEqual(getPracticeSettings(root), getDefaultPracticeSettings());
  });

  it("exports pitfall notes with anti-spoiler guard, dynamic backtick fences, blank-solution omission, and updates .gitignore", () => {
    const root = makeTempDir("myvibe-practice-export-");
    const fencedSolution = [
      "export function demo(): string {",
      "  return \"```ts\\nconst x = 1;\\n```\";",
      "}"
    ].join("\n");
    saveCustomPracticeProblem(
      root,
      makeProblemInput({
        id: "fence-test",
        title: "Dynamic Fence Case",
        referenceSolution: fencedSolution,
        solutionNotes: "Avoid premature fence closure."
      })
    );

    // 1. Locked (unsolved) pitfall export omits reference solution & notes
    exportPracticePitfallNote(root, {
      problemId: "fence-test",
      failedCode: "const md = \"````\\ncode\\n````\";",
      diagnosticSummary: "TS2322 around ```type``` check",
      reflection: "Remember to narrow unknown first."
    });
    const lockedNote = getNote(root, "pitfalls/practice-fence-test").content;
    assert.equal(lockedNote.includes("## 参考思路与标准实现"), false);
    assert.equal(lockedNote.includes("Avoid premature fence closure."), false);
    assert.ok(lockedNote.includes("````text\nTS2322 around ```type``` check\n````"));
    assert.ok(lockedNote.includes("`````ts\nconst md = \"````\\ncode\\n````\";\n`````"));

    // 2. Active blind retry also keeps reference solution locked in pitfall export
    startBlindRetry(root, "fence-test");
    exportPracticePitfallNote(root, { problemId: "fence-test", failedCode: "const a = 1;" });
    assert.equal(
      getNote(root, "pitfalls/practice-fence-test").content.includes("## 参考思路与标准实现"),
      false
    );

    // 3. Unlocked (solution_viewed with blindRetryActive=false) includes dynamic fenced solution
    markPracticeSolutionViewed(root, "fence-test");
    exportPracticePitfallNote(root, { problemId: "fence-test", failedCode: "const a = 1;" });
    const unlockedNote = getNote(root, "pitfalls/practice-fence-test").content;
    assert.ok(unlockedNote.includes("## 参考思路与标准实现"));
    assert.ok(unlockedNote.includes("Avoid premature fence closure."));
    assert.ok(unlockedNote.includes(`\`\`\`\`ts\n${fencedSolution}\n\`\`\`\``));

    // 4. Unlocked problem with whitespace-only solutionNotes and referenceSolution omits the heading completely
    saveCustomPracticeProblem(
      root,
      makeProblemInput({
        id: "blank-solution-case",
        referenceSolution: "   ",
        solutionNotes: "  \n  "
      })
    );
    markPracticeSolutionViewed(root, "blank-solution-case");
    exportPracticePitfallNote(root, { problemId: "blank-solution-case", failedCode: "return 0;" });
    assert.equal(
      getNote(root, "pitfalls/practice-blank-solution-case").content.includes("## 参考思路与标准实现"),
      false
    );

    // 5. .gitignore contains practice local-state entries and appends missing ones idempotently
    ensurePracticeInitialized(root);
    const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    const lines = gitignore.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    assert.ok(lines.includes("practice/progress.json"));
    assert.ok(lines.includes("practice/submissions.json"));
    assert.ok(lines.includes("practice/settings.json"));
    assert.equal(lines.includes("practice/custom-problems.json"), false);
    assert.equal(lines.filter((l) => l === "practice/progress.json").length, 1);

    const legacyRoot = makeTempDir("myvibe-practice-legacy-gitignore-");
    fs.writeFileSync(path.join(legacyRoot, ".gitignore"), "blobs/\n*.sqlite", "utf8");
    ensurePracticeInitialized(legacyRoot);
    ensurePracticeInitialized(legacyRoot);
    const updatedLines = fs
      .readFileSync(path.join(legacyRoot, ".gitignore"), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    assert.ok(updatedLines.includes("practice/progress.json"));
    assert.ok(updatedLines.includes("practice/submissions.json"));
    assert.ok(updatedLines.includes("practice/settings.json"));
    assert.equal(updatedLines.filter((l) => l === "practice/progress.json").length, 1);
  });
});
