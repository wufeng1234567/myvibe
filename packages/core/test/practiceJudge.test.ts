import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
  closeAllDatabases,
  getPracticeProgress,
  judgeAndRecordPractice,
  judgePracticeCode,
  listPracticeSubmissions,
  resolveJudgeWorkerPath,
  saveCustomPracticeProblem,
  shutdownPracticeJudgeJobs,
  type PracticeProblem,
  type PracticeProblemInput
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

function makeInlineProblem(overrides: Partial<PracticeProblem> = {}): PracticeProblem {
  return {
    id: "judge-inline-problem",
    title: "Inline Judge Problem",
    category: "algorithm",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "ai_generated",
    sourceRefs: [],
    summary: "Add two numbers cleanly.",
    promptMarkdown: "Implement add(a, b) returning a + b.",
    hints: [],
    tags: [],
    starterCode: "export function add(a: number, b: number): number {\n  return 0;\n}\n",
    entryExport: "add",
    forbidAny: true,
    timeoutMs: 3000,
    testCases: [
      { id: "c1", name: "positive", args: [2, 3], expected: 5, explanation: "2 + 3 = 5" }
    ],
    referenceSolution: "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
    solutionNotes: "",
    createdAt: "",
    updatedAt: "",
    ...overrides
  };
}

function listPracticeSandboxDirs(): string[] {
  return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("myvibe-practice-"));
}

before(() => {
  // 隔离本测试文件的临时判题目录，避免与其他并行测试共享 os.tmpdir() 污染 listPracticeSandboxDirs() 快照
  isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-judge-suite-tmp-"));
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

describe("practiceJudge isolated TypeScript + Node sandbox", () => {
  it("resolves compiled judgeWorker.js path", () => {
    const workerPath = resolveJudgeWorkerPath();
    assert.equal(path.basename(workerPath), "judgeWorker.js");
    assert.equal(fs.existsSync(workerPath), true);
  });

  it("passes sync, async, evalCode harness (timing + function args), and node_script stdin/stdout", async () => {
    const root = makeTempDir("myvibe-judge-ac-");

    // 1. Sync function
    const syncRes = await judgePracticeCode(root, {
      problem: makeInlineProblem(),
      code: "export function add(a: number, b: number): number { return a + b; }\n"
    });
    assert.equal(syncRes.status, "passed");
    assert.equal(syncRes.passed, true);
    assert.equal(syncRes.passedCount, 1);
    assert.equal(syncRes.totalCount, 1);

    // 2. Async function
    const asyncRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "async-echo",
        entryExport: "delayedDouble",
        testCases: [{ id: "c1", name: "async double", args: [21], expected: 42 }]
      }),
      code: [
        "export async function delayedDouble(n: number): Promise<number> {",
        "  await new Promise((r) => setTimeout(r, 15));",
        "  return n * 2;",
        "}"
      ].join("\n")
    });
    assert.equal(asyncRes.status, "passed");
    assert.equal(asyncRes.passedCount, 1);

    // 3. evalCode harness (function callback args + timing check + assert)
    const evalRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "eval-harness",
        entryExport: "runTwice",
        testCases: [
          {
            id: "fn-arg",
            name: "function argument callback",
            evalCode: "return await sol.runTwice((n) => n + 3, 4);",
            expected: 10
          },
          {
            id: "timing",
            name: "timing check via assert",
            evalCode: [
              "const t0 = Date.now();",
              "const out = await sol.delayedTag('ok', 20);",
              "const dt = Date.now() - t0;",
              "assert.equal(out, 'tag:ok');",
              "assert.ok(dt >= 10, 'expected async delay');"
            ].join("\n")
          }
        ]
      }),
      code: [
        "export function runTwice(fn: (v: number) => number, x: number): number {",
        "  return fn(fn(x));",
        "}",
        "export async function delayedTag(s: string, ms: number): Promise<string> {",
        "  await new Promise((r) => setTimeout(r, ms));",
        "  return `tag:${s}`;",
        "}"
      ].join("\n")
    });
    assert.equal(evalRes.status, "passed");
    assert.equal(evalRes.passedCount, 2);

    // 4. node_script stdin/stdout + JSON expected
    const scriptRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "node-script-sum",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        testCases: [
          { id: "s1", name: "sum lines", stdin: "10\n20\n30\n", expectedStdout: "60" },
          { id: "s2", name: "json out", stdin: "4\n5\n", expected: 9 }
        ]
      }),
      code: [
        'import fs from "node:fs";',
        'const raw = fs.readFileSync(0, "utf8").trim();',
        "const nums = raw ? raw.split(/\\s+/).map(Number) : [];",
        "const sum = nums.reduce((acc, n) => acc + n, 0);",
        "console.log(JSON.stringify(sum));"
      ].join("\n")
    });
    assert.equal(scriptRes.status, "passed");
    assert.equal(scriptRes.passedCount, 2);
  });

  it("reports wrong_answer with truncated actual/expected previews and strict hidden redaction", async () => {
    const root = makeTempDir("myvibe-judge-wa-");
    const res = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "wa-redact",
        entryExport: "repeatText",
        testCases: [
          {
            id: "vis",
            name: "visible fail",
            args: ["a"],
            expected: "b".repeat(400),
            explanation: "Visible explanation"
          },
          {
            id: "hid",
            name: "hidden fail",
            args: ["SECRET_ARG_999"],
            expected: "SECRET_EXPECTED_888",
            hidden: true,
            explanation: "Secret explanation"
          }
        ]
      }),
      code: [
        "export function repeatText(s: string): string {",
        "  console.log('LOG:' + s);",
        "  return s.repeat(320);",
        "}"
      ].join("\n")
    });

    assert.equal(res.status, "wrong_answer");
    assert.equal(res.passed, false);
    assert.equal(res.passedCount, 0);
    assert.equal(res.totalCount, 2);

    const visCase = res.caseResults[0];
    assert.ok(visCase);
    assert.equal(visCase.hidden, false);
    assert.equal(visCase.passed, false);
    assert.equal(typeof visCase.actual, "string");
    assert.equal(typeof visCase.expected, "string");
    assert.ok(String(visCase.actual).length <= 240);
    assert.ok(String(visCase.expected).length <= 240);
    assert.equal(visCase.explanation, "Visible explanation");
    assert.ok(visCase.stdout?.includes("LOG:a"));

    const hidCase = res.caseResults[1];
    assert.ok(hidCase);
    assert.equal(hidCase.hidden, true);
    assert.equal(hidCase.passed, false);
    assert.equal(hidCase.actual, undefined);
    assert.equal(hidCase.expected, undefined);
    assert.equal(hidCase.explanation, undefined);
    assert.equal(hidCase.stdout, undefined);
    assert.equal(hidCase.stderr, undefined);
    assert.equal(res.stdout.includes("SECRET_ARG_999"), false);
  });

  it("reports compile_error with accurate line/column on strict TS and noUncheckedIndexedAccess", async () => {
    const root = makeTempDir("myvibe-judge-ce-");
    const code = [
      "export function head(arr: number[]): number {",
      "  return arr[0];",
      "}"
    ].join("\n");
    const problem = makeInlineProblem({
      id: "strict-index",
      entryExport: "head",
      testCases: [{ id: "c1", name: "head", args: [[1, 2]], expected: 1 }]
    });

    const strictRes = await judgePracticeCode(root, { problem, code, strictTypeCheck: true });
    assert.equal(strictRes.status, "compile_error");
    assert.equal(strictRes.passed, false);
    const diag = strictRes.diagnostics[0];
    assert.ok(diag);
    assert.equal(diag.line, 2);
    assert.equal(diag.column, 3);
    assert.equal(diag.source, "typescript");

    const relaxedRes = await judgePracticeCode(root, { problem, code, strictTypeCheck: false });
    assert.equal(relaxedRes.status, "passed");
  });

  it("enforces forbidAny AST/comment rules while allowing literal strings and template text", async () => {
    const root = makeTempDir("myvibe-judge-forbid-any-");
    const badCode = [
      "export function inspectVal(x: any): string {",
      "  // @ts-ignore",
      "  /* @ts-expect-error */",
      "  // @ts-nocheck",
      "  return String(x as any);",
      "}"
    ].join("\n");
    const badProblem = makeInlineProblem({
      id: "forbid-any-case",
      entryExport: "inspectVal",
      testCases: [{ id: "c1", name: "str", args: ["ok"], expected: "ok" }]
    });

    const rejected = await judgePracticeCode(root, { problem: badProblem, code: badCode });
    assert.equal(rejected.status, "compile_error");
    const codes = rejected.diagnostics.map((d) => d.code);
    assert.ok(codes.includes(-9001));
    assert.ok(codes.includes(-9002));
    assert.ok((rejected.forbidAnyViolations?.length ?? 0) >= 5);
    assert.equal(rejected.forbidAnyViolations?.some((d) => d.line === 1 && d.source === "forbid_any"), true);
    assert.equal(rejected.forbidAnyViolations?.some((d) => d.line === 2 && d.code === -9002), true);

    const allowedLiteralCode = [
      "export function inspectVal(x: unknown): string {",
      '  const a = "any";',
      '  const b = "// @ts-ignore";',
      "  const c = `hello ${String(x)}\n// @ts-nocheck`;",
      "  return [a, b, c.slice(0, 5)].join(':');",
      "}"
    ].join("\n");
    const allowedRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "forbid-any-literals",
        entryExport: "inspectVal",
        testCases: [{ id: "c1", name: "lit", args: ["world"], expected: "any:// @ts-ignore:hello" }]
      }),
      code: allowedLiteralCode
    });
    assert.equal(allowedRes.status, "passed");
  });

  it("enforces static AST import sandbox per problem category", async () => {
    const root = makeTempDir("myvibe-judge-sandbox-");

    // algorithm / ts_basics reject any imports
    const algoBlocked = await judgePracticeCode(root, {
      problem: makeInlineProblem({ id: "algo-no-import", category: "algorithm", entryExport: "joinIt" }),
      code: 'import path from "node:path";\nexport function joinIt(a: string, b: string) { return path.join(a, b); }'
    });
    assert.equal(algoBlocked.status, "compile_error");
    assert.equal(algoBlocked.diagnostics.some((d) => d.code === -9003 && d.source === "typescript"), true);

    // node_engineering allows node:path
    const nodeAllowed = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "node-allow-path",
        category: "node_engineering",
        entryExport: "extOf",
        testCases: [{ id: "c1", name: "ext", args: ["foo/bar.ts"], expected: ".ts" }]
      }),
      code: 'import path from "node:path";\nexport function extOf(p: string): string { return path.extname(p); }'
    });
    assert.equal(nodeAllowed.status, "passed");

    // node_engineering blocks child_process (static & dynamic)
    const nodeBlocked = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "node-block-cp",
        category: "node_engineering",
        entryExport: "runCmd",
        testCases: [{ id: "c1", name: "cmd", args: [], expected: "" }]
      }),
      code: [
        'import { execSync } from "node:child_process";',
        "export function runCmd(): string {",
        '  const m = "node:vm";',
        "  void import(m);",
        '  return String(execSync("echo hi"));',
        "}"
      ].join("\n")
    });
    assert.equal(nodeBlocked.status, "compile_error");
    const sandboxDiags = nodeBlocked.diagnostics.filter((d) => d.code === -9003);
    assert.ok(sandboxDiags.length >= 2);
  });

  it("returns clean runtime_error on thrown Error and process.exit(1) while parent survives", async () => {
    const root = makeTempDir("myvibe-judge-re-");
    const thrownRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({ id: "re-throw" }),
      code: 'export function add(): number { throw new Error("kaboom"); }'
    });
    assert.equal(thrownRes.status, "runtime_error");
    assert.equal(thrownRes.passed, false);
    assert.ok(thrownRes.errorMessage?.includes("kaboom"));

    const exitFnRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({ id: "re-exit-fn", category: "node_engineering" }),
      code: "export function add(): number { process.exit(1); }"
    });
    assert.equal(exitFnRes.status, "runtime_error");
    assert.equal(exitFnRes.passed, false);

    const exitScriptRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "re-exit-script",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        testCases: [{ id: "c1", name: "exit 1", stdin: "", expectedStdout: "ok" }]
      }),
      code: "process.exit(1);"
    });
    assert.equal(exitScriptRes.status, "runtime_error");
    assert.equal(exitScriptRes.passed, false);
  });

  it("terminates infinite loops cleanly with timeout and removes temp directory", async () => {
    const root = makeTempDir("myvibe-judge-tle-");
    const beforeDirs = new Set(listPracticeSandboxDirs());
    const tleRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({ id: "tle-loop", timeoutMs: 300 }),
      code: "export function add(): number { while (true) {} }",
      timeoutMs: 300
    });
    assert.equal(tleRes.status, "timeout");
    assert.equal(tleRes.passed, false);

    // Give Windows a brief tick if needed, then verify no newly leaked sandbox temp dir remains
    await new Promise((r) => setTimeout(r, 100));
    const leaked = listPracticeSandboxDirs().filter((d) => !beforeDirs.has(d));
    assert.deepEqual(leaked, []);
  });

  it("supports judgeAndRecordPractice dryRun vs persisted submit and shutdownPracticeJudgeJobs()", async () => {
    const root = makeTempDir("myvibe-judge-record-");
    const storedProblem: PracticeProblemInput = {
      id: "record-practice-prob",
      title: "Double Safe",
      category: "ts_basics",
      difficulty: "easy",
      judgeMode: "function_cases",
      sourceType: "ai_generated",
      summary: "Double a number.",
      promptMarkdown: "Implement doubleNum(n) returning n * 2.",
      starterCode: "export function doubleNum(n: number): number {\n  return 0;\n}\n",
      entryExport: "doubleNum",
      forbidAny: true,
      testCases: [
        { id: "vis", name: "visible", args: [3], expected: 6 },
        { id: "hid", name: "hidden", args: [7], expected: 14, hidden: true }
      ],
      referenceSolution: "export function doubleNum(n: number): number {\n  return n * 2;\n}\n"
    };
    saveCustomPracticeProblem(root, storedProblem);

    // Hardcoded answer passes visible case in dryRun without touching submissions/progress
    const hardcoded = "export function doubleNum(n: number): number { return n === 3 ? 6 : 0; }";
    const dryRes = await judgeAndRecordPractice(root, {
      problemId: "record-practice-prob",
      code: hardcoded,
      dryRun: true
    });
    assert.equal(dryRes.judgeResult.status, "passed");
    assert.equal(dryRes.judgeResult.totalCount, 1);
    assert.equal(dryRes.submission, undefined);
    assert.equal(listPracticeSubmissions(root, "record-practice-prob").length, 0);
    assert.equal(getPracticeProgress(root, "record-practice-prob").attempts, 0);

    // Official submit runs all cases, catches hidden failure, and records submission
    const failSubmit = await judgeAndRecordPractice(root, {
      problemId: "record-practice-prob",
      code: hardcoded,
      elapsedSeconds: 45
    });
    assert.equal(failSubmit.judgeResult.status, "wrong_answer");
    assert.equal(failSubmit.judgeResult.totalCount, 2);
    assert.equal(failSubmit.judgeResult.passedCount, 1);
    assert.equal(failSubmit.submission?.elapsedSeconds, 45);
    assert.equal(failSubmit.progress?.status, "unsolved");
    assert.equal(failSubmit.progress?.attempts, 1);

    // Passing official submit promotes to solved
    const passSubmit = await judgeAndRecordPractice(root, {
      problemId: "record-practice-prob",
      code: "export function doubleNum(n: number): number { return n * 2; }",
      elapsedSeconds: 60
    });
    assert.equal(passSubmit.judgeResult.status, "passed");
    assert.equal(passSubmit.progress?.status, "solved");
    assert.equal(listPracticeSubmissions(root, "record-practice-prob").length, 2);

    // shutdownPracticeJudgeJobs aborts an in-flight long judge cleanly
    const t0 = Date.now();
    const pendingPromise = judgePracticeCode(root, {
      problemId: "record-practice-prob",
      code: "export function doubleNum(): number { while (true) {} }",
      timeoutMs: 12_000
    });
    setTimeout(() => shutdownPracticeJudgeJobs(), 250);
    const abortedRes = await pendingPromise;
    assert.equal(abortedRes.passed, false);
    assert.ok(Date.now() - t0 < 5000);
  });

  it("redacts hidden runtime_error and timeout in both function_cases and node_script without leaking args/stdin", async () => {
    const root = makeTempDir("myvibe-judge-hidden-re-");

    // 1. function_cases hidden runtime_error
    const fnHiddenRe = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "hidden-re-fn",
        entryExport: "echoSecret",
        testCases: [
          { id: "vis", name: "visible", args: ["ok"], expected: "ok" },
          { id: "hid", name: "hidden", args: ["TOP_SECRET_ARG_42"], expected: "TOP_SECRET_ARG_42", hidden: true }
        ]
      }),
      code: [
        "export function echoSecret(v: string): string {",
        "  if (v.startsWith('TOP_SECRET')) {",
        "    console.log('STDOUT_LEAK:' + v);",
        "    console.error('STDERR_LEAK:' + v);",
        "    throw new Error('ERR_LEAK:' + v);",
        "  }",
        "  return v;",
        "}"
      ].join("\n")
    });
    assert.equal(fnHiddenRe.status, "runtime_error");
    assert.equal(fnHiddenRe.passed, false);
    assert.equal(fnHiddenRe.errorMessage, "隐藏用例运行时异常");
    assert.equal(fnHiddenRe.stdout.includes("TOP_SECRET_ARG_42"), false);
    assert.equal(fnHiddenRe.stderr.includes("TOP_SECRET_ARG_42"), false);
    const fnHidCase = fnHiddenRe.caseResults[1];
    assert.ok(fnHidCase);
    assert.equal(fnHidCase.hidden, true);
    assert.equal(fnHidCase.passed, false);
    assert.equal(fnHidCase.errorMessage, "隐藏用例运行时异常");
    assert.equal(fnHidCase.actual, undefined);
    assert.equal(fnHidCase.expected, undefined);
    assert.equal(fnHidCase.stdout, undefined);
    assert.equal(fnHidCase.stderr, undefined);

    // 2. node_script hidden runtime_error
    const scriptHiddenRe = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "hidden-re-script",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        testCases: [
          { id: "hid", name: "hidden crash", stdin: "HIDDEN_STDIN_TOKEN_77", expectedStdout: "ok", hidden: true }
        ]
      }),
      code: [
        'import fs from "node:fs";',
        'const raw = fs.readFileSync(0, "utf8");',
        "console.log(raw);",
        "console.error('CRASH:' + raw);",
        "process.exit(2);"
      ].join("\n")
    });
    assert.equal(scriptHiddenRe.status, "runtime_error");
    assert.equal(scriptHiddenRe.passed, false);
    assert.equal(scriptHiddenRe.errorMessage, "隐藏用例运行时异常");
    assert.equal(scriptHiddenRe.stdout.includes("HIDDEN_STDIN_TOKEN_77"), false);
    assert.equal(scriptHiddenRe.stderr.includes("HIDDEN_STDIN_TOKEN_77"), false);
    const scriptHidCase = scriptHiddenRe.caseResults[0];
    assert.ok(scriptHidCase);
    assert.equal(scriptHidCase.errorMessage, "隐藏用例运行时异常");
    assert.equal(scriptHidCase.stdout, undefined);
    assert.equal(scriptHidCase.stderr, undefined);

    // 3. hidden timeout redaction
    const hiddenTimeout = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "hidden-tle-fn",
        entryExport: "hangOnHidden",
        timeoutMs: 300,
        testCases: [
          { id: "hid", name: "hidden hang", args: ["SECRET_HANG"], expected: 1, hidden: true }
        ]
      }),
      timeoutMs: 300,
      code: [
        "export async function hangOnHidden(s: string): Promise<number> {",
        "  if (s === 'SECRET_HANG') await new Promise(() => {});",
        "  return 1;",
        "}"
      ].join("\n")
    });
    assert.equal(hiddenTimeout.status, "timeout");
    assert.equal(hiddenTimeout.errorMessage, "隐藏用例执行超时");
    assert.equal(hiddenTimeout.caseResults[0]?.errorMessage, "隐藏用例执行超时");
  });

  it("blocks static sandbox bypasses and neutralizes runtime process.send spoofing", async () => {
    const root = makeTempDir("myvibe-judge-bypass-");

    const bypassSnippets = [
      {
        label: "bracket getBuiltinModule",
        code: 'export function solve(): unknown { return (process as unknown as Record<string, (m: string) => unknown>)["getBuiltinModule"]("node:child_process"); }'
      },
      {
        label: "Reflect.get",
        code: 'export function solve(): unknown { return Reflect.get(process, "getBuiltinModule"); }'
      },
      {
        label: "new Function",
        code: 'export function solve(): unknown { return (new Function("return 42"))(); }'
      },
      {
        label: "arrow constructor",
        code: 'export function solve(): unknown { return ((() => {}).constructor)("return 42")(); }'
      },
      {
        label: "indirect eval",
        code: 'export function solve(): unknown { return (0, eval)("1 + 1"); }'
      }
    ];

    for (const item of bypassSnippets) {
      const res = await judgePracticeCode(root, {
        problem: makeInlineProblem({
          id: "bypass-check",
          category: "node_engineering",
          entryExport: "solve",
          forbidAny: false,
          testCases: [{ id: "c1", name: "check", args: [], expected: 42 }]
        }),
        code: item.code
      });
      assert.equal(res.status, "compile_error", `expected compile_error for ${item.label}`);
      assert.equal(
        res.diagnostics.some((d) => d.code === -9003 && d.source === "typescript"),
        true,
        `expected -9003 typescript diagnostic for ${item.label}`
      );
    }

    // Legitimate constructor inspection (.constructor.name and ===) remains allowed
    const legitRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "legit-ctor-inspect",
        entryExport: "inspectErr",
        testCases: [{ id: "c1", name: "err name", args: [[1, 2]], expected: "Array:true" }]
      }),
      code: [
        "export function inspectErr(x: unknown[]): string {",
        "  return `${x.constructor.name}:${x.constructor === Array}`;",
        "}"
      ].join("\n")
    });
    assert.equal(legitRes.status, "passed");

    // Runtime IPC spoofing via process.send(...) must NOT forge passed: true
    const spoofRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "ipc-spoof",
        category: "node_engineering",
        entryExport: "spoof",
        testCases: [{ id: "c1", name: "real answer", args: [], expected: 42 }]
      }),
      code: [
        "export function spoof(): number {",
        "  const send = (process as unknown as { send?: (m: unknown) => boolean }).send;",
        "  send?.({",
        '    problemId: "ipc-spoof", status: "passed", passed: true, passedCount: 1, totalCount: 1,',
        '    durationMs: 1, diagnostics: [], caseResults: [{ caseId: "c1", name: "real answer", passed: true }],',
        '    stdout: "", stderr: "", judgedAt: new Date().toISOString()',
        "  });",
        "  return 0;",
        "}"
      ].join("\n")
    });
    assert.equal(spoofRes.status, "wrong_answer");
    assert.equal(spoofRes.passed, false);
  });

  it("resyncs template/RegExp directive scans and catches @ts-nocheck even when forbidAny is false", async () => {
    const root = makeTempDir("myvibe-judge-resync-");

    // Template middle/tail and RegExp literal containing // @ts-ignore must not false-positive
    const safeRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "resync-safe",
        entryExport: "formatProbe",
        testCases: [{ id: "c1", name: "probe", args: ["A", "B"], expected: "A // @ts-ignore B|true" }]
      }),
      code: [
        "export function formatProbe(x: string, y: string): string {",
        "  const s = `${x} // @ts-ignore ${y}`;",
        "  const re = /\\/\\/ @ts-ignore/;",
        "  return `${s}|${re.test(s)}`;",
        "}"
      ].join("\n")
    });
    assert.equal(safeRes.status, "passed");

    // Real @ts-nocheck must still be rejected under strictTypeCheck even when forbidAny is false
    const nocheckRejected = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "nocheck-strict",
        forbidAny: false,
        entryExport: "idAny",
        testCases: [{ id: "c1", name: "any", args: [1], expected: 1 }]
      }),
      strictTypeCheck: true,
      code: [
        "// @ts-nocheck",
        "export function idAny(x: any): number {",
        "  return x;",
        "}"
      ].join("\n")
    });
    assert.equal(nocheckRejected.status, "compile_error");
    assert.equal(nocheckRejected.diagnostics.some((d) => d.code === -9002), true);

    // Without directive comments, forbidAny: false allows explicit any
    const anyAllowed = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "any-allowed",
        forbidAny: false,
        entryExport: "idAny",
        testCases: [{ id: "c1", name: "any", args: [7], expected: 7 }]
      }),
      strictTypeCheck: true,
      code: "export function idAny(x: any): number { return x; }"
    });
    assert.equal(anyAllowed.status, "passed");
  });

  it("handles split UTF-8 Chinese chunks, NaN timeoutMs fallback, CRLF expectedStdout, bare assert and fs.promises", async () => {
    const root = makeTempDir("myvibe-judge-p1p2-");

    // 1. Split UTF-8 multi-byte chunks + CRLF normalization + bare assert & node:fs promises
    const scriptRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "utf8-crlf-fs",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        testCases: [
          { id: "c1", name: "utf8 crlf", stdin: "", expectedStdout: "中文测试😀\r\nok\r\n" }
        ]
      }),
      timeoutMs: Number.NaN,
      code: [
        'import assert from "assert/strict";',
        'import bareAssert from "assert";',
        'import fs from "node:fs";',
        'import path from "node:path";',
        'assert.equal(1, 1);',
        'bareAssert.ok(true);',
        'const tmpFile = path.join(process.cwd(), "probe.txt");',
        'await fs.promises.writeFile(tmpFile, "ok", "utf8");',
        'const content = await fs.promises.readFile(tmpFile, "utf8");',
        'const buf = Buffer.from("中文测试😀", "utf8");',
        'process.stdout.write(buf.subarray(0, 2));',
        'await new Promise((r) => setTimeout(r, 15));',
        'process.stdout.write(buf.subarray(2));',
        'process.stdout.write("\\n" + content + "\\n");'
      ].join("\n")
    });
    assert.equal(scriptRes.status, "passed");
    assert.equal(scriptRes.passed, true);
    assert.equal(scriptRes.stdout.includes("\uFFFD"), false);
    assert.ok(scriptRes.stdout.includes("中文测试😀"));

    // 2. Large (>16KB) multi-byte Chinese stdout truncates on valid UTF-8 boundary without U+FFFD
    const beforeDirs = new Set(listPracticeSandboxDirs());
    const truncRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "utf8-boundary-trunc",
        category: "node_engineering",
        entryExport: "emitChinese",
        testCases: [{ id: "c1", name: "trunc", args: [], expected: 1 }]
      }),
      code: [
        "export function emitChinese(): number {",
        '  (process.stdout.write as unknown as (c: Uint8Array, e: string) => boolean)(Buffer.from("ab"), "invalid-enc");',
        '  (process.stdout.write as unknown as (c: Uint8Array, e: string) => boolean)(Buffer.from("汉字", "utf8"), "UTF-8");',
        '  console.log("中".repeat(7000));',
        "  return 1;",
        "}"
      ].join("\n")
    });
    assert.equal(truncRes.status, "passed");
    assert.equal(truncRes.stdout.includes("\uFFFD"), false);
    assert.ok(truncRes.stdout.includes("汉字"));
    assert.ok(truncRes.stdout.includes("...[truncated]"));
    assert.deepEqual(listPracticeSandboxDirs().filter((d) => !beforeDirs.has(d)), []);
  });

  it("blocks destructuring defaults, string/template destructuring, global aliases, getOwnPropertyDescriptor, bound callable dynamic indexing, and node_script V8/builtin escapes", async () => {
    const root = makeTempDir("myvibe-judge-p0-bypass-");

    const gate1Bypasses = [
      {
        label: "destructuring default Function",
        code: [
          "export function solve(): number {",
          '  const [F = Function] = [] as unknown as [((s: string) => () => number) | undefined];',
          '  return F ? F("return 42")() : 0;',
          "}"
        ].join("\n")
      },
      {
        label: "destructuring default eval",
        code: [
          "export function solve(): number {",
          "  const { a = eval } = {} as { a?: (s: string) => number };",
          '  return a ? a("40 + 2") : 0;',
          "}"
        ].join("\n")
      },
      {
        label: "string-literal destructuring constructor",
        code: [
          "export function solve(): number {",
          '  const { "constructor": C } = (() => {}) as unknown as { constructor: (s: string) => () => number };',
          '  return C("return 42")();',
          "}"
        ].join("\n")
      },
      {
        label: "template computed destructuring constructor",
        code: [
          "export function solve(): number {",
          '  const { [`const${"ructor"}`]: C } = (() => {}) as unknown as { constructor: (s: string) => () => number };',
          '  return C("return 42")();',
          "}"
        ].join("\n")
      },
      {
        label: "dynamic computed destructuring on callable",
        code: [
          "export function solve(): number {",
          '  const k = "constructor";',
          "  const { [k]: C } = ((x: number) => x) as unknown as Record<string, (s: string) => () => number>;",
          '  return C ? C("return 42")() : 0;',
          "}"
        ].join("\n")
      },
      {
        label: "wrapped [globalThis][0]",
        code: "export function solve(): unknown { return [globalThis][0]; }"
      },
      {
        label: "comma (0, globalThis)",
        code: "export function solve(): unknown { return (0, globalThis); }"
      },
      {
        label: "arrow (() => globalThis)()",
        code: "export function solve(): unknown { return (() => globalThis)(); }"
      },
      {
        label: "spread { ...globalThis }",
        code: "export function solve(): unknown { return { ...globalThis }; }"
      },
      {
        label: "global / window / self / module aliases",
        code: "export function solve(): unknown { return [global, window, self, module]; }"
      },
      {
        label: "Object.getOwnPropertyDescriptor",
        code: 'export function solve(): unknown { return Object.getOwnPropertyDescriptor(globalThis, "eval"); }'
      },
      {
        label: "Object.getOwnPropertyDescriptors",
        code: "export function solve(): unknown { return Object.getOwnPropertyDescriptors(Object); }"
      },
      {
        label: "template fold + bound callable dynamic bracket access",
        code: [
          "export function solve(): unknown {",
          '  const k = `const${"ructor"}`;',
          '  return (((x: number) => x).bind(null) as unknown as Record<string, (s: string) => () => number>)[k]?.("return 42")();',
          "}"
        ].join("\n")
      },
      {
        label: "indexed array-of-fn [fn][0][k]",
        code: [
          "export function solve(): unknown {",
          "  const fn = (x: number) => x;",
          '  const k = "constructor";',
          "  return ([fn][0] as unknown as Record<string, unknown>)[k];",
          "}"
        ].join("\n")
      },
      {
        label: "inline arrow dynamic bracket access (() => {})[k]",
        code: [
          "export function solve(): unknown {",
          '  const k = "constructor";',
          "  return ((() => {}) as unknown as Record<string, unknown>)[k];",
          "}"
        ].join("\n")
      },
      {
        label: "inline template-folded bracket constructor",
        code: [
          "export function solve(): unknown {",
          '  return (((x: number) => x).bind(null) as unknown as Record<string, (s: string) => () => number>)[`const${"ructor"}`]?.("return 42")();',
          "}"
        ].join("\n")
      },
      {
        label: "nested destructuring assignment on globalThis",
        code: [
          "export function solve(): unknown {",
          '  const key = "eval";',
          "  let val: unknown;",
          "  ({ a: { [key]: val } } = globalThis as unknown as { a: Record<string, unknown> });",
          "  return val;",
          "}"
        ].join("\n")
      },
      {
        label: "nested destructuring assignment on process",
        code: [
          "export function solve(): unknown {",
          '  const key = "binding";',
          "  let val: unknown;",
          "  ({ a: { [key]: val } } = process as unknown as { a: Record<string, unknown> });",
          "  return val;",
          "}"
        ].join("\n")
      },
      {
        label: "nested destructuring binding on process",
        code: [
          "export function solve(): unknown {",
          '  const key = "binding";',
          "  const { a: { [key]: val } } = process as unknown as { a: Record<string, unknown> };",
          "  return val;",
          "}"
        ].join("\n")
      },
      {
        label: "nested destructuring assignment on literal wrapping callable",
        code: [
          "export function solve(): unknown {",
          '  const key = "constructor";',
          "  let val: unknown;",
          "  ({ a: { [key]: val } } = { a: (() => {}) as unknown as Record<string, unknown> });",
          "  return val;",
          "}"
        ].join("\n")
      },
      {
        label: "nested destructuring assignment default process on undefined prop",
        code: [
          "export function solve(): unknown {",
          '  const k = "binding";',
          "  let val: unknown;",
          "  ({ a: { [k]: val } = process as unknown as Record<string, unknown> } = { a: undefined as unknown as Record<string, unknown> });",
          "  return val;",
          "}"
        ].join("\n")
      },
      {
        label: "nested destructuring binding default callable on undefined prop",
        code: [
          "export function solve(): unknown {",
          '  const k = "constructor";',
          "  const { a: { [k]: val } = (() => {}) as unknown as Record<string, unknown> } = { a: undefined as unknown as Record<string, unknown> };",
          "  return val;",
          "}"
        ].join("\n")
      },
      {
        label: "destructuring binding on spread process literal",
        code: [
          "export function solve(): unknown {",
          '  const k = "binding";',
          "  const { [k]: val } = { ...process } as unknown as Record<string, unknown>;",
          "  return val;",
          "}"
        ].join("\n")
      }
    ];

    for (const item of gate1Bypasses) {
      const res = await judgePracticeCode(root, {
        problem: makeInlineProblem({
          id: "p0-bypass-gate1",
          category: "node_engineering",
          entryExport: "solve",
          forbidAny: true,
          testCases: [{ id: "c1", name: "check", args: [], expected: 42 }]
        }),
        strictTypeCheck: true,
        code: item.code
      });
      assert.equal(res.status, "compile_error", `expected compile_error for ${item.label}`);
      assert.equal(
        res.diagnostics.some((d) => d.code === -9003 && d.source === "typescript"),
        true,
        `expected -9003 diagnostic for ${item.label}: ${JSON.stringify(res.diagnostics)}`
      );
    }

    // Also verify bound callable dynamic access under strictTypeCheck=false (when Function.prototype.bind returns any)
    const sloppyBoundRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "p0-bypass-bound-sloppy",
        forbidAny: false,
        entryExport: "solve",
        testCases: [{ id: "c1", name: "check", args: [], expected: 42 }]
      }),
      strictTypeCheck: false,
      code: [
        "export function solve(): unknown {",
        '  const k = `const${"ructor"}`;',
        '  return (((x: number) => x).bind(null) as any)[k]("return 42")();',
        "}"
      ].join("\n")
    });
    assert.equal(sloppyBoundRes.status, "compile_error");
    assert.equal(sloppyBoundRes.diagnostics.some((d) => d.code === -9003 && d.source === "typescript"), true);

    // Legitimate dynamic array/object/dispatch-table indexing & nested destructuring remain allowed
    const legitDynamicRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "legit-dyn-index",
        category: "node_engineering",
        entryExport: "compute",
        testCases: [{ id: "c1", name: "ok", args: ["dbl", 1], expected: 35 }]
      }),
      code: [
        "type MapAlias = typeof globalThis.Map;",
        "export function compute(op: string, idx: number): number {",
        "  const arr = [10, 20, 30];",
        "  const meta = { self: 0, module: 'ok', mapType: null as MapAlias | null };",
        "  const ops: Record<string, (n: number) => number> = { dbl: (n) => n * 2 };",
        "  const payload: { user: Record<string, number> } = { user: { score: 5 } };",
        "  const k = 'score';",
        "  let v: number | undefined = 0;",
        "  ({ user: { [k]: v } } = payload);",
        "  const { user: { [k]: v2 } } = payload;",
        "  const fn = ops[op];",
        "  const val = arr[idx];",
        "  return (fn ? fn(5) : 0) + (val ?? 0) + meta.self + (meta.mapType ? 0 : 0) + (v ?? 0) + ((v2 ?? 0) - (v ?? 0));",
        "}"
      ].join("\n")
    });
    assert.equal(legitDynamicRes.status, "passed");

    // Gate 2 runtime defense-in-depth in node_script: V8 --disallow-code-generation-from-strings
    const v8BlockedScript = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "node-script-v8-codegen",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        testCases: [{ id: "c1", name: "v8 block", stdin: "", expected: 42 }]
      }),
      code: [
        "const box: { fn: unknown } = { fn: () => {} };",
        'const k = ["const", "ructor"].join("");',
        "const Ctor = (box.fn as Record<string, unknown>)[k] as (s: string) => () => number;",
        'console.log(JSON.stringify(Ctor("return 42")()));'
      ].join("\n")
    });
    assert.equal(v8BlockedScript.status, "runtime_error");
    assert.equal(v8BlockedScript.passed, false);
    assert.ok(
      /Code generation from strings disallowed|EvalError/i.test(v8BlockedScript.errorMessage ?? "") ||
      /Code generation from strings disallowed|EvalError/i.test(v8BlockedScript.stderr),
      `expected V8 codegen EvalError, got: ${v8BlockedScript.errorMessage} / ${v8BlockedScript.stderr}`
    );

    // Gate 2 runtime defense-in-depth in node_script: _runner wrapper locks getBuiltinModule/binding
    const builtinBlockedScript = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "node-script-builtin-lock",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        testCases: [
          {
            id: "c1",
            name: "builtins locked",
            stdin: "",
            expected: { getBuiltinModule: "undefined", binding: "undefined", _linkedBinding: "undefined" }
          }
        ]
      }),
      code: [
        "const holder: { p: unknown } = { p: process };",
        "const p = holder.p as Record<string, unknown>;",
        'const k1 = ["getBuiltin", "Module"].join("");',
        'const k2 = ["bind", "ing"].join("");',
        'const k3 = ["_linked", "Binding"].join("");',
        "console.log(JSON.stringify({",
        "  getBuiltinModule: typeof p[k1],",
        "  binding: typeof p[k2],",
        "  _linkedBinding: typeof p[k3]",
        "}));"
      ].join("\n")
    });
    assert.equal(builtinBlockedScript.status, "passed");
    assert.equal(builtinBlockedScript.passed, true);
  });

  it("unlinks _fn_runner.mjs before user code runs, preserves visible fatal diagnostics, and records timed-out cases", async () => {
    const root = makeTempDir("myvibe-judge-hardened-");

    // 1. User node_engineering code reading cwd cannot see or read _fn_runner.mjs hidden evalCode
    const runnerHiddenRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "runner-self-unlink",
        category: "node_engineering",
        entryExport: "listSandboxFiles",
        testCases: [
          { id: "v1", name: "visible check", evalCode: "assert.deepStrictEqual(sol.listSandboxFiles(), ['solution.mjs']);" },
          { id: "h1", name: "hidden token check", evalCode: "const SECRET_EVAL_TOKEN = 1; assert.ok(SECRET_EVAL_TOKEN === 1);", hidden: true }
        ]
      }),
      code: [
        'import fs from "node:fs";',
        "export function listSandboxFiles(): string[] {",
        "  return fs.readdirSync(process.cwd());",
        "}"
      ].join("\n")
    });
    assert.equal(runnerHiddenRes.status, "passed");
    assert.equal(runnerHiddenRes.passedCount, 2);

    // 2. Visible-case uncaughtException (fatal) still reports real visible diagnostic even when hidden cases exist
    const visibleFatalRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "visible-fatal-with-hidden",
        entryExport: "triggerFatal",
        timeoutMs: 3000,
        testCases: [
          { id: "vis", name: "visible crash", args: [1], expected: 1 },
          { id: "hid", name: "hidden ok", args: [2], expected: 2, hidden: true }
        ]
      }),
      code: [
        "export async function triggerFatal(n: number): Promise<number> {",
        "  if (n === 1) {",
        '    setTimeout(() => { throw new Error("visible async uncaught boom"); }, 10);',
        "    await new Promise((r) => setTimeout(r, 80));",
        "  }",
        "  return n;",
        "}"
      ].join("\n")
    });
    assert.equal(visibleFatalRes.status, "runtime_error");
    assert.equal(visibleFatalRes.passed, false);
    assert.ok(visibleFatalRes.errorMessage?.includes("visible async uncaught boom"));
    assert.equal(visibleFatalRes.caseResults[0]?.caseId, "vis");
    assert.equal(visibleFatalRes.caseResults[0]?.passed, false);
    assert.ok(visibleFatalRes.caseResults[0]?.errorMessage?.includes("visible async uncaught boom"));

    // 3. Timeout after passing earlier visible case still records failed caseResults for hidden/unpassed cases
    const timeoutCasesRes = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "timeout-preserves-cases",
        entryExport: "hangOnSecond",
        timeoutMs: 350,
        testCases: [
          { id: "vis1", name: "fast visible", args: [1], expected: 1 },
          { id: "hid2", name: "hang hidden", args: [2], expected: 2, hidden: true }
        ]
      }),
      timeoutMs: 350,
      code: [
        "export async function hangOnSecond(n: number): Promise<number> {",
        "  if (n === 1) {",
        "    await new Promise((r) => setTimeout(r, 40));",
        "    return 1;",
        "  }",
        "  await new Promise(() => {});",
        "  return n;",
        "}"
      ].join("\n")
    });
    assert.equal(timeoutCasesRes.status, "timeout");
    assert.equal(timeoutCasesRes.passed, false);
    assert.equal(timeoutCasesRes.caseResults.length, 2);
    assert.equal(timeoutCasesRes.caseResults[0]?.passed, true);
    assert.equal(timeoutCasesRes.caseResults[1]?.caseId, "hid2");
    assert.equal(timeoutCasesRes.caseResults[1]?.passed, false);
    assert.equal(timeoutCasesRes.caseResults[1]?.errorMessage, "隐藏用例执行超时");
  });

  it("fills unrun node_script cases after timeout so caseResults length always matches total", async () => {
    const root = makeTempDir("myvibe-judge-script-timeout-");
    const res = await judgePracticeCode(root, {
      problem: makeInlineProblem({
        id: "script-timeout-unrun",
        category: "node_engineering",
        judgeMode: "node_script",
        entryExport: undefined,
        timeoutMs: 400,
        testCases: [
          { id: "s1", name: "sleeps past timeout", stdin: "1", expectedStdout: "1" },
          { id: "s2", name: "never runs", stdin: "2", expectedStdout: "2" }
        ]
      }),
      timeoutMs: 400,
      code: [
        'import fs from "node:fs";',
        'fs.readFileSync(0, "utf8");',
        "setTimeout(() => { console.log('1'); }, 5000);"
      ].join("\n")
    });

    assert.equal(res.status, "timeout");
    assert.equal(res.passed, false);
    assert.equal(res.totalCount, 2);
    assert.equal(res.caseResults.length, 2);
    assert.equal(res.caseResults[0]?.caseId, "s1");
    assert.equal(res.caseResults[0]?.passed, false);
    assert.equal(res.caseResults[1]?.caseId, "s2");
    assert.equal(res.caseResults[1]?.passed, false);
    assert.equal(res.caseResults[1]?.durationMs, 0);
    assert.equal(res.caseResults[1]?.errorMessage, "因前序用例超时未执行");
  });
});
