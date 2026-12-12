import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatCodeIndentation } from "../src/renderer/src/utils/codeIndentFormatter.js";

describe("codeIndentFormatter", () => {
  it("formats nested function, for, if/else, and try/catch blocks cleanly and is idempotent", () => {
    const messy = [
      "function check(users) {",
      "  const res = [];",
      "for(let i = 0; i < users.length; i++) {",
      "if (users[i].age >= 18) {",
      "      res.push(users[i].name);",
      "  } else {",
      "try {",
      "console.log('minor');",
      "    } catch (e) {",
      "        console.error(e);",
      "}",
      "}",
      "}",
      "return res;",
      "}"
    ].join("\n");

    const expected = [
      "function check(users) {",
      "  const res = [];",
      "  for(let i = 0; i < users.length; i++) {",
      "    if (users[i].age >= 18) {",
      "      res.push(users[i].name);",
      "    } else {",
      "      try {",
      "        console.log('minor');",
      "      } catch (e) {",
      "        console.error(e);",
      "      }",
      "    }",
      "  }",
      "  return res;",
      "}"
    ].join("\n");

    const first = formatCodeIndentation(messy);
    assert.equal(first.code, expected);
    assert.equal(first.changed, true);

    const second = formatCodeIndentation(first.code);
    assert.equal(second.code, expected);
    assert.equal(second.changed, false);
  });

  it("ignores braces inside strings, comments, regex literals, and multi-line template interiors", () => {
    const src = [
      "function demo(a: number, b: number) {",
      "const s1 = '{{{}}';",
      'const s2 = "}}}[[(";',
      "// }}}} broken brace in comment",
      "/* multi-line {",
      " * } comment",
      " */",
      "const q = a / b;",
      "const re = /\\{[a-z]+\\}/g;",
      "const tpl = `",
      "    keep template line indent {",
      "  ${items.map((x) => {",
      "return x;",
      "  }).join('')}",
      "  `;",
      "return re.test(s1 + s2 + q + tpl);",
      "}"
    ].join("\n");

    const expected = [
      "function demo(a: number, b: number) {",
      "  const s1 = '{{{}}';",
      '  const s2 = "}}}[[(";',
      "  // }}}} broken brace in comment",
      "  /* multi-line {",
      "   * } comment",
      "   */",
      "  const q = a / b;",
      "  const re = /\\{[a-z]+\\}/g;",
      "  const tpl = `",
      "    keep template line indent {",
      "  ${items.map((x) => {",
      "    return x;",
      "  }).join('')}",
      "  `;",
      "  return re.test(s1 + s2 + q + tpl);",
      "}"
    ].join("\n");

    const formatted = formatCodeIndentation(src);
    assert.equal(formatted.code, expected);
  });

  it("aligns switch, case, and default labels cleanly even when switch header calls a method", () => {
    const src = [
      "function label(kind: { get(): string }) {",
      "switch (kind.get()) {",
      "case 'a':",
      "const x = 1;",
      "break;",
      "case 'b': {",
      "return 2;",
      "}",
      "default:",
      "return 0;",
      "}",
      "}"
    ].join("\n");

    const expected = [
      "function label(kind: { get(): string }) {",
      "  switch (kind.get()) {",
      "    case 'a':",
      "      const x = 1;",
      "      break;",
      "    case 'b': {",
      "      return 2;",
      "    }",
      "    default:",
      "      return 0;",
      "  }",
      "}"
    ].join("\n");

    assert.equal(formatCodeIndentation(src).code, expected);
  });

  it("formats only spanned lines for multiline selections and preserves logical cursor position", () => {
    const src = [
      "function outer() {",
      "    const untouched = 1;",
      "const a = () => {",
      "return 2;",
      "};",
      "    const alsoUntouched = 3;",
      "}"
    ].join("\n");

    const selStart = src.indexOf("const a =");
    const selEnd = src.indexOf("};") + 2;
    const partial = formatCodeIndentation(src, selStart, selEnd);
    assert.equal(
      partial.code,
      [
        "function outer() {",
        "    const untouched = 1;",
        "  const a = () => {",
        "    return 2;",
        "  };",
        "    const alsoUntouched = 3;",
        "}"
      ].join("\n")
    );

    const singleLine = "function f() {\n      const hello = 1;\n}";
    const cursor = singleLine.indexOf("hello") + 2; // inside "hello"
    const res = formatCodeIndentation(singleLine, cursor, cursor);
    assert.equal(res.code.slice(res.selectionStart, res.selectionStart + 3), "llo");
    assert.equal(res.selectionStart, res.selectionEnd);

    const callbackChain = formatCodeIndentation("setTimeout(() => {\nconsole.log(2);\n}, 0);");
    assert.equal(callbackChain.code, "setTimeout(() => {\n  console.log(2);\n}, 0);");
  });
});
