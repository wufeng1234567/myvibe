/**
 * 文档工作台「AI 与便签」组合式函数模块：
 * - 多模态解析（图片 / 扫描件）、AI 摘要提炼、AI 蒸馏为经验笔记草稿
 * - 伴生便签（companion note）草稿 / 标签的保存与 AI 修订差异回写
 * - 视觉模型列表加载、分块全文读取、一键转笔记草稿（不调用 AI）
 *
 * 约束：不持有隐藏全局状态；列表刷新、选中、通知等能力均由调用方注入。
 */
import type { GatewayModelInfo, VaultFileDetail } from "@myvibe/core";
import { ref, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { getCachedGatewayCatalog, warmGatewayCatalog } from "../../utils/workbenchSwrStore.js";

/** 蒸馏到笔记模块时传给 App 的草稿种子（与 VaultView 导出的 NoteDraftSeed 结构一致） */
export interface VaultNoteDraftSeed {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  stack?: string[];
  content: string;
}

export interface UseVaultAiAndNotesOptions {
  notify: (msg: string, isError?: boolean) => void;
  emitDraftNote: (seed: VaultNoteDraftSeed) => void;
  reloadList: () => Promise<void>;
  selectItem: (id: string, matchedLocator?: string) => Promise<void>;
  selectedId: Ref<string | null>;
  detail: Ref<VaultFileDetail | null>;
  activeMatchedLocator: Ref<string>;
}

function splitTags(text: string): string[] {
  return text
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * AI 与伴生便签组合式函数。
 * 伴生草稿 / 分块 / AI 状态均由本函数持有，壳组件通过 `resetForSelection` 在切换文件时重置。
 */
export function useVaultAiAndNotes(opts: UseVaultAiAndNotesOptions) {
  const { notify, detail, selectedId } = opts;
  const cachedCatalog = getCachedGatewayCatalog();

  const companionDraft = ref("");
  const companionTagsText = ref("");
  const activeChunkIndex = ref<number | null>(null);
  const activeChunkText = ref("");
  const analyzingMultimodal = ref(false);
  const multimodalDoneSeq = ref(0);
  const aiSummarizing = ref(false);
  const aiDistilling = ref(false);
  const visionModels = ref<GatewayModelInfo[]>(
    cachedCatalog?.ok ? cachedCatalog.models.filter((m) => m.isMultimodal && m.supportsImage) : []
  );
  const defaultVisionModel = ref("");
  /** AI 摘要原文基线：用于保存时与用户手改版本比对并回写人设修订差异 */
  let aiSummaryBaseline = "";

  /** 切换选中文件时重置分块与 AI 基线 */
  function resetForSelection() {
    activeChunkIndex.value = null;
    activeChunkText.value = "";
    aiSummaryBaseline = "";
  }

  /** 以最新 detail 填充伴生草稿与标签文本 */
  function hydrateCompanion(res: VaultFileDetail) {
    companionDraft.value = res.companionMarkdown || "";
    companionTagsText.value = (res.asset.tags || []).join(", ");
  }

  async function saveCompanion() {
    if (!detail.value) return;
    const id = detail.value.asset.id;
    const tags = splitTags(companionTagsText.value);
    const saved = await runWithErrorToast(notify, () =>
      window.myvibe.saveCompanionNote(id, companionDraft.value, tags)
    );
    if (!saved) return;
    if (aiSummaryBaseline && companionDraft.value.trim() !== aiSummaryBaseline.trim()) {
      void window.myvibe
        .logPersonaEditDiff({
          scene: "文件伴生摘要修订",
          beforeText: aiSummaryBaseline,
          afterText: companionDraft.value
        })
        .catch(() => {});
    }
    aiSummaryBaseline = "";
    await opts.selectItem(id);
    await opts.reloadList();
    notify("便签已保存");
  }

  async function loadFullChunk(chunkIndex: number) {
    if (!detail.value) return;
    const id = detail.value.asset.id;
    const chunk = await runWithErrorToast(notify, () => window.myvibe.readFileChunk(id, chunkIndex));
    if (!chunk) return;
    activeChunkIndex.value = chunkIndex;
    activeChunkText.value = chunk.rawText;
  }

  async function runMultimodalAnalyze(modelId?: string) {
    if (!detail.value || analyzingMultimodal.value) return;
    const id = detail.value.asset.id;
    analyzingMultimodal.value = true;
    try {
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.analyzeVaultMultimodal({ id, model: modelId || undefined })
      );
      if (!res) return;
      await opts.reloadList();
      if (selectedId.value === id) {
        await opts.selectItem(id, opts.activeMatchedLocator.value);
        multimodalDoneSeq.value += 1;
        await loadFullChunk(0);
      }
      notify(`多模态解析完成（${res.model} · ${(res.latencyMs / 1000).toFixed(1)}s），已提取 ${res.charCount} 字并建立索引`);
    } finally {
      analyzingMultimodal.value = false;
    }
  }

  async function runAiSummarize() {
    if (!detail.value || aiSummarizing.value) return;
    const id = detail.value.asset.id;
    aiSummarizing.value = true;
    try {
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.summarizeVaultWithAi({ id, save: false })
      );
      if (!res || selectedId.value !== id) return;
      const mergedTags = [...new Set([...splitTags(companionTagsText.value), ...res.tags])];
      companionTagsText.value = mergedTags.join(", ");
      companionDraft.value = res.companionMarkdown;
      aiSummaryBaseline = res.companionMarkdown;
      notify(`已由 ${res.model} 提炼标签与摘要，确认后点击「保存」生效`);
    } finally {
      aiSummarizing.value = false;
    }
  }

  async function runAiDistillToNote() {
    if (!detail.value || aiDistilling.value) return;
    const id = detail.value.asset.id;
    aiDistilling.value = true;
    try {
      notify("正在调用网关提炼四层经验笔记…");
      const draft = await runWithErrorToast(notify, () =>
        window.myvibe.distillVaultToNoteWithAi({ id })
      );
      if (!draft) return;
      opts.emitDraftNote({
        id: draft.id,
        title: draft.title,
        summary: draft.summary,
        tags: draft.tags,
        stack: draft.stack,
        content: draft.content
      });
      notify(`已由 ${draft.model} 生成经验笔记草稿，请核对后保存`);
    } finally {
      aiDistilling.value = false;
    }
  }

  async function loadVisionModels() {
    try {
      const [cfg, cat] = await Promise.all([
        window.myvibe.getAiConfig(),
        warmGatewayCatalog()
      ]);
      if (cfg?.defaultVisionModel) defaultVisionModel.value = cfg.defaultVisionModel;
      if (cat?.ok) {
        visionModels.value = cat.models.filter((m) => m.isMultimodal && m.supportsImage);
      }
    } catch {
      // 网关未启动时静默降级
    }
  }

  /** 不经 AI，直接把当前文件的伴生便签 / 正文片段整理为经验笔记草稿 */
  function distillCurrentToNote() {
    if (!detail.value) return;
    const { asset, companionMarkdown, inlineContent, chunks } = detail.value;
    const rawName = asset.title.replace(/^.*\//, "");
    const baseTitle = rawName.replace(/\.[^.]+$/, "") || rawName;
    const asciiSlug = baseTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    const slug = asciiSlug && asciiSlug.length >= 3 ? asciiSlug : `vault-${Date.now().toString(36).slice(-5)}`;
    const bodySeed = (
      companionMarkdown.trim() ||
      (inlineContent || "").trim().slice(0, 1200) ||
      chunks[0]?.preview ||
      ""
    ).trim();
    const summary =
      asset.companionPreview.trim() ||
      asset.summary.trim() ||
      `提炼自文件《${asset.title}》的核心要点`;

    const lines = [
      `# ${baseTitle}`,
      "",
      `> 来源文件：\`${asset.title}\`（\`${asset.resolvedPath}\`）`,
      "",
      "## 核心要点",
      "",
      bodySeed || "- 待补充提炼结论",
      ""
    ];

    opts.emitDraftNote({
      id: `refs/${slug}`,
      title: baseTitle,
      summary,
      tags: [...(asset.tags || [])],
      content: lines.join("\n")
    });
  }

  return {
    companionDraft,
    companionTagsText,
    activeChunkIndex,
    activeChunkText,
    analyzingMultimodal,
    multimodalDoneSeq,
    aiSummarizing,
    aiDistilling,
    visionModels,
    defaultVisionModel,
    resetForSelection,
    hydrateCompanion,
    saveCompanion,
    loadFullChunk,
    runMultimodalAnalyze,
    runAiSummarize,
    runAiDistillToNote,
    loadVisionModels,
    distillCurrentToNote
  };
}
