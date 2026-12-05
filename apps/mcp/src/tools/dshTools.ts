/**
 * DeepSeek Harness (`dsh` CLI) 跨代理空闲模型委派 MCP 工具注册：
 * - `dsh_status`：探测本机 dsh CLI、渠道模型目录及默认路由（支持持久化调整默认模型）
 * - `delegate_to_dsh`：向空闲 dsh 下发自包含任务（支持同步、真异步 `background: true` 并行、模型指定及 `sessionId` 续跑）
 * - `get_dsh_task`：长轮询、追踪或中止已委派的 dsh 后台任务
 * 注意：供模型读取的所有运行时字段（title / description / describe）严格保持纯英文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { delegateToDsh, getDshTask, inspectDshStatus } from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerDshTools(server: McpServer, root: string): void {
  server.registerTool(
    "dsh_status",
    {
      title: "Inspect DeepSeek Harness (dsh) CLI & Models",
      description:
        "Inspect local DeepSeek Harness (`dsh` CLI) availability, configured providers and models (with secrets stripped), active concurrency, recent jobs, and effective default routing (defaults to magpie / workbuddy/deepseek-v4.1-flash). Optionally persist a new default provider, model, or reasoningEffort.",
      inputSchema: {
        provider: z
          .string()
          .optional()
          .describe("Optional provider ID filter (e.g. 'magpie', 'stravia')"),
        profile: z
          .string()
          .optional()
          .describe("Optional dsh profile name; defaults to configured defaultProfile ('headless')"),
        forceRefresh: z
          .boolean()
          .optional()
          .default(false)
          .describe("Bypass the 60s dsh config cache and inspect CLI live"),
        setDefault: z
          .object({
            provider: z.string().optional().describe("Persist default dsh provider ID"),
            model: z.string().optional().describe("Persist default dsh model ID"),
            reasoningEffort: z
              .string()
              .optional()
              .describe("Persist default reasoning effort (pass empty string to clear)")
          })
          .optional()
          .describe("Optional default routing settings to persist in dsh-delegate.json")
      }
    },
    async ({ provider, profile, forceRefresh, setDefault }) => {
      try {
        const res = await inspectDshStatus(root, { provider, profile, forceRefresh, setDefault });
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "delegate_to_dsh",
    {
      title: "Delegate Subtask to DeepSeek Harness (dsh)",
      description:
        "Offload a self-contained, mechanical, or parallelizable subtask (read-only exploration/audits, boilerplate unit tests, disjoint-file edits, docs/comment generation, or independent diff reviews) to an idle DeepSeek Harness (`dsh headless`) worker. Defaults to magpie / workbuddy/deepseek-v4.1-flash and supports per-task model overrides, true background parallel execution (`background: true`), and multi-turn `sessionId` continuation for rework after review.",
      inputSchema: {
        task: z
          .string()
          .describe(
            "Self-contained task prompt specifying exact goal, allowed file paths/scope, conventions, verification command (if needed), and concise output format"
          ),
        cwd: z.string().describe("Absolute workspace directory path where the dsh worker will operate"),
        provider: z
          .string()
          .optional()
          .describe(
            "Optional provider ID override; inferred automatically when model uniquely matches one provider, otherwise defaults to configured defaultProvider ('magpie')"
          ),
        model: z
          .string()
          .optional()
          .describe(
            "Optional model ID override; defaults to configured defaultModel ('workbuddy/deepseek-v4.1-flash'). Call dsh_status to view available models."
          ),
        reasoningEffort: z
          .string()
          .optional()
          .describe("Optional reasoning effort (e.g. 'off', 'low', 'medium', 'high', 'xhigh', 'max')"),
        permissionMode: z
          .enum(["read-only", "workspace-write", "danger-full-access"])
          .optional()
          .default("workspace-write")
          .describe(
            "Sandbox mode: 'read-only' for analysis/review, 'workspace-write' for file edits without shell (pwsh is sandbox-blocked on Windows in workspace-write), 'danger-full-access' when shell/tests/builds inside cwd are required"
          ),
        sessionId: z
          .string()
          .optional()
          .describe("Optional dsh session ID returned by an earlier run to continue or request rework"),
        background: z
          .boolean()
          .optional()
          .default(false)
          .describe(
            "When true, return immediately with running jobId so the main agent can work in parallel and retrieve results later via get_dsh_task"
          ),
        waitSeconds: z
          .number()
          .min(0)
          .max(600)
          .optional()
          .describe("Optional wait window in seconds before returning current status if still running (ignored when background=true)"),
        timeoutMs: z
          .number()
          .int()
          .min(10000)
          .max(600000)
          .optional()
          .describe("Hard execution timeout in milliseconds (10000-600000, default 300000)"),
        label: z.string().optional().describe("Short human-readable task label for status tracking"),
        profile: z.string().optional().describe("Optional dsh profile override (default 'headless')"),
        includeTrace: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include compact tool call and thinking trace previews in the returned job snapshot")
      }
    },
    async (args) => {
      try {
        const res = await delegateToDsh(root, args);
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "get_dsh_task",
    {
      title: "Inspect, Poll, or Cancel Delegated DSH Task",
      description:
        "Inspect status, long-poll until completion (`waitSeconds`), or terminate (`cancel: true`) a delegated dsh worker by `jobId`, or list active and recent dsh jobs when `jobId` is omitted.",
      inputSchema: {
        jobId: z
          .string()
          .optional()
          .describe("Optional delegated dsh jobId; omit to list active and recent dsh tasks"),
        waitSeconds: z
          .number()
          .min(0)
          .max(120)
          .optional()
          .describe("Optional long-poll wait in seconds while the specified job is running"),
        cancel: z
          .boolean()
          .optional()
          .default(false)
          .describe("When true with jobId, kill the running dsh worker process tree"),
        includeTrace: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include tool call and thinking trace previews when fetching a single job"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .default(15)
          .describe("Maximum recent jobs to return when jobId is omitted (1-50)")
      }
    },
    async (args) => {
      try {
        const res = await getDshTask(root, args);
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    }
  );
}
