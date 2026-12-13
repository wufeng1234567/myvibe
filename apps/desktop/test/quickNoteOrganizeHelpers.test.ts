import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GatewayCatalogResult, GatewayModelInfo } from "@myvibe/core";
import {
  buildOrganizeStepper,
  formatTopicLabel,
  isFlashTierModel,
  isHighCostModel,
  parseTagsInput,
  pickQuickNoteOrganizeModel,
  sortQuickNoteModels
} from "../src/renderer/src/components/vault/quickNoteOrganizeHelpers.js";
import {
  IPC_CHANNELS,
  QUICK_NOTE_ORGANIZE_PROGRESS_EVENT
} from "../src/shared/ipcContract.js";
import { QUICK_NOTE_IPC_CHANNELS } from "../src/shared/quickNoteIpcContract.js";
import { mergeUiSessionState, sanitizeUiSessionState } from "../src/shared/uiSessionState.js";

function fakeModel(id: string, displayName: string): GatewayModelInfo {
  return {
    id,
    providerGroup: id.split("/")[0] || "default",
    displayName,
    ownedBy: "test",
    inputModalities: ["text"],
    outputModalities: ["text"],
    isMultimodal: false,
    supportsImage: false,
    supportsVideo: false,
    supportsPdf: false,
    supportsAudio: false,
    supportsReasoning: false,
    reasoningLevels: [],
    supportsToolCall: false,
    nativeEndpoints: []
  };
}

describe("quick note organize helpers & contracts", () => {
  it("identifies flash-tier vs high-cost models and sorts flash models first", () => {
    const glm = fakeModel("zhipu/glm-5.4", "GLM-5.4");
    const opus = fakeModel("anthropic/claude-opus-5-5", "Claude Opus");
    const geminiFlash = fakeModel("google/gemini-3-flash", "Gemini 3 Flash");
    const dsFlash = fakeModel("workbuddy/deepseek-v4.1-flash", "DeepSeek V4.1 Flash");

    assert.equal(isHighCostModel(glm), true);
    assert.equal(isHighCostModel(opus), true);
    assert.equal(isFlashTierModel(glm), false);
    assert.equal(isFlashTierModel(geminiFlash), true);
    assert.equal(isFlashTierModel(dsFlash), true);

    const sorted = sortQuickNoteModels([glm, geminiFlash, opus, dsFlash]);
    assert.deepEqual(
      sorted.map((m) => m.id),
      [
        "google/gemini-3-flash",
        "workbuddy/deepseek-v4.1-flash",
        "zhipu/glm-5.4",
        "anthropic/claude-opus-5-5"
      ]
    );
  });

  it("preserves persisted quickNoteModel and defaults to flash without silently selecting expensive models", () => {
    const catalogOk: GatewayCatalogResult = {
      ok: true,
      baseUrl: "http://127.0.0.1:3425/v1",
      latencyMs: 10,
      fetchedAt: "2026-12-13T00:00:00.000Z",
      totalCount: 4,
      multimodalCount: 1,
      textOnlyCount: 3,
      providerGroups: ["zhipu", "google", "workbuddy"],
      models: [
        fakeModel("zhipu/glm-5.4", "GLM 5.4"),
        fakeModel("anthropic/claude-opus-5-5", "Opus"),
        fakeModel("google/gemini-3-flash", "Gemini 3 Flash"),
        fakeModel("workbuddy/deepseek-v4.1-flash", "DeepSeek V4.1 Flash")
      ]
    };

    // 未持久化时优先 DeepSeek Flash
    assert.equal(pickQuickNoteOrganizeModel("", catalogOk), "workbuddy/deepseek-v4.1-flash");
    // 持久化模型仍在目录内则保留
    assert.equal(pickQuickNoteOrganizeModel("google/gemini-3-flash", catalogOk), "google/gemini-3-flash");
    // 若仅有高价模型，未显式选择时不自动选中
    const expensiveOnly: GatewayCatalogResult = {
      ...catalogOk,
      models: [fakeModel("zhipu/glm-5.4", "GLM 5.4"), fakeModel("anthropic/claude-opus-5-5", "Opus")]
    };
    assert.equal(pickQuickNoteOrganizeModel("", expensiveOnly), "");

    // 网关离线时保留已持久化选型以防刷新回弹
    const offline: GatewayCatalogResult = { ...catalogOk, ok: false, models: [] };
    assert.equal(pickQuickNoteOrganizeModel("google/gemini-3-flash", offline), "google/gemini-3-flash");
  });

  it("maps streaming stepper states, tags, topics, UI session persistence, and IPC contracts", () => {
    const step1 = buildOrganizeStepper("generating", "reading");
    assert.deepEqual(
      step1.map((s) => s.cls),
      ["is-done", "is-active", ""]
    );
    const stepErr = buildOrganizeStepper("error", "parsing");
    assert.deepEqual(
      stepErr.map((s) => s.cls),
      ["is-done", "is-done", "is-error"]
    );
    const stepDone = buildOrganizeStepper("done", "parsing");
    assert.deepEqual(
      stepDone.map((s) => s.cls),
      ["is-done", "is-done", "is-done"]
    );

    assert.deepEqual(parseTagsInput("redis, 缓存，调试 redis"), ["redis", "缓存", "调试"]);
    assert.equal(formatTopicLabel("pitfalls"), "pitfalls · 避坑排错");

    const merged = mergeUiSessionState(sanitizeUiSessionState({}), {
      vault: { quickNoteModel: "workbuddy/deepseek-v4.1-flash" }
    });
    assert.equal(merged.vault?.quickNoteModel, "workbuddy/deepseek-v4.1-flash");

    assert.equal(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW, QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW);
    assert.equal(IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY, QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY);
    assert.equal(QUICK_NOTE_ORGANIZE_PROGRESS_EVENT, "quickNote:organizeProgress");
  });
});
