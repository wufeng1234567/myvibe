import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  consumeNdjsonEvent,
  formatToolResultPreview,
  type LiveDshJob
} from "../src/ai/dshJobStore.js";

describe("dshJobStore tool_result formatting", () => {
  it("serializes object tool results safely instead of '[object Object]'", () => {
    assert.equal(formatToolResultPreview(null), "");
    assert.equal(formatToolResultPreview("plain ok"), "plain ok");
    assert.equal(formatToolResultPreview({ ok: true, count: 3 }), '{"ok":true,"count":3}');
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    assert.equal(typeof formatToolResultPreview(circular), "string");
  });

  it("populates readable JSON resultPreview in consumeNdjsonEvent", () => {
    const fakeJob = {
      rootKey: "d:/tmp",
      snapshot: {
        jobId: "j1",
        label: "t",
        status: "running",
        provider: "magpie",
        model: "m",
        permissionMode: "read-only",
        cwd: "d:/tmp",
        profile: "headless",
        startedAt: new Date().toISOString(),
        elapsedMs: 0,
        stepCount: 0,
        toolCallsCount: 0,
        toolCalls: [],
        thinkingBlocks: []
      },
      child: null,
      patchPath: "",
      timeoutTimer: null,
      cancelRequested: false,
      timedOut: false,
      stdoutBuffer: "",
      donePromise: Promise.resolve({} as never),
      resolveDone: () => {}
    } as LiveDshJob;

    consumeNdjsonEvent(
      fakeJob,
      JSON.stringify({ type: "tool_call", callId: "c1", tool: "read", input: { path: "a.ts" } })
    );
    consumeNdjsonEvent(
      fakeJob,
      JSON.stringify({ type: "tool_result", callId: "c1", status: "completed", result: { lines: 42 } })
    );
    assert.equal(fakeJob.snapshot.toolCalls?.[0]?.resultPreview, '{"lines":42}');
  });
});
