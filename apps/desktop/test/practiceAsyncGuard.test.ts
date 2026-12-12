import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AsyncSelectionRaceGuard,
  buildPracticeDiagnosticSummary,
  createAsyncSelectionRaceGuard,
  formatMmSs,
  pickNextUntriedId
} from "../src/renderer/src/components/practice/practiceAsyncGuard.js";
import {
  buildPracticeGenStepper,
  isFlashTierModel,
  pickPracticeGenModel,
  sortPracticeGenModels,
  vaultSourceFolderBadge,
  vaultSourceShortName
} from "../src/renderer/src/components/practice/practiceGenerateHelpers.js";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function runSelect(
  guard: AsyncSelectionRaceGuard,
  state: { selectedId: string | null; detailLoading: boolean },
  list: string[],
  fetchDetail: (id: string) => Promise<string | null>,
  id: string,
  tried?: Set<string>
): Promise<boolean> {
  const seq = guard.beginSelect();
  state.detailLoading = true;
  let redirected = false;
  try {
    const res = await fetchDetail(id);
    if (!guard.isSelectActive(seq)) return false;
    if (res === null) {
      const next = pickNextUntriedId(id, list, tried);
      if (next.nextId) { redirected = true; return await runSelect(guard, state, list, fetchDetail, next.nextId, next.triedIds); }
      state.selectedId = null;
      return false;
    }
    state.selectedId = res;
    return true;
  } finally {
    state.detailLoading = guard.finishSelect(seq, redirected);
  }
}

describe("AsyncSelectionRaceGuard", () => {
  it("cancels stale B on A -> B -> A switch-back without sticking detailLoading", async () => {
    const guard = createAsyncSelectionRaceGuard();
    const state = { selectedId: "A" as string | null, detailLoading: false };
    const gates = { B: deferred<string | null>(), A: deferred<string | null>() };
    const fetch = (id: string) => gates[id as "A" | "B"].promise;

    const pB = runSelect(guard, state, ["A", "B"], fetch, "B");
    assert.equal(state.detailLoading, true);
    const pA = runSelect(guard, state, ["A", "B"], fetch, "A");
    gates.B.resolve("B");
    assert.equal(await pB, false);
    assert.equal(state.detailLoading, true);
    assert.equal(state.selectedId, "A");
    gates.A.resolve("A");
    assert.equal(await pA, true);
    assert.equal(state.detailLoading, false);
    assert.equal(state.selectedId, "A");
  });

  it("never collides refreshActiveDetail with selectProblem or sticks detailLoading", () => {
    const guard = createAsyncSelectionRaceGuard();
    const tBefore = guard.beginRefresh();
    const selSeq = guard.beginSelect();
    const tDuring = guard.beginRefresh();

    assert.equal(guard.isSelectActive(selSeq), true);
    assert.equal(guard.detailLoading, true);
    assert.equal(guard.canApplyRefresh(tBefore), false);
    assert.equal(guard.canApplyRefresh(tDuring), false);
    assert.equal(guard.finishSelect(selSeq, false), false);
    assert.equal(guard.canApplyRefresh(tBefore), false);
    assert.equal(guard.canApplyRefresh(tDuring), false);

    const t1 = guard.beginRefresh();
    const t2 = guard.beginRefresh();
    assert.equal(guard.canApplyRefresh(t1), false);
    assert.equal(guard.canApplyRefresh(t2), true);
  });

  it("terminates multi-null fallback cleanly without ping-pong via triedIds", async () => {
    const guard = createAsyncSelectionRaceGuard();
    const state = { selectedId: "p1" as string | null, detailLoading: false };
    const visited: string[] = [];
    const ok = await runSelect(guard, state, ["p1", "p2", "p3"], async (id) => { visited.push(id); return null; }, "p1");
    assert.equal(ok, false);
    assert.deepEqual(visited, ["p1", "p2", "p3"]);
    assert.equal(state.selectedId, null);
    assert.equal(state.detailLoading, false);
  });

  it("clears detailLoading on thrown IPC error unless a newer select is active", async () => {
    const guard = createAsyncSelectionRaceGuard();
    const state = { selectedId: "prev" as string | null, detailLoading: false };
    await assert.rejects(() => runSelect(guard, state, ["err"], async () => { throw new Error("boom"); }, "err"), /boom/);
    assert.equal(state.detailLoading, false);
    assert.equal(state.selectedId, "prev");

    const boom = deferred<string | null>();
    const ok = deferred<string | null>();
    const pErr = runSelect(guard, state, ["err", "ok"], () => boom.promise, "err");
    const pOk = runSelect(guard, state, ["err", "ok"], () => ok.promise, "ok");
    boom.reject(new Error("late boom"));
    await assert.rejects(() => pErr, /late boom/);
    assert.equal(state.detailLoading, true);
    ok.resolve("ok");
    assert.equal(await pOk, true);
    assert.equal(state.detailLoading, false);
    assert.equal(state.selectedId, "ok");
  });
});

describe("buildPracticeDiagnosticSummary", () => {
  it("formats visible diagnostics while redacting hidden test case expectations", () => {
    const summary = buildPracticeDiagnosticSummary(
      {
        status: "wrong_answer",
        passedCount: 1,
        totalCount: 3,
        errorMessage: "部分用例未通过",
        diagnostics: [{ line: 4, column: 12, message: "禁止使用 any" }],
        caseResults: [
          { name: "基础用例", passed: false, hidden: false, actual: 2, expected: 3 },
          { name: "隐藏用例", passed: false, hidden: true, actual: "secret-act", expected: "secret-exp" }
        ]
      },
      "答案不匹配"
    );

    assert.match(summary, /答案不匹配 \(1\/3\)/);
    assert.match(summary, /\[L4:12\] 禁止使用 any/);
    assert.match(summary, /基础用例: 实际=2 期望=3/);
    assert.doesNotMatch(summary, /secret-act|secret-exp/);
  });

  it("formats MM:SS durations safely for positive, fractional, negative, and non-finite inputs", () => {
    assert.equal(formatMmSs(0), "00:00");
    assert.equal(formatMmSs(59), "00:59");
    assert.equal(formatMmSs(65.9), "01:05");
    assert.equal(formatMmSs(6000), "100:00");
    assert.equal(formatMmSs(-12), "00:00");
    assert.equal(formatMmSs(Number.NaN), "00:00");
    assert.equal(formatMmSs(Number.POSITIVE_INFINITY), "00:00");
  });
});

describe("practiceGenerateHelpers", () => {
  it("prefers Flash-tier models and never silently picks glm-5.4 or pro/opus/ultra", () => {
    const mkModel = (id: string, displayName = id) => ({
      id, providerGroup: "p", displayName, ownedBy: "p",
      inputModalities: ["text" as const], outputModalities: ["text"],
      isMultimodal: false, supportsImage: false, supportsVideo: false,
      supportsPdf: false, supportsAudio: false, supportsReasoning: false,
      reasoningLevels: [], supportsToolCall: false, nativeEndpoints: []
    });

    assert.equal(isFlashTierModel(mkModel("glm-5.4")), false);
    assert.equal(isFlashTierModel(mkModel("claude-opus-4")), false);
    assert.equal(isFlashTierModel(mkModel("gemini-2.5-pro")), false);
    assert.equal(isFlashTierModel(mkModel("workbuddy/deepseek-v4.1-flash")), true);

    const catalog = {
      ok: true, baseUrl: "http://127.0.0.1", latencyMs: 10, fetchedAt: "",
      totalCount: 3, multimodalCount: 0, textOnlyCount: 3, providerGroups: ["p"],
      models: [mkModel("glm-5.4"), mkModel("gemini-2.5-flash"), mkModel("workbuddy/deepseek-v4.1-flash")]
    };
    assert.equal(pickPracticeGenModel("", catalog), "workbuddy/deepseek-v4.1-flash");
    assert.equal(pickPracticeGenModel("glm-5.4", catalog), "glm-5.4");

    const priceyOnly = { ...catalog, models: [mkModel("glm-5.4"), mkModel("claude-opus-4")] };
    assert.equal(pickPracticeGenModel("", priceyOnly), "");

    const stepsNoRepair = buildPracticeGenStepper("done", "saving", false);
    assert.equal(stepsNoRepair.find((s) => s.key === "repair")?.cls, "is-skipped");
    const stepsWithRepair = buildPracticeGenStepper("done", "saving", true);
    assert.equal(stepsWithRepair.find((s) => s.key === "repair")?.cls, "is-done");

    const sortedIds = sortPracticeGenModels([
      mkModel("glm-5.4"),
      mkModel("gemini-2.5-flash"),
      mkModel("claude-opus-4"),
      mkModel("gpt-4o-mini"),
      mkModel("workbuddy/deepseek-v4.1-flash")
    ]).map((m) => m.id);
    assert.deepEqual(sortedIds, [
      "gemini-2.5-flash",
      "gpt-4o-mini",
      "workbuddy/deepseek-v4.1-flash",
      "glm-5.4",
      "claude-opus-4"
    ]);

    const repairingSteps = buildPracticeGenStepper("repairing", "repairing", true);
    assert.deepEqual(
      repairingSteps.map((s) => [s.key, s.cls]),
      [["reading", "is-done"], ["gen", "is-done"], ["verify", "is-done"], ["repair", "is-active"], ["save", ""]]
    );

    const errAtVerify = buildPracticeGenStepper("error", "verifying", false);
    assert.deepEqual(
      errAtVerify.map((s) => [s.key, s.cls]),
      [["reading", "is-done"], ["gen", "is-done"], ["verify", "is-error"], ["repair", "is-skipped"], ["save", ""]]
    );

    const errAtRepair = buildPracticeGenStepper("error", "repairing", true);
    assert.deepEqual(
      errAtRepair.map((s) => [s.key, s.cls]),
      [["reading", "is-done"], ["gen", "is-done"], ["verify", "is-done"], ["repair", "is-error"], ["save", ""]]
    );
  });

  it("extracts short names and folder badges for Vault source items", () => {
    assert.equal(vaultSourceShortName("docs/ts/generics.md"), "generics.md");
    assert.equal(vaultSourceShortName("README.md"), "README.md");
    assert.equal(vaultSourceShortName("/root.md"), "root.md");

    assert.equal(vaultSourceFolderBadge({ title: "docs/ts/generics.md", sourceMode: "managed" }), "docs/ts");
    assert.equal(vaultSourceFolderBadge({ title: "standalone.md", sourceMode: "managed" }), "托管");
    assert.equal(vaultSourceFolderBadge({ title: "external.md", sourceMode: "linked" }), "链接");
    assert.equal(vaultSourceFolderBadge({ title: "/root.md", sourceMode: "managed" }), "托管");
  });
});
