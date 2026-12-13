import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
  BUILTIN_PRACTICE_PROBLEMS,
  BUILTIN_PROBLEM_LEARNING_LINKS,
  PRACTICE_GUIDE_LESSONS,
  PRACTICE_GUIDE_TRACKS,
  closeAllDatabases,
  getPracticeGuideLessonById,
  listPracticeGuideLessons,
  resolveProblemLearningPath,
  runPracticeScratchpad,
  shutdownPracticeJudgeJobs
} from "../src/index.js";

const tempDirs: string[] = [];
const origEnv = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
let isolatedTmpDir = "";

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

before(() => {
  isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-learn-graph-tmp-"));
  process.env.TEMP = isolatedTmpDir;
  process.env.TMP = isolatedTmpDir;
  process.env.TMPDIR = isolatedTmpDir;
});

afterEach(() => {
  shutdownPracticeJudgeJobs();
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

after(() => {
  shutdownPracticeJudgeJobs();
  closeAllDatabases();
  if (origEnv.TEMP === undefined) delete process.env.TEMP; else process.env.TEMP = origEnv.TEMP;
  if (origEnv.TMP === undefined) delete process.env.TMP; else process.env.TMP = origEnv.TMP;
  if (origEnv.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = origEnv.TMPDIR;
  if (isolatedTmpDir) {
    fs.rmSync(isolatedTmpDir, { recursive: true, force: true });
    isolatedTmpDir = "";
  }
});

describe("practiceGuideLessons & practiceLearningGraph", () => {
  it("covers all 19 built-in problems with valid lesson/problem refs and zero cycles", () => {
    assert.ok(PRACTICE_GUIDE_TRACKS.length >= 1);
    const tsTrack = PRACTICE_GUIDE_TRACKS.find((t) => t.id === "ts");
    assert.ok(tsTrack);
    assert.equal(listPracticeGuideLessons("ts").length, 8);
    assert.equal(PRACTICE_GUIDE_LESSONS.length, 8);

    const problemIds = new Set(BUILTIN_PRACTICE_PROBLEMS.map((p) => p.id));
    for (const pid of problemIds) {
      assert.ok(BUILTIN_PROBLEM_LEARNING_LINKS[pid], `Missing learning link spec for ${pid}`);
    }

    for (const lesson of PRACTICE_GUIDE_LESSONS) {
      assert.ok(PRACTICE_GUIDE_TRACKS.some((t) => t.id === lesson.trackId), `Invalid trackId on ${lesson.id}`);
      assert.ok(lesson.snippets.length >= 1, `${lesson.id} should have >= 1 snippet`);
      assert.ok(lesson.practiceProblemIds.length >= 1, `${lesson.id} should recommend >= 1 problem`);
      for (const pid of lesson.practiceProblemIds) {
        assert.equal(problemIds.has(pid), true, `${lesson.id} references unknown problem ${pid}`);
      }
    }

    for (const [pid, spec] of Object.entries(BUILTIN_PROBLEM_LEARNING_LINKS)) {
      assert.equal(problemIds.has(pid), true, `Unknown linked problem ${pid}`);
      assert.ok(spec.prerequisiteLessonIds.length >= 1, `${pid} should link >= 1 lesson`);
      for (const lid of spec.prerequisiteLessonIds) {
        assert.ok(getPracticeGuideLessonById(lid), `${pid} references unknown lesson ${lid}`);
      }
      for (const prePid of spec.prerequisiteProblemIds) {
        assert.equal(problemIds.has(prePid), true, `${pid} references unknown prereq problem ${prePid}`);
        assert.notEqual(prePid, pid, `${pid} cannot depend on itself`);
      }
    }

    // DFS cycle check across prerequisite DAG
    const state = new Map<string, 0 | 1 | 2>();
    const hasCycle = (node: string): boolean => {
      const s = state.get(node) ?? 0;
      if (s === 1) return true;
      if (s === 2) return false;
      state.set(node, 1);
      for (const dep of BUILTIN_PROBLEM_LEARNING_LINKS[node]?.prerequisiteProblemIds ?? []) {
        if (hasCycle(dep)) return true;
      }
      state.set(node, 2);
      return false;
    };
    for (const pid of problemIds) {
      assert.equal(hasCycle(pid), false, `Cycle detected involving ${pid}`);
    }
  });

  it("executes every guide lesson snippet cleanly under real runPracticeScratchpad", async () => {
    const root = makeTempDir("myvibe-guide-snippets-");
    for (const lesson of PRACTICE_GUIDE_LESSONS) {
      for (const snippet of lesson.snippets) {
        const res = await runPracticeScratchpad(root, {
          language: snippet.strictTs ? "ts" : "auto",
          strictTypeCheck: snippet.strictTs,
          code: snippet.code
        });
        assert.equal(
          res.status,
          "ok",
          `${lesson.id}/${snippet.id} failed (${res.status}): ${JSON.stringify(res.diagnostics)} ${res.stderr}`
        );
        assert.equal(res.ok, true);
        assert.ok(res.stdout.trim().length > 0, `${lesson.id}/${snippet.id} produced empty stdout`);
      }
    }
  });

  it("resolves bidirectional prereq/next problems and infers lessons for AI custom problems", () => {
    const catalog = BUILTIN_PRACTICE_PROBLEMS.map((p) => ({
      id: p.id,
      title: p.title,
      difficulty: p.difficulty,
      status: p.id === "ts-price-format" ? "solved" : "unsolved"
    }));

    const starterPath = resolveProblemLearningPath(
      { id: "ts-price-format", category: "ts_basics" },
      catalog
    );
    assert.deepStrictEqual(starterPath.prerequisiteProblems, []);
    assert.deepStrictEqual(
      starterPath.prerequisiteLessons.map((l) => l.id),
      ["ts-01-basics", "ts-02-functions"]
    );
    const nextIds = starterPath.nextProblems.map((n) => n.id);
    assert.ok(nextIds.includes("ts-user-badge"));
    assert.ok(nextIds.includes("ts-readonly-filter"));
    assert.ok(nextIds.includes("algo-two-sum"));

    const badgePath = resolveProblemLearningPath(
      { id: "ts-user-badge", category: "ts_basics" },
      catalog
    );
    assert.equal(badgePath.prerequisiteProblems[0]?.id, "ts-price-format");
    assert.equal(badgePath.prerequisiteProblems[0]?.solved, true);
    assert.ok(badgePath.nextProblems.some((n) => n.id === "ts-discriminated-result"));

    const aiCustomPath = resolveProblemLearningPath(
      { id: "ai-custom-guard-1", category: "ts_basics", tags: ["unknown", "type-guard", "generics"] },
      catalog
    );
    assert.deepStrictEqual(
      aiCustomPath.prerequisiteLessons.map((l) => l.id),
      ["ts-07-unknown-guards", "ts-08-generics-utils"]
    );
    assert.deepStrictEqual(aiCustomPath.prerequisiteProblems, []);
  });
});
