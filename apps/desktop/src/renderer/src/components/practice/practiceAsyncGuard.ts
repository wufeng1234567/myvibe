/**
 * 「古法编程」异步切题与详情刷新双序号防竞态守卫：
 * - `detailSeq` 仅由 `selectProblem` 递增；`refreshSeq` 仅由 `refreshActiveDetail` 递增，杜绝互抢取消导致 loading 卡死
 * - 提供 `pickNextUntriedId` 记录已试探缺失 ID，防止多题缺失时回退死循环
 */
export interface RefreshTicket {
  detailSeq: number;
  refreshSeq: number;
}

export class AsyncSelectionRaceGuard {
  private detailSeq = 0;
  private refreshSeq = 0;
  private loading = false;

  get detailLoading(): boolean { return this.loading; }

  beginSelect(): number {
    this.loading = true;
    return ++this.detailSeq;
  }

  isSelectActive(seq: number): boolean { return seq === this.detailSeq; }

  finishSelect(seq: number, redirected = false): boolean {
    if (seq === this.detailSeq && !redirected) this.loading = false;
    return this.loading;
  }

  beginRefresh(): RefreshTicket {
    return { detailSeq: this.loading ? -1 : this.detailSeq, refreshSeq: ++this.refreshSeq };
  }

  canApplyRefresh(ticket: RefreshTicket): boolean {
    return !this.loading && ticket.detailSeq === this.detailSeq && ticket.refreshSeq === this.refreshSeq;
  }
}

export function createAsyncSelectionRaceGuard(): AsyncSelectionRaceGuard {
  return new AsyncSelectionRaceGuard();
}

export function pickNextUntriedId(
  currentId: string,
  candidateIds: readonly string[],
  prevTried?: ReadonlySet<string>
): { nextId: string | null; triedIds: Set<string> } {
  const triedIds = new Set(prevTried);
  triedIds.add(currentId);
  return { nextId: candidateIds.find((id) => !triedIds.has(id)) ?? null, triedIds };
}

/** 从判题结果提炼脱敏诊断摘要（绝不泄露隐藏边界用例入参与期望值） */
export function buildPracticeDiagnosticSummary(
  jr: {
    status: string;
    passedCount: number;
    totalCount: number;
    errorMessage?: string;
    diagnostics: Array<{ line: number; column: number; message: string }>;
    caseResults: Array<{ name: string; passed: boolean; hidden?: boolean; errorMessage?: string; actual?: unknown; expected?: unknown }>;
  } | null,
  statusLabel: string
): string {
  if (!jr) return "";
  const diags = jr.diagnostics.slice(0, 6).map((d) => `[L${d.line}:${d.column}] ${d.message}`);
  const failed = jr.caseResults
    .filter((c) => !c.passed && !c.hidden)
    .slice(0, 4)
    .map((c) => `${c.name}: ${c.errorMessage || `实际=${JSON.stringify(c.actual)} 期望=${JSON.stringify(c.expected)}`}`);
  return [`${statusLabel} (${jr.passedCount}/${jr.totalCount})`, jr.errorMessage || "", ...diags, ...failed]
    .filter(Boolean)
    .join("\n");
}

/** 将秒数格式化为固定两位分秒 `MM:SS`（负数或非有限值安全兜底为 `00:00`） */
export function formatMmSs(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}
