<template>
  <Teleport to="body">
    <div v-if="visible && viewActive" class="modal-mask" :data-practice-generating="generating ? 'true' : undefined" @mousedown.self="onBackdropClick">
      <div class="modal-card practice-gen-card" role="dialog" aria-modal="true" aria-label="AI 读文档出题">
        <div class="practice-gen-head">
          <h3 class="practice-gen-title"><LineIcon name="sparkles" :size="16" /><span>AI 读文档出题</span></h3>
          <button type="button" class="btn btn-sm btn-icon-only" :disabled="generating" data-tip="关闭" aria-label="关闭弹窗" @click="requestClose">
            <LineIcon name="x" :size="14" />
          </button>
        </div>

        <div class="practice-src-head">
          <div class="seg-group" role="tablist" aria-label="参考资料来源">
            <button type="button" role="tab" class="seg-btn" :class="{ active: sourceTab === 'vault' }" @click="sourceTab = 'vault'">文件台文档 ({{ vaultFiles.length }})</button>
            <button type="button" role="tab" class="seg-btn" :class="{ active: sourceTab === 'note' }" @click="sourceTab = 'note'">经验笔记 ({{ notesList.length }})</button>
          </div>
          <div class="practice-src-search">
            <span class="search-icon"><LineIcon name="search" :size="12" /></span>
            <input :value="sourceSearch" class="input" :disabled="generating" placeholder="筛选标题、标签或目录..." @compositionstart="isSearchComposing = true" @compositionend="onSearchCompositionEnd(($event.target as HTMLInputElement).value)" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            <button v-if="sourceSearch" type="button" class="practice-search-clear" :disabled="generating" aria-label="清空搜索" @click="clearSourceSearch">
              <LineIcon name="x" :size="11" />
            </button>
          </div>
        </div>

        <div class="practice-src-list">
          <div v-if="loadingSources" class="practice-src-empty">正在加载知识资料...</div>
          <template v-else-if="sourceTab === 'vault'">
            <div v-if="filteredVault.length === 0" class="practice-src-empty">暂无匹配的文件台文档</div>
            <button v-for="asset in filteredVault" v-else :key="`vault:${asset.id}`" type="button" class="practice-src-row" :class="{ selected: isSourceSelected('vault', asset.id) }" :disabled="generating" @click="toggleSource({ kind: 'vault', id: asset.id, title: asset.title })">
              <span class="practice-src-check"><LineIcon v-if="isSourceSelected('vault', asset.id)" name="check" :size="11" /></span>
              <span class="practice-src-name" :title="asset.title">{{ vaultSourceShortName(asset.title) }}</span>
              <span class="practice-tag-mini">{{ vaultSourceFolderBadge(asset) }}</span>
              <span class="practice-tag-mini">{{ asset.formatLabel || asset.ext }}</span>
            </button>
          </template>
          <template v-else>
            <div v-if="filteredNotes.length === 0" class="practice-src-empty">暂无匹配的经验笔记</div>
            <button v-for="note in filteredNotes" v-else :key="`note:${note.id}`" type="button" class="practice-src-row" :class="{ selected: isSourceSelected('note', note.id) }" :disabled="generating" @click="toggleSource({ kind: 'note', id: note.id, title: note.title || note.id })">
              <span class="practice-src-check"><LineIcon v-if="isSourceSelected('note', note.id)" name="check" :size="11" /></span>
              <span class="practice-src-name" :title="note.title || note.id">{{ note.title || note.id }}</span>
              <span class="practice-tag-mini">{{ formatNoteTopic(note.topic) }}</span>
              <span class="practice-tag-mini">{{ formatNoteDomain(note.domain) }}</span>
            </button>
          </template>
        </div>

        <div class="practice-src-chips">
          <span class="practice-tag-mini">已选 {{ selectedSources.length }}/5</span>
          <span v-for="chip in selectedSources" :key="`${chip.kind}:${chip.id}`" class="practice-src-chip" :title="chip.title">
            <span class="practice-src-chip-text">{{ chip.kind === 'vault' ? '文件' : '笔记' }} · {{ chip.title }}</span>
            <button v-if="!generating" type="button" class="practice-src-chip-del" aria-label="移除资料" @click="removeSource(chip.kind, chip.id)">
              <LineIcon name="x" :size="11" />
            </button>
          </span>
        </div>

        <div class="practice-gen-grid">
          <div>
            <label class="field-label">题目分类</label>
            <select v-model="category" class="practice-select" :disabled="generating">
              <option value="">自动判定</option>
              <option value="ts_basics">TS 基础</option>
              <option value="node_engineering">Node 工程</option>
              <option value="algorithm">算法手写</option>
            </select>
          </div>
          <div>
            <label class="field-label">难度</label>
            <select :value="difficulty" class="practice-select" :disabled="generating" @change="onDifficultyChange(($event.target as HTMLSelectElement).value as PracticeDifficulty)">
              <option value="easy">简单</option>
              <option value="medium">中等</option>
              <option value="hard">困难</option>
            </select>
          </div>
          <div>
            <label class="field-label">生成题数</label>
            <select :value="count" class="practice-select" :disabled="generating" @change="onCountChange(Number(($event.target as HTMLSelectElement).value))">
              <option :value="1">1 题</option>
              <option :value="2">2 题</option>
              <option :value="3">3 题</option>
            </select>
          </div>
        </div>

        <div>
          <label class="field-label">聚焦主题（可选；未选文档时可纯靠主题出题）</label>
          <input v-model="focusTopic" class="input" maxlength="400" :disabled="generating" placeholder="如：可辨识联合与类型守卫 / 并发池限制" />
        </div>

        <div>
          <label class="field-label">出题模型（默认优先轻量 Flash 档）</label>
          <select :value="selectedModel" class="practice-select practice-gen-model-select" :disabled="generating" @change="onModelChange(($event.target as HTMLSelectElement).value)">
            <option value="">自动（优先 Flash 低成本模型）</option>
            <option v-if="selectedModel && !hasModelInCatalog(selectedModel)" :value="selectedModel">{{ selectedModel }}（已保存）</option>
            <option v-for="m in sortedModels" :key="m.id" :value="m.id">{{ modelOptionLabel(m) }}</option>
          </select>
        </div>

        <div v-if="catalogError" class="practice-gen-offline">
          <span>{{ catalogError }}</span>
          <button type="button" class="btn btn-sm" :disabled="generating" @click="emit('jump-ai')">前往模型网关</button>
        </div>

        <div v-if="showProgressPanel" class="practice-gen-progress">
          <div class="practice-gen-prog-head">
            <span>{{ progressHeadline }}</span>
            <span class="practice-judge-meta">{{ elapsedLabel }}</span>
          </div>
          <div class="practice-gen-stepper">
            <span v-for="st in stepperSteps" :key="st.key" class="practice-gen-step" :class="st.cls">{{ st.label }}</span>
          </div>
          <details v-if="liveReasoning || livePartial" class="practice-gen-preview">
            <summary>实时思维链与生成输出预览</summary>
            <pre v-if="liveReasoning" class="practice-gen-preview-pre">{{ liveReasoning }}</pre>
            <pre v-if="livePartial" class="practice-gen-preview-pre">{{ livePartial }}</pre>
          </details>
        </div>

        <div v-if="genError" class="alert-box danger" style="margin-bottom: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px">
          <span style="min-width: 0; word-break: break-word">{{ genError }}</span>
          <button type="button" class="btn btn-sm" :disabled="generating" @click="startGenerate">重试出题</button>
        </div>

        <div class="practice-gen-foot">
          <span class="meta-line" style="margin-top: 0">生成后自动经严格 TS 与沙箱验题方写入题库</span>
          <div class="practice-gen-foot-btns">
            <button type="button" class="btn btn-sm" :disabled="generating" @click="requestClose">取消</button>
            <button type="button" class="btn btn-primary btn-sm" :disabled="!canSubmit" @click="startGenerate">
              <LineIcon name="sparkles" :size="13" /><span>{{ generating ? "出题验题中..." : "开始出题" }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 「古法编程」AI 读文档出题弹窗：
 * - 支持文件台文档与四层经验笔记双源检索勾选（上限 5 篇）或纯主题出题
 * - 默认优先选择 Flash 档低成本模型并双写持久化（settings.generationModel + uiSessionState）
 * - 严格按 requestId 订阅流式出题阶段步进、实时思维链/JSON 透视与异常重试
 */
import type {
  GatewayCatalogResult, GatewayModelInfo, GeneratePracticePhase, GeneratePracticeProgress,
  NoteMeta, PracticeCategory, PracticeDifficulty, PracticeSettings, PracticeSourceRef, VaultAsset
} from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { formatIpcError } from "../../utils/errorToast.js";
import { formatNoteDomain, formatNoteTopic } from "../../utils/i18nLabels.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { formatModelShortLabel } from "../../utils/modelFormat.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import LineIcon from "../icons/LineIcon.vue";
import {
  buildPracticeGenStepper, isFlashTierModel, pickPracticeGenModel,
  PRACTICE_GEN_PHASE_TEXT, sortPracticeGenModels, vaultSourceFolderBadge, vaultSourceShortName
} from "./practiceGenerateHelpers.js";

const props = defineProps<{
  visible: boolean;
  initialSourceRef?: PracticeSourceRef | null;
  settings: PracticeSettings | null;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "generated", result: { problemIds: string[]; repairedCount: number; count: number }): void;
  (e: "jump-ai"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "settings-updated", settings: PracticeSettings): void;
}>();

const viewActive = ref(true);
const sourceTab = ref<"vault" | "note">("vault");
const sourceSearch = ref("");
const isSearchComposing = ref(false);
const loadingSources = ref(false);
const vaultFiles = ref<VaultAsset[]>([]);
const notesList = ref<NoteMeta[]>([]);
const selectedSources = ref<PracticeSourceRef[]>([]);

const category = ref<"" | PracticeCategory>("");
const difficulty = ref<PracticeDifficulty>("medium");
const count = ref<number>(1);
const focusTopic = ref("");
const selectedModel = ref("");
const gatewayModels = ref<GatewayModelInfo[]>([]);
const catalogError = ref("");

const generating = ref(false);
const activeRequestId = ref<string | null>(null);
const currentPhase = ref<GeneratePracticePhase | null>(null);
const lastWorkingPhase = ref<GeneratePracticePhase>("reading_docs");
const enteredRepair = ref(false);
const currentIndex = ref(0);
const totalCount = ref(1);
const elapsedMs = ref(0);
const liveReasoning = ref("");
const livePartial = ref("");
const genError = ref("");

let loadSeq = 0;
let touchedDifficulty = false;
let touchedCount = false;
let touchedModel = false;
let elapsedTimer: number | undefined;
let genStartedAt = 0;
let stopProgressListener: (() => void) | undefined;

const sortedModels = computed(() => sortPracticeGenModels(gatewayModels.value));
const filteredVault = computed(() => {
  const q = sourceSearch.value.trim().toLowerCase();
  if (!q) return vaultFiles.value;
  return vaultFiles.value.filter((a) => `${a.title} ${a.formatLabel} ${a.tags.join(" ")}`.toLowerCase().includes(q));
});
const filteredNotes = computed(() => {
  const q = sourceSearch.value.trim().toLowerCase();
  if (!q) return notesList.value;
  return notesList.value.filter((n) => `${n.id} ${n.title} ${n.summary} ${n.tags.join(" ")}`.toLowerCase().includes(q));
});

const canSubmit = computed(() => !generating.value && (selectedSources.value.length > 0 || focusTopic.value.trim().length > 0));
const showProgressPanel = computed(() => generating.value || currentPhase.value !== null);
const elapsedLabel = computed(() => `${(elapsedMs.value / 1000).toFixed(1)}s`);
const progressHeadline = computed(() => {
  const phase = currentPhase.value || "reading_docs";
  const prefix = totalCount.value > 1 && currentIndex.value > 0 ? `[第 ${currentIndex.value}/${totalCount.value} 题] ` : "";
  return `${prefix}${PRACTICE_GEN_PHASE_TEXT[phase]}`;
});
const stepperSteps = computed(() => buildPracticeGenStepper(currentPhase.value, lastWorkingPhase.value, enteredRepair.value));

function hasModelInCatalog(id: string): boolean { return sortedModels.value.some((m) => m.id === id); }
function modelOptionLabel(m: GatewayModelInfo): string {
  const base = formatModelShortLabel(m, gatewayModels.value);
  return isFlashTierModel(m) ? `${base} · Flash` : base;
}
function isSourceSelected(kind: "vault" | "note", id: string): boolean {
  return selectedSources.value.some((s) => s.kind === kind && s.id === id);
}

function normalizeSourceRef(refItem: PracticeSourceRef): PracticeSourceRef {
  return { kind: refItem.kind, id: refItem.id, title: refItem.title.trim() || refItem.id };
}
function toggleSource(refItem: PracticeSourceRef): void {
  if (generating.value) return;
  const idx = selectedSources.value.findIndex((s) => s.kind === refItem.kind && s.id === refItem.id);
  if (idx >= 0) { selectedSources.value = selectedSources.value.filter((_, i) => i !== idx); return; }
  if (selectedSources.value.length >= 5) { emit("notify", "最多同时选择 5 篇参考资料", true); return; }
  selectedSources.value = [...selectedSources.value, normalizeSourceRef(refItem)];
}

function removeSource(kind: "vault" | "note", id: string): void {
  if (generating.value) return;
  selectedSources.value = selectedSources.value.filter((s) => !(s.kind === kind && s.id === id));
}
function clearSourceSearch(): void { sourceSearch.value = ""; isSearchComposing.value = false; }
function onSearchInput(val: string): void { if (!isSearchComposing.value) sourceSearch.value = val; }
function onSearchCompositionEnd(val: string): void { isSearchComposing.value = false; sourceSearch.value = val; }

function stopElapsedTimer(): void {
  if (elapsedTimer !== undefined) { window.clearInterval(elapsedTimer); elapsedTimer = undefined; }
}
function startElapsedTimer(): void {
  stopElapsedTimer();
  genStartedAt = performance.now();
  elapsedMs.value = 0;
  elapsedTimer = window.setInterval(() => {
    elapsedMs.value = Math.max(0, Math.round(performance.now() - genStartedAt));
  }, 200);
}

function resetProgressUi(): void {
  stopElapsedTimer();
  activeRequestId.value = null; currentPhase.value = null; lastWorkingPhase.value = "reading_docs";
  enteredRepair.value = false; currentIndex.value = 0; totalCount.value = count.value;
  elapsedMs.value = 0; liveReasoning.value = ""; livePartial.value = ""; genError.value = "";
}

async function hydrateOnOpen(): Promise<void> {
  const seq = ++loadSeq;
  touchedDifficulty = false;
  touchedCount = false;
  touchedModel = false;
  const sessionPrac = getUiSessionState().practice;

  sourceSearch.value = ""; isSearchComposing.value = false; category.value = ""; focusTopic.value = "";
  selectedSources.value = props.initialSourceRef ? [normalizeSourceRef(props.initialSourceRef)] : [];
  sourceTab.value = props.initialSourceRef?.kind === "note" ? "note" : "vault";
  difficulty.value = sessionPrac?.lastGenDifficulty ?? props.settings?.defaultDifficulty ?? "medium";
  count.value = Math.min(3, Math.max(1, Math.round(sessionPrac?.lastGenCount ?? props.settings?.defaultCount ?? 1)));
  selectedModel.value = props.settings?.generationModel?.trim() || sessionPrac?.lastGenModel?.trim() || "";
  resetProgressUi();

  loadingSources.value = true;
  const [vaultRes, notesRes, catalogRes, loadedSettings] = await Promise.all([
    window.myvibe.listVaultFiles().catch(() => null),
    window.myvibe.listNotes().catch(() => []),
    window.myvibe.listGatewayModels().catch((): GatewayCatalogResult => ({
      ok: false, baseUrl: "", latencyMs: 0, fetchedAt: "", totalCount: 0,
      multimodalCount: 0, textOnlyCount: 0, providerGroups: [], models: [], errorMessage: "无法读取模型网关目录"
    })),
    props.settings ? Promise.resolve(props.settings) : window.myvibe.getPracticeSettings().catch(() => null)
  ]);
  if (seq !== loadSeq || !props.visible) return;

  loadingSources.value = false;
  vaultFiles.value = vaultRes?.items ?? [];
  notesList.value = notesRes ?? [];
  if (loadedSettings && !props.settings) emit("settings-updated", loadedSettings);

  const liveSettings = props.settings ?? loadedSettings;
  const latestSession = getUiSessionState().practice;
  if (!touchedDifficulty && !generating.value && !latestSession?.lastGenDifficulty && liveSettings?.defaultDifficulty) {
    difficulty.value = liveSettings.defaultDifficulty;
  }
  if (!touchedCount && !generating.value && latestSession?.lastGenCount === undefined && liveSettings?.defaultCount !== undefined) {
    count.value = Math.min(3, Math.max(1, Math.round(liveSettings.defaultCount)));
    if (currentPhase.value === null) totalCount.value = count.value;
  }
  gatewayModels.value = catalogRes.ok ? catalogRes.models : [];
  catalogError.value = catalogRes.ok ? "" : catalogRes.errorMessage || "模型网关暂不可用，请检查配置";
  if (!touchedModel && !generating.value) {
    const persistedModel = liveSettings?.generationModel?.trim() || latestSession?.lastGenModel?.trim() || "";
    selectedModel.value = pickPracticeGenModel(persistedModel, catalogRes);
  }
}

function onDifficultyChange(val: PracticeDifficulty): void {
  touchedDifficulty = true;
  difficulty.value = val;
  patchUiSessionState({ practice: { lastGenDifficulty: val } });
}
function onCountChange(val: number): void {
  touchedCount = true;
  const clean = Math.min(3, Math.max(1, Math.round(val || 1)));
  count.value = clean;
  patchUiSessionState({ practice: { lastGenCount: clean } });
}
async function onModelChange(val: string): Promise<void> {
  touchedModel = true;
  selectedModel.value = val;
  patchUiSessionState({ practice: { lastGenModel: val } });
  try {
    const saved = await window.myvibe.savePracticeSettings(toIpcPlain({ generationModel: val }));
    emit("settings-updated", saved);
  } catch (err) {
    emit("notify", formatIpcError(err), true);
  }
}

function handleProgressEvent(progress: GeneratePracticeProgress): void {
  if (progress.currentIndex !== undefined && progress.currentIndex !== currentIndex.value) {
    currentIndex.value = progress.currentIndex;
    if (progress.phase === "thinking" || progress.phase === "generating") {
      liveReasoning.value = ""; livePartial.value = "";
    }
  }
  if (progress.totalCount !== undefined) totalCount.value = progress.totalCount;
  if (progress.phase !== "error") lastWorkingPhase.value = progress.phase;
  if (progress.phase === "repairing") enteredRepair.value = true;
  currentPhase.value = progress.phase;
  if (progress.reasoningContent) liveReasoning.value = progress.reasoningContent;
  if (progress.partialContent) livePartial.value = progress.partialContent;
  if (progress.elapsedMs > elapsedMs.value) elapsedMs.value = progress.elapsedMs;
  if (progress.phase === "error" && progress.errorMessage) genError.value = progress.errorMessage;
}

async function startGenerate(): Promise<void> {
  if (generating.value) return;
  const topicText = focusTopic.value.trim().slice(0, 400);
  if (selectedSources.value.length === 0 && !topicText) { emit("notify", "请至少选择一篇资料或填写出题主题", true); return; }

  const reqId = `prac-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  activeRequestId.value = reqId; generating.value = true; genError.value = "";
  currentPhase.value = "reading_docs"; lastWorkingPhase.value = "reading_docs";
  enteredRepair.value = false; currentIndex.value = 0; totalCount.value = count.value;
  liveReasoning.value = ""; livePartial.value = "";
  startElapsedTimer();

  patchUiSessionState({
    practice: {
      lastGenDifficulty: difficulty.value, lastGenCount: count.value,
      ...(selectedModel.value ? { lastGenModel: selectedModel.value } : {})
    }
  });

  try {
    const res = await window.myvibe.generatePracticeProblems(toIpcPlain({
      count: count.value, difficulty: difficulty.value,
      ...(category.value ? { category: category.value } : {}),
      ...(topicText ? { focusTopic: topicText } : {}),
      ...(selectedSources.value.length > 0
        ? { sourceRefs: selectedSources.value.map((s) => ({ ...s, title: s.title.slice(0, 200) })) }
        : {}),
      ...(selectedModel.value ? { model: selectedModel.value } : {}),
      requestId: reqId
    }));
    if (activeRequestId.value !== reqId) return;
    stopElapsedTimer(); activeRequestId.value = null; generating.value = false; currentPhase.value = "done";
    emit("generated", { problemIds: res.problems.map((p) => p.id), repairedCount: res.repairedCount, count: res.problems.length });
    emit("close");
  } catch (err) {
    if (activeRequestId.value !== reqId) return;
    stopElapsedTimer(); activeRequestId.value = null; generating.value = false; currentPhase.value = "error";
    genError.value = formatIpcError(err);
  }
}

function requestClose(): void { if (!generating.value) emit("close"); }
function onBackdropClick(): void { if (!generating.value) emit("close"); }
function onModalKeyDown(e: KeyboardEvent): void {
  if (e.isComposing || !props.visible || e.key !== "Escape") return;
  if (document.querySelector(".global-search-mask, .mv-lightbox-backdrop")) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (generating.value) { emit("notify", "AI 正在出题验题中，请稍候完成"); return; }
  emit("close");
}

useActiveDomListeners(() => {
  window.addEventListener("keydown", onModalKeyDown, true);
  return () => window.removeEventListener("keydown", onModalKeyDown, true);
});
watch(() => props.visible, (open) => { if (open) void hydrateOnOpen(); });
watch(
  () => props.initialSourceRef,
  (nextRef) => {
    if (!props.visible || generating.value || !nextRef) return;
    const cleanRef = normalizeSourceRef(nextRef);
    selectedSources.value = [cleanRef];
    sourceTab.value = cleanRef.kind === "note" ? "note" : "vault";
  }
);

onMounted(() => {
  stopProgressListener = window.myvibe.onPracticeGenProgress((progress) => {
    if (!activeRequestId.value || progress.requestId !== activeRequestId.value) return;
    handleProgressEvent(progress);
  });
  if (props.visible) void hydrateOnOpen();
});

onActivated(() => { viewActive.value = true; });
onDeactivated(() => {
  viewActive.value = false;
  if (props.visible && !generating.value) emit("close");
});
onBeforeUnmount(() => { loadSeq += 1; activeRequestId.value = null; stopElapsedTimer(); stopProgressListener?.(); });
</script>
