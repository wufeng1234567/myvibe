/**
 * 随手记 AI 智能整理组合式控制器：
 * - 管理待整理列表勾选、持久化模型选型（双写 ai-gateway.json 与 uiSessionState）、流式进度订阅
 * - 支持预览草案编辑、Markdown 预览切换与确认后写入文件台/经验笔记并归档至「速记/已整理」
 */
import type {
  ApplyQuickNoteOrganizeResult,
  GatewayCatalogResult,
  GatewayModelInfo,
  QuickNoteItem,
  QuickNoteOrganizeDraftItem,
  QuickNoteOrganizePhase,
  QuickNoteOrganizeProgress,
  QuickNoteOrganizeTarget
} from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { formatIpcError } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { formatModelShortLabel } from "../../utils/modelFormat.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { warmGatewayCatalog } from "../../utils/workbenchSwrStore.js";
import {
  QUICK_NOTE_ORGANIZE_PHASE_TEXT,
  buildOrganizeStepper,
  isFlashTierModel,
  parseTagsInput,
  pickQuickNoteOrganizeModel,
  sortQuickNoteModels
} from "./quickNoteOrganizeHelpers.js";

export type OrganizeModalStep = "select" | "preview" | "done";

export interface EditableOrganizeDraft extends QuickNoteOrganizeDraftItem {
  included: boolean;
  tagsText: string;
}

export interface UseQuickNoteOrganizeOptions {
  notify: (msg: string, isError?: boolean) => void;
  onApplied: (res: ApplyQuickNoteOrganizeResult) => Promise<void> | void;
}

export function useQuickNoteOrganize(opts: UseQuickNoteOrganizeOptions) {
  const visible = ref(false);
  const step = ref<OrganizeModalStep>("select");
  const loading = ref(false);
  const organizing = ref(false);
  const applying = ref(false);

  const pendingNotes = ref<QuickNoteItem[]>([]);
  const selectedIds = ref<string[]>([]);
  const targetMode = ref<QuickNoteOrganizeTarget>("auto");
  const instruction = ref("");
  const selectedModel = ref("");
  const gatewayModels = ref<GatewayModelInfo[]>([]);
  const catalogError = ref("");
  const managedFolders = ref<string[]>([]);

  const activeRequestId = ref<string | null>(null);
  const currentPhase = ref<QuickNoteOrganizePhase | null>(null);
  const lastWorkingPhase = ref<QuickNoteOrganizePhase>("reading");
  const elapsedMs = ref(0);
  const liveReasoning = ref("");
  const livePartial = ref("");
  const errorText = ref("");

  const previewSummary = ref("");
  const previewModel = ref("");
  const previewFallbackUsed = ref(false);
  const drafts = ref<EditableOrganizeDraft[]>([]);
  const activeDraftIndex = ref(0);
  const markdownPreviewMode = ref(false);
  const autoArchive = ref(true);
  const applyResult = ref<ApplyQuickNoteOrganizeResult | null>(null);

  let loadSeq = 0;
  let touchedModel = false;
  let elapsedTimer: number | undefined;
  let startedAt = 0;
  let stopProgressListener: (() => void) | undefined;

  const sortedModels = computed(() => sortQuickNoteModels(gatewayModels.value));
  const includedDrafts = computed(() => drafts.value.filter((d) => d.included && d.content.trim()));
  const activeDraft = computed(() => drafts.value[activeDraftIndex.value] ?? null);
  const showProgress = computed(() => organizing.value || currentPhase.value !== null);
  const elapsedLabel = computed(() => `${(elapsedMs.value / 1000).toFixed(1)}s`);
  const progressHeadline = computed(() => {
    const phase = currentPhase.value || "reading";
    return QUICK_NOTE_ORGANIZE_PHASE_TEXT[phase];
  });
  const stepperSteps = computed(() =>
    buildOrganizeStepper(currentPhase.value, lastWorkingPhase.value)
  );

  function modelOptionLabel(m: GatewayModelInfo): string {
    const base = formatModelShortLabel(m, gatewayModels.value);
    return isFlashTierModel(m) ? `${base} · Flash` : base;
  }

  function hasModelInCatalog(id: string): boolean {
    return sortedModels.value.some((m) => m.id === id);
  }

  function stopTimer(): void {
    if (elapsedTimer !== undefined) {
      window.clearInterval(elapsedTimer);
      elapsedTimer = undefined;
    }
  }

  function startTimer(): void {
    stopTimer();
    startedAt = performance.now();
    elapsedMs.value = 0;
    elapsedTimer = window.setInterval(() => {
      elapsedMs.value = Math.max(0, Math.round(performance.now() - startedAt));
    }, 200);
  }

  function resetStreamUi(): void {
    stopTimer();
    activeRequestId.value = null;
    currentPhase.value = null;
    lastWorkingPhase.value = "reading";
    elapsedMs.value = 0;
    liveReasoning.value = "";
    livePartial.value = "";
    errorText.value = "";
  }

  async function open(preselectNoteId?: string): Promise<void> {
    if (organizing.value || applying.value) {
      visible.value = true;
      return;
    }
    const seq = ++loadSeq;
    visible.value = true;
    step.value = "select";
    touchedModel = false;
    previewSummary.value = "";
    previewModel.value = "";
    previewFallbackUsed.value = false;
    drafts.value = [];
    activeDraftIndex.value = 0;
    markdownPreviewMode.value = false;
    autoArchive.value = true;
    applyResult.value = null;
    resetStreamUi();

    const sessionModel = getUiSessionState().vault?.quickNoteModel?.trim() || "";
    selectedModel.value = sessionModel;
    loading.value = true;

    const [notesRes, cfgRes, catRes, foldersRes] = await Promise.all([
      window.myvibe.listQuickNotes({ includeArchived: false, limit: 50 }).catch(() => null),
      window.myvibe.getAiConfig().catch(() => null),
      warmGatewayCatalog().catch(
        (): GatewayCatalogResult => ({
          ok: false,
          baseUrl: "",
          latencyMs: 0,
          fetchedAt: "",
          totalCount: 0,
          multimodalCount: 0,
          textOnlyCount: 0,
          providerGroups: [],
          models: [],
          errorMessage: "无法读取模型网关目录"
        })
      ),
      window.myvibe.listFolders().catch(() => [])
    ]);

    if (seq !== loadSeq || !visible.value) return;
    loading.value = false;

    const items = notesRes?.items || [];
    pendingNotes.value = items;
    if (preselectNoteId && items.some((n) => n.id === preselectNoteId)) {
      selectedIds.value = [preselectNoteId];
    } else {
      selectedIds.value = items.map((n) => n.id);
    }

    managedFolders.value = (foldersRes || [])
      .filter((f) => f.sourceMode === "managed" && f.dirPath && !f.dirPath.startsWith("速记"))
      .map((f) => f.dirPath);

    gatewayModels.value = catRes.ok ? catRes.models : [];
    catalogError.value = catRes.ok ? "" : catRes.errorMessage || "模型网关暂不可用，请检查配置";
    if (!touchedModel && !organizing.value) {
      const persisted = cfgRes?.quickNoteModel?.trim() || sessionModel;
      selectedModel.value = pickQuickNoteOrganizeModel(persisted, catRes);
    }
  }

  function close(): void {
    if (organizing.value || applying.value) return;
    visible.value = false;
    resetStreamUi();
  }

  function toggleNoteSelection(id: string): void {
    if (organizing.value) return;
    if (selectedIds.value.includes(id)) {
      selectedIds.value = selectedIds.value.filter((x) => x !== id);
    } else {
      selectedIds.value = [...selectedIds.value, id];
    }
  }

  function selectAllNotes(flag: boolean): void {
    if (organizing.value) return;
    selectedIds.value = flag ? pendingNotes.value.map((n) => n.id) : [];
  }

  async function onModelChange(val: string): Promise<void> {
    touchedModel = true;
    selectedModel.value = val;
    patchUiSessionState({ vault: { quickNoteModel: val } });
    try {
      await window.myvibe.saveAiConfig(toIpcPlain({ quickNoteModel: val }));
    } catch (err) {
      opts.notify(formatIpcError(err), true);
    }
  }

  function handleProgress(progress: QuickNoteOrganizeProgress): void {
    if (progress.phase !== "error") lastWorkingPhase.value = progress.phase;
    currentPhase.value = progress.phase;
    if (progress.reasoningContent) liveReasoning.value = progress.reasoningContent;
    if (progress.partialContent) livePartial.value = progress.partialContent;
    if (progress.elapsedMs > elapsedMs.value) elapsedMs.value = progress.elapsedMs;
    if (progress.phase === "error" && progress.errorMessage) errorText.value = progress.errorMessage;
  }

  async function startOrganize(): Promise<void> {
    if (organizing.value || selectedIds.value.length === 0) return;
    const reqId = `qn-org-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    activeRequestId.value = reqId;
    organizing.value = true;
    errorText.value = "";
    currentPhase.value = "reading";
    lastWorkingPhase.value = "reading";
    liveReasoning.value = "";
    livePartial.value = "";
    startTimer();

    if (selectedModel.value) {
      patchUiSessionState({ vault: { quickNoteModel: selectedModel.value } });
    }

    try {
      const res = await window.myvibe.organizeQuickNotesPreview(
        toIpcPlain({
          noteIds: selectedIds.value,
          targetMode: targetMode.value,
          ...(instruction.value.trim() ? { instruction: instruction.value.trim() } : {}),
          ...(selectedModel.value ? { model: selectedModel.value } : {}),
          requestId: reqId
        })
      );
      if (activeRequestId.value !== reqId) return;
      stopTimer();
      activeRequestId.value = null;
      organizing.value = false;
      currentPhase.value = "done";

      previewSummary.value = res.summary;
      previewModel.value = res.model;
      previewFallbackUsed.value = Boolean(res.fallbackUsed);
      drafts.value = res.items.map((item) => ({
        ...item,
        included: true,
        tagsText: (item.tags || []).join(", ")
      }));
      activeDraftIndex.value = 0;
      markdownPreviewMode.value = false;
      step.value = "preview";
    } catch (err) {
      if (activeRequestId.value !== reqId) return;
      stopTimer();
      activeRequestId.value = null;
      organizing.value = false;
      currentPhase.value = "error";
      errorText.value = formatIpcError(err);
    }
  }

  async function confirmApply(): Promise<void> {
    if (applying.value) return;
    const chosen = includedDrafts.value;
    if (chosen.length === 0) {
      opts.notify("请至少保留一条有效预览方案", true);
      return;
    }

    applying.value = true;
    errorText.value = "";
    try {
      const payloadItems: QuickNoteOrganizeDraftItem[] = chosen.map((d) => ({
        draftId: d.draftId,
        destination: d.destination,
        title: d.title.trim() || "未命名整理",
        summary: d.summary.trim() || d.title.trim(),
        tags: parseTagsInput(d.tagsText),
        content: d.content,
        sourceIds: d.sourceIds,
        vaultFolder: d.vaultFolder.trim() || "整理笔记",
        vaultFileName: d.vaultFileName.trim() || `${d.title.trim() || "整理笔记"}.md`,
        noteTopic: d.noteTopic,
        noteSlug: d.noteSlug.trim(),
        noteStack: d.noteStack,
        ...(d.noteDomain ? { noteDomain: d.noteDomain } : {}),
        archiveSummary: d.archiveSummary
      }));

      const res = await window.myvibe.applyQuickNoteOrganizePlan(
        toIpcPlain({
          items: payloadItems,
          archiveSourceIds: selectedIds.value,
          autoArchive: autoArchive.value
        })
      );
      applyResult.value = res;
      step.value = "done";
      await opts.onApplied(res);
      const warnSuffix =
        res.archiveErrors.length > 0 ? `（${res.archiveErrors.length} 条归档失败）` : "";
      opts.notify(
        `已写入 ${res.created.length} 项${res.archived.length > 0 ? `，归档 ${res.archived.length} 条速记` : ""}${warnSuffix}`
      );
    } catch (err) {
      errorText.value = formatIpcError(err);
      opts.notify(errorText.value, true);
    } finally {
      applying.value = false;
    }
  }

  onMounted(() => {
    stopProgressListener = window.myvibe.onQuickNoteOrganizeProgress?.((progress) => {
      if (!activeRequestId.value || progress.requestId !== activeRequestId.value) return;
      handleProgress(progress);
    });
  });

  onBeforeUnmount(() => {
    loadSeq += 1;
    activeRequestId.value = null;
    stopTimer();
    stopProgressListener?.();
  });

  return {
    visible,
    step,
    loading,
    organizing,
    applying,
    pendingNotes,
    selectedIds,
    targetMode,
    instruction,
    selectedModel,
    sortedModels,
    catalogError,
    managedFolders,
    currentPhase,
    showProgress,
    elapsedLabel,
    progressHeadline,
    stepperSteps,
    liveReasoning,
    livePartial,
    errorText,
    previewSummary,
    previewModel,
    previewFallbackUsed,
    drafts,
    includedDrafts,
    activeDraftIndex,
    activeDraft,
    markdownPreviewMode,
    autoArchive,
    applyResult,
    modelOptionLabel,
    hasModelInCatalog,
    open,
    close,
    toggleNoteSelection,
    selectAllNotes,
    onModelChange,
    startOrganize,
    confirmApply
  };
}
