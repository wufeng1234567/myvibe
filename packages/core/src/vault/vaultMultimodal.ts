/**
 * 文件台多模态大模型视觉解析桥接服务：
 * - 将图片或扫描版 PDF 页面发送至 Magpie 统一多模态网关进行高保真文字/公式/表格/图表理解
 * - 解析结果直接回写 `extracted_chunks` 与 `fts_assets`，让非文本资产立即可被全文检索
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase, upsertFtsEntry } from "../db/database.js";
import { describeFileType } from "../extractors/fileTypes.js";
import type {
  GatewayContentPart,
  VaultMultimodalAnalyzeResult
} from "../schemas/index.js";
import { renderPdfPagesAsPngDataUrls } from "../ai/pdfRasterizer.js";
import { fetchGatewayModels, invokeGatewayChat } from "../ai/magpieGateway.js";
import { getVaultFileDetail } from "./vaultStore.js";

const RASTER_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);

const DEFAULT_VAULT_VISION_PROMPT = [
  "请高精度解析并提取这份文档/图片中的全部可见内容，输出为清晰、结构化的中文 Markdown：",
  "1. 完整转录文字段落与标题层级，不要遗漏数字、编号或关键条款；",
  "2. 若包含表格，请还原为规范的 Markdown 表格；",
  "3. 若包含数学公式，请还原为规范的 LaTeX（`$...$` 或 `$$...$$`）；",
  "4. 若包含柱状图/折线图/流程图等统计图形，请总结图例、坐标维度与关键趋势数值。",
  "直接输出解析结果，不要额外寒暄。"
].join("\n");

export async function analyzeVaultFileWithMultimodal(
  root: string,
  payload: { id: string; model?: string; prompt?: string; saveToIndex?: boolean }
): Promise<VaultMultimodalAnalyzeResult> {
  const detail = await getVaultFileDetail(root, payload.id);
  const { asset } = detail;
  if (asset.indexStatus === "missing_source" || !fs.existsSync(asset.resolvedPath)) {
    throw new Error(`原文件不存在或已移动：${asset.resolvedPath}`);
  }

  const ext = (asset.ext || path.extname(asset.resolvedPath)).toLowerCase();
  const isImage = RASTER_IMAGE_EXTS.has(ext);
  const isPdf = ext === ".pdf";
  if (!isImage && !isPdf) {
    throw new Error(`当前格式（${ext || "未知"}）暂不需要视觉多模态解析`);
  }

  const userPrompt = payload.prompt?.trim() || DEFAULT_VAULT_VISION_PROMPT;
  const parts: GatewayContentPart[] = [{ type: "text", text: userPrompt }];
  let targetModel = payload.model?.trim() || undefined;

  if (isImage) {
    const mimeType = describeFileType(ext).mimeType || "image/png";
    const buf = fs.readFileSync(asset.resolvedPath);
    parts.push({
      type: "image_url",
      dataUrl: `data:${mimeType};base64,${buf.toString("base64")}`,
      detail: "high"
    });
  } else {
    const pageUrls = await renderPdfPagesAsPngDataUrls(asset.resolvedPath, { maxPages: 4 });
    if (pageUrls.length > 0) {
      for (const dataUrl of pageUrls) {
        parts.push({ type: "image_url", dataUrl, detail: "high" });
      }
    } else {
      const catalog = await fetchGatewayModels(root);
      const pdfModel = targetModel
        ? catalog.models.find((m) => m.id === targetModel)
        : catalog.models.find((m) => m.supportsPdf);
      if (pdfModel && pdfModel.supportsPdf) {
        targetModel = pdfModel.id;
      }
      const buf = fs.readFileSync(asset.resolvedPath);
      parts.push({
        type: "pdf_data",
        filename: path.basename(asset.resolvedPath),
        dataUrl: `data:application/pdf;base64,${buf.toString("base64")}`
      });
    }
  }

  const chatRes = await invokeGatewayChat(root, {
    model: targetModel,
    messages: [{ role: "user", content: parts }],
    temperature: 0.2
  });

  const cleanContent = chatRes.content.trim();
  const shortModel = chatRes.model.split("/").pop() || chatRes.model;

  if (payload.saveToIndex !== false && cleanContent) {
    const db = getDatabase(root);
    const now = new Date().toISOString();
    const nextSummary =
      asset.summary.trim() || cleanContent.replace(/\s+/g, " ").trim().slice(0, 140);

    db.prepare("DELETE FROM extracted_chunks WHERE asset_id = ?").run(asset.id);
    const tokenEst = Math.max(1, Math.ceil(cleanContent.length / 3));
    db.prepare(
      "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
    ).run(asset.id, 0, `多模态解析 (${shortModel})`, cleanContent, tokenEst);

    db.prepare(
      "UPDATE assets SET summary = ?, index_status = 'ready', index_error = '', updated_at = ? WHERE id = ?"
    ).run(nextSummary, now, asset.id);

    upsertFtsEntry(db, asset.id, {
      title: asset.title,
      tags: asset.tags,
      companion: detail.companionMarkdown,
      body: cleanContent
    });
  }

  const refreshed = await getVaultFileDetail(root, asset.id);
  return {
    asset: refreshed.asset,
    model: chatRes.model,
    content: cleanContent,
    charCount: cleanContent.length,
    chunkCount: refreshed.chunks.length,
    latencyMs: chatRes.latencyMs
  };
}
