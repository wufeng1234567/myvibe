/**
 * JS/TS 代码编辑器 `Ctrl+/` 单行与多行行注释切换纯函数内核：
 * - 对齐 VS Code 行注释习惯：仅当选区全部非空行均已 `//` 注释时取消注释，否则按非空行最小缩进列对齐插入 `// `
 * - 选区以 `\n` 结尾时不波及下一行，并精确追踪光标与选区起止偏移
 */

export interface ToggleCommentResult {
  code: string;
  selectionStart: number;
  selectionEnd: number;
  changed: boolean;
}

interface LineEdit {
  pos: number;
  delta: number;
}

function mapOffset(pos: number, edits: readonly LineEdit[]): number {
  let out = pos;
  for (const edit of edits) {
    if (edit.delta > 0) {
      if (pos >= edit.pos) out += edit.delta;
    } else if (edit.delta < 0) {
      const removedLen = -edit.delta;
      if (pos >= edit.pos + removedLen) {
        out -= removedLen;
      } else if (pos > edit.pos) {
        out -= pos - edit.pos;
      }
    }
  }
  return out;
}

/** 切换当前光标所在行或选区覆盖多行的 `// ` 行注释，并保持精确光标位置 */
export function toggleLineComment(
  code: string,
  selectionStart: number,
  selectionEnd: number
): ToggleCommentResult {
  const len = code.length;
  const start = Math.max(0, Math.min(len, selectionStart));
  const end = Math.max(start, Math.min(len, selectionEnd));

  const blockStart = start === 0 ? 0 : code.lastIndexOf("\n", start - 1) + 1;
  const endAnchor = end > start && code[end - 1] === "\n" ? end - 1 : end;
  const nextNl = code.indexOf("\n", endAnchor);
  const blockEnd = nextNl === -1 ? len : nextNl;

  const blockText = code.slice(blockStart, blockEnd);
  const lines = blockText.split("\n");
  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);

  const edits: LineEdit[] = [];
  let lineAbsStart = blockStart;
  let nextLines: string[];

  if (nonEmptyLines.length === 0) {
    // 单行空白直接插入 `// `，多行全空白则逐行补齐（或仅单行通常有光标）
    nextLines = lines.map((line) => {
      const indentLen = line.match(/^[ \t]*/)?.[0].length ?? 0;
      edits.push({ pos: lineAbsStart + indentLen, delta: 3 });
      lineAbsStart += line.length + 1;
      return `${line.slice(0, indentLen)}// ${line.slice(indentLen)}`;
    });
  } else {
    const allCommented = nonEmptyLines.every((line) => /^[ \t]*\/\//.test(line));
    if (allCommented) {
      nextLines = lines.map((line) => {
        const curStart = lineAbsStart;
        lineAbsStart += line.length + 1;
        if (!line.trim()) return line;
        const m = line.match(/^([ \t]*)\/\/( ?)/);
        if (!m) return line;
        const indentLen = m[1]!.length;
        const removeLen = 2 + (m[2] ? 1 : 0);
        edits.push({ pos: curStart + indentLen, delta: -removeLen });
        return `${line.slice(0, indentLen)}${line.slice(indentLen + removeLen)}`;
      });
    } else {
      let minIndent = Infinity;
      for (const line of nonEmptyLines) {
        const indentLen = line.match(/^[ \t]*/)?.[0].length ?? 0;
        if (indentLen < minIndent) minIndent = indentLen;
      }
      if (!Number.isFinite(minIndent)) minIndent = 0;

      nextLines = lines.map((line) => {
        const curStart = lineAbsStart;
        lineAbsStart += line.length + 1;
        if (!line.trim()) return line;
        edits.push({ pos: curStart + minIndent, delta: 3 });
        return `${line.slice(0, minIndent)}// ${line.slice(minIndent)}`;
      });
    }
  }

  const nextBlock = nextLines.join("\n");
  if (nextBlock === blockText) {
    return { code, selectionStart: start, selectionEnd: end, changed: false };
  }

  const nextCode = `${code.slice(0, blockStart)}${nextBlock}${code.slice(blockEnd)}`;
  const nextStart = Math.max(blockStart, mapOffset(start, edits));
  const nextEnd = Math.max(nextStart, mapOffset(end, edits));
  return {
    code: nextCode,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
    changed: true
  };
}
