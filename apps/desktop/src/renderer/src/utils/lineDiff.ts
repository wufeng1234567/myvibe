/**
 * 纯 TS 行级 Diff（LCS）：用于规则文件同步预览、历史快照对比与积木来源漂移对比。
 * 超大文本先裁掉公共前后缀，仍过大时降级为“整块替换”，保证不会拖慢渲染线程。
 */

export type DiffRowType = "equal" | "add" | "del" | "collapsed";

export interface DiffRow {
  type: DiffRowType;
  lineBefore?: number;
  lineAfter?: number;
  text: string;
  /** 仅 collapsed：被折叠的未改动行数 */
  hiddenCount?: number;
  /** 仅 collapsed：被折叠的原始 equal 行，供“展开”使用 */
  hiddenRows?: DiffRow[];
}

export interface LineDiffResult {
  rows: DiffRow[];
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
}

/** LCS 动态规划矩阵规模上限（行数乘积），超过则走降级路径 */
const MAX_MATRIX_CELLS = 250_000;

function splitLines(text: string): string[] {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n");
  if (!normalized) return [];
  const lines = normalized.split("\n");
  // 末尾换行不产生多余空行，避免“仅末尾换行不同”被误判为改动
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

type RawOp = { type: "equal" | "add" | "del"; before?: number; after?: number; text: string };

/** 在已裁剪后的中段上做 LCS；规模超限时退化为整块删除 + 整块新增 */
function diffMiddle(a: string[], b: string[], offsetBefore: number, offsetAfter: number): RawOp[] {
  const ops: RawOp[] = [];
  const n = a.length;
  const m = b.length;

  if (n === 0 || m === 0 || n * m > MAX_MATRIX_CELLS) {
    for (let i = 0; i < n; i += 1) ops.push({ type: "del", before: offsetBefore + i + 1, text: a[i] });
    for (let j = 0; j < m; j += 1) ops.push({ type: "add", after: offsetAfter + j + 1, text: b[j] });
    return ops;
  }

  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "equal", before: offsetBefore + i + 1, after: offsetAfter + j + 1, text: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ type: "del", before: offsetBefore + i + 1, text: a[i] });
      i += 1;
    } else {
      ops.push({ type: "add", after: offsetAfter + j + 1, text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: "del", before: offsetBefore + i + 1, text: a[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: "add", after: offsetAfter + j + 1, text: b[j] });
    j += 1;
  }
  return ops;
}

function collapsedRow(hidden: DiffRow[]): DiffRow {
  return {
    type: "collapsed",
    text: `折叠 ${hidden.length} 行未改动内容`,
    hiddenCount: hidden.length,
    hiddenRows: hidden
  };
}

/** 保留改动上下各 contextLines 行，其余连续未改动行折叠为一行 */
function collapseEqualRuns(rows: DiffRow[], contextLines: number): DiffRow[] {
  const ctx = Math.max(0, Math.floor(contextLines));
  const out: DiffRow[] = [];
  let idx = 0;
  while (idx < rows.length) {
    if (rows[idx].type !== "equal") {
      out.push(rows[idx]);
      idx += 1;
      continue;
    }
    let end = idx;
    while (end < rows.length && rows[end].type === "equal") end += 1;
    const run = rows.slice(idx, end);
    const atStart = idx === 0;
    const atEnd = end === rows.length;
    const keepHead = atStart ? 0 : ctx;
    const keepTail = atEnd ? 0 : ctx;

    if (run.length <= keepHead + keepTail) {
      out.push(...run);
    } else {
      out.push(...run.slice(0, keepHead));
      out.push(collapsedRow(run.slice(keepHead, run.length - keepTail)));
      out.push(...run.slice(run.length - keepTail));
    }
    idx = end;
  }
  return out;
}

export function computeLineDiff(beforeText: string, afterText: string, contextLines = 3): LineDiffResult {
  const a = splitLines(beforeText);
  const b = splitLines(afterText);

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < minLen - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;

  const ops: RawOp[] = [];
  for (let k = 0; k < prefix; k += 1) {
    ops.push({ type: "equal", before: k + 1, after: k + 1, text: a[k] });
  }
  ops.push(
    ...diffMiddle(a.slice(prefix, a.length - suffix), b.slice(prefix, b.length - suffix), prefix, prefix)
  );
  for (let k = 0; k < suffix; k += 1) {
    const ai = a.length - suffix + k;
    const bi = b.length - suffix + k;
    ops.push({ type: "equal", before: ai + 1, after: bi + 1, text: a[ai] });
  }

  let addedCount = 0;
  let removedCount = 0;
  const rows: DiffRow[] = ops.map((op) => {
    if (op.type === "add") addedCount += 1;
    if (op.type === "del") removedCount += 1;
    return {
      type: op.type,
      ...(op.before !== undefined ? { lineBefore: op.before } : {}),
      ...(op.after !== undefined ? { lineAfter: op.after } : {}),
      text: op.text
    };
  });

  const hasChanges = addedCount > 0 || removedCount > 0;
  return {
    rows: hasChanges ? collapseEqualRuns(rows, contextLines) : rows,
    addedCount,
    removedCount,
    hasChanges
  };
}
