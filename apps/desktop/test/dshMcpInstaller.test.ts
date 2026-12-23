import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { patchCordisPatchYaml } from "../src/main/ipc/dshMcpInstaller.js";
import type { McpConnectInfo } from "../src/shared/updaterIpcContract.js";

const SAMPLE_INFO: McpConnectInfo = {
  name: "myvibe",
  bundled: true,
  available: true,
  entryPath: "C:\\Users\\demo\\AppData\\Local\\Programs\\MyVibe\\resources\\mcp\\dist\\index.js",
  dataDir: "C:\\Users\\demo\\AppData\\Roaming\\myvibe-desktop\\myvibe-data",
  command: "C:\\Users\\demo\\AppData\\Local\\Programs\\MyVibe\\MyVibe.exe",
  args: [
    "--no-warnings=ExperimentalWarning",
    "C:\\Users\\demo\\AppData\\Local\\Programs\\MyVibe\\resources\\mcp\\dist\\index.js",
    "--data-dir",
    "C:\\Users\\demo\\AppData\\Roaming\\myvibe-desktop\\myvibe-data"
  ],
  argsText: "",
  env: {
    ELECTRON_RUN_AS_NODE: "1",
    MYVIBE_HOME: "C:\\Users\\demo\\AppData\\Roaming\\myvibe-desktop\\myvibe-data",
    MYVIBE_SKIP_STARTUP_PROBE: "1"
  },
  envText: "",
  jsonSnippet: ""
};

describe("dshMcpInstaller patchCordisPatchYaml", () => {
  it("inserts into empty or [] cordis.patch.yml cleanly", () => {
    const res = patchCordisPatchYaml("# comment\n[]\n", SAMPLE_INFO);
    assert.equal(res.action, "inserted");
    assert.ok(res.next.includes("# comment"));
    assert.ok(res.next.includes("- id: mcp-server-myvibe"));
    assert.ok(res.next.includes("ELECTRON_RUN_AS_NODE: \"1\""));
    assert.ok(res.next.includes("C:/Users/demo/AppData/Local/Programs/MyVibe/MyVibe.exe"));
    assert.ok(!res.next.includes("\n[]"));
  });

  it("preserves existing models and other MCP servers when inserting", () => {
    const raw = [
      "- id: llm-custom",
      "  config:",
      "    baseURL: http://127.0.0.1:3425/v1",
      "- insert:",
      "    - id: mcp-server-goodnews",
      "      name: \"@deepseek-ai/dsh-mcp-manager/server\"",
      "      config:",
      "        serverName: goodnews",
      ""
    ].join("\n");
    const res = patchCordisPatchYaml(raw, SAMPLE_INFO);
    assert.equal(res.action, "inserted");
    assert.ok(res.next.includes("llm-custom"));
    assert.ok(res.next.includes("mcp-server-goodnews"));
    assert.ok(res.next.includes("mcp-server-myvibe"));
  });

  it("updates existing mcp-server-myvibe block in-place and removes disabled: true override", () => {
    const raw = [
      "- insert:",
      "    - id: mcp-server-myvibe",
      "      name: \"@deepseek-ai/dsh-mcp-manager/server\"",
      "      config:",
      "        serverName: myvibe",
      "        transport: stdio",
      "        command: node",
      "        args:",
      "          - old.js",
      "    - id: mcp-server-other",
      "      name: \"@deepseek-ai/dsh-mcp-manager/server\"",
      "      config:",
      "        serverName: other",
      "- id: mcp-server-myvibe",
      "  disabled: true",
      ""
    ].join("\n");
    const res = patchCordisPatchYaml(raw, SAMPLE_INFO);
    assert.equal(res.action, "updated");
    assert.ok(!res.next.includes("old.js"));
    assert.ok(!res.next.includes("disabled: true"));
    assert.ok(res.next.includes("mcp-server-other"));
    assert.ok(res.next.includes("MyVibe.exe"));
  });
});
