<template>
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
            @click="emit('refresh')"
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
            @keydown.enter="submitConfig"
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
              @keydown.enter="submitConfig"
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
          <button type="button" class="btn btn-sm btn-primary" :disabled="savingConfig" @click="submitConfig">
            {{ savingConfig ? "连接中…" : "保存并同步" }}
          </button>
        </div>
      </div>

      <!-- 模型检索框（带中文输入法保护） -->
      <div class="search-row">
        <div class="search-box">
          <span class="search-icon"><LineIcon name="search" :size="14" /></span>
          <input
            :value="localQuery"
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
        @click="emit('select', m.id)"
      >
        <div class="card-top">
          <div class="card-title">{{ m.displayName }}</div>
          <span class="badge" :class="m.isMultimodal ? 'is-multimodal-badge' : ''">
            {{ m.isMultimodal ? "多模态" : "纯文本" }}
          </span>
        </div>
        <div class="meta-line" style="font-family: Consolas, monospace">{{ m.id }}</div>
        <div class="gateway-model-tags">
          <span v-if="m.supportsImage" class="capability-tag is-vision">图</span>
          <span v-if="m.supportsVideo" class="capability-tag is-video">视频</span>
          <span v-if="m.supportsPdf" class="capability-tag is-pdf">PDF</span>
          <span v-if="m.supportsReasoning" class="capability-tag">
            {{ config.modelReasoningEfforts?.[m.id] ? `推理:${config.modelReasoningEfforts[m.id]}` : "推理" }}
          </span>
          <span v-if="m.contextWindow" class="capability-tag">{{ formatCtx(m.contextWindow) }}</span>
          <span v-if="config.defaultVisionModel === m.id" class="capability-tag is-default">默认多模态</span>
          <span v-if="config.defaultTextModel === m.id" class="capability-tag is-default">默认文本</span>
          <span v-if="effectivePersonaModelId === m.id" class="capability-tag is-default">画像分析</span>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 模型网关左侧列表面板：连接状态条、折叠式接入配置、检索与多模态/渠道筛选、模型卡片列表。
 * - 筛选条件通过 defineModel 与壳组件双向同步（壳负责 uiSessionState 持久化与跳转聚焦重置）。
 * - 检索框保留中文输入法保护：composition 期间不更新 activeQuery。
 * - 接入配置草稿（Base URL / 密钥）仅在抽屉收起时跟随已保存配置，避免覆盖用户正在编辑的内容。
 */
import type { AiGatewayConfig, GatewayCatalogResult, GatewayModelInfo } from "@myvibe/core";
import { computed, reactive, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";

const props = defineProps<{
  catalog: GatewayCatalogResult | null;
  config: AiGatewayConfig;
  models: GatewayModelInfo[];
  filteredModels: GatewayModelInfo[];
  providerGroups: string[];
  loading: boolean;
  savingConfig: boolean;
  selectedModelId: string | null;
  effectivePersonaModelId: string;
}>();

const emit = defineEmits<{
  (e: "select", modelId: string): void;
  (e: "refresh"): void;
  (e: "save-config", draft: { baseUrl: string; apiKey: string }): void;
}>();

const modalityFilter = defineModel<"all" | "multimodal" | "text_only">("modalityFilter", { required: true });
const providerFilter = defineModel<string>("providerFilter", { required: true });
/** 已生效（非输入法组合中）的检索词，壳组件据此过滤列表。 */
const activeQuery = defineModel<string>("activeQuery", { required: true });
const configExpanded = defineModel<boolean>("configExpanded", { required: true });

const localQuery = ref(activeQuery.value);
const isComposing = ref(false);
const showApiKey = ref(false);
const configDraft = reactive({ baseUrl: props.config.baseUrl, apiKey: props.config.apiKey });

const multimodalCount = computed(() => props.models.filter((m) => m.isMultimodal).length);
const textOnlyCount = computed(() => props.models.filter((m) => !m.isMultimodal).length);
const displayGatewayHost = computed(() => {
  const url = props.catalog?.baseUrl || props.config.baseUrl;
  return url.replace(/^https?:\/\//, "");
});

// 外部（如跳转聚焦）重置检索词时，同步输入框显示
watch(activeQuery, (value) => {
  if (!isComposing.value) localQuery.value = value;
});

// 抽屉收起时，草稿跟随已保存配置
watch(
  () => props.config,
  (cfg) => {
    if (configExpanded.value) return;
    configDraft.baseUrl = cfg.baseUrl;
    configDraft.apiKey = cfg.apiKey;
  }
);

function formatCtx(tokens?: number): string {
  if (!tokens) return "";
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

function onQueryInput(val: string) {
  localQuery.value = val;
  if (!isComposing.value) activeQuery.value = val;
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  localQuery.value = val;
  activeQuery.value = val;
}

function resetToMagpiePreset() {
  configDraft.baseUrl = "http://127.0.0.1:3425/v1";
  configDraft.apiKey = "magpie";
}

function submitConfig() {
  emit("save-config", { baseUrl: configDraft.baseUrl, apiKey: configDraft.apiKey });
}
</script>
