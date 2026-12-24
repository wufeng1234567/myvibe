import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildDelegatedTaskPrompt,
  buildDshPatchYaml,
  cleanUserQueryForTransport,
  clearDshStatusCache,
  closeAllDatabases,
  DEFAULT_DSH_MODEL,
  DEFAULT_DSH_PROVIDER,
  delegateToDsh,
  getDshDelegateConfig,
  getDshTask,
  inspectDshStatus,
  isSyntheticSystemQuery,
  parseDshDumpConfigYaml,
  shutdownAllDshJobs
} from "../src/index.js";

const tempDirs: string[] = [];
const prevEnvBin = process.env.MYVIBE_DSH_BIN;
const prevEnvDepth = process.env.MYVIBE_DSH_DELEGATE_DEPTH;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMockDshScript(dir: string): string {
  const mockSecret = ["sk", "ant", "unitmocktoken1234567890abcd"].join("-");
  const scriptPath = path.join(dir, "mock-dsh.mjs");
  const source = `
import fs from "node:fs";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("0.2.1-mock");
  process.exit(0);
}

if (args.includes("--dump-config")) {
  console.log(\`
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: magpie
    model: workbuddy/deepseek-v4.1-flash
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      stravia:
        api: openai-responses
        apiKey: ${mockSecret}
        displayName: Stravia Gateway
        models:
          - contextWindow: 1000000
            id: claude-sonnet-5-5
            input:
              - text
              - image
            name: Claude Sonnet 5.5
            reasoningEfforts:
              high: high
              low: low
      magpie:
        displayName: Magpie
        api: openai-completions
        headers:
          Authorization: Bearer ${mockSecret}
        models:
          - id: workbuddy/deepseek-v4.1-flash
            name: Deepseek-V4.1-Flash
            contextWindow: 1000000
            input: [text, image]
            reasoningEfforts:
              'off': none
              low: low
              high: high
          - id: workbuddy/glm-5.3-flash
            name: GLM-5.3-Flash
            contextWindow: 1000000
            input:
              - text
              - image
            reasoningEfforts:
              low: low
              high: high
              max: max
- id: mcp-myvibe
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: myvibe
    transport: stdio
- id: pwsh-sandbox
  name: '@deepseek-ai/dsh-pwsh-sandbox'
  disabled: !!js process.platform !== 'win32'
- id: tool-pwsh
  name: '@deepseek-ai/dsh-tool-pwsh'
  disabled: !!js process.platform !== 'win32'
\`);
  process.exit(0);
}

const patchIdx = args.indexOf("--patch");
const patchPath = patchIdx >= 0 ? args[patchIdx + 1] : "";
const patchContent = patchPath && fs.existsSync(patchPath) ? fs.readFileSync(patchPath, "utf8") : "";
const sessIdx = args.indexOf("--session-id");
const resumedSessionId = sessIdx >= 0 ? args[sessIdx + 1] : "";

let stdinText = "";
for await (const chunk of process.stdin) {
  stdinText += chunk.toString("utf8");
}

if (stdinText.includes("SLOW_SLEEP")) {
  console.log(JSON.stringify({ type: "session", sessionId: "session-slow-001", cwd: process.cwd() }));
  setTimeout(() => {
    console.log(JSON.stringify({ type: "final", text: "LATE_FINISH" }));
    process.exit(0);
  }, 5000);
} else if (stdinText.includes("ASYNC_SHORT")) {
  console.log(JSON.stringify({ type: "session", sessionId: "session-async-001", cwd: process.cwd() }));
  setTimeout(() => {
    console.log(JSON.stringify({ type: "status", phase: "step_start", turn: 1, step: 1 }));
    console.log(JSON.stringify({ type: "tool_call", callId: "c1", tool: "read", input: { file_path: "a.txt" } }));
    console.log(JSON.stringify({ type: "tool_result", callId: "c1", status: "completed", result: "ok" }));
    console.log(JSON.stringify({ type: "status", phase: "step_end", turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, cacheReadTokens: 80 } }));
    console.log(JSON.stringify({ type: "final", text: JSON.stringify({ patchPath, patchContent, mode: process.env.DSH_PERMISSION_MODE, depth: process.env.MYVIBE_DSH_DELEGATE_DEPTH, resumedSessionId }) }));
    process.exit(0);
  }, 180);
} else {
  const sid = resumedSessionId || "session-sync-001";
  console.log(JSON.stringify({ type: "session", sessionId: sid, cwd: process.cwd() }));
  console.log(JSON.stringify({ type: "status", phase: "step_start", turn: 1, step: 1 }));
  console.log(JSON.stringify({ type: "thinking", text: "Checking prompt and patch configuration." }));
  console.log(JSON.stringify({ type: "tool_call", callId: "c1", tool: "read", input: { file_path: "probe.txt" } }));
  console.log(JSON.stringify({ type: "tool_result", callId: "c1", status: "completed", result: "TOKEN=OK" }));
  console.log(JSON.stringify({ type: "status", phase: "step_end", turn: 1, step: 1, usage: { inputTokens: 500, outputTokens: 45, totalTokens: 545, cacheReadTokens: 400 } }));
  console.log(JSON.stringify({ type: "text", text: "OK" }));
  console.log(JSON.stringify({ type: "status", phase: "turn_end", turn: 1, reason: { kind: "completed" } }));
  console.log(JSON.stringify({ type: "final", text: JSON.stringify({ patchPath, patchContent, mode: process.env.DSH_PERMISSION_MODE, depth: process.env.MYVIBE_DSH_DELEGATE_DEPTH, resumedSessionId, hasDelegateTag: stdinText.startsWith("[MYVIBE_DELEGATE ") }) }));
  process.exit(0);
}
`;
  fs.writeFileSync(scriptPath, source, "utf8");
  return scriptPath;
}

afterEach(async () => {
  shutdownAllDshJobs();
  clearDshStatusCache();
  closeAllDatabases();
  if (prevEnvBin === undefined) delete process.env.MYVIBE_DSH_BIN;
  else process.env.MYVIBE_DSH_BIN = prevEnvBin;
  if (prevEnvDepth === undefined) delete process.env.MYVIBE_DSH_DELEGATE_DEPTH;
  else process.env.MYVIBE_DSH_DELEGATE_DEPTH = prevEnvDepth;

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        await fs.promises.rm(dir, { recursive: true, force: true });
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if ((code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") && attempt < 24) {
          await new Promise((r) => setTimeout(r, 150));
          continue;
        }
        throw err;
      }
    }
  }
});

describe("dshDelegate", () => {
  it("parses dump-config YAML with arbitrary model key order and strips all credential fields", () => {
    const mockSecret = ["sk", "mock", "9876543210abcdef1234"].join("-");
    const yaml = `
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: magpie
    model: workbuddy/deepseek-v4.1-flash
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      stravia:
        api: openai-responses
        apiKey: ${mockSecret}
        displayName: Stravia Gateway
        models:
          - contextWindow: 1000000
            id: claude-opus-5-5
            input:
              - text
              - image
            name: Claude Opus 5.5
            reasoningEfforts:
              high: high
              low: low
      magpie:
        displayName: Magpie
        api: openai-completions
        headers:
          Authorization: Bearer ${mockSecret}
        models:
          - id: workbuddy/deepseek-v4.1-flash
            name: Deepseek-V4.1-Flash · WorkBuddy
            contextWindow: 1000000
            input: [text, image]
            reasoningEfforts:
              'off': none
              low: low
              high: high
          - id: workbuddy/glm-5.4
            name: GLM-5.4 · WorkBuddy
            contextWindow: 1000000
            input: [text, image]
        streamIdleTimeoutMs: 600000
- id: mcp-myvibe
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: myvibe
- id: mcp-disabled
  name: '@deepseek-ai/dsh-mcp-client'
  disabled: true
  config:
    serverName: myvibe
- id: pwsh-sandbox
  name: '@deepseek-ai/dsh-pwsh-sandbox'
  disabled: !!js process.platform !== 'win32'
- id: tool-pwsh
  name: '@deepseek-ai/dsh-tool-pwsh'
  disabled: !!js process.platform !== 'win32'
`;
    const parsed = parseDshDumpConfigYaml(yaml);
    assert.deepEqual(parsed.configuredDefault, {
      provider: "magpie",
      model: "workbuddy/deepseek-v4.1-flash"
    });
    assert.deepEqual(parsed.myvibeMcpEntryIds, ["mcp-myvibe"]);
    assert.deepEqual(parsed.winSandboxEntryIds, ["pwsh-sandbox", "tool-pwsh"]);
    assert.equal(parsed.providers.length, 2);

    const serialized = JSON.stringify(parsed);
    assert.ok(!serialized.includes(mockSecret));
    assert.ok(!serialized.includes("apiKey"));

    const stravia = parsed.providers.find((p) => p.id === "stravia");
    assert.ok(stravia);
    assert.equal(stravia.models[0].id, "claude-opus-5-5");
    assert.deepEqual(stravia.models[0].inputModalities, ["text", "image"]);
    assert.deepEqual(stravia.models[0].reasoningEfforts, ["high", "low"]);
    assert.equal(stravia.models[0].isFlashTier, false);

    const magpie = parsed.providers.find((p) => p.id === "magpie");
    assert.ok(magpie);
    assert.equal(magpie.models[0].isFlashTier, true);
    assert.deepEqual(magpie.models[0].reasoningEfforts, ["off", "low", "high"]);
    assert.equal(magpie.models[1].isFlashTier, false);
  });

  it("builds safe patch YAML, delegated prompt guards, and suppresses persona harvesting", () => {
    const patch = buildDshPatchYaml({
      provider: "magpie",
      model: "workbuddy/glm-5.3-flash",
      reasoningEffort: "low",
      disableEntryIds: ["mcp-myvibe"]
    });
    assert.ok(patch.includes('"provider":') === false);
    assert.ok(patch.includes('provider: "magpie"'));
    assert.ok(patch.includes('model: "workbuddy/glm-5.3-flash"'));
    assert.ok(patch.includes('reasoningEffort: "low"'));
    assert.ok(patch.includes('- id: "mcp-myvibe"\n  disabled: true'));

    const winPrompt = buildDelegatedTaskPrompt("Update helper.ts", {
      permissionMode: "workspace-write",
      cwd: "D:\\proj",
      platform: "win32"
    });
    assert.ok(winPrompt.startsWith("[MYVIBE_DELEGATE "));
    assert.ok(winPrompt.includes("do NOT call `pwsh`"));
    assert.equal(isSyntheticSystemQuery(winPrompt), true);
    assert.equal(cleanUserQueryForTransport(winPrompt).text, "");

    const fullAccessPrompt = buildDelegatedTaskPrompt("Run tests", {
      permissionMode: "danger-full-access",
      cwd: "D:\\proj",
      platform: "win32"
    });
    assert.ok(fullAccessPrompt.includes("Never run `git push`"));
  });

  it("runs sync default routing, model overrides, provider inference, and session continuation via MYVIBE_DSH_BIN", async () => {
    const root = makeTempDir("myvibe-dsh-data-");
    const workDir = makeTempDir("myvibe-dsh-work-");
    const binDir = makeTempDir("myvibe-dsh-bin-");
    process.env.MYVIBE_DSH_BIN = createMockDshScript(binDir);
    clearDshStatusCache();

    const status = await inspectDshStatus(root, { forceRefresh: true });
    assert.equal(status.installed, true);
    assert.equal(status.version, "0.2.1-mock");
    assert.equal(status.effectiveDefault.provider, DEFAULT_DSH_PROVIDER);
    assert.equal(status.effectiveDefault.model, DEFAULT_DSH_MODEL);
    assert.equal(status.providers.length, 2);

    // 1. Default model run
    const syncJob = await delegateToDsh(root, {
      cwd: workDir,
      task: "Inspect probe.txt",
      permissionMode: "read-only"
    });
    assert.equal(syncJob.status, "completed");
    assert.equal(syncJob.provider, "magpie");
    assert.equal(syncJob.model, "workbuddy/deepseek-v4.1-flash");
    assert.equal(syncJob.sessionId, "session-sync-001");
    assert.equal(syncJob.stepCount, 1);
    assert.equal(syncJob.toolCallsCount, 1);
    assert.equal(syncJob.usage?.cacheReadTokens, 400);

    const payload1 = JSON.parse(syncJob.finalText || "{}") as {
      patchPath: string;
      patchContent: string;
      mode: string;
      depth: string;
      hasDelegateTag: boolean;
    };
    assert.equal(fs.existsSync(payload1.patchPath), false, "temp patch file must be cleaned up");
    assert.ok(payload1.patchContent.includes('model: "workbuddy/deepseek-v4.1-flash"'));
    assert.ok(payload1.patchContent.includes('- id: "mcp-myvibe"\n  disabled: true'));
    if (process.platform === "win32") {
      assert.ok(payload1.patchContent.includes('- id: "pwsh-sandbox"\n  disabled: true'));
      assert.ok(payload1.patchContent.includes('- id: "tool-pwsh"\n  disabled: true'));
    }
    assert.equal(payload1.mode, "read-only");
    assert.equal(payload1.depth, "1");
    assert.equal(payload1.hasDelegateTag, true);

    const fullAccessJob = await delegateToDsh(root, {
      cwd: workDir,
      task: "Run tests in full access mode",
      permissionMode: "danger-full-access"
    });
    assert.equal(fullAccessJob.status, "completed");
    const fullPayload = JSON.parse(fullAccessJob.finalText || "{}") as { patchContent: string; mode: string };
    assert.equal(fullPayload.mode, "danger-full-access");
    assert.ok(fullPayload.patchContent.includes('- id: "mcp-myvibe"\n  disabled: true'));
    assert.equal(fullPayload.patchContent.includes("pwsh-sandbox"), false);
    assert.equal(fullPayload.patchContent.includes("tool-pwsh"), false);

    // 2. Explicit model override + reasoningEffort + session continuation
    const overrideJob = await delegateToDsh(root, {
      cwd: workDir,
      task: "Re-check probe.txt",
      model: "workbuddy/glm-5.3-flash",
      reasoningEffort: "low",
      sessionId: syncJob.sessionId,
      permissionMode: "read-only"
    });
    assert.equal(overrideJob.status, "completed");
    assert.equal(overrideJob.provider, "magpie");
    assert.equal(overrideJob.model, "workbuddy/glm-5.3-flash");
    assert.equal(overrideJob.resumedFromSessionId, syncJob.sessionId);
    const payload2 = JSON.parse(overrideJob.finalText || "{}") as {
      patchContent: string;
      resumedSessionId: string;
    };
    assert.ok(payload2.patchContent.includes('model: "workbuddy/glm-5.3-flash"'));
    assert.ok(payload2.patchContent.includes('reasoningEffort: "low"'));
    assert.equal(payload2.resumedSessionId, syncJob.sessionId);

    // 3. Unique provider inference when omitting provider
    const inferredJob = await delegateToDsh(root, {
      cwd: workDir,
      task: "Review diff",
      model: "claude-sonnet-5-5",
      permissionMode: "read-only"
    });
    assert.equal(inferredJob.status, "completed");
    assert.equal(inferredJob.provider, "stravia");
    assert.equal(inferredJob.model, "claude-sonnet-5-5");

    // 4. Reject invalid model and unsupported reasoningEffort fast
    await assert.rejects(
      () => delegateToDsh(root, { cwd: workDir, task: "noop", model: "missing/model" }),
      /not configured under provider/
    );
    await assert.rejects(
      () =>
        delegateToDsh(root, {
          cwd: workDir,
          task: "noop",
          model: "workbuddy/glm-5.3-flash",
          reasoningEffort: "xhigh"
        }),
      /does not support reasoningEffort/
    );

    // 5. setDefault persistence updates subsequent calls
    await inspectDshStatus(root, {
      setDefault: { provider: "magpie", model: "workbuddy/glm-5.3-flash", reasoningEffort: "low" }
    });
    assert.equal(getDshDelegateConfig(root).defaultModel, "workbuddy/glm-5.3-flash");
    const afterDefault = await delegateToDsh(root, { cwd: workDir, task: "Default changed" });
    assert.equal(afterDefault.model, "workbuddy/glm-5.3-flash");
    assert.equal(afterDefault.reasoningEffort, "low");
    assert.equal(afterDefault.permissionMode, "workspace-write");
    if (process.platform === "win32") {
      const afterPayload = JSON.parse(afterDefault.finalText || "{}") as { patchContent: string };
      assert.ok(afterPayload.patchContent.includes('- id: "pwsh-sandbox"\n  disabled: true'));
      assert.ok(afterPayload.patchContent.includes('- id: "tool-pwsh"\n  disabled: true'));
    }
  });

  it("supports background parallel execution, long-poll completion, cancellation, timeouts, and recursion guard", async () => {
    const root = makeTempDir("myvibe-dsh-bg-data-");
    const workDir = makeTempDir("myvibe-dsh-bg-work-");
    const binDir = makeTempDir("myvibe-dsh-bg-bin-");
    process.env.MYVIBE_DSH_BIN = createMockDshScript(binDir);
    clearDshStatusCache();

    // Background run -> immediate running -> poll to completion
    const bg = await delegateToDsh(root, {
      cwd: workDir,
      task: "ASYNC_SHORT run background check",
      background: true,
      label: "Async Short Check"
    });
    assert.equal(bg.status, "running");
    const finished = await getDshTask(root, { jobId: bg.jobId, waitSeconds: 5 });
    assert.ok("jobId" in finished);
    assert.equal(finished.status, "completed");
    assert.equal(finished.sessionId, "session-async-001");

    // Cancel running slow task
    const slowForCancel = await delegateToDsh(root, {
      cwd: workDir,
      task: "SLOW_SLEEP cancel test",
      background: true
    });
    assert.equal(slowForCancel.status, "running");
    const cancelled = await getDshTask(root, { jobId: slowForCancel.jobId, cancel: true });
    assert.ok("jobId" in cancelled);
    assert.equal(cancelled.status, "cancelled");

    // Hard timeoutMs enforcement
    const timedOut = await delegateToDsh(root, {
      cwd: workDir,
      task: "SLOW_SLEEP timeout test",
      timeoutMs: 500
    });
    assert.equal(timedOut.status, "timeout");

    // Listing recent tasks omits nothing and reports runningCount=0
    const listRes = await getDshTask(root, {});
    assert.ok("jobs" in listRes);
    assert.equal(listRes.runningCount, 0);
    assert.ok(listRes.jobs.length >= 3);

    // Recursion guard
    process.env.MYVIBE_DSH_DELEGATE_DEPTH = "1";
    await assert.rejects(
      () => delegateToDsh(root, { cwd: workDir, task: "Must reject recursion" }),
      /Nested DSH delegation is blocked/
    );
  });
});
