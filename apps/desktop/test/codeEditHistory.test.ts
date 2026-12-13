import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toggleLineComment } from "../src/renderer/src/utils/codeCommentToggle.js";
import { CodeEditHistory } from "../src/renderer/src/utils/codeEditHistory.js";

describe("codeEditHistory", () => {
  it("undoes and redoes single-line and multi-line comments with exact selection restoration", () => {
    const initial = "function demo() {\n  const a = 1;\n  const b = 2;\n}";
    const selStart = initial.indexOf("const a");
    const selEnd = initial.indexOf("2;") + 2;
    const history = new CodeEditHistory({ code: initial, selectionStart: selStart, selectionEnd: selEnd });

    const commented = toggleLineComment(initial, selStart, selEnd);
    assert.equal(commented.changed, true);
    history.record(
      { code: commented.code, selectionStart: commented.selectionStart, selectionEnd: commented.selectionEnd },
      { coalesce: false, beforeSelectionStart: selStart, beforeSelectionEnd: selEnd }
    );
    assert.equal(history.canUndo(), true);
    assert.equal(history.canRedo(), false);

    // 撤销注释 -> 精确恢复原代码与原始选区
    const undone = history.undo();
    assert.ok(undone);
    assert.equal(undone.code, initial);
    assert.equal(undone.selectionStart, selStart);
    assert.equal(undone.selectionEnd, selEnd);
    assert.equal(history.canUndo(), false);
    assert.equal(history.canRedo(), true);

    // 重做注释 -> 再次恢复注释态与偏移后选区
    const redone = history.redo();
    assert.ok(redone);
    assert.equal(redone.code, commented.code);
    assert.equal(redone.selectionStart, commented.selectionStart);
    assert.equal(redone.selectionEnd, commented.selectionEnd);
  });

  it("coalesces rapid continuous typing while keeping shortcuts, newlines, and timed pauses separate", () => {
    const h = new CodeEditHistory({ code: "", selectionStart: 0, selectionEnd: 0 }, { coalesceWindowMs: 600 });

    // 连续在 100ms 间隔输入 a, b, c -> 合并为 1 步撤销
    h.record({ code: "a", selectionStart: 1, selectionEnd: 1 }, { coalesce: true, beforeSelectionStart: 0, beforeSelectionEnd: 0, now: 1000 });
    h.record({ code: "ab", selectionStart: 2, selectionEnd: 2 }, { coalesce: true, beforeSelectionStart: 1, beforeSelectionEnd: 1, now: 1100 });
    h.record({ code: "abc", selectionStart: 3, selectionEnd: 3 }, { coalesce: true, beforeSelectionStart: 2, beforeSelectionEnd: 2, now: 1200 });

    // 执行一次 Ctrl+/ 注释（coalesce=false）不与之前的打字粘连
    const commented = toggleLineComment("abc", 3, 3);
    h.record(
      { code: commented.code, selectionStart: commented.selectionStart, selectionEnd: commented.selectionEnd },
      { coalesce: false, beforeSelectionStart: 3, beforeSelectionEnd: 3, now: 1250 }
    );

    const afterUndo1 = h.undo();
    assert.equal(afterUndo1?.code, "abc");
    assert.equal(afterUndo1?.selectionStart, 3);

    const afterUndo2 = h.undo();
    assert.equal(afterUndo2?.code, "");
    assert.equal(afterUndo2?.selectionStart, 0);

    // 超过时间窗的连续打字不会合并
    h.record({ code: "x", selectionStart: 1, selectionEnd: 1 }, { coalesce: true, now: 2000 });
    h.record({ code: "xy", selectionStart: 2, selectionEnd: 2 }, { coalesce: true, now: 3000 });
    assert.equal(h.undo()?.code, "x");
    assert.equal(h.undo()?.code, "");
  });

  it("clears redo stack on new edit, isolates history on reset(), and caps entries at maxEntries", () => {
    const h = new CodeEditHistory({ code: "0", selectionStart: 1, selectionEnd: 1 }, { maxEntries: 10 });
    for (let i = 1; i <= 15; i += 1) {
      h.record({ code: String(i), selectionStart: 1, selectionEnd: 1 }, { coalesce: false, now: i * 1000 });
    }

    let undoCount = 0;
    while (h.undo()) undoCount += 1;
    assert.equal(undoCount, 10);

    // 撤销后做新编辑清空重做栈
    h.reset({ code: "base", selectionStart: 4, selectionEnd: 4 });
    h.record({ code: "base1", selectionStart: 5, selectionEnd: 5 }, { coalesce: false });
    assert.equal(h.undo()?.code, "base");
    assert.equal(h.canRedo(), true);
    h.record({ code: "base2", selectionStart: 5, selectionEnd: 5 }, { coalesce: false });
    assert.equal(h.canRedo(), false);
  });
});
