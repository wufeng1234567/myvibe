<template>
  <div ref="rootRef" class="split-pane" :class="{ 'has-detail': Boolean(selectedModel) }">
    <GatewayModelListPane
      v-model:modality-filter="modalityFilter"
      v-model:provider-filter="providerFilter"
      v-model:active-query="activeQuery"
      v-model:config-expanded="configExpanded"
      :catalog="catalog"
      :config="config"
      :models="models"
      :filtered-models="filteredModels"
      :provider-groups="providerGroups"
      :loading="loading"
      :saving-config="savingConfig"
      :selected-model-id="selectedModelId"
      :effective-persona-model-id="effectivePersonaModelId"
      @select="selectModel"
      @refresh="loadCatalog(true)"
      @save-config="saveAndSyncConfig"
    />

    <PaneResizer
      storage-key="myvibe:pane-width:ai"
      :default-width="332"
      :min-width="250"
      :max-width="580"
    />

    <section class="detail-pane">
      <!-- 全局模型与全局思考强度一键调节栏 -->
      <div v-if="models.length > 0" class="gateway-global-bar">
        <div class="gateway-global-item">
          <span class="gateway-global-label">默认文本</span>
          <select
            :value="config.defaultTextModel"
            class="toolbar-select"
            @change="bindDefaultModel('text', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="m in models" :key="m.id" :value="m.id">
              {{ formatModelShortLabel(m, models) }}
            </option>
          </select>
        </div>
        <div class="gateway-global-item">
          <span class="gateway-global-label">默认多模态</span>
          <select
            :value="config.defaultVisionModel"
            class="toolbar-select"
            @change="bindDefaultModel('vision', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="m in multimodalModels" :key="m.id" :value="m.id">
              {{ formatModelShortLabel(m, models) }}
            </option>
          </select>
        </div>
        <div class="gateway-global-item">
          <span class="gateway-global-label">画像分析</span>
          <select
            :value="personaReflectionModel"
            class="toolbar-select"
            @change="bindPersonaModel(($event.target as HTMLSelectElement).value)"
          >
            <option value="">跟随默认 ({{ findModelShortName(config.defaultTextModel, models) }})</option>
            <option v-for="m in models" :key="m.id" :value="m.id">
              {{ formatModelShortLabel(m, models) }}
            </option>
          </select>
        </div>
        <div class="gateway-global-item">
          <span class="gateway-global-label">速记整理</span>
          <select
            :value="config.quickNoteModel || ''"
            class="toolbar-select"
            @change="bindQuickNoteModel(($event.target as HTMLSelectElement).value)"
          >
            <option value="">自动 (Flash)</option>
            <option v-for="m in models" :key="m.id" :value="m.id">
              {{ formatModelShortLabel(m, models) }}
            </option>
          </select>
        </div>
        <div class="gateway-global-item">
          <span class="gateway-global-label">全局强度</span>
          <select
            :value="config.defaultReasoningEffort || 'high'"
            class="toolbar-select toolbar-select-compact"
            @change="changeGlobalReasoningEffort(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="lv in GLOBAL_REASONING_LEVELS" :key="lv" :value="lv">
              {{ formatReasoningLevel(lv) }}
            </option>
          </select>
        </div>
      </div>

      <template v-if="selectedModel">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="selectedModelId = null">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="detail-header-main">
              <div class="detail-title">
                <span>{{ selectedModel.displayName }}</span>
                <span class="badge" :class="selectedModel.isMultimodal ? 'is-multimodal-badge' : ''">
                  {{ selectedModel.isMultimodal ? "多模态模型" : "纯文本模型" }}
                </span>
              </div>
              <div class="detail-sub" style="font-family: Consolas, monospace">
                {{ selectedModel.id }}{{ selectedModel.magpieLabel ? ` · ${selectedModel.magpieLabel}` : "" }}
              </div>
            </div>
          </div>

          <div class="detail-header-actions">
            <button type="button" class="btn btn-sm" @click="copyModelId(selectedModel.id)">
              <LineIcon :name="copiedId === selectedModel.id ? 'check' : 'clipboard'" :size="13" />
              <span>{{ copiedId === selectedModel.id ? "已复制" : "复制 ID" }}</span>
            </button>
            <button
              v-if="selectedModel.isMultimodal"
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': config.defaultVisionModel !== selectedModel.id }"
              :disabled="config.defaultVisionModel === selectedModel.id"
              @click="bindDefaultModel('vision', selectedModel.id)"
            >
              <span>{{ config.defaultVisionModel === selectedModel.id ? "当前默认多模态" : "设为默认多模态" }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="config.defaultTextModel === selectedModel.id"
              @click="bindDefaultModel('text', selectedModel.id)"
            >
              <span>{{ config.defaultTextModel === selectedModel.id ? "当前默认文本" : "设为默认文本" }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="personaReflectionModel === selectedModel.id"
              @click="bindPersonaModel(selectedModel.id)"
            >
              <span>{{ effectivePersonaModelId === selectedModel.id ? "当前画像分析" : "设为画像分析" }}</span>
            </button>
          </div>
        </div>

        <div ref="detailScrollRef" class="detail-scroll">
          <div class="prose-wrap gateway-detail-stack">
            <!-- 模型能力规格网格 -->
            <div class="gateway-spec-grid">
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">输入模态</div>
                <div class="gateway-spec-v">{{ selectedModel.inputModalities.join(" / ") }}</div>
              </div>
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">上下文窗口</div>
                <div class="gateway-spec-v">
                  {{ selectedModel.contextWindow ? `${selectedModel.contextWindow.toLocaleString()} tokens` : "未知" }}
                </div>
              </div>
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">最大输出</div>
                <div class="gateway-spec-v">
                  {{ selectedModel.maxOutputTokens ? `${selectedModel.maxOutputTokens.toLocaleString()} tokens` : "默认" }}
                </div>
              </div>
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">扩展能力</div>
                <div class="gateway-spec-v">
                  {{ formatCapabilities(selectedModel) }}
                </div>
              </div>
              <div v-if="selectedModel.pricing" class="gateway-spec-item">
                <div class="gateway-spec-k">参考计费 ($ / 1M tokens)</div>
                <div class="gateway-spec-v">{{ formatPricing(selectedModel.pricing) }}</div>
              </div>
            </div>

            <!-- 在线多轮对话与多模态图文/PDF 实测台 -->
            <GatewayPlayground
              :model="selectedModel"
              :config="config"
              @notify="notify"
              @reasoning-effort-change="onReasoningEffortChange"
            />
          </div>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon-well"><LineIcon name="sparkles" :size="22" /></div>
        <div>从左侧选择一个网关模型查看多模态能力并在线调试</div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * Magpie & OpenAI 兼容统一多模态大模型网关管理中心（壳组件）：
 * - 自动拉取网关全量模型目录并识别 `modalities.input`（区分多模态与纯文本模型）
 * - 支持一键绑定系统默认多模态模型与默认文本模型，并提供实时多模态图文调试台
 * - 左侧列表见 ./ai/GatewayModelListPane.vue，实测台见 ./ai/GatewayPlayground.vue；
 *   本组件持有目录 / 配置 / 选中态，并负责 uiSessionState 持久化与 KeepAlive 静默刷新。
 */
import type {
  AiGatewayConfig,
  GatewayCatalogResult,
  GatewayModelInfo,
  GatewayModelPricing
} from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import {
  GLOBAL_REASONING_LEVELS,
  findModelShortName,
  formatModelShortLabel,
  formatReasoningLevel
} from "../utils/modelFormat.js";
import {
  getCachedGatewayCatalog,
  getCachedPersonaOverview,
  invalidateGatewayCatalog,
  warmGatewayCatalog
} from "../utils/workbenchSwrStore.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import GatewayModelListPane from "./ai/GatewayModelListPane.vue";
import GatewayPlayground from "./ai/GatewayPlayground.vue";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

const props = defineProps<{
  focusModelId?: string | null;
  focusSeq?: number;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "catalog-updated", totalCount: number): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const config = ref<AiGatewayConfig>({
  preset: "magpie",
  baseUrl: "http://127.0.0.1:3425/v1",
  apiKey: "magpie",
  defaultTextModel: "workbuddy/deepseek-v4.1-flash",
  defaultVisionModel: "workbuddy/deepseek-v4.1-flash",
  defaultReasoningEffort: "high",
  modelReasoningEfforts: {},
  timeoutMs: 90_000,
  updatedAt: ""
});
const personaReflectionModel = ref(getCachedPersonaOverview()?.config.reflectionModel || "");
const effectivePersonaModelId = computed(
  () => personaReflectionModel.value || config.value.defaultTextModel
);
// SWR 首帧：切到「模型网关」直接用缓存目录绘制列表，后台再静默同步
const savedAiState = getUiSessionState().ai;
const configExpanded = ref(savedAiState?.configExpanded ?? false);
const savingConfig = ref(false);

const aiRestoredInitialSelection = ref(Boolean(props.focusModelId));

const catalog = ref<GatewayCatalogResult | null>(getCachedGatewayCatalog());
const loading = ref(catalog.value === null);
const activeQuery = ref(savedAiState?.activeQuery ?? "");
const modalityFilter = ref<"all" | "multimodal" | "text_only">(savedAiState?.modalityFilter || "all");
const providerFilter = ref(savedAiState?.providerFilter || "all");
const selectedModelId = ref<string | null>(
  props.focusModelId || savedAiState?.selectedModelId || null
);

watch([modalityFilter, providerFilter, selectedModelId], ([mod, prov, mid]) => {
  if (!aiRestoredInitialSelection.value) return;
  patchUiSessionState({
    ai: { modalityFilter: mod, providerFilter: prov, selectedModelId: mid }
  });
});
watch([activeQuery, configExpanded], ([aq, ce]) => {
  patchUiSessionState({ ai: { activeQuery: aq, configExpanded: ce } });
});
const copiedId = ref("");
let copyTimer: number | undefined;

const models = computed(() => catalog.value?.models || []);
const multimodalModels = computed(() => models.value.filter((m) => m.isMultimodal));
const providerGroups = computed(() => catalog.value?.providerGroups || []);

const filteredModels = computed(() => {
  const q = activeQuery.value.trim().toLowerCase();
  return models.value.filter((m) => {
    if (modalityFilter.value === "multimodal" && !m.isMultimodal) return false;
    if (modalityFilter.value === "text_only" && m.isMultimodal) return false;
    if (providerFilter.value !== "all" && m.providerGroup !== providerFilter.value) return false;
    if (q) {
      const hay = `${m.id} ${m.displayName} ${m.magpieLabel || ""} ${m.inputModalities.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

const selectedModel = computed(
  () => models.value.find((m) => m.id === selectedModelId.value) || null
);

const rootRef = ref<HTMLElement | null>(null);
const listScrollRef = ref<HTMLElement | null>(null);
const detailScrollRef = ref<HTMLElement | null>(null);

useScrollAnchor("ai:list", listScrollRef);
useScrollAnchor(() => `ai:detail:${selectedModelId.value}`, detailScrollRef);

watch(
  rootRef,
  (root) => {
    const el = root?.querySelector<HTMLElement>(".list-scroll") ?? null;
    if (listScrollRef.value !== el) listScrollRef.value = el;
  },
  { flush: "post" }
);

function formatCapabilities(m: GatewayModelInfo): string {
  const caps: string[] = [];
  if (m.supportsImage) caps.push("图片视觉");
  if (m.supportsVideo) caps.push("视频理解");
  if (m.supportsPdf) caps.push("原生 PDF");
  if (m.supportsReasoning) {
    caps.push(
      m.reasoningLevels.length > 0 ? `深度推理 (${m.reasoningLevels.join("/")})` : "深度推理"
    );
  }
  if (m.supportsToolCall) caps.push("工具调用");
  return caps.length > 0 ? caps.join(" · ") : "标准对话";
}

function formatPricing(pricing: GatewayModelPricing): string {
  const parts: string[] = [];
  if (pricing.promptPerMillion !== undefined) parts.push(`输入 $${pricing.promptPerMillion}`);
  if (pricing.completionPerMillion !== undefined) parts.push(`输出 $${pricing.completionPerMillion}`);
  if (pricing.cacheReadPerMillion !== undefined) parts.push(`缓存读 $${pricing.cacheReadPerMillion}`);
  return parts.join(" / ") || "按网关计费";
}

/** 选择模型；对话 / 附件 / 思考强度的重置由 GatewayPlayground 监听 model.id 完成。 */
function selectModel(id: string) {
  if (selectedModelId.value !== id) {
    selectedModelId.value = id;
  }
}

function applyFocusModelIfPresent(targetId?: string | null) {
  const id = targetId?.trim();
  if (!id || models.value.length === 0) return;
  if (models.value.some((m) => m.id === id)) {
    modalityFilter.value = "all";
    providerFilter.value = "all";
    activeQuery.value = "";
    selectModel(id);
  }
}

async function copyModelId(id: string) {
  try {
    await navigator.clipboard.writeText(id);
    copiedId.value = id;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copiedId.value = "";
    }, 1500);
    notify(`已复制模型 ID：${id}`);
  } catch {
    notify("剪贴板写入失败", true);
  }
}

async function loadConfig(silent = false) {
  const cfg = silent
    ? await window.myvibe.getAiConfig().catch(() => undefined)
    : await runWithErrorToast(notify, () => window.myvibe.getAiConfig());
  if (cfg) {
    config.value = cfg;
  }
  void window.myvibe
    .getPersonaOverview()
    .then((ov) => {
      personaReflectionModel.value = ov.config.reflectionModel || "";
    })
    .catch(() => {});
}

/**
 * 拉取网关目录（经共享 SWR 缓存，App 徽标 / 画像页 / 文件台同步受益）。
 * silent：KeepAlive 回到本页时的后台刷新，不弹错误、不重放跳转聚焦，保留用户筛选与实测输入。
 */
async function loadCatalog(forceRefresh = false, silent = false) {
  if (!silent || models.value.length === 0) loading.value = true;
  try {
    const res = silent
      ? await warmGatewayCatalog({ forceRefresh }).catch(() => undefined)
      : await runWithErrorToast(notify, () => warmGatewayCatalog({ forceRefresh }));
    if (!res) return;
    catalog.value = res;
    emit("catalog-updated", res.totalCount);
    await loadConfig(silent);
    if (!silent && props.focusModelId && res.models.some((m) => m.id === props.focusModelId)) {
      applyFocusModelIfPresent(props.focusModelId);
    } else if (selectedModelId.value && !res.models.some((m) => m.id === selectedModelId.value)) {
      selectedModelId.value = null;
    }
    if (!selectedModelId.value && res.models.length > 0) {
      const preferred =
        res.models.find((m) => m.id === config.value.defaultVisionModel) || res.models[0];
      selectedModelId.value = preferred.id;
    }
    aiRestoredInitialSelection.value = true;
    if (forceRefresh && !silent && res.ok) {
      notify(`已同步 ${res.totalCount} 个模型（多模态 ${res.multimodalCount} · 纯文本 ${res.textOnlyCount}）`);
    }
  } finally {
    aiRestoredInitialSelection.value = true;
    loading.value = false;
  }
}

async function saveAndSyncConfig(draft: { baseUrl: string; apiKey: string }) {
  savingConfig.value = true;
  try {
    const saved = await runWithErrorToast(notify, () =>
      window.myvibe.saveAiConfig(
        toIpcPlain({
          preset: draft.baseUrl.includes(":3425") ? ("magpie" as const) : ("openai-compatible" as const),
          baseUrl: draft.baseUrl,
          apiKey: draft.apiKey
        })
      )
    );
    if (!saved) return;
    config.value = saved;
    configExpanded.value = false;
    // 端点变更后旧目录作废，强制重拉并写回共享缓存
    invalidateGatewayCatalog();
    await loadCatalog(true);
  } finally {
    savingConfig.value = false;
  }
}

async function bindDefaultModel(kind: "vision" | "text", modelId: string) {
  const patch = kind === "vision" ? { defaultVisionModel: modelId } : { defaultTextModel: modelId };
  const saved = await runWithErrorToast(notify, () => window.myvibe.saveAiConfig(toIpcPlain(patch)));
  if (saved) {
    config.value = saved;
    notify(kind === "vision" ? `已设为默认多模态模型：${modelId}` : `已设为默认文本模型：${modelId}`);
  }
}

async function bindPersonaModel(modelId: string) {
  personaReflectionModel.value = modelId;
  const ov = await runWithErrorToast(notify, () =>
    window.myvibe.savePersonaConfig(toIpcPlain({ reflectionModel: modelId }))
  );
  if (ov) {
    personaReflectionModel.value = ov.config.reflectionModel || "";
    notify(modelId ? `已设为画像分析模型：${findModelShortName(modelId, models.value)}` : "画像分析已设为跟随默认文本");
  }
}

async function bindQuickNoteModel(modelId: string) {
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ quickNoteModel: modelId }))
  );
  if (saved) {
    config.value = saved;
    notify(
      modelId
        ? `已设为速记整理模型：${findModelShortName(modelId, models.value)}`
        : "速记整理已恢复自动优先 Flash"
    );
  }
}

async function changeGlobalReasoningEffort(level: string) {
  config.value = { ...config.value, defaultReasoningEffort: level };
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ defaultReasoningEffort: level }))
  );
  if (saved) {
    config.value = saved;
    notify(`全局思考强度已设为：${formatReasoningLevel(level)}`);
  }
}

/** 实测台选择了新的单模型思考强度：乐观更新配置并持久化（GatewayPlayground 监听 config 重算生效值）。 */
async function onReasoningEffortChange(modelId: string, nextLevel: string) {
  config.value = {
    ...config.value,
    modelReasoningEfforts: { ...(config.value.modelReasoningEfforts || {}), [modelId]: nextLevel }
  };
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ modelReasoningEfforts: { [modelId]: nextLevel } }))
  );
  if (saved) {
    config.value = saved;
    notify(`已保留思考强度：${formatReasoningLevel(nextLevel)}`);
  }
}

watch(
  [() => props.focusModelId, () => props.focusSeq],
  ([id]) => {
    applyFocusModelIfPresent(id);
  },
  { immediate: true }
);

// 首次挂载时 onActivated 紧随 onMounted 触发，跳过以免重复拉取
let skipFirstActivation = true;

onMounted(() => {
  void loadCatalog(false);
});

// KeepAlive 回到本页：静默刷新配置与目录，不清空检索词 / 实测输入 / 对话
onActivated(() => {
  if (skipFirstActivation) {
    skipFirstActivation = false;
    return;
  }
  if (loading.value || savingConfig.value) return;
  void loadCatalog(false, true);
});

onBeforeUnmount(() => {
  if (copyTimer) window.clearTimeout(copyTimer);
});
</script>
