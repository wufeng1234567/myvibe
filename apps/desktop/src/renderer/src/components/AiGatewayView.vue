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
              <LineIcon name="wrench" :size="14" />
            </button>
            <button
              type="button"
              class="btn btn-sm btn-icon-only"
              :disabled="loading"
              title="从网关同步模型列表"
              @click="loadCatalog(true)"
            >
              <LineIcon name="refresh" :size="14" />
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
            <input
              v-model="configDraft.apiKey"
              class="input"
              placeholder="magpie"
              @keydown.enter="saveAndSyncConfig"
            />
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
        <div v-if="filteredModels.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="sparkles" :size="22" /></div>
          <div>{{ loading ? '正在同步网关模型目录...' : '暂无匹配的模型' }}</div>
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
            <span v-if="m.supportsReasoning" class="capability-tag">推理</span>
            <span v-if="m.contextWindow" class="capability-tag">{{ formatCtx(m.contextWindow) }}</span>
            <span v-if="config.defaultVisionModel === m.id" class="capability-tag is-default">默认多模态</span>
            <span v-if="config.defaultTextModel === m.id" class="capability-tag is-default">默认文本</span>
          </div>
        </div>
      </div>
    </aside>

    <section class="detail-pane">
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
            </div>

            <!-- 在线对话与多模态图文测试台 -->
            <div class="gateway-playground">
              <div class="section-bar" style="margin-bottom: 8px">
                <div style="font-size: 13.5px; font-weight: 600">网关实测台</div>
                <span class="meta-line" style="margin-top: 0">
                  {{ selectedModel.isMultimodal ? '支持纯文本与图文多模态直连测试' : '当前为纯文本模型，仅支持文本对话' }}
                </span>
              </div>

              <div v-if="selectedModel.isMultimodal && selectedModel.supportsImage" class="gateway-image-attach">
                <input
                  ref="imageInputRef"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
                  style="display: none"
                  @change="onImagePicked"
                />
                <div v-if="testImageDataUrl" class="gateway-image-preview-row">
                  <img :src="testImageDataUrl" alt="待测试图片" class="gateway-thumb" />
                  <div class="meta-line" style="margin-top: 0; flex: 1">{{ testImageName }}</div>
                  <button type="button" class="btn btn-sm" @click="clearTestImage">移除图片</button>
                </div>
                <button v-else type="button" class="btn btn-sm" @click="imageInputRef?.click()">
                  <LineIcon name="file-image" :size="13" />
                  <span>附带测试图片 (多模态)</span>
                </button>
              </div>

              <textarea
                v-model="testPrompt"
                class="textarea"
                rows="3"
                :placeholder="selectedModel.isMultimodal ? '输入测试问题，可选附带图片验证多模态识别...' : '输入测试问题，验证纯文本模型响应...'"
              />

              <div style="display: flex; justify-content: flex-end; gap: 8px">
                <button type="button" class="btn btn-primary btn-sm" :disabled="sendingTest" @click="runChatTest">
                  <LineIcon name="sparkles" :size="13" />
                  <span>{{ sendingTest ? '正在请求网关…' : '发送测试请求' }}</span>
                </button>
              </div>

              <div v-if="testReply" class="gateway-reply-box">
                <div class="gateway-reply-meta">
                  <span>响应模型：{{ testReply.model }}</span>
                  <span>耗时 {{ testReply.latencyMs }} ms</span>
                  <span v-if="testReply.usage">Tokens {{ testReply.usage.totalTokens }}</span>
                </div>
                <div class="md-body" v-html="replyHtml" />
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
  GatewayChatResponse,
  GatewayContentPart,
  GatewayModelInfo
} from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { renderMarkdown } from "../utils/markdown.js";
import LineIcon from "./icons/LineIcon.vue";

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
  timeoutMs: 90_000,
  updatedAt: ""
});
const configDraft = reactive({
  baseUrl: "http://127.0.0.1:3425/v1",
  apiKey: "magpie"
});
const configExpanded = ref(false);
const savingConfig = ref(false);

const catalog = ref<GatewayCatalogResult | null>(null);
const loading = ref(false);
const query = ref("");
const activeQuery = ref("");
const isComposing = ref(false);
const modalityFilter = ref<"all" | "multimodal" | "text_only">("all");
const providerFilter = ref("all");
const selectedModelId = ref<string | null>(null);
const copiedId = ref("");
let copyTimer: number | undefined;

const imageInputRef = ref<HTMLInputElement | null>(null);
const testImageDataUrl = ref("");
const testImageName = ref("");
const testPrompt = ref("请用一句话简要介绍你自己，并说明你当前支持哪些输入模态。");
const sendingTest = ref(false);
const testReply = ref<GatewayChatResponse | null>(null);

const models = computed(() => catalog.value?.models || []);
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

const replyHtml = computed(() => renderMarkdown(testReply.value?.content || ""));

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
  if (m.supportsReasoning) caps.push("深度推理");
  if (m.supportsToolCall) caps.push("工具调用");
  return caps.length > 0 ? caps.join(" · ") : "标准对话";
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

function selectModel(id: string) {
  selectedModelId.value = id;
  testReply.value = null;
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

async function loadConfig() {
  const cfg = await runWithErrorToast(notify, () => window.myvibe.getAiConfig());
  if (cfg) {
    config.value = cfg;
    configDraft.baseUrl = cfg.baseUrl;
    configDraft.apiKey = cfg.apiKey;
  }
}

async function loadCatalog(forceRefresh = false) {
  loading.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.listGatewayModels({ forceRefresh })
    );
    if (!res) return;
    catalog.value = res;
    emit("catalog-updated", res.totalCount);
    await loadConfig();
    if (!selectedModelId.value && res.models.length > 0) {
      const preferred =
        res.models.find((m) => m.id === config.value.defaultVisionModel) || res.models[0];
      selectedModelId.value = preferred.id;
    }
    if (forceRefresh && res.ok) {
      notify(`已同步 ${res.totalCount} 个模型（多模态 ${res.multimodalCount} · 纯文本 ${res.textOnlyCount}）`);
    }
  } finally {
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
      window.myvibe.saveAiConfig({
        preset: configDraft.baseUrl.includes(":3425") ? "magpie" : "openai-compatible",
        baseUrl: configDraft.baseUrl,
        apiKey: configDraft.apiKey
      })
    );
    if (!saved) return;
    config.value = saved;
    configExpanded.value = false;
    await loadCatalog(true);
  } finally {
    savingConfig.value = false;
  }
}

async function bindDefaultModel(kind: "vision" | "text", modelId: string) {
  const patch = kind === "vision" ? { defaultVisionModel: modelId } : { defaultTextModel: modelId };
  const saved = await runWithErrorToast(notify, () => window.myvibe.saveAiConfig(patch));
  if (saved) {
    config.value = saved;
    notify(kind === "vision" ? `已设为默认多模态模型：${modelId}` : `已设为默认文本模型：${modelId}`);
  }
}

function onImagePicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === "string") {
      testImageDataUrl.value = reader.result;
      testImageName.value = file.name;
    }
  };
  reader.readAsDataURL(file);
}

function clearTestImage() {
  testImageDataUrl.value = "";
  testImageName.value = "";
}

async function runChatTest() {
  if (!selectedModel.value || sendingTest.value) return;
  const text = testPrompt.value.trim();
  if (!text && !testImageDataUrl.value) {
    notify("请输入测试内容或选择一张测试图片", true);
    return;
  }
  sendingTest.value = true;
  testReply.value = null;
  try {
    const useImage =
      Boolean(testImageDataUrl.value) && selectedModel.value.isMultimodal && selectedModel.value.supportsImage;
    const content: string | GatewayContentPart[] = useImage
      ? [
          { type: "text", text: text || "请识别并总结这张图片的内容" },
          { type: "image_url", dataUrl: testImageDataUrl.value, detail: "high" }
        ]
      : text;

    const res = await runWithErrorToast(notify, () =>
      window.myvibe.chatWithGateway({
        model: selectedModel.value!.id,
        messages: [{ role: "user", content }],
        temperature: 0.3
      })
    );
    if (res) {
      testReply.value = res;
    }
  } finally {
    sendingTest.value = false;
  }
}

onMounted(() => {
  void loadCatalog(false);
});

onBeforeUnmount(() => {
  if (copyTimer) window.clearTimeout(copyTimer);
});
</script>
