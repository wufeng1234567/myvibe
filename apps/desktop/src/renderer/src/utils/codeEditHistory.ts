/**
 * 练习台代码编辑器独立撤销 / 重做历史栈（替代在编程写入后失效的原生 textarea 撤销栈）：
 * - 快捷编辑（`Ctrl+/` 注释、`Tab` 缩进、`Enter` 续行、`Ctrl+L` 整理、补全、重置）严格独立入栈
 * - 普通单字符连续打字 / 退格在短时间窗内智能合并，模拟 VS Code 编辑回退手感
 */

export interface CodeEditSnapshot {
  code: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface RecordEditOptions {
  coalesce?: boolean;
  beforeSelectionStart?: number;
  beforeSelectionEnd?: number;
  now?: number;
}

type CoalesceKind = "insert" | "delete";

export class CodeEditHistory {
  private past: CodeEditSnapshot[] = [];
  private present: CodeEditSnapshot;
  private future: CodeEditSnapshot[] = [];
  private readonly maxEntries: number;
  private readonly coalesceWindowMs: number;
  private lastCoalesceAt = 0;
  private lastCoalesceKind: CoalesceKind | null = null;
  private lastCoalesceCursor = -1;

  constructor(
    initial: CodeEditSnapshot,
    opts?: { maxEntries?: number; coalesceWindowMs?: number }
  ) {
    this.present = { ...initial };
    this.maxEntries = Math.max(10, opts?.maxEntries ?? 200);
    this.coalesceWindowMs = Math.max(50, opts?.coalesceWindowMs ?? 600);
  }

  current(): CodeEditSnapshot {
    return { ...this.present };
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  reset(initial: CodeEditSnapshot): void {
    this.past = [];
    this.future = [];
    this.present = { ...initial };
    this.clearCoalesceState();
  }

  private clearCoalesceState(): void {
    this.lastCoalesceAt = 0;
    this.lastCoalesceKind = null;
    this.lastCoalesceCursor = -1;
  }

  /** 记录一次代码变更；`coalesce=true` 时允许把短窗口内的连续单字输入合并为一步撤销 */
  record(next: CodeEditSnapshot, opts?: RecordEditOptions): boolean {
    const prevCode = this.present.code;
    if (next.code === prevCode) {
      this.present = { ...next };
      return false;
    }

    const now = opts?.now ?? Date.now();
    const diffLen = next.code.length - prevCode.length;
    const isSingleCharInsert =
      diffLen === 1 &&
      next.selectionStart === next.selectionEnd &&
      next.code[next.selectionStart - 1] !== "\n" &&
      next.code[next.selectionStart - 1] !== "\r";
    const isSingleCharDelete =
      diffLen === -1 && next.selectionStart === next.selectionEnd;

    let coalesceKind: CoalesceKind | null = null;
    if (opts?.coalesce) {
      if (isSingleCharInsert) coalesceKind = "insert";
      else if (isSingleCharDelete) coalesceKind = "delete";
    }

    const canMergeWithPrev =
      coalesceKind !== null &&
      this.past.length > 0 &&
      this.lastCoalesceKind === coalesceKind &&
      now - this.lastCoalesceAt <= this.coalesceWindowMs &&
      ((coalesceKind === "insert" && next.selectionStart === this.lastCoalesceCursor + 1) ||
        (coalesceKind === "delete" &&
          (next.selectionStart === this.lastCoalesceCursor - 1 ||
            next.selectionStart === this.lastCoalesceCursor)));

    if (canMergeWithPrev) {
      this.present = { ...next };
      this.future = [];
      this.lastCoalesceAt = now;
      this.lastCoalesceCursor = next.selectionStart;
      return true;
    }

    const prevSnapshot: CodeEditSnapshot = {
      code: prevCode,
      selectionStart: opts?.beforeSelectionStart ?? this.present.selectionStart,
      selectionEnd: opts?.beforeSelectionEnd ?? this.present.selectionEnd
    };
    this.past.push(prevSnapshot);
    if (this.past.length > this.maxEntries) {
      this.past.shift();
    }

    this.present = { ...next };
    this.future = [];

    if (coalesceKind !== null) {
      this.lastCoalesceAt = now;
      this.lastCoalesceKind = coalesceKind;
      this.lastCoalesceCursor = next.selectionStart;
    } else {
      this.clearCoalesceState();
    }
    return true;
  }

  undo(): CodeEditSnapshot | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push({ ...this.present });
    this.present = { ...prev };
    this.clearCoalesceState();
    return { ...this.present };
  }

  redo(): CodeEditSnapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push({ ...this.present });
    this.present = { ...next };
    this.clearCoalesceState();
    return { ...this.present };
  }
}
