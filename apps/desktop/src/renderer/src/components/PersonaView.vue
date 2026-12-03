<template>
  <div class="persona-page">
    <!-- 顶部双核开关、反刍模型与动作控制条 -->
    <header class="persona-toolbar">
      <div class="persona-toolbar-left">
        <button
          type="button"
          class="btn btn-sm"
          :class="overview?.config.enabled ? 'btn-primary' : ''"
          @click="toggleCaptureEnabled"
        >
          <LineIcon :name="overview?.config.enabled ? 'check' : 'x'" :size="13" />
          <span>{{ overview?.config.enabled ? '自动学习：开启' : '自动学习：关闭' }}</span>
        </button>

        <select
          v-if="overview?.config.enabled"
          :value="overview.config.mode"
          class="toolbar-select"
          title="画像晋升策略"
          @change="changeCaptureMode(($event.target as HTMLSelectElement).value as 'auto' | 'review')"
        >
          <option value="auto">自动晋升</option>
          <option value="review">仅入候选</option>
        </select>

        <select
          v-model="localReflectionModel"
          class="toolbar-select"
          title="选择用于分析用户画像的模型"
          @change="changeReflectionModel(localReflectionModel)"
        >
          <option value="">
            跟随默认 ({{ findModelShortName(aiConfig?.defaultTextModel, textModels) }})
          </option>
          <option v-for="m in textModels" :key="m.id" :value="m.id">
            {{ formatModelShortLabel(m, textModels) }}
          </option>
        </select>

        <select
          v-if="activePersonaModelObj && activePersonaModelObj.reasoningLevels.length > 0"
          v-model="localPersonaEffort"
          class="toolbar-select toolbar-select-compact"
          title="保留当前画像分析模型的思考强度"
          @change="changePersonaEffort(localPersonaEffort)"
        >
          <option v-for="lv in activePersonaModelObj.reasoningLevels" :key="lv" :value="lv">
            {{ formatReasoningLevel(lv) }}
          </option>
        </select>
      </div>

      <div class="persona-toolbar-right">
        <button type="button" class="btn btn-sm" :disabled="scanningGit" @click="importFromGitRepo">
          <LineIcon name="folder-open" :size="13" />
          <span>{{ scanningGit ? '扫描中…' : '导入 Git 习惯' }}</span>
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="reflecting || (overview?.totalPendingCount || 0) === 0"
          @click="triggerReflectNow"
        >
          <LineIcon name="sparkles" :size="13" />
          <span>
            {{
              reflecting
                ? '反刍中…'
                : `立即反刍${overview?.totalPendingCount ? ` (${overview.totalPendingCount})` : ''}`
            }}
          </span>
        </button>
      </div>
    </header>

    <!-- 浏览器模式辅助路径输入框（Electron 使用系统原生态目录选择对话框） -->
    <div v-if="webGitInputOpen" class="persona-inline-bar">
      <input
        v-model="webGitPathDraft"
        class="input"
        placeholder="输入本地 Git 项目绝对路径（如 D:\my-project）..."
        @keydown.enter="submitWebGitScan"
      />
      <button type="button" class="btn btn-primary btn-sm" @click="submitWebGitScan">开始扫描</button>
      <button type="button" class="btn btn-sm" @click="webGitInputOpen = false">取消</button>
    </div>

    <!-- 本地网关报错 / 额度告警横幅（保留队列零丢失并引导快速恢复） -->
    <div
      v-if="overview?.runtime.lastErrorCode && overview.runtime.lastErrorCode !== 'NONE'"
      class="alert-box danger persona-error-banner"
    >
      <div class="persona-error-main">
        <LineIcon name="alert" :size="16" />
        <div>
          <div class="persona-error-title">
            画像后台反刍异常 [{{ formatGatewayErrorCode(overview.runtime.lastErrorCode) }}]
            <span v-if="overview.runtime.circuitOpen" class="tag-pill">已自动熔断保护</span>
          </div>
          <div class="meta-line" style="margin-top: 2px; color: inherit">
            {{ overview.runtime.lastErrorMessage }}（待反刍队列已安全保留 {{ overview.totalPendingCount }} 条记录）
          </div>
        </div>
      </div>
      <div class="persona-error-actions">
        <button type="button" class="btn btn-sm" @click="emit('jump-ai')">前往模型网关检查</button>
        <button type="button" class="btn btn-primary btn-sm" :disabled="reflecting" @click="triggerReflectNow">
          立即重试反刍
        </button>
      </div>
    </div>

    <!-- 双栏白盒画像主工作区 -->
    <div class="persona-split">
      <!-- 左栏：观察候选池 / 待反刍队列 / 忽略项目 -->
      <section class="persona-pane">
        <div class="persona-pane-head">
          <div class="chips" style="margin-top: 0">
            <button
              type="button"
              class="chip"
              :class="{ active: leftTab === 'candidates' }"
              @click="leftTab = 'candidates'"
            >
              观察候选 ({{ overview?.candidates.length || 0 }})
            </button>
            <button
              type="button"
              class="chip"
              :class="{ active: leftTab === 'inbox' }"
              @click="leftTab = 'inbox'"
            >
              待反刍队列 ({{ overview?.totalPendingCount || 0 }})
            </button>
            <button
              type="button"
              class="chip"
              :class="{ active: leftTab === 'excluded' }"
              @click="leftTab = 'excluded'"
            >
              忽略目录 ({{ overview?.config.excludedWorkspaces.length || 0 }})
            </button>
          </div>
          <div v-if="leftTab === 'candidates'" class="persona-head-actions">
            <button type="button" class="btn btn-sm" @click="obsRawEdit = !obsRawEdit">
              <LineIcon name="edit" :size="12" />
              <span>{{ obsRawEdit ? '卡片视图' : '编辑 OBSERVATIONS.md' }}</span>
            </button>
          </div>
          <div v-else-if="leftTab === 'inbox' && (overview?.totalPendingCount || 0) > 0" class="persona-head-actions">
            <button type="button" class="btn btn-sm" @click="clearInboxAll">清空队列</button>
          </div>
        </div>

        <div class="persona-pane-body">
          <!-- Tab 1: 观察候选池 -->
          <template v-if="leftTab === 'candidates'">
            <div v-if="obsRawEdit" class="persona-raw-wrap">
              <textarea v-model="obsMarkdownDraft" class="textarea persona-raw-textarea" />
              <div class="persona-raw-footer">
                <span class="meta-line" style="margin-top: 0">直接修改 OBSERVATIONS.md 并保存</span>
                <button type="button" class="btn btn-primary btn-sm" :disabled="savingMd" @click="saveObsMd">
                  保存 OBSERVATIONS.md
                </button>
              </div>
            </div>
            <div v-else-if="overview?.candidates.length" class="persona-card-list">
              <div v-for="c in overview.candidates" :key="c.id" class="persona-item-card">
                <div class="persona-item-top">
                  <span class="tag-pill">{{ formatDimension(c.dimension) }}</span>
                  <span class="badge">{{ c.scope || 'global' }}</span>
                  <span class="meta-line" style="margin-top: 0; margin-left: auto">命中 {{ c.hits }} 次</span>
                </div>
                <div class="persona-item-rule">{{ c.rule }}</div>
                <div v-if="c.evidence" class="meta-line" style="margin-top: 4px">依据：{{ c.evidence }}</div>
                <div class="persona-item-actions">
                  <button type="button" class="btn btn-primary btn-sm" @click="promoteCandidate(c.id)">
                    固化到核心画像
                  </button>
                  <button type="button" class="btn btn-sm" @click="removeCandidate(c.id)">移除</button>
                </div>
              </div>
            </div>
            <div v-else class="empty-state" style="min-height: 240px">
              <div class="meta-line">暂无待验证习惯候选。</div>
            </div>
          </template>

          <!-- Tab 2: 待反刍队列（持续对话问答流 + 独立行为切片） -->
          <template v-else-if="leftTab === 'inbox'">
            <div v-if="(overview?.totalPendingCount || 0) > 0" class="persona-card-list">
              <div v-for="turn in overview?.dialogueTurns || []" :key="turn.turnId" class="persona-item-card">
                <div class="persona-item-top">
                  <span class="tag-pill">对话问答流</span>
                  <span v-if="turn.workspaceLabel" class="badge">{{ turn.workspaceLabel }}</span>
                  <button
                    v-if="turn.attachments && turn.attachments.length > 0"
                    type="button"
                    class="badge badge-clickable"
                    title="点击查看截图附件"
                    @click="openAttachmentPreview(turn.attachments, 0)"
                  >
                    <LineIcon name="file-image" :size="11" />
                    <span>查看截图 ({{ turn.attachments.length }})</span>
                  </button>
                  <span v-else-if="turn.hasAttachment" class="badge" title="旧记录未保存原图副本">含截图/附件</span>
                  <button
                    type="button"
                    class="btn btn-sm btn-icon-only"
                    style="margin-left: auto"
                    title="移除该轮对话"
                    @click="removeDialogueTurn(turn.turnId)"
                  >
                    <LineIcon name="trash" :size="12" />
                  </button>
                </div>
                <div class="persona-item-rule">{{ turn.userQuery }}</div>
                <div v-if="turn.attachments && turn.attachments.length > 0" class="persona-turn-thumbs">
                  <button
                    v-for="(att, idx) in turn.attachments.slice(0, 4)"
                    :key="att"
                    type="button"
                    class="persona-thumb-btn"
                    title="点击放大查看截图"
                    @click="openAttachmentPreview(turn.attachments, idx)"
                  >
                    <img :src="getAttachmentUrl(att)" alt="对话截图附件" loading="lazy" />
                  </button>
                  <button
                    v-if="turn.attachments.length > 4"
                    type="button"
                    class="persona-thumb-more"
                    title="查看其余截图"
                    @click="openAttachmentPreview(turn.attachments, 4)"
                  >
                    +{{ turn.attachments.length - 4 }}
                  </button>
                </div>
                <div v-if="turn.assistantSummary" class="meta-line" style="margin-top: 4px">
                  AI 背景：{{ turn.assistantSummary }}
                </div>
              </div>

              <div v-for="item in overview?.inboxItems || []" :key="item.id" class="persona-item-card">
                <div class="persona-item-top">
                  <span class="tag-pill">{{ formatSignalType(item.signalType) }}</span>
                  <span class="badge">{{ formatDimension(item.dimension) }}</span>
                  <span v-if="item.workspaceLabel" class="meta-line" style="margin-top: 0">{{ item.workspaceLabel }}</span>
                  <button
                    type="button"
                    class="btn btn-sm btn-icon-only"
                    style="margin-left: auto"
                    title="移除该切片"
                    @click="removeInboxItem(item.id)"
                  >
                    <LineIcon name="trash" :size="12" />
                  </button>
                </div>
                <div class="persona-item-rule">{{ item.scene }}</div>
                <div v-if="item.userQuote" class="meta-line" style="margin-top: 4px">摘录：{{ item.userQuote }}</div>
                <div v-if="item.contextSummary" class="meta-line" style="margin-top: 2px">
                  背景：{{ item.contextSummary }}
                </div>
              </div>
            </div>
            <div v-else class="empty-state" style="min-height: 240px">
              <div class="meta-line">待反刍队列为空（攒满 {{ overview?.config.autoReflectThreshold || 4 }} 条后自动提炼）。</div>
            </div>
          </template>

          <!-- Tab 3: 忽略项目列表 -->
          <template v-else>
            <div class="persona-exclude-add">
              <input
                v-model="excludePathDraft"
                class="input"
                placeholder="输入不参与画像学习的项目根目录..."
                @keydown.enter="addExcludedPath"
              />
              <button v-if="isElectron" type="button" class="btn btn-sm" @click="pickExcludedDir">选择目录</button>
              <button type="button" class="btn btn-primary btn-sm" @click="addExcludedPath">添加</button>
            </div>
            <div v-if="overview?.config.excludedWorkspaces.length" class="persona-card-list">
              <div v-for="dir in overview.config.excludedWorkspaces" :key="dir" class="persona-exclude-row">
                <span class="persona-exclude-path" :title="dir">{{ dir }}</span>
                <button type="button" class="btn btn-sm" @click="removeExcludedPath(dir)">取消忽略</button>
              </div>
            </div>
            <div v-else class="empty-state" style="min-height: 180px">
              <div class="meta-line">暂无忽略目录。</div>
            </div>
          </template>
        </div>
      </section>

      <!-- 右栏：核心开发者画像 (白盒 PROFILE.md) -->
      <section class="persona-pane">
        <div class="persona-pane-head">
          <div style="display: flex; align-items: center; gap: 8px; min-width: 0">
            <strong style="font-size: 13.5px">核心画像 (PROFILE.md)</strong>
            <span class="badge">
              {{ overview?.coreBulletCount || 0 }} / 15 条 · 约 {{ overview?.estimatedTokens || 0 }} / 350 tokens
            </span>
          </div>
          <div class="persona-head-actions">
            <button type="button" class="btn btn-sm" @click="openDataFolder">
              <LineIcon name="folder-open" :size="12" />
              <span>打开数据目录</span>
            </button>
            <button type="button" class="btn btn-sm" @click="profileRawEdit = !profileRawEdit">
              <LineIcon :name="profileRawEdit ? 'eye' : 'edit'" :size="12" />
              <span>{{ profileRawEdit ? '渲染预览' : '直接编辑 Markdown' }}</span>
            </button>
          </div>
        </div>

        <div class="persona-pane-body">
          <div v-if="profileRawEdit" class="persona-raw-wrap">
            <textarea v-model="profileMarkdownDraft" class="textarea persona-raw-textarea" />
            <div class="persona-raw-footer">
              <span class="meta-line" style="margin-top: 0">
                删改任意一行后保存即可立即更新 MCP 常驻上下文
              </span>
              <button type="button" class="btn btn-primary btn-sm" :disabled="savingMd" @click="saveProfileMd">
                保存 PROFILE.md
              </button>
            </div>
          </div>
          <div v-else class="persona-preview-wrap">
            <div
              v-if="(overview?.coreBulletCount || 0) === 0"
              class="meta-line"
              style="margin-bottom: 10px"
            >
              暂无核心画像条目，可从 Git 导入或直接编辑 Markdown。
            </div>
            <div class="md-body" v-html="renderMarkdown(overview?.profileMarkdown || '')" />
          </div>
        </div>
      </section>
    </div>

    <!-- 截图附件大图预览灯箱 -->
    <Teleport to="body">
      <div
        v-if="previewModal"
        class="persona-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        @click.self="closeAttachmentPreview"
      >
        <button
          type="button"
          class="persona-lightbox-close"
          title="关闭预览 (Esc)"
          @click="closeAttachmentPreview"
        >
          <LineIcon name="x" :size="17" />
        </button>

        <button
          type="button"
          class="persona-lightbox-nav is-prev"
          :disabled="previewModal.urls.length <= 1"
          :title="previewModal.urls.length > 1 ? '上一张 (←)' : '共 1 张截图'"
          @click.stop="stepPreview(-1)"
        >
          <LineIcon name="chevron-left" :size="22" />
        </button>

        <div class="persona-lightbox-stage" @click.self="closeAttachmentPreview">
          <img
            :src="previewModal.urls[previewModal.index]"
            alt="截图附件大图预览"
            class="persona-lightbox-img"
            @click.stop
          />
        </div>

        <button
          type="button"
          class="persona-lightbox-nav is-next"
          :disabled="previewModal.urls.length <= 1"
          :title="previewModal.urls.length > 1 ? '下一张 (→)' : '共 1 张截图'"
          @click.stop="stepPreview(1)"
        >
          <LineIcon name="chevron-right" :size="22" />
        </button>

        <div class="persona-lightbox-footer" @click.stop>
          <div class="persona-lightbox-counter">
            {{ previewModal.index + 1 }} / {{ previewModal.urls.length }}
          </div>
          <div v-if="previewModal.urls.length > 1" class="persona-lightbox-strip">
            <button
              v-for="(url, idx) in previewModal.urls"
              :key="url + idx"
              type="button"
              class="persona-lightbox-strip-item"
              :class="{ 'is-active': idx === previewModal.index }"
              :title="`切换到第 ${idx + 1} 张`"
              @click="selectPreviewIndex(idx)"
            >
              <img :src="url" :alt="`截图 ${idx + 1}`" />
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 双核白盒开发者画像控制中心：
 * - 管理学习总开关、自动/半自动模式、专属网关提炼模型与忽略项目名单
 * - 展示待反刍队列、网关报错排障告警与白盒 Markdown（PROFILE.md / OBSERVATIONS.md）直编
 */
import type {
  AiGatewayConfig,
  GatewayModelInfo,
  PersonaDimension,
  PersonaGatewayErrorCode,
  PersonaOverview,
  PersonaSignalKind
} from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { renderMarkdown } from "../utils/markdown.js";
import {
  findModelShortName,
  formatModelShortLabel,
  formatReasoningLevel,
  resolveEffectiveModelEffort
} from "../utils/modelFormat.js";
import LineIcon from "./icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "jump-ai"): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const overview = ref<PersonaOverview | null>(null);
const aiConfig = ref<AiGatewayConfig | null>(null);
const textModels = ref<GatewayModelInfo[]>([]);
const localReflectionModel = ref("");
const localPersonaEffort = ref("");

const effectivePersonaModelId = computed(
  () => localReflectionModel.value || aiConfig.value?.defaultTextModel || ""
);
const activePersonaModelObj = computed(
  () => textModels.value.find((m) => m.id === effectivePersonaModelId.value) || null
);

watch(
  [() => overview.value?.config.reflectionModel, activePersonaModelObj, aiConfig],
  ([cfgModel, modelObj, cfg]) => {
    if (cfgModel !== undefined) {
      localReflectionModel.value = cfgModel || "";
    }
    localPersonaEffort.value = resolveEffectiveModelEffort(modelObj, cfg);
  },
  { immediate: true, deep: true }
);
const leftTab = ref<"candidates" | "inbox" | "excluded">("candidates");
const profileRawEdit = ref(false);
const obsRawEdit = ref(false);
const profileMarkdownDraft = ref("");
const obsMarkdownDraft = ref("");
const savingMd = ref(false);
const reflecting = ref(false);
const scanningGit = ref(false);
const excludePathDraft = ref("");
const webGitInputOpen = ref(false);
const webGitPathDraft = ref("");
const previewModal = ref<{ urls: string[]; index: number } | null>(null);

function getAttachmentUrl(fileName: string): string {
  return window.myvibe.getPersonaAttachmentUrl(fileName);
}

function openAttachmentPreview(names: string[], startIndex = 0) {
  if (!names || names.length === 0) return;
  const urls = names.map((name) => getAttachmentUrl(name));
  const safeIdx = Math.max(0, Math.min(startIndex, urls.length - 1));
  previewModal.value = { urls, index: safeIdx };
}

function closeAttachmentPreview() {
  previewModal.value = null;
}

function stepPreview(delta: number) {
  const modal = previewModal.value;
  if (!modal || modal.urls.length <= 1) return;
  const nextIndex = (modal.index + delta + modal.urls.length) % modal.urls.length;
  previewModal.value = { ...modal, index: nextIndex };
}

function selectPreviewIndex(idx: number) {
  const modal = previewModal.value;
  if (!modal) return;
  const safeIdx = Math.max(0, Math.min(idx, modal.urls.length - 1));
  previewModal.value = { ...modal, index: safeIdx };
}

function handleLightboxKeydown(e: KeyboardEvent) {
  if (!previewModal.value) return;
  if (e.key === "Escape") {
    closeAttachmentPreview();
  } else if (e.key === "ArrowLeft") {
    stepPreview(-1);
  } else if (e.key === "ArrowRight") {
    stepPreview(1);
  }
}

function syncDrafts(ov: PersonaOverview) {
  overview.value = ov;
  profileMarkdownDraft.value = ov.profileMarkdown;
  obsMarkdownDraft.value = ov.observationsMarkdown;
}

function formatDimension(dim: PersonaDimension): string {
  const map: Record<PersonaDimension, string> = {
    communication: "沟通输出",
    stack: "技术工具栈",
    workflow: "工程工作流",
    anti_patterns: "避坑雷区"
  };
  return map[dim] || dim;
}

function formatSignalType(kind: PersonaSignalKind): string {
  const map: Record<PersonaSignalKind, string> = {
    correction: "显式纠偏",
    choice: "方案选型",
    workflow: "流程偏好",
    ui_taste: "审美偏好",
    edit_diff: "改稿差异",
    git_scan: "Git 导入",
    dialogue_turn: "对话流"
  };
  return map[kind] || kind;
}

function formatGatewayErrorCode(code: PersonaGatewayErrorCode): string {
  const map: Record<PersonaGatewayErrorCode, string> = {
    NONE: "正常",
    CONNECTION_FAILED: "网关未连接/超时",
    AUTH_INVALID: "API Key 鉴权失败",
    QUOTA_EXCEEDED: "模型额度不足/限流",
    MODEL_UNAVAILABLE: "模型离线/不可用",
    PARSE_ERROR: "反刍格式解析失败",
    UNKNOWN_ERROR: "未知错误"
  };
  return map[code] || code;
}

async function reload() {
  const [ov, cfg] = await Promise.all([
    runWithErrorToast(notify, () => window.myvibe.getPersonaOverview()),
    window.myvibe.getAiConfig().catch(() => null)
  ]);
  if (ov) syncDrafts(ov);
  if (cfg) aiConfig.value = cfg;
  void window.myvibe
    .listGatewayModels({ forceRefresh: false, timeoutMs: 8000 })
    .then((cat) => {
      if (cat?.ok) textModels.value = cat.models;
    })
    .catch(() => {});
}

async function patchConfig(patch: Record<string, unknown>, okMsg?: string) {
  const ov = await runWithErrorToast(notify, () =>
    window.myvibe.savePersonaConfig(toIpcPlain(patch))
  );
  if (!ov) return;
  syncDrafts(ov);
  emit("refresh-status");
  if (okMsg) notify(okMsg);
}

async function toggleCaptureEnabled() {
  const current = overview.value?.config.enabled ?? true;
  await patchConfig(
    { enabled: !current },
    !current ? "已开启潜移默化开发画像记录" : "已关闭开发画像记录与注入"
  );
}

async function changeCaptureMode(mode: "auto" | "review") {
  await patchConfig({ enabled: true, mode }, mode === "auto" ? "已切换为自动跨会话晋升" : "已切换为半自动待确认模式");
}

async function changeReflectionModel(modelId: string) {
  localReflectionModel.value = modelId;
  await patchConfig(
    { reflectionModel: modelId },
    modelId ? `已切换画像分析模型：${findModelShortName(modelId, textModels.value)}` : "画像分析已设为跟随默认文本"
  );
}

async function changePersonaEffort(level: string) {
  const modelId = activePersonaModelObj.value?.id;
  if (!modelId) return;
  localPersonaEffort.value = level;
  if (aiConfig.value) {
    aiConfig.value = {
      ...aiConfig.value,
      modelReasoningEfforts: { ...(aiConfig.value.modelReasoningEfforts || {}), [modelId]: level }
    };
  }
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ modelReasoningEfforts: { [modelId]: level } }))
  );
  if (saved) {
    aiConfig.value = saved;
    localPersonaEffort.value = resolveEffectiveModelEffort(activePersonaModelObj.value, saved);
    notify(`已保留画像模型思考强度：${formatReasoningLevel(localPersonaEffort.value)}`);
  }
}

async function triggerReflectNow() {
  if (reflecting.value) return;
  reflecting.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.reflectPersonaNow(toIpcPlain({ force: true }))
    );
    await reload();
    emit("refresh-status");
    if (!res) return;
    if (!res.ok) {
      notify(res.errorMessage || "画像反刍失败", true);
      return;
    }
    if (res.reflectedCount === 0) {
      notify("待反刍队列为空，暂无需要提炼的切片");
    } else {
      notify(
        `反刍完成（${res.model} · ${(res.latencyMs / 1000).toFixed(1)}s）：固化 ${res.promotedCount} 条 · 观察 ${res.observedCount} 条 · 滤噪 ${res.ignoredCount} 条`
      );
    }
  } finally {
    reflecting.value = false;
  }
}

async function runGitScan(dirPath: string) {
  scanningGit.value = true;
  try {
    const res = await runWithErrorToast(notify, () => window.myvibe.scanGitRepoHabits(dirPath));
    await reload();
    emit("refresh-status");
    if (res) {
      notify(
        `已扫描 ${res.scannedCommits} 条提交并写入 ${res.queuedSignals} 条习惯切片，可点击「立即反刍提炼」`
      );
      if (res.queuedSignals > 0) leftTab.value = "inbox";
    }
  } finally {
    scanningGit.value = false;
  }
}

async function importFromGitRepo() {
  if (!isElectron) {
    webGitInputOpen.value = !webGitInputOpen.value;
    return;
  }
  const dir = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择本地 Git 项目提取开发习惯")
  );
  if (dir) await runGitScan(dir);
}

async function submitWebGitScan() {
  const dir = webGitPathDraft.value.trim();
  if (!dir) return;
  webGitInputOpen.value = false;
  await runGitScan(dir);
}

async function saveProfileMd() {
  savingMd.value = true;
  try {
    const ov = await runWithErrorToast(notify, () =>
      window.myvibe.savePersonaMarkdown("profile", profileMarkdownDraft.value)
    );
    if (ov) {
      syncDrafts(ov);
      profileRawEdit.value = false;
      emit("refresh-status");
      notify("核心画像 PROFILE.md 已保存并生效");
    }
  } finally {
    savingMd.value = false;
  }
}

async function saveObsMd() {
  savingMd.value = true;
  try {
    const ov = await runWithErrorToast(notify, () =>
      window.myvibe.savePersonaMarkdown("observations", obsMarkdownDraft.value)
    );
    if (ov) {
      syncDrafts(ov);
      obsRawEdit.value = false;
      notify("观察候选池 OBSERVATIONS.md 已保存");
    }
  } finally {
    savingMd.value = false;
  }
}

async function promoteCandidate(id: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.promotePersonaCandidate(id));
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
    notify("已固化为核心开发者画像并同步常驻注入");
  }
}

async function removeCandidate(id: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.deletePersonaCandidate(id));
  if (ov) {
    syncDrafts(ov);
    notify("已移除该观察候选");
  }
}

async function removeInboxItem(id: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.deletePersonaInboxItem(id));
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
  }
}

async function removeDialogueTurn(turnId: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.deletePersonaTurn(turnId));
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
  }
}

async function clearInboxAll() {
  const ov = await runWithErrorToast(notify, () => window.myvibe.clearPersonaInbox());
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
    notify("已清空待反刍队列");
  }
}

async function pickExcludedDir() {
  const dir = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择要排除画像学习的目录")
  );
  if (dir) {
    excludePathDraft.value = dir;
    await addExcludedPath();
  }
}

async function addExcludedPath() {
  const p = excludePathDraft.value.trim();
  if (!p || !overview.value) return;
  const next = [...new Set([...overview.value.config.excludedWorkspaces, p])];
  excludePathDraft.value = "";
  await patchConfig({ excludedWorkspaces: next }, "已添加忽略目录");
}

async function removeExcludedPath(dir: string) {
  if (!overview.value) return;
  const next = overview.value.config.excludedWorkspaces.filter((d) => d !== dir);
  await patchConfig({ excludedWorkspaces: next }, "已取消忽略目录");
}

async function openDataFolder() {
  await runWithErrorToast(notify, () => window.myvibe.openDataDir());
}

let stopPersonaWatch: (() => void) | undefined;

onMounted(() => {
  window.addEventListener("keydown", handleLightboxKeydown);
  stopPersonaWatch = window.myvibe.onPersonaUpdated(() => {
    if (!profileRawEdit.value && !obsRawEdit.value) {
      void reload();
    }
  });
  void reload();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleLightboxKeydown);
  stopPersonaWatch?.();
});
</script>
