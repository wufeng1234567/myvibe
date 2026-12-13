import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toggleLineComment } from "../src/renderer/src/utils/codeCommentToggle.js";

describe("codeCommentToggle", () => {
  it("toggles single-line comments and preserves indentation and cursor round-trip", () => {
    const src = "  const x = 1;\n  const y = 2;";
    const caret = src.indexOf("const x") + 3;

    const commented = toggleLineComment(src, caret, caret);
    assert.equal(commented.changed, true);
    assert.equal(commented.code, "  // const x = 1;\n  const y = 2;");
    assert.equal(commented.selectionStart, caret + 3);
    assert.equal(commented.selectionEnd, caret + 3);

    const uncommented = toggleLineComment(
      commented.code,
      commented.selectionStart,
      commented.selectionEnd
    );
    assert.equal(uncommented.changed, true);
    assert.equal(uncommented.code, src);
    assert.equal(uncommented.selectionStart, caret);
    assert.equal(uncommented.selectionEnd, caret);
  });

  it("handles uncommenting without space (`//foo`), caret before indent, and caret inside `// `", () => {
    const noSpace = "  //foo()";
    const res1 = toggleLineComment(noSpace, noSpace.length, noSpace.length);
    assert.equal(res1.code, "  foo()");
    assert.equal(res1.selectionStart, "  foo()".length);

    // 光标位于缩进前时，插入 `// ` 不移动光标到注释符号后面
    const beforeIndent = "  const a = 1;";
    const res2 = toggleLineComment(beforeIndent, 0, 0);
    assert.equal(res2.code, "  // const a = 1;");
    assert.equal(res2.selectionStart, 0);

    // 光标落在被删的 `// ` 区间中间时，取消注释后收拢到缩进末尾
    const insideMarker = "  // const a = 1;";
    const res3 = toggleLineComment(insideMarker, 4, 4);
    assert.equal(res3.code, "  const a = 1;");
    assert.equal(res3.selectionStart, 2);
  });

  it("comments blank lines with `// ` and skips inner blank lines on multi-line blocks", () => {
    const blank = "  \nnext";
    const blankRes = toggleLineComment(blank, 2, 2);
    assert.equal(blankRes.code, "  // \nnext");
    assert.equal(blankRes.selectionStart, 5);

    const block = [
      "function demo() {",
      "  const a = 1;",
      "",
      "    const b = 2;",
      "}"
    ].join("\n");
    const selStart = block.indexOf("const a");
    const selEnd = block.indexOf("= 2;") + 4;

    const commented = toggleLineComment(block, selStart, selEnd);
    assert.equal(
      commented.code,
      [
        "function demo() {",
        "  // const a = 1;",
        "",
        "  //   const b = 2;",
        "}"
      ].join("\n")
    );

    // 连续按第二次完整还原代码与选区
    const restored = toggleLineComment(
      commented.code,
      commented.selectionStart,
      commented.selectionEnd
    );
    assert.equal(restored.code, block);
    assert.equal(restored.selectionStart, selStart);
    assert.equal(restored.selectionEnd, selEnd);
  });

  it("comments mixed commented/uncommented lines first, then uncomments all on second toggle", () => {
    const mixed = "  // const a = 1;\n  const b = 2;\n  const c = 3;";
    const endPos = mixed.indexOf("const b") + 5;
    const step1 = toggleLineComment(mixed, 2, endPos);
    assert.equal(step1.code, "  // // const a = 1;\n  // const b = 2;\n  const c = 3;");

    const step2 = toggleLineComment(step1.code, step1.selectionStart, step1.selectionEnd);
    assert.equal(step2.code, "  // const a = 1;\n  const b = 2;\n  const c = 3;");
  });

  it("does not affect trailing next line when selection ends right after newline", () => {
    const src = "const a = 1;\nconst b = 2;";
    const selEnd = "const a = 1;\n".length;
    const res = toggleLineComment(src, 0, selEnd);
    assert.equal(res.code, "// const a = 1;\nconst b = 2;");
  });
});
