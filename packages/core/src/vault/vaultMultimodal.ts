/**
 * 文件台多模态大模型视觉解析与 AI 知识提炼服务：
 * - 将图片或扫描版 PDF 页面发送至 Magpie 统一多模态网关进行文字/公式/表格/图表理解，并写回 FTS5 全文索引
 * - 基于统一网关能力为文件生成检索标签/一句话摘要/伴生检索备注，或直接提炼为四层经验笔记草稿
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase, upsertFtsEntry } from "../db/database.js";
import { describeFileType } from "../extractors/fileTypes.js";
import { extractPptxSlideImageDataUrls } from "../extractors/presentationParser.js";
import type {
  GatewayContentPart,
  NoteTopic,
  VaultAiNoteDraft,
  VaultAiSummaryResult,
  VaultFileDetail,
  VaultMultimodalAnalyzeResult,
  VaultMultimodalMode
} from "../schemas/index.js";
import { renderPdfPagesAsPngDataUrls } from "../ai/pdfRasterizer.js";
import { fetchGatewayModels, invokeGatewayChat } from "../ai/magpieGateway.js";
import { getVaultFileDetail, saveCompanionNote } from "./vaultStore.js";

const RASTER_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
const PPTX_VISION_EXTS = new Set([".pptx", ".ppsx", ".potx"]);
const VALID_NOTE_TOPICS = new Set<NoteTopic>(["prefs", "pitfalls", "patterns", "refs"]);

const MODE_PROMPTS: Record<VaultMultimodalMode, string> = {
  transcribe: [
    "请高精度解析并提取这份文档/图片中的全部可见内容，输出为清晰、结构化的中文 Markdown：",
    "1. 完整转录文字段落与标题层级，不要遗漏数字、编号或关键条款；",
    "2. 若包含表格，请还原为规范的 Markdown 表格；",
    "3. 若包含数学公式，请还原为规范的 LaTeX（`$...$` 或 `$$...$$`）；",
    "4. 若包含柱状图/折线图/流程图等统计图形，请总结图例、坐标维度与关键趋势数值。",
    "直接输出解析结果，不要额外寒暄。"
  ].join("\n"),
  summary: [
    "请用中文 Markdown 对这份文档/图片做高度浓缩的摘要总结：",
    "1. 一句话核心主旨；",
    "2. 关键结论与核心要点（分条列出）；",
    "3. 关键数字、指标、时间节点或实体信息。",
    "直接输出结构化中文结果，不要多余客套。"
  ].join("\n"),
  structured: [
    "请提取这份文档/图片中的全部结构化关键字段与实体信息，并输出清晰的中文 Markdown：",
    "1. 列出关键实体/字段（如编号、主体、时间、金额、规格、状态等键值表）；",
    "2. 保留核心数据明细表或关键公式。",
    "直接输出结构化 Markdown，不要多余寒暄。"
  ].join("\n")
};

async function buildVisualPartsForAsset(
  root: string,
  resolvedPath: string,
  ext: string,
  requestedModel: string | undefined,
  maxPages: number
): Promise<{ visualParts: GatewayContentPart[]; resolvedModel?: string }> {
  const isImage = RASTER_IMAGE_EXTS.has(ext);
  const isPdf = ext === ".pdf";
  const isPptx = PPTX_VISION_EXTS.has(ext);
  if (!isImage && !isPdf && !isPptx) {
    return { visualParts: [], resolvedModel: requestedModel };
  }
  const stat = fs.statSync(resolvedPath);

  if (isPptx) {
    const slideUrls = extractPptxSlideImageDataUrls(resolvedPath, { maxImages: maxPages });
    return {
      visualParts: slideUrls.map((dataUrl) => ({
        type: "image_url" as const,
        dataUrl,
        detail: "high" as const
      })),
      resolvedModel: requestedModel
    };
  }

  if (isImage) {
    if (stat.size > 15 * 1024 * 1024) {
      throw new Error("图片体积超过 15 MB 上限，请压缩或裁剪后再执行多模态解析");
    }
    const mimeType = describeFileType(ext).mimeType || "image/png";
    const buf = fs.readFileSync(resolvedPath);
    return {
      visualParts: [
        {
          type: "image_url",
          dataUrl: `data:${mimeType};base64,${buf.toString("base64")}`,
          detail: "high"
        }
      ],
      resolvedModel: requestedModel
    };
  }

  const pageUrls = await renderPdfPagesAsPngDataUrls(resolvedPath, { maxPages });
  if (pageUrls.length > 0) {
    return {
      visualParts: pageUrls.map((dataUrl) => ({
        type: "image_url" as const,
        dataUrl,
        detail: "high" as const
      })),
      resolvedModel: requestedModel
    };
  }

  if (stat.size > 20 * 1024 * 1024) {
    throw new Error("PDF 原件超过 20 MB 直传上限，请拆分后再试");
  }

  let targetModel = requestedModel;
  const catalog = await fetchGatewayModels(root);
  const pdfModel = targetModel
    ? catalog.models.find((m) => m.id === targetModel)
    : catalog.models.find((m) => m.supportsPdf);
  if (pdfModel && pdfModel.supportsPdf) {
    targetModel = pdfModel.id;
  }
  const buf = fs.readFileSync(resolvedPath);
  return {
    visualParts: [
      {
        type: "pdf_data",
        filename: path.basename(resolvedPath),
        dataUrl: `data:application/pdf;base64,${buf.toString("base64")}`
      }
    ],
    resolvedModel: targetModel
  };
}

function parseLooseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  const unwrapped = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  const candidates = [unwrapped];
  const firstBrace = unwrapped.indexOf("{");
  const lastBrace = unwrapped.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(unwrapped.slice(firstBrace, lastBrace + 1));
  }
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 忽略单次解析失败并尝试下一候选片段
    }
  }
  return null;
}

function normalizeTagList(raw: unknown, maxCount = 8): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= maxCount) break;
  }
  return out;
}

async function collectAssetContextForAi(
  root: string,
  detail: VaultFileDetail,
  requestedModel: string | undefined
): Promise<{ contextParts: GatewayContentPart[]; resolvedModel?: string; needsVision: boolean }> {
  const { asset, companionMarkdown, inlineContent, preview, chunks } = detail;
  const textPieces: string[] = [];
  if (inlineContent && inlineContent.trim()) {
    textPieces.push(inlineContent.trim());
  } else if (preview?.text && preview.text.trim()) {
    textPieces.push(preview.text.trim());
  } else if (chunks.length > 0) {
    textPieces.push(chunks.map((c) => `[${c.locator}]\n${c.preview}`).join("\n\n"));
  }
  if (companionMarkdown.trim()) {
    textPieces.push(`【现有检索备注】\n${companionMarkdown.trim()}`);
  }

  const combinedText = textPieces.join("\n\n").trim();
  const headerInfo = [
    `文件名：${asset.title}`,
    `格式：${asset.formatLabel} (${asset.ext || "未知"})`,
    asset.tags.length > 0 ? `已有标签：${asset.tags.join(", ")}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  if (combinedText.length >= 20) {
    const excerpt = combinedText.slice(0, 8000);
    return {
      contextParts: [{ type: "text", text: `${headerInfo}\n\n【文档正文摘录】\n${excerpt}` }],
      resolvedModel: requestedModel,
      needsVision: false
    };
  }

  const ext = (asset.ext || path.extname(asset.resolvedPath)).toLowerCase();
  if (asset.indexStatus !== "missing_source" && fs.existsSync(asset.resolvedPath)) {
    const { visualParts, resolvedModel } = await buildVisualPartsForAsset(
      root,
      asset.resolvedPath,
      ext,
      requestedModel,
      2
    );
    if (visualParts.length > 0) {
      return {
        contextParts: [{ type: "text", text: headerInfo }, ...visualParts],
        resolvedModel,
        needsVision: true
      };
    }
  }

  throw new Error("该文件当前没有可提取文本或可视化图片/PDF内容，请先填写备注或完成多模态解析");
}

export async function analyzeVaultFileWithMultimodal(
  root: string,
  payload: {
    id: string;
    model?: string;
    mode?: VaultMultimodalMode;
    prompt?: string;
    maxPages?: number;
    saveToIndex?: boolean;
  }
): Promise<VaultMultimodalAnalyzeResult> {
  const detail = await getVaultFileDetail(root, payload.id);
  const { asset } = detail;
  if (asset.indexStatus === "missing_source" || !fs.existsSync(asset.resolvedPath)) {
    throw new Error(`原文件不存在或已移动：${asset.resolvedPath}`);
  }

  const ext = (asset.ext || path.extname(asset.resolvedPath)).toLowerCase();
  const isImage = RASTER_IMAGE_EXTS.has(ext);
  const isPdf = ext === ".pdf";
  const isPptx = PPTX_VISION_EXTS.has(ext);
  if (!isImage && !isPdf && !isPptx) {
    throw new Error(`当前格式（${ext || "未知"}）暂不需要视觉多模态解析`);
  }

  const mode = payload.mode && payload.mode in MODE_PROMPTS ? payload.mode : "transcribe";
  const userPrompt = payload.prompt?.trim() || MODE_PROMPTS[mode];
  const maxPages = Math.min(12, Math.max(1, Math.round(payload.maxPages ?? 4)));
  const requestedModel = payload.model?.trim() || undefined;

  const { visualParts, resolvedModel } = await buildVisualPartsForAsset(
    root,
    asset.resolvedPath,
    ext,
    requestedModel,
    maxPages
  );
  if (visualParts.length === 0) {
    throw new Error("该演示文稿中未检测到可供多模态识别的嵌入图片");
  }
  const parts: GatewayContentPart[] = [{ type: "text", text: userPrompt }, ...visualParts];

  const chatRes = await invokeGatewayChat(root, {
    model: resolvedModel,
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

    // 若原文件是含文字层的长 PDF，仅刷新多模态分段并保留既有 Page N 原文检索分段，避免丢失后半本全文索引
    const existingNormalChunks = db
      .prepare(
        "SELECT locator, raw_text, token_estimate FROM extracted_chunks WHERE asset_id = ? AND locator NOT LIKE '多模态解析%' ORDER BY chunk_index ASC"
      )
      .all(asset.id) as Array<{ locator: string; raw_text: string; token_estimate: number }>;
    const preserveNormalChunks =
      (isPdf || isPptx) && asset.indexStatus !== "scanned_no_text" && existingNormalChunks.length > 0;

    const tokenEst = Math.max(1, Math.ceil(cleanContent.length / 3));
    const insertStmt = db.prepare(
      "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
    );

    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM extracted_chunks WHERE asset_id = ?").run(asset.id);
      insertStmt.run(asset.id, 0, `多模态解析 (${shortModel})`, cleanContent, tokenEst);
      if (preserveNormalChunks) {
        existingNormalChunks.forEach((ch, idx) => {
          insertStmt.run(asset.id, idx + 1, ch.locator, ch.raw_text, ch.token_estimate);
        });
      }

      db.prepare(
        "UPDATE assets SET summary = ?, index_status = 'ready', index_error = '', updated_at = ? WHERE id = ?"
      ).run(nextSummary, now, asset.id);

      const ftsBody = preserveNormalChunks
        ? [cleanContent, ...existingNormalChunks.map((c) => c.raw_text)].join("\n\n")
        : cleanContent;
      upsertFtsEntry(db, asset.id, {
        title: asset.title,
        tags: asset.tags,
        companion: detail.companionMarkdown,
        body: ftsBody
      });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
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

/**
 * 调用 Magpie 网关为文件自动生成中文一句话摘要、检索标签与结构化伴生检索备注。
 */
export async function summarizeVaultFileWithAi(
  root: string,
  payload: { id: string; model?: string; save?: boolean }
): Promise<VaultAiSummaryResult> {
  const detail = await getVaultFileDetail(root, payload.id);
  const { contextParts, resolvedModel } = await collectAssetContextForAi(
    root,
    detail,
    payload.model?.trim() || undefined
  );

  const instruction = [
    "你是个人知识库整理助手。请根据下方文件内容，提炼出便于中文检索的一句话摘要、标签和精简伴生检索备注。",
    "请严格返回单个 JSON 对象（不要输出其他解释），结构如下：",
    '{ "summary": "1~2句中文摘要", "tags": ["标签1", "标签2", "标签3"], "companionMarkdown": "- 核心主题：...\\n- 关键实体/数字：..." }'
  ].join("\n");

  const chatRes = await invokeGatewayChat(root, {
    model: resolvedModel,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: instruction }, ...contextParts]
      }
    ],
    temperature: 0.2
  });

  const parsed = parseLooseJsonObject(chatRes.content);
  const tags = parsed ? normalizeTagList(parsed.tags, 8) : [...detail.asset.tags];
  const rawSummary = typeof parsed?.summary === "string" ? parsed.summary.trim() : "";
  const rawCompanion =
    typeof parsed?.companionMarkdown === "string" ? parsed.companionMarkdown.trim() : "";

  const companionMarkdown = rawCompanion || chatRes.content.trim();
  const summary =
    rawSummary ||
    companionMarkdown.replace(/\s+/g, " ").trim().slice(0, 140) ||
    `《${detail.asset.title}》核心摘要`;

  let saved = false;
  if (payload.save === true) {
    const mergedTags = [...new Set([...detail.asset.tags, ...tags])];
    saveCompanionNote(root, detail.asset.id, companionMarkdown, mergedTags);
    saved = true;
  }

  return {
    assetId: detail.asset.id,
    model: chatRes.model,
    summary,
    tags,
    companionMarkdown,
    latencyMs: chatRes.latencyMs,
    saved
  };
}

/**
 * 调用 Magpie 网关将文件台文档沉淀为规范的四层经验知识笔记草稿（prefs / pitfalls / patterns / refs）。
 */
export async function distillVaultFileToNoteWithAi(
  root: string,
  payload: { id: string; model?: string; preferredTopic?: NoteTopic }
): Promise<VaultAiNoteDraft> {
  const detail = await getVaultFileDetail(root, payload.id);
  const { contextParts, resolvedModel } = await collectAssetContextForAi(
    root,
    detail,
    payload.model?.trim() || undefined
  );

  const instruction = [
    "你是资深工程知识整理专家。请将下方文档提炼为一篇可复用的结构化经验笔记草稿。",
    "请分类到四个专题之一：prefs（个人偏好与规范）、pitfalls（排错避坑）、patterns（架构设计方案）、refs（事实参考档案）。",
    "请严格返回单个 JSON 对象：",
    '{ "topic": "refs", "slug": "lowercase-ascii-slug", "title": "中文标题", "summary": "一句话核心结论", "tags": ["标签1", "标签2"], "stack": ["技术栈"], "content": "# 中文标题\\n\\n## 核心结论\\n..." }',
    "注意：slug 只能包含小写英文、数字和连字符（a-z0-9-），长度 3~36 字符。"
  ].join("\n");

  const chatRes = await invokeGatewayChat(root, {
    model: resolvedModel,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: instruction }, ...contextParts]
      }
    ],
    temperature: 0.25
  });

  const parsed = parseLooseJsonObject(chatRes.content);
  const rawTopic = String(parsed?.topic || "").trim().toLowerCase() as NoteTopic;
  const topic: NoteTopic = VALID_NOTE_TOPICS.has(rawTopic)
    ? rawTopic
    : payload.preferredTopic || "refs";

  const rawName = detail.asset.title.replace(/^.*\//, "").replace(/\.[^.]+$/, "") || "vault-note";
  const slugCandidate = String(parsed?.slug || rawName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const slug =
    slugCandidate.length >= 3 ? slugCandidate : `vault-${Date.now().toString(36).slice(-5)}`;

  const title =
    (typeof parsed?.title === "string" && parsed.title.trim()) || rawName;
  const summary =
    (typeof parsed?.summary === "string" && parsed.summary.trim()) ||
    `提炼自文件《${detail.asset.title}》的核心经验`;
  const tags = parsed
    ? normalizeTagList(parsed.tags, 8)
    : [...detail.asset.tags];
  const stack = parsed ? normalizeTagList(parsed.stack, 6) : [];
  const rawBody =
    (typeof parsed?.content === "string" && parsed.content.trim()) || chatRes.content.trim();

  const sourceRef = `> 来源文件：\`${detail.asset.title}\`（\`${detail.asset.resolvedPath}\`）`;
  const content = rawBody.includes(detail.asset.resolvedPath)
    ? rawBody
    : `${sourceRef}\n\n${rawBody}`;

  return {
    id: `${topic}/${slug}`,
    topic,
    title,
    summary,
    tags: tags.length > 0 ? tags : [...detail.asset.tags],
    stack,
    content,
    model: chatRes.model,
    latencyMs: chatRes.latencyMs
  };
}
