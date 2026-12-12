import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findMatchingBracket } from "../src/renderer/src/utils/bracketMatcher.js";
import { highlightTypeScriptCode } from "../src/renderer/src/utils/tsSyntaxHighlight.js";

function unescapePlain(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

describe("bracketMatcher", () => {
  it("matches adjacent (), {}, and [] pairs from both left and right cursor positions", () => {
    const code = "const arr = [fn({ a: 1 })];";
    const openBrace = code.indexOf("{");
    const closeBrace = code.indexOf("}");
    const openParen = code.indexOf("(");
    const closeParen = code.indexOf(")");
    const openBrk = code.indexOf("[");
    const closeBrk = code.indexOf("]");

    assert.deepEqual(findMatchingBracket(code, openBrace + 1), {
      sourceIndex: openBrace,
      matchIndex: closeBrace,
      kind: "adjacent"
    });
    assert.deepEqual(findMatchingBracket(code, closeBrace), {
      sourceIndex: closeBrace,
      matchIndex: openBrace,
      kind: "adjacent"
    });
    assert.deepEqual(findMatchingBracket(code, openParen), {
      sourceIndex: openParen,
      matchIndex: closeParen,
      kind: "adjacent"
    });
    assert.deepEqual(findMatchingBracket(code, closeBrk + 1), {
      sourceIndex: closeBrk,
      matchIndex: openBrk,
      kind: "adjacent"
    });
  });

  it("distinguishes nested blocks and highlights enclosing pair when typing inside", () => {
    const code = [
      "function demo(list: number[]) {",
      "  for (let i = 0; i < list.length; i++) {",
      "    if (list[i] > 0) {",
      "      return list[i];",
      "    }",
      "  }",
      "}"
    ].join("\n");

    const innerIfOpen = code.indexOf("{", code.indexOf("if ("));
    const innerIfClose = code.indexOf("}");
    const cursorInReturn = code.indexOf("return") + 2;

    assert.deepEqual(findMatchingBracket(code, cursorInReturn), {
      sourceIndex: innerIfOpen,
      matchIndex: innerIfClose,
      kind: "enclosing"
    });

    const outerFnOpen = code.indexOf("{");
    const outerFnClose = code.lastIndexOf("}");
    assert.deepEqual(findMatchingBracket(code, outerFnClose + 1), {
      sourceIndex: outerFnClose,
      matchIndex: outerFnOpen,
      kind: "adjacent"
    });
  });

  it("ignores brackets inside strings, comments, and regex literals while matching template `${ }` braces", () => {
    const code = [
      "// ignored ( { [ ] } )",
      'const s = "{([";',
      "const re = /\\{[a-z]+\\}/g;",
      "const msg = `val=${fn(1)} ok`;"
    ].join("\n");

    assert.equal(findMatchingBracket(code, code.indexOf("// ignored") + 12), null);
    assert.equal(findMatchingBracket(code, code.indexOf("{([") + 1), null);
    assert.equal(findMatchingBracket(code, code.indexOf("\\{") + 2), null);

    const tplOpen = code.indexOf("${") + 1;
    const tplClose = code.indexOf("}", tplOpen);
    assert.deepEqual(findMatchingBracket(code, tplOpen + 1), {
      sourceIndex: tplOpen,
      matchIndex: tplClose,
      kind: "adjacent"
    });
  });

  it("marks unmatched or mismatched brackets with matchIndex=null without breaking valid surrounding pairs", () => {
    const stray = "if (a]) { return 1; }";
    const openParen = stray.indexOf("(");
    const closeParen = stray.indexOf(")");
    const strayBrk = stray.indexOf("]");

    assert.deepEqual(findMatchingBracket(stray, strayBrk + 1), {
      sourceIndex: strayBrk,
      matchIndex: null,
      kind: "adjacent"
    });
    assert.deepEqual(findMatchingBracket(stray, openParen + 1), {
      sourceIndex: openParen,
      matchIndex: closeParen,
      kind: "adjacent"
    });
  });

  it("renders bracket match/unmatched classes in highlightTypeScriptCode with exact 1:1 round-trip text", () => {
    const code = "const t = `hi ${fn({ a: 1 })}`; const bad = (;";
    const openCurly = code.indexOf("{", code.indexOf("fn("));
    const closeCurly = code.indexOf("}", openCurly);
    const badParen = code.lastIndexOf("(");
    const tplOpen = code.indexOf("${") + 1;
    const tplClose = code.indexOf("}", closeCurly + 1);

    const highlights = new Map<number, "match" | "unmatched">([
      [openCurly, "match"],
      [closeCurly, "match"],
      [badParen, "unmatched"],
      [tplOpen, "match"],
      [tplClose, "match"]
    ]);
    const html = highlightTypeScriptCode(code, { bracketHighlights: highlights });
    assert.equal(unescapePlain(html), code);
    assert.ok(html.includes('<span class="ts-bracket-match">{</span>'));
    assert.ok(html.includes('<span class="ts-bracket-match">}</span>'));
    assert.ok(html.includes('<span class="ts-bracket-unmatched">(</span>'));
  });
});
