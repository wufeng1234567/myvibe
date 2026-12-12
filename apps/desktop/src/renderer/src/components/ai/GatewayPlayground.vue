<template>
  <div class="gateway-playground">
    <div class="section-bar" style="margin-bottom: 4px">
      <div style="display: flex; align-items: center; gap: 8px">
        <span style="font-size: 13.5px; font-weight: 600">多轮实测台</span>
        <span class="meta-line" style="margin-top: 0">
          {{ model.isMultimodal ? "支持 Ctrl+V 贴图与 PDF" : "多轮对话" }}
        </span>
      </div>
      <div style="display: flex; align-items: center; gap: 6px">
        <select
          v-if="model.reasoningLevels.length > 0"
          v-model="reasoningEffort"
          class="toolbar-select toolbar-select-compact"
          title="设置并保留当前模型的思考强度"
          @change="emit('reasoning-effort-change', model.id, reasoningEffort)"
        >
          <option v-for="lv in model.reasoningLevels" :key="lv" :value="lv">
            {{ formatReasoningLevel(lv) }}
          </option>
        </select>
        <button v-if="chatHistory.length > 0" type="button" class="btn btn-sm" @click="clearChatHistory">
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
          <span class="gateway-turn-role">{{ turn.role === "user" ? "测试输入" : turn.model || model.displayName }}</span>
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
              <span>{{ copiedTurnIdx === idx ? "已复制" : "复制回复" }}</span>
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
    <div v-if="model.isMultimodal && (model.supportsImage || model.supportsPdf)" class="gateway-image-attach">
      <input
        ref="imageInputRef"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        style="display: none"
        @change="onImagePicked"
      />
      <input ref="pdfInputRef" type="file" accept="application/pdf" style="display: none" @change="onPdfPicked" />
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
        <button v-if="model.supportsImage" type="button" class="btn btn-sm" @click="imageInputRef?.click()">
          <LineIcon name="file-image" :size="13" />
          <span>附带测试图片 (支持 Ctrl+V 贴图)</span>
        </button>
        <button v-if="model.supportsPdf" type="button" class="btn btn-sm" @click="pdfInputRef?.click()">
          <LineIcon name="file-pdf" :size="13" />
          <span>附带 PDF 文档</span>
        </button>
      </template>
    </div>

    <textarea
      v-model="testPrompt"
      class="textarea"
      rows="3"
      :placeholder="model.isMultimodal ? '输入问题（支持 Ctrl+V 贴图，Ctrl+Enter 发送）' : '输入问题（Ctrl+Enter 发送）'"
      @paste="onPlaygroundPaste"
      @keydown.ctrl.enter.prevent="runChatTest"
      @keydown.meta.enter.prevent="runChatTest"
    />

    <div style="display: flex; justify-content: flex-end; gap: 8px">
      <button type="button" class="btn btn-primary btn-sm" :disabled="sendingTest" @click="runChatTest">
        <LineIcon name="sparkles" :size="13" />
        <span>{{ sendingTest ? "正在请求网关…" : "发送测试请求" }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 多轮实测台：对当前选中的网关模型发起多轮对话，支持图片 / 原生 PDF 附件与 Ctrl+V 贴图。
 * - 对话历史、附件、思考强度草稿均为本组件私有状态；切换模型（model.id 变化）时自动作废进行中的请求并清空。
 * - 思考强度的持久化（saveAiConfig）由壳组件完成，本组件仅通过 `reasoning-effort-change` 上抛。
 * - 请求失败时回滚孤立提问并恢复用户输入，避免数据丢失。
 */
import type {
  AiGatewayConfig,
  GatewayChatMessage,
  GatewayContentPart,
  GatewayModelInfo
} from "@myvibe/core";
import { nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { renderMarkdown } from "../../utils/markdown.js";
import { formatReasoningLevel, resolveEffectiveModelEffort } from "../../utils/modelFormat.js";
import LineIcon from "../icons/LineIcon.vue";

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
  model: GatewayModelInfo;
  config: AiGatewayConfig;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "reasoning-effort-change", modelId: string, level: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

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
const copiedTurnIdx = ref<number | null>(null);
let replyCopyTimer: number | undefined;
let activeChatSeq = 0;

function syncReasoningEffort() {
  reasoningEffort.value = resolveEffectiveModelEffort(props.model, props.config);
}

// 配置变化（全局强度 / 单模型强度保存）后重新解析当前模型的生效强度
watch(() => props.config, syncReasoningEffort, { immediate: true });

// 切换模型：作废进行中的请求，清空对话与附件，并重算思考强度
watch(
  () => props.model.id,
  () => {
    activeChatSeq += 1;
    sendingTest.value = false;
    chatHistory.value = [];
    clearAttachments();
    syncReasoningEffort();
  }
);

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
  if (!props.model.isMultimodal || !props.model.supportsImage) return;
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

/** 将历史轮次还原为网关消息内容；当前模型不支持历史附件模态时降级为文字标注。 */
function serializeHistoryContent(
  turn: ChatTurnItem,
  targetModel: GatewayModelInfo
): string | GatewayContentPart[] {
  const parts = turn.contentParts ? toRaw(turn.contentParts) : undefined;
  if (!parts || parts.length === 0) {
    return String(turn.text);
  }

  const allModalitiesSupported = parts.every((part) => {
    const rawPart = toRaw(part);
    if (rawPart.type === "image_url") return targetModel.isMultimodal && targetModel.supportsImage;
    if (rawPart.type === "pdf_data") return targetModel.isMultimodal && targetModel.supportsPdf;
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
  if (sendingTest.value) return;
  const targetModel = props.model;
  const text = testPrompt.value.trim();
  const hasImage = Boolean(testImageDataUrl.value) && targetModel.isMultimodal && targetModel.supportsImage;
  const hasPdf = Boolean(testPdfDataUrl.value) && targetModel.isMultimodal && targetModel.supportsPdf;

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
    const res = await runWithErrorToast(notify, () => window.myvibe.chatWithGateway(requestPayload));
    // 请求期间已切换模型 / 清空对话：丢弃过期响应
    if (seq !== activeChatSeq || props.model.id !== targetModelId) {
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

onBeforeUnmount(() => {
  if (replyCopyTimer) window.clearTimeout(replyCopyTimer);
});
</script>
