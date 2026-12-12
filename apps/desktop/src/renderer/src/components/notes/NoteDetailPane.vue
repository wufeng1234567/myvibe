<template>
  <div class="detail-header">
    <div class="detail-header-left">
      <button type="button" class="btn btn-sm mobile-back-btn" @click="emit('back')">
        <LineIcon name="arrow-left" :size="14" />
        <span>返回</span>
      </button>
      <div class="detail-header-main">
        <div class="detail-title">{{ detail.meta.title }}</div>
        <div class="detail-sub">
          {{ detail.meta.id }} · {{ detail.meta.topicLabel }} · {{ formatNoteDomain(detail.meta.domain) }} ·
          {{
            detail.meta.projects && detail.meta.projects.length > 0
              ? detail.meta.projects.join(' / ')
              : '跨项目通用'
          }}
        </div>
      </div>
    </div>
    <div class="detail-header-actions">
      <button type="button" class="btn btn-sm" @click="copyNoteMarkdown">
        <LineIcon :name="copiedMarkdown ? 'check' : 'clipboard'" :size="14" />
        <span>{{ copiedMarkdown ? '已复制' : '复制全文' }}</span>
      </button>
      <button type="button" class="btn btn-sm" @click="emit('edit')">
        <LineIcon name="edit" :size="14" />
        <span>编辑</span>
      </button>
      <button type="button" class="btn btn-sm btn-danger" @click="emit('remove')">
        <LineIcon name="trash" :size="14" />
        <span>删除</span>
      </button>
    </div>
  </div>

  <div class="detail-scroll">
    <div class="prose-wrap">
      <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
        该笔记包含疑似敏感信息软警告（本地可正常阅读使用，对外分享或推外部 Git 时会触发红灯提醒）。
      </div>
      <div class="knowledge-link-bar">
        <button
          type="button"
          class="knowledge-jump-pill is-taxonomy"
          data-tip="按该端层筛选笔记"
          @click="emit('quick-filter-domain', detail.meta.domain)"
        >
          <span>端层 · {{ formatNoteDomain(detail.meta.domain) }}</span>
        </button>
        <template v-if="detail.meta.projects && detail.meta.projects.length > 0">
          <button
            v-for="proj in detail.meta.projects"
            :key="`p-${proj}`"
            type="button"
            class="knowledge-jump-pill is-project-link"
            data-tip="按该项目筛选笔记"
            @click="emit('quick-filter-project', proj)"
          >
            <span>项目 · {{ proj }}</span>
          </button>
        </template>
        <button
          v-else
          type="button"
          class="knowledge-jump-pill is-taxonomy"
          data-tip="仅查看跨项目通用笔记"
          @click="emit('quick-filter-project', GLOBAL_PROJECT_KEY)"
        >
          <span>跨项目通用</span>
        </button>
        <button
          v-for="bid in detail.meta.relatedBricks || []"
          :key="bid"
          type="button"
          class="knowledge-jump-pill"
          title="点击跳转到关联的代码轮子"
          @click="emit('jump-brick', bid)"
        >
          <LineIcon name="blocks" :size="12" />
          <span>{{ bid }} →</span>
        </button>
        <span v-for="st in detail.meta.stack || []" :key="`s-${st}`" class="badge">{{ st }}</span>
        <span v-for="tg in detail.meta.tags || []" :key="`t-${tg}`" class="badge">{{ tg }}</span>
      </div>
      <div class="md-body" v-html="noteHtml" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 经验笔记只读详情：顶栏（复制全文 / 编辑 / 删除）、敏感提示、端层/项目/关联轮子跳转胶囊与 Markdown 正文。
 * 本组件为多根片段，需渲染在外壳的 `<section class="detail-pane">` 内。
 * 复制全文的「已复制」状态与计时器由本组件自管；编辑/删除/筛选跳转等均以事件交给外壳。
 */
import type { NoteMeta } from "@myvibe/core";
import { computed, onBeforeUnmount, ref } from "vue";
import { formatNoteDomain } from "../../utils/i18nLabels.js";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";
import { GLOBAL_PROJECT_KEY } from "./notesFilter.js";

const props = defineProps<{
  detail: { meta: NoteMeta; content: string; filePath: string };
}>();

const emit = defineEmits<{
  (e: "back"): void;
  (e: "edit"): void;
  (e: "remove"): void;
  (e: "quick-filter-domain", domain?: string): void;
  (e: "quick-filter-project", project: string): void;
  (e: "jump-brick", id: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const copiedMarkdown = ref(false);
let copyTimer: number | undefined;

const noteHtml = computed(() => renderMarkdown(props.detail.content || ""));

/** 复制笔记 Markdown 全文到剪贴板，按钮短暂显示「已复制」 */
async function copyNoteMarkdown() {
  try {
    await navigator.clipboard.writeText(props.detail.content);
    copiedMarkdown.value = true;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copiedMarkdown.value = false;
    }, 1500);
    emit("notify", "已复制笔记 Markdown 全文");
  } catch {
    emit("notify", "剪贴板写入失败", true);
  }
}

onBeforeUnmount(() => {
  if (copyTimer) window.clearTimeout(copyTimer);
});
</script>

<style scoped>
.knowledge-jump-pill.is-taxonomy {
  background: var(--bg-canvas);
  color: var(--text-1);
}

.knowledge-jump-pill.is-project-link {
  background: var(--btn-ink);
  color: #ffffff;
  border-color: var(--btn-ink);
}

.knowledge-jump-pill.is-project-link:hover {
  opacity: 0.9;
}
</style>
