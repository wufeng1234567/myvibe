<template>
  <div class="agent-stage">
    <div v-if="diffOverlay" class="detail-scroll agent-diff-stage">
      <InlineDiffViewer
        :title="diffOverlay.title"
        :subtitle="diffOverlay.subtitle"
        :before-text="diffOverlay.beforeText"
        :after-text="diffOverlay.afterText"
        before-label="当前磁盘内容"
        :after-label="diffAfterLabel"
        :removed-label="diffRemovedLabel"
        :added-label="diffAddedLabel"
        :full-view-label="diffFullViewLabel"
        max-height="calc(100vh - 340px)"
      >
        <template #actions>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="diffApplying"
            @click="emit('close-diff')"
          >
            取消
          </button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            :disabled="diffApplying"
            @click="emit('confirm-diff')"
          >
            {{ diffApplying ? '处理中…' : diffConfirmLabel }}
          </button>
        </template>
      </InlineDiffViewer>
    </div>

    <div v-else-if="editing" class="agent-editor-wrap">
      <textarea
        ref="editorRef"
        :value="editBuffer"
        class="textarea agent-editor-textarea"
        spellcheck="false"
        :placeholder="
          scopeMode === 'global'
            ? '在此编写全局规则（支持 Markdown，按 Ctrl+S 保存）…'
            : '在此编写项目规则（支持 Markdown，按 Ctrl+S 保存）…'
        "
        @input="emit('update:editBuffer', ($event.target as HTMLTextAreaElement).value)"
      />
    </div>

    <div v-else-if="detailLoading" class="detail-scroll" aria-hidden="true">
      <div class="agent-prose-wrap agent-doc-skeleton" :class="{ 'is-wide': immersive }">
        <div class="mv-sk mv-sk-line" style="width: 36%; height: 22px; margin-bottom: 18px" />
        <div class="mv-sk mv-sk-line" style="width: 92%" />
        <div class="mv-sk mv-sk-line" style="width: 86%" />
        <div class="mv-sk mv-sk-line" style="width: 74%" />
        <div class="mv-sk mv-sk-line" style="width: 88%; margin-top: 16px" />
        <div class="mv-sk mv-sk-line" style="width: 54%" />
      </div>
    </div>

    <div v-else-if="!activeMeta.editable" class="detail-scroll">
      <div class="agent-prose-wrap" :class="{ 'is-wide': immersive }">
        <div class="persona-agent-readonly">
          <div class="meta-line" style="margin-top: 0">
            Cursor 全局规则保存在客户端内部 SQLite（<code class="persona-inline-code">state.vscdb</code>），可在 Cursor Settings → Rules 查看与修改；项目级规则位于仓库目录 <code class="persona-inline-code">.cursor/rules/*.mdc</code>。
          </div>
          <div style="margin-top: 14px">
            <button type="button" class="btn btn-primary btn-sm" @click="emit('copy-l0-cursor')">
              <LineIcon name="clipboard" :size="13" />
              <span>复制常驻画像规则</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="!activeMeta.fileExists" class="empty-state">
      <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
      <div>尚未创建 {{ activeMeta.fileName }}</div>
      <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px">
        <button type="button" class="btn btn-primary btn-sm" @click="emit('start-edit')">
          <LineIcon name="edit" :size="13" />
          <span>创建并编辑</span>
        </button>
        <button
          v-if="activeMeta.syncSupported"
          type="button"
          class="btn btn-sm"
          :disabled="togglingSync"
          @click="emit('toggle-sync')"
        >
          <span>同步画像自动生成</span>
        </button>
      </div>
    </div>

    <div v-else-if="!content.trim()" class="empty-state">
      <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
      <div>{{ activeMeta.fileName }} 内容为空</div>
      <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px">
        <button type="button" class="btn btn-primary btn-sm" @click="emit('start-edit')">
          <LineIcon name="edit" :size="13" />
          <span>直接编辑</span>
        </button>
        <button
          v-if="activeMeta.syncSupported"
          type="button"
          class="btn btn-sm"
          :disabled="togglingSync"
          @click="emit('toggle-sync')"
        >
          <span>{{ activeMeta.syncEnabled ? '刷新画像同步' : '同步画像' }}</span>
        </button>
      </div>
    </div>

    <div v-else-if="viewMode === 'rendered' && renderedHtml" class="detail-scroll">
      <div class="agent-prose-wrap" :class="{ 'is-wide': immersive }">
        <div class="md-body" v-html="renderedHtml" />
      </div>
    </div>

    <div v-else class="detail-scroll">
      <pre class="agent-raw-viewer">{{ content }}</pre>
    </div>
  </div>
</template>

<script setup lang="ts">
/** Agent 规则正文与编辑器舞台：承载 Diff 对比、直编文本框、Markdown 富预览与原文视图 */
import { computed, ref } from "vue";
import InlineDiffViewer from "../common/InlineDiffViewer.vue";
import LineIcon from "../icons/LineIcon.vue";
import type { ActiveRuleMeta, RuleDiffOverlay, ScopeMode } from "./agentRuleHelpers.js";

const props = defineProps<{
  scopeMode: ScopeMode;
  activeMeta: ActiveRuleMeta;
  diffOverlay: RuleDiffOverlay | null;
  diffApplying: boolean;
  editing: boolean;
  editBuffer: string;
  detailLoading: boolean;
  immersive: boolean;
  togglingSync: boolean;
  content: string;
  viewMode: "rendered" | "raw";
  renderedHtml: string;
}>();

const emit = defineEmits<{
  (e: "close-diff"): void;
  (e: "confirm-diff"): void;
  (e: "update:editBuffer", val: string): void;
  (e: "copy-l0-cursor"): void;
  (e: "start-edit"): void;
  (e: "toggle-sync"): void;
}>();

const editorRef = ref<HTMLTextAreaElement | null>(null);

const diffAfterLabel = computed(() => {
  const o = props.diffOverlay;
  if (!o) return "";
  if (o.mode === "backup") return "历史快照";
  return o.syncEnabledNext === false ? "移除后内容" : "同步后内容";
});

const diffRemovedLabel = computed(() => {
  const o = props.diffOverlay;
  if (!o) return "将被移除";
  if (o.mode === "backup") return "恢复后移除";
  return o.syncEnabledNext === false ? "将被移除" : "将被替换";
});

const diffAddedLabel = computed(() => {
  const o = props.diffOverlay;
  if (!o) return "将被新增";
  if (o.mode === "backup") return "恢复后补回";
  return o.syncEnabledNext === false ? "保留内容" : "将写入新内容";
});

const diffFullViewLabel = computed(() => {
  const o = props.diffOverlay;
  if (!o) return "目标全文";
  if (o.mode === "backup") return "快照全文";
  return o.syncEnabledNext === false ? "移除后全文" : "同步后全文";
});

const diffConfirmLabel = computed(() => {
  const o = props.diffOverlay;
  if (!o) return "";
  if (o.mode === "backup") return "确认恢复此版本";
  return o.syncEnabledNext === false ? "确认移除同步块" : "确认应用同步";
});

defineExpose({
  focusEditor: () => editorRef.value?.focus()
});
</script>

<style scoped>
.agent-diff-stage {
  display: flex;
  flex-direction: column;
}
</style>
