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

  it("prioritizes `readonly` over `Readonly<>` for lowercase `read` inside interfaces and type annotations", () => {
    const intfSrc = "interface UserAddress {\n  read";
    const intfItems = getCodeCompletions(intfSrc, intfSrc.length);
    assert.equal(intfItems[0]?.label, "readonly");
    const intfApplied = applyCompletionItem(intfSrc, intfItems[0]!);
    assert.equal(intfApplied.code, "interface UserAddress {\n  readonly ");
    assert.deepEqual(getCodeCompletions(intfApplied.code.trimEnd(), intfApplied.code.trimEnd().length), []);

    const paramLower = "function f(items: read";
    const lowerItems = getCodeCompletions(paramLower, paramLower.length);
    assert.equal(lowerItems[0]?.label, "readonly");
    assert.ok(lowerItems.some((i) => i.label === "Readonly"));

    const paramUpper = "function f(items: Read";
    const upperItems = getCodeCompletions(paramUpper, paramUpper.length);
    assert.equal(upperItems[0]?.label, "Readonly");
    assert.equal(upperItems[1]?.label, "ReadonlyArray");
    const appliedUpper = applyCompletionItem(paramUpper, upperItems[0]!);
    assert.equal(appliedUpper.code, "function f(items: Readonly<>");
    assert.equal(appliedUpper.cursorOffset, appliedUpper.code.length - 1);
  });

  it("suggests `toFixed()` for numeric receivers, template parenthesized math, and mixed-case typing", () => {
    const numSrc = "function f(price: number) {\n  return price.";
    const numAll = getCodeCompletions(numSrc, numSrc.length);
    assert.equal(numAll[0]?.label, "toFixed");

    const numPrefix = "function f(price: number) {\n  return price.toF";
    const prefixItems = getCodeCompletions(numPrefix, numPrefix.length);
    assert.equal(prefixItems[0]?.label, "toFixed");
    const appliedNum = applyCompletionItem(numPrefix, prefixItems[0]!);
    assert.equal(appliedNum.code, "function f(price: number) {\n  return price.toFixed()");
    assert.equal(appliedNum.cursorOffset, appliedNum.code.length - 1);

    const tplSrc = "const symbol = '¥';\nconst out = `${symbol}${(price * discount).toF}`";
    const tplCursor = tplSrc.indexOf(".toF}") + ".toF".length;
    const tplItems = getCodeCompletions(tplSrc, tplCursor);
    assert.equal(tplItems[0]?.label, "toFixed");

    const typoSrc = "const s = (price * discount).toFI";
    const typoItems = getCodeCompletions(typoSrc, typoSrc.length);
    assert.equal(typoItems[0]?.label, "toFixed");
  });

  it("covers high-frequency Map/Set, static APIs, Array/String methods, keywords, utility types, and `while`", () => {
    const mapSrc = "const cache = new Map<string, number>();\ncache.";
    assert.equal(getCodeCompletions(`${mapSrc}ge`, `${mapSrc}ge`.length)[0]?.label, "get");
    assert.equal(getCodeCompletions(`${mapSrc}ha`, `${mapSrc}ha`.length)[0]?.label, "has");
    assert.equal(getCodeCompletions(`${mapSrc}si`, `${mapSrc}si`.length)[0]?.label, "size");

    assert.equal(getCodeCompletions("Object.fr", "Object.fr".length)[0]?.label, "freeze");
    assert.equal(getCodeCompletions("Date.no", "Date.no".length)[0]?.label, "now");
    assert.equal(getCodeCompletions("Promise.allS", "Promise.allS".length)[0]?.label, "allSettled");

    const arrSrc = "function g(arr: string[]) { return arr.toSo";
    assert.equal(getCodeCompletions(arrSrc, arrSrc.length)[0]?.label, "toSorted");
    const flatSrc = "function g(arr: string[]) { return arr.flatM";
    assert.equal(getCodeCompletions(flatSrc, flatSrc.length)[0]?.label, "flatMap");

    const strSrc = "function h(s: string) { return s.padSt";
    assert.equal(getCodeCompletions(strSrc, strSrc.length)[0]?.label, "padStart");
    const repSrc = "function h(s: string) { return s.replaceA";
    assert.equal(getCodeCompletions(repSrc, repSrc.length)[0]?.label, "replaceAll");

    assert.equal(getCodeCompletions("typ", 3)[0]?.label, "type");
    assert.equal(getCodeCompletions("type K = keyo", "type K = keyo".length)[0]?.label, "keyof");
    assert.equal(getCodeCompletions("if (e inst", "if (e inst".length)[0]?.label, "instanceof");
    assert.equal(getCodeCompletions("for (;;) { contin", "for (;;) { contin".length)[0]?.label, "continue");

    assert.equal(getCodeCompletions("type A = ReadonlyAr", "type A = ReadonlyAr".length)[0]?.label, "ReadonlyArray");
    assert.equal(getCodeCompletions("type R = ReturnT", "type R = ReturnT".length)[0]?.label, "ReturnType");
    assert.equal(getCodeCompletions("type E = Excl", "type E = Excl".length)[0]?.label, "Exclude");

    const whileItems = getCodeCompletions("whil", 4);
    assert.equal(whileItems[0]?.label, "while");
    assert.equal(whileItems[0]?.kind, "snippet");
  });

  it("ranks case-exact prefix matches first for globals like `string`/`String` and `Number`", () => {
    assert.equal(getCodeCompletions("const x: str", "const x: str".length)[0]?.label, "string");
    assert.equal(getCodeCompletions("const x = Str", "const x = Str".length)[0]?.label, "String");
    assert.equal(getCodeCompletions("const n = Num", "const n = Num".length)[0]?.label, "Number");
  });
});
