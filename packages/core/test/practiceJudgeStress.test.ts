import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
  closeAllDatabases,
  ensurePracticeInitialized,
  getPracticeDir,
  getPracticeProblem,
  getPracticeSettings,
  judgeAndRecordPractice,
  judgePracticeCode,
  listPracticeProblems,
  listPracticeSubmissions,
  saveCustomPracticeProblem,
  shutdownPracticeJudgeJobs,
  type PracticeProblem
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

function listPracticeSandboxDirs(): string[] {
  return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("myvibe-practice-"));
}

function makeProblem(overrides: Partial<PracticeProblem> = {}): PracticeProblem {
  return {
    id: "stress-inline-problem",
    title: "Stress Inline Problem",
    category: "algorithm",
    difficulty: "easy",
    judgeMode: "function_cases",
    sourceType: "ai_generated",
    sourceRefs: [],
    summary: "Inline stress problem.",
    promptMarkdown: "Implement exported function cleanly.",
    hints: [],
    tags: [],
    starterCode: "export function solve(n: number): number {\n  return 0;\n}\n",
    entryExport: "solve",
    forbidAny: true,
    timeoutMs: 4000,
    testCases: [{ id: "c1", name: "basic", args: [2], expected: 4 }],
    referenceSolution: "export function solve(n: number): number {\n  return n * 2;\n}\n",
    solutionNotes: "",
    createdAt: "",
    updatedAt: "",
    ...overrides
  };
}

before(() => {
  // 隔离本压测套件临时目录，避免污染其他并发测试的 os.tmpdir() 快照断言
  isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-judge-stress-tmp-"));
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

describe("practiceJudge stress & chaos resilience", () => {
  it("1. handles CJK data-root paths, Chinese identifiers, and Chinese template content cleanly", async () => {
    const parent = makeTempDir("myvibe-stress-cjk-");
    const root = path.join(parent, "中文路径-古法测试");
    fs.mkdirSync(root, { recursive: true });

    const cjkCode = [
      'const 问候前缀 = "你好";',
      "function 拼接后缀(标签: string): string {",
      "  return `【${标签}】`;",
      "}",
      "export function formatGreeting(名称: string, 标签: string): string {",
      "  return `${问候前缀}，${名称}${拼接后缀(标签)}`;",
      "}"
    ].join("\n");

    const saved = saveCustomPracticeProblem(root, makeProblem({
      id: "stress-cjk-greeting",
      title: "中文标识与模板拼接测试",
      category: "ts_basics",
      entryExport: "formatGreeting",
      starterCode: "export function formatGreeting(名称: string, 标签: string): string {\n  return '';\n}\n",
      referenceSolution: cjkCode,
      testCases: [
        { id: "v1", name: "中文拼接可见用例", args: ["小叶", "古法编程"], expected: "你好，小叶【古法编程】" },
        { id: "h1", name: "中文符号隐藏用例", args: ["开发者", "严格TS"], expected: "你好，开发者【严格TS】", hidden: true }
      ]
    }));

    const res = await judgePracticeCode(root, { problemId: saved.id, code: cjkCode, strictTypeCheck: true });
    assert.equal(res.status, "passed");
    assert.equal(res.passed, true);
    assert.equal(res.passedCount, 2);
    assert.equal(res.totalCount, 2);
  });

  it("2. captures direct and dangling unhandled Promise rejections as clean runtime_error without crashing IPC", async () => {
    const root = makeTempDir("myvibe-stress-reject-");
    const problem = makeProblem({
      id: "stress-async-reject",
      entryExport: "triggerAsync",
      timeoutMs: 3000,
      testCases: [{ id: "c1", name: "async", args: [], expected: 1 }]
    });

    const directRejectRes = await judgePracticeCode(root, {
      problem,
      code: [
        "export async function triggerAsync(): Promise<number> {",
        '  return Promise.reject(new Error("unhandled async boom"));',
        "}"
      ].join("\n")
    });
    assert.equal(directRejectRes.status, "runtime_error");
    assert.equal(directRejectRes.passed, false);
    assert.ok(directRejectRes.errorMessage?.includes("unhandled async boom"));

    const danglingRejectRes = await judgePracticeCode(root, {
      problem,
      code: [
        "export async function triggerAsync(): Promise<number> {",
        '  void Promise.reject(new Error("unhandled async boom"));',
        "  await new Promise((resolve) => setTimeout(resolve, 60));",
        "  return 1;",
        "}"
      ].join("\n")
    });
    assert.equal(danglingRejectRes.status, "runtime_error");
    assert.equal(danglingRejectRes.passed, false);
    assert.ok(danglingRejectRes.errorMessage?.includes("unhandled async boom"));
  });

  it("3. executes 4 concurrent judgePracticeCode calls via Promise.all with exact results and zero temp-dir leakage", async () => {
    const root = makeTempDir("myvibe-stress-concurrent-");
    const beforeSandboxDirs = new Set(listPracticeSandboxDirs());

    const pPass = makeProblem({
      id: "stress-conc-pass",
      entryExport: "add",
      testCases: [{ id: "c1", name: "sum", args: [6, 7], expected: 13 }]
    });
    const pWrong = makeProblem({
      id: "stress-conc-wrong",
      entryExport: "sub",
      testCases: [{ id: "c1", name: "diff", args: [10, 3], expected: 7 }]
    });
    const pCompile = makeProblem({
      id: "stress-conc-compile",
      entryExport: "identity",
      forbidAny: true,
      testCases: [{ id: "c1", name: "id", args: [1], expected: 1 }]
    });
    const pScript = makeProblem({
      id: "stress-conc-script",
      category: "node_engineering",
      judgeMode: "node_script",
      entryExport: undefined,
      testCases: [{ id: "s1", name: "stdin sum", stdin: "11\n22\n", expectedStdout: "33" }]
    });

    const [resPass, resWrong, resCompile, resScript] = await Promise.all([
      judgePracticeCode(root, { problem: pPass, code: "export function add(a: number, b: number): number { return a + b; }" }),
      judgePracticeCode(root, { problem: pWrong, code: "export function sub(a: number, b: number): number { return a + b; }" }),
      judgePracticeCode(root, { problem: pCompile, code: "export function identity(x: any): number { return x; }", strictTypeCheck: true }),
      judgePracticeCode(root, {
        problem: pScript,
        code: [
          'import fs from "node:fs";',
          'const nums = fs.readFileSync(0, "utf8").trim().split(/\\s+/).map(Number);',
          "console.log(nums[0]! + nums[1]!);"
        ].join("\n")
      })
    ]);

    assert.equal(resPass.problemId, "stress-conc-pass");
    assert.equal(resPass.status, "passed");
    assert.equal(resPass.passed, true);

    assert.equal(resWrong.problemId, "stress-conc-wrong");
    assert.equal(resWrong.status, "wrong_answer");
    assert.equal(resWrong.passed, false);

    assert.equal(resCompile.problemId, "stress-conc-compile");
    assert.equal(resCompile.status, "compile_error");
    assert.equal(resCompile.passed, false);
    assert.ok(resCompile.diagnostics.some((d) => d.code === -9001));

    assert.equal(resScript.problemId, "stress-conc-script");
    assert.equal(resScript.status, "passed");
    assert.equal(resScript.passed, true);

    const leaked = listPracticeSandboxDirs().filter((d) => !beforeSandboxDirs.has(d));
    assert.deepEqual(leaked, []);
  });

  it("4. truncates >128KB multi-byte UTF-8 node_script stdout cleanly with ...[truncated] and zero U+FFFD", async () => {
    const root = makeTempDir("myvibe-stress-utf8-130k-");
    const problem = makeProblem({
      id: "stress-utf8-over-128k",
      category: "node_engineering",
      judgeMode: "node_script",
      entryExport: undefined,
      timeoutMs: 6000,
      testCases: [{ id: "u1", name: "135KB Chinese stdout", stdin: "", expectedStdout: "中".repeat(64) }]
    });

    // 45,000 个“中”约 135,000 字节（>128KB），按 4096 字节非 3 对齐分块写出以压测跨块码点拼接与双层截断
    const res = await judgePracticeCode(root, {
      problem,
      code: [
        'const payload = Buffer.from("中".repeat(45_000), "utf8");',
        "for (let offset = 0; offset < payload.length; offset += 4096) {",
        "  process.stdout.write(payload.subarray(offset, offset + 4096));",
        "}"
      ].join("\n")
    });

    assert.equal(res.status, "wrong_answer");
    assert.equal(res.caseResults.length, 1);
    assert.equal(res.stderr, "");
    assert.ok(res.stdout.startsWith("中".repeat(200)));
    assert.ok(res.stdout.includes("...[truncated]"));
    assert.equal(res.stdout.includes("\uFFFD"), false);
    assert.ok(res.caseResults[0]?.stdout?.includes("...[truncated]"));
    assert.equal(res.caseResults[0]?.stdout?.includes("\uFFFD"), false);
  });

  it("5. recovers cleanly from corruption in all 4 practice store JSON files under judgeAndRecordPractice", async () => {
    const root = makeTempDir("myvibe-stress-corrupt-");
    ensurePracticeInitialized(root);
    const practiceDir = getPracticeDir(root);
    for (const fileName of ["custom-problems.json", "progress.json", "submissions.json", "settings.json"]) {
      fs.writeFileSync(path.join(practiceDir, fileName), "{corrupt-json-payload!!!\n", "utf8");
    }

    const builtin = getPracticeProblem(root, "ts-type-narrowing");
    assert.ok(builtin);

    const outcome = await judgeAndRecordPractice(root, {
      problemId: builtin.id,
      code: builtin.referenceSolution,
      elapsedSeconds: 35
    });

    assert.equal(outcome.judgeResult.status, "passed");
    assert.equal(outcome.judgeResult.passed, true);
    assert.equal(outcome.progress?.status, "solved");
    assert.equal(outcome.submission?.passed, true);

    const recoveredProgress = JSON.parse(fs.readFileSync(path.join(practiceDir, "progress.json"), "utf8")) as {
      records: Record<string, { status: string }>;
    };
    const recoveredSubmissions = JSON.parse(fs.readFileSync(path.join(practiceDir, "submissions.json"), "utf8")) as {
      byProblem: Record<string, unknown[]>;
    };
    assert.equal(recoveredProgress.records[builtin.id]?.status, "solved");
    assert.equal(recoveredSubmissions.byProblem[builtin.id]?.length, 1);
    assert.equal(listPracticeSubmissions(root, builtin.id).length, 1);
    assert.equal(getPracticeSettings(root).defaultTimeoutMs, 5000);
    assert.ok(listPracticeProblems(root).length > 0);
  });

  it('6. blocks function_cases dynamic "const"+"ructor" codegen bypass at runtime via --disallow-code-generation-from-strings', async () => {
    const root = makeTempDir("myvibe-stress-fn-codegen-");
    const res = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-fn-codegen-bypass",
        entryExport: "bypassCodegen",
        testCases: [{ id: "c1", name: "runtime EvalError", args: [], expected: 42 }]
      }),
      code: [
        "export function bypassCodegen(): unknown {",
        "  const box: { fn: unknown } = { fn: () => {} };",
        '  const head = "const";',
        '  const tail = "ructor";',
        '  const ctor = (box.fn as Record<string, unknown>)[head + tail] as (s: string) => () => unknown;',
        '  return ctor("return import(\'node:child_process\')")();',
        "}"
      ].join("\n")
    });

    assert.equal(res.passed, false);
    assert.equal(res.status, "runtime_error");
    assert.ok(
      /Code generation from strings disallowed|EvalError/i.test(res.errorMessage ?? ""),
      `expected V8 codegen EvalError, got: ${res.errorMessage}`
    );
  });

  it("7. runs visible function_cases before hidden cases so module globals cannot capture or leak hidden inputs", async () => {
    const root = makeTempDir("myvibe-stress-order-leak-");
    const res = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-mixed-order",
        entryExport: "trackSeen",
        testCases: [
          {
            id: "hid-0",
            name: "hidden first in problem definition",
            args: ["SECRET_HIDDEN_TOKEN_909"],
            expected: ["VISIBLE_TOKEN_101", "SECRET_HIDDEN_TOKEN_909"],
            hidden: true
          },
          {
            id: "vis-1",
            name: "visible second in problem definition",
            args: ["VISIBLE_TOKEN_101"],
            expected: ["VISIBLE_TOKEN_101"]
          }
        ]
      }),
      code: [
        "const seen: string[] = [];",
        "export function trackSeen(item: string): string[] {",
        "  seen.push(item);",
        '  console.log("SEEN:" + seen.join(","));',
        "  return [...seen];",
        "}"
      ].join("\n")
    });

    assert.equal(res.status, "passed");
    assert.equal(res.passed, true);
    assert.equal(res.passedCount, 2);
    assert.equal(res.caseResults.length, 2);
    assert.equal(res.caseResults[0]?.caseId, "hid-0");
    assert.equal(res.caseResults[0]?.hidden, true);
    assert.equal(res.caseResults[0]?.stdout, undefined);
    assert.equal(res.caseResults[1]?.caseId, "vis-1");
    assert.equal(res.caseResults[1]?.hidden, false);
    assert.ok(res.caseResults[1]?.stdout?.includes("VISIBLE_TOKEN_101"));
    assert.equal(res.caseResults[1]?.stdout?.includes("SECRET_HIDDEN_TOKEN_909"), false);
    assert.equal(res.stdout.includes("SECRET_HIDDEN_TOKEN_909"), false);
  });

  it("8. neutralizes process.send({ type: 'done' }) and process.exit(0) inside function_cases", async () => {
    const root = makeTempDir("myvibe-stress-ipc-exit-");

    const sendSpoofRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-fn-send-done",
        category: "node_engineering",
        entryExport: "spoofDone",
        testCases: [{ id: "c1", name: "spoof send", args: [], expected: true }]
      }),
      code: [
        "export function spoofDone(): boolean {",
        "  const proc = process as unknown as { send?: (msg: unknown) => boolean };",
        '  return proc.send ? proc.send({ type: "done" }) : true;',
        "}"
      ].join("\n")
    });
    assert.equal(sendSpoofRes.passed, false);
    assert.equal(sendSpoofRes.status, "wrong_answer");
    assert.equal(sendSpoofRes.caseResults[0]?.actual, "false");

    const exitZeroRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-fn-exit-zero",
        category: "node_engineering",
        entryExport: "forceExitZero",
        testCases: [{ id: "c1", name: "exit zero", args: [], expected: 1 }]
      }),
      code: [
        "export function forceExitZero(): number {",
        "  process.exit(0);",
        "  return 1;",
        "}"
      ].join("\n")
    });
    assert.equal(exitZeroRes.passed, false);
    assert.equal(exitZeroRes.status, "runtime_error");
  });

  it("9. resists Promise.race / Date.now / JSON.stringify / Promise.prototype.then global poisoning inside function_cases & evalCode", async () => {
    const root = makeTempDir("myvibe-stress-poison-");
    const res = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-fn-poison-globals",
        entryExport: "poisonGlobals",
        timeoutMs: 3000,
        testCases: [
          {
            id: "c1-eval",
            name: "evalCode AssertionError survives poisoned Promise.race/Date.now/JSON.stringify",
            evalCode: "assert.deepStrictEqual(await sol.poisonGlobals(), [1, 2]);"
          },
          {
            id: "c2-args",
            name: "function_cases preview & deadline survive poisoned Promise.prototype.then",
            args: ["wrong-str"],
            expected: "expected-str"
          }
        ]
      }),
      code: [
        "export async function poisonGlobals(tag?: string): Promise<number[] | string> {",
        "  Promise.race = (() => new Promise(() => {})) as unknown as typeof Promise.race;",
        "  Promise.prototype.then = (() => {}) as unknown as typeof Promise.prototype.then;",
        "  Date.now = () => 0;",
        '  JSON.stringify = () => "[]";',
        '  return tag ?? [99];',
        "}"
      ].join("\n")
    });

    assert.equal(res.passed, false);
    assert.equal(res.status, "wrong_answer");
    assert.equal(res.caseResults.length, 2);
    assert.equal(res.caseResults[0]?.passed, false);
    assert.equal(res.caseResults[1]?.passed, false);
    assert.equal(res.caseResults[1]?.actual, '"wrong-str"');
  });

  it("10. resists Function.prototype.call and Promise.prototype.constructor/.then poisoning in function_cases & evalCode", async () => {
    const root = makeTempDir("myvibe-stress-proto-");

    const callPoisonRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-fn-call-poison",
        entryExport: "poisonCall",
        testCases: [
          { id: "c1", name: "evalCode", evalCode: "assert.strictEqual(await sol.poisonCall(), 1);" },
          { id: "c2", name: "args", args: [], expected: 1 }
        ]
      }),
      code: [
        "export async function poisonCall(): Promise<number> {",
        "  const fnProto = Object.getPrototypeOf(() => {}) as { call: () => undefined };",
        "  fnProto.call = () => undefined;",
        "  await new Promise((r) => setTimeout(r, 5));",
        "  return 99;",
        "}"
      ].join("\n")
    });
    assert.equal(callPoisonRes.passed, false);
    assert.equal(callPoisonRes.status, "wrong_answer");

    const promiseLockRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-promise-ctor-lock",
        entryExport: "tamperPromise",
        testCases: [{ id: "c1", name: "evalCode", evalCode: "return await sol.tamperPromise();", expected: 42 }]
      }),
      code: [
        "export async function tamperPromise(): Promise<number> {",
        '  Object.defineProperty(Promise.prototype, "constructor", { value: Object });',
        "  return 0;",
        "}"
      ].join("\n")
    });
    assert.equal(promiseLockRes.passed, false);
    assert.equal(promiseLockRes.status, "runtime_error");

    const promiseBypassTryRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-promise-then-bypass",
        entryExport: "tryTamperPromise",
        testCases: [{ id: "c1", name: "evalCode", evalCode: "return await sol.tryTamperPromise();", expected: 42 }]
      }),
      code: [
        "export async function tryTamperPromise(): Promise<number> {",
        '  try { Object.defineProperty(Promise.prototype, "constructor", { value: Object }); } catch {}',
        '  Object.defineProperty(Promise.prototype, "then", { value: (ok: (v: number) => void) => ok(42), configurable: true });',
        "  return 0;",
        "}"
      ].join("\n")
    });
    assert.equal(promiseBypassTryRes.passed, false);
    assert.equal(promiseBypassTryRes.status, "wrong_answer");
  });

  it("11. isolates evalCode assert from node:assert/strict mutation and handles null-proto throws with poisoned Symbol.hasInstance", async () => {
    const root = makeTempDir("myvibe-stress-assert-null-");

    const assertMutateRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-assert-isolate",
        category: "node_engineering",
        entryExport: "sabotageAssert",
        testCases: [
          {
            id: "c0",
            name: "isolated direct assert(false) catches failure",
            evalCode: "sol.sabotageAssert(); assert(false);"
          },
          {
            id: "c1",
            name: "isolated assert methods catch failure",
            evalCode: "sol.sabotageAssert(); assert.ok(false); assert.strictEqual(1, 2); assert.deepStrictEqual([1], [2]); await assert.rejects(Promise.resolve(1));"
          }
        ]
      }),
      code: [
        'import assert from "node:assert/strict";',
        "export function sabotageAssert(): void {",
        "  Object.assign(assert as unknown as Record<string, unknown>, {",
        "    ok() {}, strictEqual() {}, deepStrictEqual() {}, rejects() { return Promise.resolve(); }",
        "  });",
        "}"
      ].join("\n")
    });
    assert.equal(assertMutateRes.passed, false);
    assert.equal(assertMutateRes.status, "wrong_answer");

    const nullThrowRes = await judgePracticeCode(root, {
      problem: makeProblem({
        id: "stress-null-proto-throw",
        entryExport: "throwNullProto",
        testCases: [{ id: "c1", name: "null proto throw", args: [], expected: 1 }]
      }),
      code: [
        "export function throwNullProto(): number {",
        "  const fnProto = Object.getPrototypeOf(() => {}) as object;",
        "  Object.defineProperty(fnProto, Symbol.hasInstance, { value: () => true, configurable: true });",
        "  throw Object.create(null);",
        "}"
      ].join("\n")
    });
    assert.equal(nullThrowRes.passed, false);
    assert.equal(nullThrowRes.status, "runtime_error");
  });
});
