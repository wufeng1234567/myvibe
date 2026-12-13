import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
  BUILTIN_PRACTICE_PROBLEMS,
  PRACTICE_ID_RE,
  PracticeProblemSchema,
  closeAllDatabases,
  judgePracticeCode,
  shutdownPracticeJudgeJobs
} from "../src/index.js";

const tempDirs: string[] = [];
const origEnv = {
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  TMPDIR: process.env.TMPDIR
};
let isolatedTmpDir = "";

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function runBounded<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const iter = items.values();
  const worker = async (): Promise<void> => {
    while (true) {
      const next = iter.next();
      if (next.done) break;
      await fn(next.value);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

before(() => {
  // 隔离本测试文件的临时判题目录，避免并行跑 practiceJudge.test.ts 时污染其 os.tmpdir() 快照断言
  isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-bank-sandbox-"));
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

describe("BUILTIN_PRACTICE_PROBLEMS curated 19-problem bank", () => {
  it("satisfies count, category distribution, schema validation, and test case visibility invariants", () => {
    assert.equal(BUILTIN_PRACTICE_PROBLEMS.length, 19);

    const ids = new Set<string>();
    const categoryCounts = { ts_basics: 0, node_engineering: 0, algorithm: 0 };

    for (const problem of BUILTIN_PRACTICE_PROBLEMS) {
      assert.match(problem.id, PRACTICE_ID_RE, `Invalid problem id: ${problem.id}`);
      assert.equal(ids.has(problem.id), false, `Duplicate problem id: ${problem.id}`);
      ids.add(problem.id);

      const parsed = PracticeProblemSchema.safeParse(problem);
      assert.equal(
        parsed.success,
        true,
        `Schema validation failed for ${problem.id}: ${parsed.success ? "" : parsed.error.message}`
      );
      assert.equal(problem.sourceType, "builtin", `${problem.id} must have sourceType="builtin"`);
      assert.equal(problem.forbidAny, true, `${problem.id} must enforce forbidAny=true`);
      assert.ok(problem.hints.length >= 1 && problem.hints.length <= 5, `${problem.id} hints count out of range`);
      assert.ok(problem.tags.length >= 1 && problem.tags.length <= 12, `${problem.id} tags count out of range`);
      assert.ok(problem.testCases.length >= 4, `${problem.id} must have >= 4 testCases`);
      assert.match(
        problem.promptMarkdown,
        /(场景|为什么|否则|避免|防止|业务)/,
        `${problem.id} promptMarkdown should explain scenario and why`
      );

      const visibleCount = problem.testCases.filter((tc) => !tc.hidden).length;
      const hiddenCount = problem.testCases.filter((tc) => tc.hidden === true).length;
      assert.ok(visibleCount >= 1, `${problem.id} must have >= 1 visible testCase`);
      assert.ok(hiddenCount >= 1, `${problem.id} must have >= 1 hidden testCase`);

      categoryCounts[problem.category] += 1;
    }

    assert.deepStrictEqual(categoryCounts, {
      ts_basics: 7,
      node_engineering: 6,
      algorithm: 6
    });
  });

  it("passes real judgePracticeCode (strictTypeCheck + forbidAny) on all 19 referenceSolutions", async () => {
    const root = makeTempDir("myvibe-builtin-ref-");
    await runBounded(BUILTIN_PRACTICE_PROBLEMS, 4, async (problem) => {
      const res = await judgePracticeCode(root, {
        problem,
        code: problem.referenceSolution,
        strictTypeCheck: true
      });
      assert.equal(
        res.status,
        "passed",
        `${problem.id} referenceSolution failed with ${res.status}: ${res.errorMessage ?? JSON.stringify(res.diagnostics)}`
      );
      assert.equal(res.passed, true, `${problem.id} expected passed=true`);
      assert.equal(
        res.passedCount,
        res.totalCount,
        `${problem.id} passed ${res.passedCount}/${res.totalCount}`
      );
      assert.equal(res.diagnostics.length, 0, `${problem.id} expected 0 diagnostics`);
    });
  });

  it("rejects all 19 starterCodes (zero may pass) while compiling cleanly under strict TS", async () => {
    const root = makeTempDir("myvibe-builtin-starter-");
    await runBounded(BUILTIN_PRACTICE_PROBLEMS, 4, async (problem) => {
      const res = await judgePracticeCode(root, {
        problem,
        code: problem.starterCode,
        strictTypeCheck: true
      });
      assert.equal(res.passed, false, `${problem.id} starterCode must NOT pass`);
      assert.notEqual(
        res.status,
        "compile_error",
        `${problem.id} starterCode should compile cleanly: ${JSON.stringify(res.diagnostics)}`
      );
    });
    const leaked = fs.readdirSync(isolatedTmpDir).filter((d) => d.startsWith("myvibe-practice-"));
    assert.deepEqual(leaked, []);
  });

  it("keeps readable named types and readonly signatures on curated problems", () => {
    const disc = BUILTIN_PRACTICE_PROBLEMS.find((p) => p.id === "ts-discriminated-result");
    assert.ok(disc);
    for (const snippet of [
      "export type FailureReason",
      "export type TaskOutcome",
      "export function assertNever",
      "items: readonly TaskOutcome[]"
    ]) {
      assert.ok(disc.starterCode.includes(snippet), `starterCode missing ${snippet}`);
      assert.ok(disc.referenceSolution.includes(snippet), `referenceSolution missing ${snippet}`);
    }
    assert.ok(disc.promptMarkdown.includes("### 使用场景与为什么这么做"));

    const tree = BUILTIN_PRACTICE_PROBLEMS.find((p) => p.id === "algo-level-order-traversal");
    assert.ok(tree);
    assert.ok(tree.starterCode.includes("root: TreeNode | null"));
    assert.ok(tree.referenceSolution.includes("root: TreeNode | null"));
  });
});
