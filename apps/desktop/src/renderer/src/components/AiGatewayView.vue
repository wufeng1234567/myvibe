<template>
  <div class="split-pane" :class="{ 'has-detail': Boolean(selectedModel) }">
    <aside class="list-pane">
      <div class="list-toolbar">
        <!-- 网关连接状态条 -->
        <div class="gateway-status-strip">
          <div class="gateway-status-main" :title="catalog?.baseUrl || config.baseUrl">
            <span class="gateway-dot" :class="{ 'is-ok': Boolean(catalog?.ok), 'is-err': catalog && !catalog.ok }" />
            <span class="gateway-host-label">{{ displayGatewayHost }}</span>
            <span v-if="catalog?.ok" class="gateway-latency">{{ catalog.latencyMs }} ms</span>
            <span v-else-if="catalog && !catalog.ok" class="gateway-err-tag">未连接</span>
          </div>
          <div class="gateway-status-actions">
            <button
              type="button"
              class="btn btn-sm btn-icon-only"
              :class="{ 'is-menu-open': configExpanded }"
              title="网关接入配置"
              @click="configExpanded = !configExpanded"
            >
              <LineIcon name="wrench" :size="16" />
            </button>
            <button
              type="button"
              class="btn btn-sm btn-icon-only"
              :disabled="loading"
              title="从网关同步模型列表"
              @click="loadCatalog(true)"
            >
              <LineIcon name="refresh" :size="16" />
            </button>
          </div>
        </div>

        <!-- 折叠式网关连接配置面板（支持 Magpie 与任意 OpenAI 兼容端点） -->
        <div v-if="configExpanded" class="gateway-config-drawer">
          <div class="field-group">
            <label class="field-label">Base URL</label>
            <input
              v-model="configDraft.baseUrl"
              class="input"
              placeholder="http://127.0.0.1:3425/v1"
              @keydown.enter="saveAndSyncConfig"
            />
          </div>
          <div class="field-group">
            <label class="field-label">API 密钥</label>
            <div class="gateway-key-row">
              <input
                v-model="configDraft.apiKey"
                :type="showApiKey ? 'text' : 'password'"
                class="input"
                placeholder="magpie"
                @keydown.enter="saveAndSyncConfig"
              />
              <button
                type="button"
                class="btn btn-sm btn-icon-only"
                :title="showApiKey ? '隐藏密钥' : '显示密钥'"
                @click="showApiKey = !showApiKey"
              >
                <LineIcon name="eye" :size="16" />
              </button>
            </div>
          </div>
          <div class="gateway-config-actions">
            <button type="button" class="btn btn-sm" @click="resetToMagpiePreset">恢复 Magpie 默认</button>
            <button type="button" class="btn btn-sm btn-primary" :disabled="savingConfig" @click="saveAndSyncConfig">
              {{ savingConfig ? '连接中…' : '保存并同步' }}
            </button>
          </div>
        </div>

        <!-- 模型检索框（带中文输入法保护） -->
        <div class="search-row">
          <div class="search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              :value="query"
              class="input"
              placeholder="搜索模型名称或 provider/model..."
              @compositionstart="isComposing = true"
              @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
              @input="onQueryInput(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 多模态 / 纯文本筛选胶囊 + 渠道分组筛选 -->
        <div class="chips">
          <button
            type="button"
            class="chip"
            :class="{ active: modalityFilter === 'all' }"
            @click="modalityFilter = 'all'"
          >
            全部 ({{ models.length }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: modalityFilter === 'multimodal' }"
            @click="modalityFilter = 'multimodal'"
          >
            多模态 ({{ catalog?.multimodalCount ?? multimodalCount }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: modalityFilter === 'text_only' }"
            @click="modalityFilter = 'text_only'"
          >
            纯文本 ({{ catalog?.textOnlyCount ?? textOnlyCount }})
          </button>
        </div>

        <div v-if="providerGroups.length > 1" class="chips" style="margin-top: 2px">
          <button
            type="button"
            class="chip"
            :class="{ active: providerFilter === 'all' }"
            @click="providerFilter = 'all'"
          >
            全渠道
          </button>
          <button
            v-for="pg in providerGroups"
            :key="pg"
            type="button"
            class="chip"
            :class="{ active: providerFilter === pg }"
            @click="providerFilter = pg"
          >
            {{ pg }}
          </button>
        </div>
      </div>

      <div class="list-scroll">
        <div v-if="catalog && !catalog.ok" class="alert-box warn" style="margin: 4px 0 8px">
          <div style="font-weight: 600">网关连接失败</div>
          <div style="font-size: 11.5px; margin-top: 2px">{{ catalog.errorMessage }}</div>
        </div>
        <template v-if="loading && models.length === 0">
          <div v-for="n in 6" :key="`sk-${n}`" class="item-card" aria-hidden="true">
            <div class="card-top">
              <div class="mv-sk mv-sk-title" />
              <div class="mv-sk mv-sk-pill" />
            </div>
            <div class="mv-sk mv-sk-path" />
          </div>
        </template>
        <div v-else-if="filteredModels.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="sparkles" :size="22" /></div>
          <div>暂无匹配的模型</div>
        </div>
        <div
          v-for="m in filteredModels"
          :key="m.id"
          class="item-card"
          :class="{ selected: selectedModelId === m.id }"
          @click="selectModel(m.id)"
        >
          <div class="card-top">
            <div class="card-title">{{ m.displayName }}</div>
            <span
              class="badge"
              :class="m.isMultimodal ? 'is-multimodal-badge' : ''"
            >
              {{ m.isMultimodal ? '多模态' : '纯文本' }}
            </span>
          </div>
          <div class="meta-line" style="font-family: Consolas, monospace">{{ m.id }}</div>
          <div class="gateway-model-tags">
            <span v-if="m.supportsImage" class="capability-tag is-vision">图</span>
            <span v-if="m.supportsVideo" class="capability-tag is-video">视频</span>
            <span v-if="m.supportsPdf" class="capability-tag is-pdf">PDF</span>
            <span v-if="m.supportsReasoning" class="capability-tag">
              {{ config.modelReasoningEfforts?.[m.id] ? `推理:${config.modelReasoningEfforts[m.id]}` : '推理' }}
            </span>
            <span v-if="m.contextWindow" class="capability-tag">{{ formatCtx(m.contextWindow) }}</span>
            <span v-if="config.defaultVisionModel === m.id" class="capability-tag is-default">默认多模态</span>
            <span v-if="config.defaultTextModel === m.id" class="capability-tag is-default">默认文本</span>
            <span v-if="effectivePersonaModelId === m.id" class="capability-tag is-default">画像分析</span>
          </div>
        </div>
      </div>
    </aside>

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
                  {{ selectedModel.isMultimodal ? '多模态模型' : '纯文本模型' }}
                </span>
              </div>
              <div class="detail-sub" style="font-family: Consolas, monospace">
                {{ selectedModel.id }}{{ selectedModel.magpieLabel ? ` · ${selectedModel.magpieLabel}` : '' }}
              </div>
            </div>
          </div>

          <div class="detail-header-actions">
            <button type="button" class="btn btn-sm" @click="copyModelId(selectedModel.id)">
              <LineIcon :name="copiedId === selectedModel.id ? 'check' : 'clipboard'" :size="13" />
              <span>{{ copiedId === selectedModel.id ? '已复制' : '复制 ID' }}</span>
            </button>
            <button
              v-if="selectedModel.isMultimodal"
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': config.defaultVisionModel !== selectedModel.id }"
              :disabled="config.defaultVisionModel === selectedModel.id"
              @click="bindDefaultModel('vision', selectedModel.id)"
            >
              <span>{{ config.defaultVisionModel === selectedModel.id ? '当前默认多模态' : '设为默认多模态' }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="config.defaultTextModel === selectedModel.id"
              @click="bindDefaultModel('text', selectedModel.id)"
            >
              <span>{{ config.defaultTextModel === selectedModel.id ? '当前默认文本' : '设为默认文本' }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="personaReflectionModel === selectedModel.id"
              @click="bindPersonaModel(selectedModel.id)"
            >
              <span>{{ effectivePersonaModelId === selectedModel.id ? '当前画像分析' : '设为画像分析' }}</span>
            </button>
          </div>
        </div>

        <div class="detail-scroll">
          <div class="prose-wrap gateway-detail-stack">
            <!-- 模型能力规格网格 -->
            <div class="gateway-spec-grid">
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">输入模态</div>
                <div class="gateway-spec-v">{{ selectedModel.inputModalities.join(' / ') }}</div>
              </div>
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">上下文窗口</div>
                <div class="gateway-spec-v">
                  {{ selectedModel.contextWindow ? `${selectedModel.contextWindow.toLocaleString()} tokens` : '未知' }}
                </div>
              </div>
              <div class="gateway-spec-item">
                <div class="gateway-spec-k">最大输出</div>
                <div class="gateway-spec-v">
                  {{ selectedModel.maxOutputTokens ? `${selectedModel.maxOutputTokens.toLocaleString()} tokens` : '默认' }}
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
            <div class="gateway-playground">
              <div class="section-bar" style="margin-bottom: 4px">
                <div style="display: flex; align-items: center; gap: 8px">
                  <span style="font-size: 13.5px; font-weight: 600">多轮实测台</span>
                  <span class="meta-line" style="margin-top: 0">
                    {{ selectedModel.isMultimodal ? '支持 Ctrl+V 贴图与 PDF' : '多轮对话' }}
                  </span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px">
                  <select
                    v-if="selectedModel.reasoningLevels.length > 0"
                    v-model="reasoningEffort"
                    class="toolbar-select toolbar-select-compact"
                    title="设置并保留当前模型的思考强度"
                    @change="onReasoningEffortChange"
                  >
                    <option v-for="lv in selectedModel.reasoningLevels" :key="lv" :value="lv">
                      {{ formatReasoningLevel(lv) }}
                    </option>
                  </select>
                  <button
                    v-if="chatHistory.length > 0"
                    type="button"
                    class="btn btn-sm"
                    @click="clearChatHistory"
                  >
                    清空对话
                  </button>
                </div>
              </div>

              <!-- 多轮对话历史流 -->
              <div v-if="chatHistory.length > 0" ref="chatThreadRef" class="gateway-chat-thread">
                <div
                  v-for="(turn, idx) in chatHistory"
                  :key="idx"
                  class="gateway-turn"
                  :class="turn.role === 'user' ? 'is-user' : 'is-assistant'"
                >
                  <div class="gateway-turn-head">
                    <span class="gateway-turn-role">{{ turn.role === 'user' ? '测试输入' : (turn.model || selectedModel.displayName) }}</span>
                    <div class="gateway-turn-meta">
                      <span v-if="turn.latencyMs">{{ turn.latencyMs }} ms</span>
                      <span v-if="turn.totalTokens">{{ turn.totalTokens }} tokens</span>
                      <button
                        v-if="turn.role === 'assistant'"
                        type="button"
                        class="gateway-copy-btn"
                        @click="copyReplyText(idx, turn.text)"
                      >
                        <LineIcon :name="copiedTurnIdx === idx ? 'check' : 'clipboard'" :size="12" />
                        <span>{{ copiedTurnIdx === idx ? '已复制' : '复制回复' }}</span>
                      </button>
                    </div>
                  </div>
                  <img v-if="turn.imagePreview" :src="turn.imagePreview" alt="附件图片" class="gateway-turn-thumb" />
                  <div v-else-if="turn.attachmentLabel" class="meta-line" style="margin: 2px 0 4px">
                    附件：{{ turn.attachmentLabel }}
                  </div>
                  <details v-if="turn.reasoningContent" class="gateway-reasoning-box">
                    <summary>深度思考过程</summary>
                    <pre class="gateway-reasoning-text">{{ turn.reasoningContent }}</pre>
                  </details>
                  <div v-if="turn.role === 'assistant'" class="md-body" v-html="renderMarkdown(turn.text)" />
                  <div v-else class="gateway-user-text">{{ turn.text }}</div>
                </div>
              </div>

              <!-- 图片 / 原生 PDF 附件条 -->
              <div v-if="selectedModel.isMultimodal && (selectedModel.supportsImage || selectedModel.supportsPdf)" class="gateway-image-attach">
                <input
                  ref="imageInputRef"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
                  style="display: none"
                  @change="onImagePicked"
                />
                <input
                  ref="pdfInputRef"
                  type="file"
                  accept="application/pdf"
                  style="display: none"
                  @change="onPdfPicked"
                />
                <div v-if="testImageDataUrl" class="gateway-image-preview-row">
                  <img :src="testImageDataUrl" alt="待测试图片" class="gateway-thumb" />
                  <div class="meta-line" style="margin-top: 0; flex: 1">{{ testImageName }}</div>
                  <button type="button" class="btn btn-sm" @click="clearAttachments">移除附件</button>
                </div>
                <div v-else-if="testPdfDataUrl" class="gateway-image-preview-row">
                  <LineIcon name="file-pdf" :size="18" />
                  <div class="meta-line" style="margin-top: 0; flex: 1">{{ testPdfName }}（原生 PDF）</div>
                  <button type="button" class="btn btn-sm" @click="clearAttachments">移除附件</button>
                </div>
                <template v-else>
                  <button v-if="selectedModel.supportsImage" type="button" class="btn btn-sm" @click="imageInputRef?.click()">
                    <LineIcon name="file-image" :size="13" />
                    <span>附带测试图片 (支持 Ctrl+V 贴图)</span>
                  </button>
                  <button v-if="selectedModel.supportsPdf" type="button" class="btn btn-sm" @click="pdfInputRef?.click()">
                    <LineIcon name="file-pdf" :size="13" />
                    <span>附带 PDF 文档</span>
                  </button>
                </template>
              </div>

              <textarea
                v-model="testPrompt"
                class="textarea"
                rows="3"
                :placeholder="selectedModel.isMultimodal ? '输入问题（支持 Ctrl+V 贴图，Ctrl+Enter 发送）' : '输入问题（Ctrl+Enter 发送）'"
                @paste="onPlaygroundPaste"
                @keydown.ctrl.enter.prevent="runChatTest"
                @keydown.meta.enter.prevent="runChatTest"
              />

              <div style="display: flex; justify-content: flex-end; gap: 8px">
                <button type="button" class="btn btn-primary btn-sm" :disabled="sendingTest" @click="runChatTest">
                  <LineIcon name="sparkles" :size="13" />
                  <span>{{ sendingTest ? '正在请求网关…' : '发送测试请求' }}</span>
                </button>
              </div>
            </div>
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
 * Magpie & OpenAI 兼容统一多模态大模型网关管理中心：
 * - 自动拉取网关全量模型目录并识别 `modalities.input`（区分多模态与纯文本模型）
 * - 支持一键绑定系统默认多模态模型与默认文本模型，并提供实时多模态图文调试台
 */
import type {
  AiGatewayConfig,
  GatewayCatalogResult,
  GatewayChatMessage,
  GatewayContentPart,
  GatewayModelInfo,
  GatewayModelPricing
} from "@myvibe/core";
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, shallowRef, toRaw, watch } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { renderMarkdown } from "../utils/markdown.js";
import {
  GLOBAL_REASONING_LEVELS,
  findModelShortName,
  formatModelShortLabel,
  formatReasoningLevel,
  resolveEffectiveModelEffort
} from "../utils/modelFormat.js";
import {
  getCachedGatewayCatalog,
  getCachedPersonaOverview,
  invalidateGatewayCatalog,
  warmGatewayCatalog
} from "../utils/workbenchSwrStore.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

interface ChatTurnItem {
  role: "user" | "assistant";
  text: string;
  imagePreview?: string;
  attachmentLabel?: string;
  contentParts?: GatewayContentPart[];
  reasoningContent?: string;
  model?: string;
  latencyMs?: number;
  totalTokens?: number;
}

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
const configDraft = reactive({
  baseUrl: "http://127.0.0.1:3425/v1",
  apiKey: "magpie"
});
const configExpanded = ref(false);
const showApiKey = ref(false);
const savingConfig = ref(false);

// SWR 首帧：切到「模型网关」直接用缓存目录绘制列表，后台再静默同步
const savedAiState = getUiSessionState().ai;
const aiRestoredInitialSelection = ref(Boolean(props.focusModelId));

const catalog = ref<GatewayCatalogResult | null>(getCachedGatewayCatalog());
const loading = ref(catalog.value === null);
const query = ref("");
const activeQuery = ref("");
const isComposing = ref(false);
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
const copiedId = ref("");
let copyTimer: number | undefined;
const copiedTurnIdx = ref<number | null>(null);
let replyCopyTimer: number | undefined;

const imageInputRef = ref<HTMLInputElement | null>(null);
const pdfInputRef = ref<HTMLInputElement | null>(null);
const testImageDataUrl = ref("");
const testImageName = ref("");
const testPdfDataUrl = ref("");
const testPdfName = ref("");
const reasoningEffort = ref("");
const testPrompt = ref("");
const sendingTest = ref(false);
const chatThreadRef = ref<HTMLElement | null>(null);
const chatHistory = shallowRef<ChatTurnItem[]>([]);
let activeChatSeq = 0;

const models = computed(() => catalog.value?.models || []);
const multimodalModels = computed(() => models.value.filter((m) => m.isMultimodal));
const providerGroups = computed(() => catalog.value?.providerGroups || []);
const multimodalCount = computed(() => models.value.filter((m) => m.isMultimodal).length);
const textOnlyCount = computed(() => models.value.filter((m) => !m.isMultimodal).length);

const displayGatewayHost = computed(() => {
  const url = catalog.value?.baseUrl || config.value.baseUrl;
  return url.replace(/^https?:\/\//, "");
});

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

function formatCtx(tokens?: number): string {
  if (!tokens) return "";
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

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

function onQueryInput(val: string) {
  query.value = val;
  if (!isComposing.value) {
    activeQuery.value = val;
  }
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  query.value = val;
  activeQuery.value = val;
}

function syncReasoningEffortForModel(id: string | null) {
  if (!id) {
    reasoningEffort.value = "";
    return;
  }
  const modelObj = models.value.find((m) => m.id === id);
  reasoningEffort.value = resolveEffectiveModelEffort(modelObj, config.value);
}

function selectModel(id: string) {
  if (selectedModelId.value !== id) {
    activeChatSeq += 1;
    sendingTest.value = false;
    selectedModelId.value = id;
    chatHistory.value = [];
    syncReasoningEffortForModel(id);
    clearAttachments();
  }
}

function applyFocusModelIfPresent(targetId?: string | null) {
  const id = targetId?.trim();
  if (!id || models.value.length === 0) return;
  if (models.value.some((m) => m.id === id)) {
    modalityFilter.value = "all";
    providerFilter.value = "all";
    query.value = "";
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
    if (!configExpanded.value) {
      configDraft.baseUrl = cfg.baseUrl;
      configDraft.apiKey = cfg.apiKey;
    }
    syncReasoningEffortForModel(selectedModelId.value);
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
      syncReasoningEffortForModel(preferred.id);
    } else if (selectedModelId.value) {
      syncReasoningEffortForModel(selectedModelId.value);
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

function resetToMagpiePreset() {
  configDraft.baseUrl = "http://127.0.0.1:3425/v1";
  configDraft.apiKey = "magpie";
}

async function saveAndSyncConfig() {
  savingConfig.value = true;
  try {
    const saved = await runWithErrorToast(notify, () =>
      window.myvibe.saveAiConfig(
        toIpcPlain({
          preset: configDraft.baseUrl.includes(":3425") ? ("magpie" as const) : ("openai-compatible" as const),
          baseUrl: configDraft.baseUrl,
          apiKey: configDraft.apiKey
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

async function changeGlobalReasoningEffort(level: string) {
  config.value = { ...config.value, defaultReasoningEffort: level };
  syncReasoningEffortForModel(selectedModelId.value);
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ defaultReasoningEffort: level }))
  );
  if (saved) {
    config.value = saved;
    syncReasoningEffortForModel(selectedModelId.value);
    notify(`全局思考强度已设为：${formatReasoningLevel(level)}`);
  }
}

async function onReasoningEffortChange() {
  if (!selectedModel.value) return;
  const modelId = selectedModel.value.id;
  const nextLevel = reasoningEffort.value;
  config.value = {
    ...config.value,
    modelReasoningEfforts: { ...(config.value.modelReasoningEfforts || {}), [modelId]: nextLevel }
  };
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ modelReasoningEfforts: { [modelId]: nextLevel } }))
  );
  if (saved) {
    config.value = saved;
    syncReasoningEffortForModel(modelId);
    notify(`已保留思考强度：${formatReasoningLevel(nextLevel)}`);
  }
}

function readBlobAsDataUrl(file: File, onLoaded: (dataUrl: string) => void) {
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === "string") {
      onLoaded(reader.result);
    }
  };
  reader.readAsDataURL(file);
}

function onImagePicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  clearAttachments();
  readBlobAsDataUrl(file, (dataUrl) => {
    testImageDataUrl.value = dataUrl;
    testImageName.value = file.name;
  });
}

function onPdfPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  clearAttachments();
  readBlobAsDataUrl(file, (dataUrl) => {
    testPdfDataUrl.value = dataUrl;
    testPdfName.value = file.name;
  });
}

function onPlaygroundPaste(e: ClipboardEvent) {
  if (!selectedModel.value?.isMultimodal || !selectedModel.value.supportsImage) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (!file) continue;
      e.preventDefault();
      clearAttachments();
      readBlobAsDataUrl(file, (dataUrl) => {
        testImageDataUrl.value = dataUrl;
        testImageName.value = file.name || `粘贴图片-${new Date().toLocaleTimeString("zh-CN", { hour12: false })}.png`;
      });
      return;
    }
  }
}

function clearAttachments() {
  testImageDataUrl.value = "";
  testImageName.value = "";
  testPdfDataUrl.value = "";
  testPdfName.value = "";
}

function clearChatHistory() {
  activeChatSeq += 1;
  sendingTest.value = false;
  chatHistory.value = [];
}

function scrollChatToBottom() {
  void nextTick(() => {
    if (chatThreadRef.value) {
      chatThreadRef.value.scrollTop = chatThreadRef.value.scrollHeight;
    }
  });
}

function serializeHistoryContent(
  turn: ChatTurnItem,
  model: GatewayModelInfo
): string | GatewayContentPart[] {
  const parts = turn.contentParts ? toRaw(turn.contentParts) : undefined;
  if (!parts || parts.length === 0) {
    return String(turn.text);
  }

  const allModalitiesSupported = parts.every((part) => {
    const rawPart = toRaw(part);
    if (rawPart.type === "image_url") return model.isMultimodal && model.supportsImage;
    if (rawPart.type === "pdf_data") return model.isMultimodal && model.supportsPdf;
    return true;
  });
  if (!allModalitiesSupported) {
    return turn.attachmentLabel ? `[历史附件：${turn.attachmentLabel}]\n${turn.text}` : String(turn.text);
  }

  return parts.map((part) => {
    const rawPart = toRaw(part);
    if (rawPart.type === "image_url") {
      return {
        type: "image_url" as const,
        dataUrl: String(rawPart.dataUrl),
        ...(rawPart.detail ? { detail: rawPart.detail } : {})
      };
    }
    if (rawPart.type === "pdf_data") {
      return {
        type: "pdf_data" as const,
        filename: String(rawPart.filename),
        dataUrl: String(rawPart.dataUrl)
      };
    }
    return { type: "text" as const, text: String(rawPart.text) };
  });
}

async function copyReplyText(idx: number, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedTurnIdx.value = idx;
    if (replyCopyTimer) window.clearTimeout(replyCopyTimer);
    replyCopyTimer = window.setTimeout(() => {
      copiedTurnIdx.value = null;
    }, 1500);
    notify("已复制回复内容");
  } catch {
    notify("剪贴板写入失败", true);
  }
}

async function runChatTest() {
  if (!selectedModel.value || sendingTest.value) return;
  const text = testPrompt.value.trim();
  const hasImage =
    Boolean(testImageDataUrl.value) && selectedModel.value.isMultimodal && selectedModel.value.supportsImage;
  const hasPdf =
    Boolean(testPdfDataUrl.value) && selectedModel.value.isMultimodal && selectedModel.value.supportsPdf;

  if (!text && !hasImage && !hasPdf) {
    notify("请输入测试内容或选择一张测试图片 / PDF", true);
    return;
  }

  const userDisplayText = text || (hasPdf ? `请提取并总结文档《${testPdfName.value}》的核心内容` : "请识别并总结这张图片的内容");
  const content: string | GatewayContentPart[] =
    hasImage || hasPdf
      ? [
          { type: "text", text: userDisplayText },
          ...(hasImage
            ? [{ type: "image_url" as const, dataUrl: testImageDataUrl.value, detail: "high" as const }]
            : []),
          ...(hasPdf
            ? [{ type: "pdf_data" as const, filename: testPdfName.value || "document.pdf", dataUrl: testPdfDataUrl.value }]
            : [])
        ]
      : userDisplayText;

  const userTurn: ChatTurnItem = {
    role: "user",
    text: userDisplayText,
    imagePreview: hasImage ? testImageDataUrl.value : undefined,
    attachmentLabel: hasPdf ? testPdfName.value : undefined,
    contentParts: Array.isArray(content) ? content : undefined
  };

  const targetModel = selectedModel.value;
  const recentHistory = chatHistory.value.slice(-18);
  const messages: GatewayChatMessage[] = [
    ...recentHistory.map((t) => ({
      role: t.role,
      content: serializeHistoryContent(t, targetModel)
    })),
    { role: "user", content }
  ];

  const seq = ++activeChatSeq;
  const targetModelId = targetModel.id;
  const prevHistoryLen = chatHistory.value.length;
  const backupPrompt = testPrompt.value;
  const backupImgUrl = testImageDataUrl.value;
  const backupImgName = testImageName.value;
  const backupPdfUrl = testPdfDataUrl.value;
  const backupPdfName = testPdfName.value;

  sendingTest.value = true;
  chatHistory.value = [...chatHistory.value, userTurn];
  scrollChatToBottom();
  testPrompt.value = "";
  clearAttachments();

  try {
    const requestPayload = toIpcPlain({
      model: targetModelId,
      messages,
      temperature: 0.3,
      ...(reasoningEffort.value ? { reasoningEffort: reasoningEffort.value } : {})
    });
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.chatWithGateway(requestPayload)
    );
    if (seq !== activeChatSeq || selectedModelId.value !== targetModelId) {
      return;
    }
    if (res) {
      chatHistory.value = [
        ...chatHistory.value,
        {
          role: "assistant",
          text: res.content,
          reasoningContent: res.reasoningContent,
          model: res.model,
          latencyMs: res.latencyMs,
          totalTokens: res.usage?.totalTokens
        }
      ];
      scrollChatToBottom();
    } else {
      // 请求失败时回滚孤立提问记录并恢复用户输入，避免数据丢失
      chatHistory.value = chatHistory.value.slice(0, prevHistoryLen);
      if (!testPrompt.value.trim()) testPrompt.value = backupPrompt;
      if (!testImageDataUrl.value && backupImgUrl) {
        testImageDataUrl.value = backupImgUrl;
        testImageName.value = backupImgName;
      }
      if (!testPdfDataUrl.value && backupPdfUrl) {
        testPdfDataUrl.value = backupPdfUrl;
        testPdfName.value = backupPdfName;
      }
    }
  } finally {
    if (seq === activeChatSeq) {
      sendingTest.value = false;
    }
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
  if (replyCopyTimer) window.clearTimeout(replyCopyTimer);
});
</script>
