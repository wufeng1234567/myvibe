import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { closeAllDatabases, runPracticeScratchpad, shutdownPracticeJudgeJobs } from "../src/index.js";

const tempDirs: string[] = [];
const origEnv = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
let isolatedTmpDir = "";

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

before(() => {
  isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-scratchpad-tmp-"));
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

describe("runPracticeScratchpad unified auto JS/TS runner", () => {
  it("auto-detects pure dynamic ES2023 JS without false TS type diagnostics", async () => {
    const root = makeTempDir("myvibe-sp-root-");
    const res = await runPracticeScratchpad(root, {
      language: "auto",
      code: [
        "const obj = {};",
        "obj.a = 40;",
        "let x = 2;",
        'console.log("sum=", obj?.a ?? 0, x);',
        'x = "ok";',
        "function double(n) { return n * 2; }",
        "console.log(x, double(21));"
      ].join("\n")
    });
    assert.equal(res.status, "ok");
    assert.equal(res.ok, true);
    assert.equal(res.language, "js");
    assert.equal(res.diagnostics.length, 0);
    assert.match(res.stdout, /sum= 40 2/);
    assert.match(res.stdout, /ok 42/);
  });

  it("reports JS syntax errors with line diagnostics in auto mode", async () => {
    const root = makeTempDir("myvibe-sp-root-");
    const res = await runPracticeScratchpad(root, {
      language: "auto",
      code: "if val >= 1 {\n  console.log(val);\n}\n"
    });
    assert.equal(res.status, "compile_error");
    assert.equal(res.ok, false);
    assert.equal(res.language, "js");
    assert.ok(res.diagnostics.length > 0);
    assert.equal(res.diagnostics[0]?.line, 1);
  });

  it("auto-detects mixed JS+TS (`interface` + `const res = []` + untyped helper) and catches explicit TS mismatches", async () => {
    const root = makeTempDir("myvibe-sp-root-");
    const mixedOk = await runPracticeScratchpad(root, {
      language: "auto",
      code: [
        'interface User { name: string; age: number; role: "admin" | "guest"; }',
        "function pickNames(users: User[]): string[] {",
        "  const res = [];",
        "  for (let i = 0; i < users.length; i++) {",
        '    if (users[i].age >= 18 && users[i].role === "admin") res.push(users[i].name);',
        "  }",
        "  return res;",
        "}",
        "function greet(u) { return `hi:${u.name}`; }",
        'const list: User[] = [{ name: "Ada", age: 20, role: "admin" }, { name: "Bob", age: 16, role: "guest" }];',
        "console.log(pickNames(list), greet(list[0]));"
      ].join("\n")
    });
    assert.equal(mixedOk.status, "ok");
    assert.equal(mixedOk.ok, true);
    assert.equal(mixedOk.language, "ts");
    assert.match(mixedOk.stdout, /\[\s*'Ada'\s*\]/);
    assert.match(mixedOk.stdout, /hi:Ada/);

    const unionMismatch = await runPracticeScratchpad(root, {
      language: "auto",
      code: [
        'interface User { name: string; role: "admin" | "guest"; }',
        'const bad: User = { name: "Ada", role: "vip" };',
        "console.log(bad.name);"
      ].join("\n")
    });
    assert.equal(unionMismatch.status, "compile_error");
    assert.equal(unionMismatch.ok, false);
    assert.equal(unionMismatch.language, "ts");
    assert.ok(unionMismatch.diagnostics.some((d) => d.line === 2 && d.severity === "error"));

    const typeErr = await runPracticeScratchpad(root, {
      language: "auto",
      code: 'const count: number = "not-a-number";\nconsole.log(count);\n'
    });
    assert.equal(typeErr.status, "compile_error");
    assert.equal(typeErr.ok, false);
    assert.equal(typeErr.language, "ts");
    assert.ok(typeErr.diagnostics.some((d) => d.line === 1 && d.severity === "error"));
  });

  it("blocks sandbox escape primitives across both plain JS and TS-annotated code", async () => {
    const root = makeTempDir("myvibe-sp-root-");
    const payloads = [
      'eval("1+1");',
      'const F = new Function("return 1"); F();',
      'const cp = await import("node:child_process"); console.log(cp);',
      'const x: string = "a"; eval(x);',
      'interface A { x: number } const cp = await import("node:child_process"); console.log(cp);'
    ];
    for (const code of payloads) {
      const res = await runPracticeScratchpad(root, { language: "auto", code });
      assert.equal(res.status, "compile_error");
      assert.equal(res.ok, false);
      assert.ok(res.diagnostics.length > 0);
    }
  });

  it("captures runtime errors with sanitized sandbox paths, enforces timeouts, and fast-paths empty code", async () => {
    const root = makeTempDir("myvibe-sp-root-");
    const boomRes = await runPracticeScratchpad(root, {
      language: "auto",
      code: 'function fail() {\n  throw new Error("boom");\n}\nfail();\n'
    });
    assert.equal(boomRes.status, "runtime_error");
    assert.equal(boomRes.ok, false);
    assert.match(boomRes.stderr, /Error: boom/);
    assert.match(boomRes.stderr, /scratchpad\.js/);
    assert.ok(!boomRes.stderr.includes(isolatedTmpDir));

    const timeoutRes = await runPracticeScratchpad(root, {
      language: "auto",
      code: "while (true) {}\n",
      timeoutMs: 600
    });
    assert.equal(timeoutRes.status, "timeout");
    assert.equal(timeoutRes.ok, false);
    assert.equal(
      fs.readdirSync(isolatedTmpDir).filter((n) => n.startsWith("myvibe-practice-")).length,
      0
    );

    const emptyRes = await runPracticeScratchpad(root, { language: "auto", code: "   \n" });
    assert.equal(emptyRes.status, "ok");
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.stdout, "");
  });

  it("enforces strictNullChecks, noImplicitAny, and noUncheckedIndexedAccess when language is ts with strictTypeCheck", async () => {
    const root = makeTempDir("myvibe-sp-strict-");
    const strictCode = [
      "function headLen(items: string[], nullable: string | null, extra) {",
      "  const first = items[0];",
      "  return first.toUpperCase().length + nullable.length + String(extra).length;",
      "}",
      'console.log(headLen(["ok"], "hi", 1));'
    ].join("\n");

    const strictRes = await runPracticeScratchpad(root, {
      language: "ts",
      strictTypeCheck: true,
      code: strictCode
    });
    assert.equal(strictRes.status, "compile_error");
    assert.equal(strictRes.ok, false);
    assert.equal(strictRes.language, "ts");
    const diagCodes = new Set(strictRes.diagnostics.map((d) => d.code));
    assert.equal(diagCodes.has(7006), true, "expected noImplicitAny TS7006");
    assert.equal(
      strictRes.diagnostics.some((d) => /possibly 'undefined'/i.test(d.message)),
      true,
      "expected noUncheckedIndexedAccess diagnostic"
    );
    assert.equal(
      strictRes.diagnostics.some((d) => /possibly 'null'/i.test(d.message)),
      true,
      "expected strictNullChecks diagnostic"
    );

    const relaxedRes = await runPracticeScratchpad(root, {
      language: "ts",
      strictTypeCheck: false,
      code: strictCode
    });
    assert.equal(relaxedRes.status, "ok");
    assert.equal(relaxedRes.ok, true);
    assert.match(relaxedRes.stdout, /5/);
  });
});
