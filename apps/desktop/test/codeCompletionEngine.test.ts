import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyCompletionItem, getCodeCompletions } from "../src/renderer/src/utils/codeCompletionEngine.js";

describe("codeCompletionEngine", () => {
  it("expands `log` snippet to `console.log()` with cursor inside parentheses", () => {
    const src = "  log";
    const items = getCodeCompletions(src, src.length);
    assert.ok(items.length > 0);
    assert.equal(items[0]?.label, "log");
    assert.equal(items[0]?.kind, "snippet");

    const applied = applyCompletionItem(src, items[0]!);
    assert.equal(applied.code, "  console.log()");
    assert.equal(applied.cursorOffset, "  console.log(".length);
  });

  it("preserves current line indentation when expanding multiline snippets like `for` and `try`", () => {
    const src = "function demo(arr: string[]) {\n  for";
    const items = getCodeCompletions(src, src.length);
    const forItem = items.find((i) => i.label === "for");
    assert.ok(forItem);

    const applied = applyCompletionItem(src, forItem);
    assert.equal(
      applied.code,
      "function demo(arr: string[]) {\n  for (let i = 0; i < .length; i++) {\n    \n  }"
    );
    assert.equal(applied.cursorOffset, applied.code.indexOf(".length"));
  });

  it("extracts declared variables, functions, params, and interfaces without self-suggesting half-typed names", () => {
    const src = [
      'interface UserItem { name: string; role: "admin" | "guest"; age: number; }',
      "const userScore = 99;",
      "function calcBonus(usersList: UserItem[]) {",
      "  const myTemp = 1;",
      "  return userS",
      "}"
    ].join("\n");
    const cursor = src.lastIndexOf("return userS") + "return userS".length;
    const items = getCodeCompletions(src, cursor);
    assert.equal(items[0]?.label, "userScore");
    assert.equal(items[0]?.kind, "variable");

    const fnSrc = src.replace("return userS", "calcB");
    const fnCursor = fnSrc.lastIndexOf("calcB") + "calcB".length;
    assert.equal(getCodeCompletions(fnSrc, fnCursor)[0]?.label, "calcBonus");

    const paramSrc = src.replace("return userS", "usersL");
    const paramCursor = paramSrc.lastIndexOf("usersL") + "usersL".length;
    assert.equal(getCodeCompletions(paramSrc, paramCursor)[0]?.label, "usersList");

    const typeSrc = src.replace("return userS", "const u: UserI");
    const typeCursor = typeSrc.lastIndexOf("UserI") + "UserI".length;
    assert.equal(getCodeCompletions(typeSrc, typeCursor)[0]?.label, "UserItem");

    const typingNewVar = "const freshVarName";
    const newVarItems = getCodeCompletions(typingNewVar, typingNewVar.length);
    assert.ok(!newVarItems.some((i) => i.label === "freshVarName"));
  });

  it("provides static receiver members (`Number.`, `console.`) and declared properties before generic methods", () => {
    const numSrc = "Number.";
    const numItems = getCodeCompletions(numSrc, numSrc.length);
    assert.equal(numItems[0]?.label, "isInteger");
    const appliedNum = applyCompletionItem(numSrc, numItems[0]!);
    assert.equal(appliedNum.code, "Number.isInteger()");
    assert.equal(appliedNum.cursorOffset, "Number.isInteger(".length);

    const objSrc = [
      "interface User { name: string; role: 'admin' | 'guest'; age: number; }",
      "function check(u: User) {",
      "  return u.",
      "}"
    ].join("\n");
    const objCursor = objSrc.indexOf("return u.") + "return u.".length;
    const propItems = getCodeCompletions(objSrc, objCursor);
    const labels = propItems.map((i) => i.label);
    assert.ok(labels.includes("name"));
    assert.ok(labels.includes("role"));
    assert.ok(labels.includes("age"));
    assert.ok(labels.indexOf("name") < labels.indexOf("push"));
  });

  it("stays silent inside comments, string literals, and finished plain keywords", () => {
    assert.deepEqual(getCodeCompletions("// log", 6), []);
    assert.deepEqual(getCodeCompletions('const s = "log"', 14), []);
    assert.deepEqual(getCodeCompletions("/* for */", 6), []);
    assert.deepEqual(getCodeCompletions("return", 6), []);
    assert.deepEqual(getCodeCompletions("const", 5), []);

    // Manual Ctrl+Space works even on empty line when not inside non-code
    const manual = getCodeCompletions("const x = ", 10, { manual: true });
    assert.ok(manual.length > 0);
  });

  it("prioritizes TypeScript utility and primitive types (`Record`, `number`) in type annotation positions", () => {
    const recSrc = "function isRecord(v: unknown): v is Rec";
    const recItems = getCodeCompletions(recSrc, recSrc.length);
    assert.equal(recItems[0]?.label, "Record");
    assert.equal(recItems[0]?.kind, "type");
    const recApplied = applyCompletionItem(recSrc, recItems[0]!);
    assert.equal(recApplied.code, "function isRecord(v: unknown): v is Record<>");
    assert.equal(recApplied.cursorOffset, recApplied.code.length - 1);

    const numSrc = "function parsePort(a: num";
    const numItems = getCodeCompletions(numSrc, numSrc.length);
    assert.equal(numItems[0]?.label, "number");
    assert.equal(numItems[0]?.kind, "type");
    assert.equal(numItems[1]?.label, "Number");
  });

  it("suggests `undefined` and `null` in both expression and type annotation positions while staying silent once complete", () => {
    const exprSrc = "if (val === un";
    const exprItems = getCodeCompletions(exprSrc, exprSrc.length);
    assert.ok(exprItems.some((i) => i.label === "undefined"));
    const retSrc = "return und";
    const retItems = getCodeCompletions(retSrc, retSrc.length);
    assert.equal(retItems[0]?.label, "undefined");
    assert.equal(applyCompletionItem(retSrc, retItems[0]!).code, "return undefined");

    const typeSrc = "function f(a: string | un";
    const typeItems = getCodeCompletions(typeSrc, typeSrc.length);
    assert.equal(typeItems[0]?.label, "undefined");
    assert.equal(typeItems[0]?.kind, "type");

    const nullTypeSrc = "let x: nu";
    const nullItems = getCodeCompletions(nullTypeSrc, nullTypeSrc.length);
    assert.ok(nullItems.some((i) => i.label === "null" && i.kind === "type"));

    assert.deepEqual(getCodeCompletions("const a = undefined", "const a = undefined".length), []);
  });
});
