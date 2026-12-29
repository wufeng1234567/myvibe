/**
 * 统一 AI 模型网关与文档工作台多模态解析 MCP 工具注册：
 * - 暴露 `list_ai_models` 供外部 AI 客户端实时查看 Magpie 多模态/纯文本模型目录与默认绑定
 * - 暴露 `analyze_vault_multimodal` 对文件台图片/扫描 PDF 执行按需视觉识别并回写全文索引
 * 注意：供模型读取的所有运行时字段（title / description / describe）严格保持纯英文。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  analyzeVaultFileWithMultimodal,
  fetchGatewayModels,
  getAiGatewayConfig
} from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerAiTools(server: McpServer, root: string): void {
  server.registerTool(
    "list_ai_models",
    {
      title: "List Unified AI Gateway Models",
      description:
        "Fetch available models from the configured Magpie or OpenAI-compatible AI gateway with modality/provider/keyword filtering and pagination (default limit=40, max 200).",
      inputSchema: {
        modality: z
          .enum(["all", "multimodal", "text_only"])
          .optional()
          .default("all")
          .describe("Filter returned models by multimodal capability"),
        providerGroup: z
          .string()
          .optional()
          .describe("Optional provider routing prefix filter (e.g. 'auto', 'workbuddy')"),
        query: z
          .string()
          .optional()
          .describe("Optional case-insensitive keyword filter matching id, displayName, or provider"),
        offset: z.number().int().min(0).optional().default(0).describe("Pagination offset (default 0)"),
        limit: z.number().int().min(1).max(200).optional().default(40).describe("Page size (default 40, max 200)"),
        forceRefresh: z
          .boolean()
          .optional()
          .default(false)
          .describe("Bypass the 60s catalog cache and query the gateway live")
      }
    },
    async ({ modality, providerGroup, query, offset, limit, forceRefresh }) => {
      try {
        const config = getAiGatewayConfig(root);
        const catalog = await fetchGatewayModels(root, { forceRefresh });
        const q = query ? query.trim().toLowerCase() : "";
        const filteredModels = catalog.models.filter((m) => {
          if (modality === "multimodal" && !m.isMultimodal) return false;
          if (modality === "text_only" && m.isMultimodal) return false;
          if (providerGroup && m.providerGroup !== providerGroup.trim()) return false;
          if (q) {
            const hay = `${m.id} ${m.displayName} ${m.providerGroup} ${m.ownedBy} ${m.magpieLabel ?? ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        const pagedModels = filteredModels.slice(offset, offset + limit);
        const hasMore = offset + pagedModels.length < filteredModels.length;
        return okJson({
          ok: catalog.ok,
          baseUrl: catalog.baseUrl,
          latencyMs: catalog.latencyMs,
          defaultVisionModel: config.defaultVisionModel,
          defaultTextModel: config.defaultTextModel,
          totalCount: catalog.totalCount,
          multimodalCount: catalog.multimodalCount,
          textOnlyCount: catalog.textOnlyCount,
          filteredCount: filteredModels.length,
          offset,
          limit,
          hasMore,
          providerGroups: catalog.providerGroups,
          models: pagedModels,
          ...(catalog.errorMessage ? { errorMessage: catalog.errorMessage } : {})
        });
      } catch (err) {
        return errText(err);
      }
    }
  );

  server.registerTool(
    "analyze_vault_multimodal",
    {
      title: "Analyze Vault Image or PDF with Multimodal Model",
      description:
        "Invoke the configured Magpie multimodal model to transcribe or summarize an image or scanned PDF in the Document Vault, optionally writing extracted Markdown back into FTS5 search.",
      inputSchema: {
        id: z.string().describe("Vault document ID (e.g. 'doc_...')"),
        model: z
          .string()
          .optional()
          .describe("Optional multimodal model ID override; defaults to the configured defaultVisionModel"),
        mode: z
          .enum(["transcribe", "summary", "structured"])
          .optional()
          .default("transcribe")
          .describe("Extraction preset: full transcription, concise summary, or structured key-field extraction"),
        prompt: z.string().optional().describe("Optional custom prompt overriding the preset"),
        maxPages: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .default(4)
          .describe("Maximum PDF pages to rasterize and inspect (1-12)"),
        saveToIndex: z
          .boolean()
          .optional()
          .default(true)
          .describe("Write extracted text back into SQLite FTS5 search chunks")
      }
    },
    async (args) => {
      try {
        const result = await analyzeVaultFileWithMultimodal(root, args);
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    }
  );
}
