<template>
  <!-- 右栏：长期画像 2.0 (规则视图 / AI 视角模拟 / 白盒 Markdown) -->
  <section class="persona-pane">
    <div class="persona-pane-head">
      <div class="persona-pane-title-group">
        <strong style="font-size: 13.5px; white-space: nowrap">长期画像 (PROFILE.md)</strong>
        <span class="badge" :data-tip="headerBadgeTip">
          常驻 {{ l0Preview?.l0Count ?? overview?.coreBulletCount ?? 0 }} 条 · 总库
          {{ overview?.coreBulletCount || 0 }} / {{ overview?.maxProfileCapacity || 48 }} 条 · 约
          {{ l0Preview?.estimatedTokens ?? overview?.estimatedTokens ?? 0 }} tok
        </span>
        <button
          v-if="syncedRuleLabel"
          type="button"
          class="persona-sync-jump-pill"
          data-tip="前往「Agent 规则」直达对应客户端校验同步内容"
          @click="emit('jump-synced-agent')"
        >
          {{ syncedRuleLabel }} →
        </button>
      </div>
      <div class="persona-head-actions">
        <button
          type="button"
          class="btn btn-sm persona-head-btn"
          :class="{ 'btn-primary': addingRule }"
          data-tip="直接添加长期习惯并热同步各端"
          @click="emit('toggle-add-rule')"
        >
          <LineIcon name="plus" :size="13" />
          <span>新增规则</span>
        </button>
        <div class="seg-group persona-seg-group" role="tablist" aria-label="长期画像视图">
          <button
            type="button"
            class="seg-btn"
            :class="{ active: viewMode === 'rules' }"
            data-tip="结构化查看每条习惯、置顶常驻层并核对正反例"
            @click="emit('update:viewMode', 'rules')"
          >
            规则视图
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: viewMode === 'ai' }"
            data-tip="模拟 AI 在真实提问下实际收到的分层画像上下文"
            @click="emit('switch-ai-view')"
          >
            AI 视角
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: viewMode === 'markdown' }"
            data-tip="直接查看或手改原始 PROFILE.md 文件"
            @click="emit('update:viewMode', 'markdown')"
          >
            Markdown
          </button>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-icon-only persona-head-btn"
          data-tip="打开本地画像数据目录"
          @click="emit('open-data-folder')"
        >
          <LineIcon name="folder-open" :size="13" />
        </button>
      </div>
    </div>

    <div class="persona-pane-body">
      <PersonaRulesView
        v-if="viewMode === 'rules'"
        :items="overview?.profileItems || []"
        :adding-rule="addingRule"
        :editing-rule-id="editingRuleId"
        :saving-rule="savingRule"
        :highlighted-item-id="highlightedItemId"
        :clear-filters-seq="clearFiltersSeq"
        @save-rule="(mode, d) => emit('save-rule', mode, d)"
        @cancel-add="emit('cancel-add')"
        @cancel-edit="emit('cancel-edit')"
        @toggle-pin="(id) => emit('toggle-pin', id)"
        @start-edit="(item) => emit('start-edit', item)"
        @remove="(id) => emit('remove-rule', id)"
        @jump-note="(ref) => emit('jump-note', ref)"
      />

      <PersonaAiSimPanel
        v-else-if="viewMode === 'ai'"
        :intent="simIntent"
        :cwd="simCwd"
        :repos="localGitRepos"
        :l0-preview="l0Preview"
        :l1-preview="l1Preview"
        @update:intent="(v) => emit('update:simIntent', v)"
        @update:cwd="(v) => emit('update:simCwd', v)"
      />

      <!-- 视图 3：白盒 Markdown 原始编辑 -->
      <div v-else class="persona-raw-wrap">
        <textarea
          :value="profileMarkdownDraft"
          class="textarea persona-raw-textarea"
          @input="emit('update:profileMarkdownDraft', ($event.target as HTMLTextAreaElement).value)"
        />
        <div class="persona-raw-footer">
          <span class="meta-line" style="margin-top: 0">删改任意一行后保存即可立即更新常驻与动态画像</span>
          <button type="button" class="btn btn-primary btn-sm" :disabled="savingMd" @click="emit('save-profile-md')">
            保存 PROFILE.md
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 画像右栏：长期画像头部（容量徽标 / 同步跳转 / 新增规则 / 视图切换）
 * + 三种视图（规则视图、AI 视角模拟、PROFILE.md 原文编辑）的容器。
 * 本组件无业务状态，仅转发子视图事件给 PersonaView 壳层。
 */
import type {
  CompiledPersonaContext,
  DiscoveredGitRepo,
  PersonaOverview,
  PersonaProfileItem
} from "@myvibe/core";
import LineIcon from "../icons/LineIcon.vue";
import PersonaAiSimPanel from "./PersonaAiSimPanel.vue";
import PersonaRulesView from "./PersonaRulesView.vue";
import type { RuleFormDraft } from "./personaFormatters.js";

defineProps<{
  overview: PersonaOverview | null;
  l0Preview: CompiledPersonaContext | null;
  l1Preview: CompiledPersonaContext | null;
  viewMode: "rules" | "ai" | "markdown";
  headerBadgeTip: string;
  syncedRuleLabel: string;
  addingRule: boolean;
  editingRuleId: string;
  savingRule: boolean;
  savingMd: boolean;
  highlightedItemId: string;
  clearFiltersSeq: number;
  profileMarkdownDraft: string;
  simIntent: string;
  simCwd: string;
  localGitRepos: DiscoveredGitRepo[];
}>();

const emit = defineEmits<{
  (e: "update:viewMode", mode: "rules" | "ai" | "markdown"): void;
  (e: "update:profileMarkdownDraft", v: string): void;
  (e: "update:simIntent", v: string): void;
  (e: "update:simCwd", v: string): void;
  (e: "switch-ai-view"): void;
  (e: "jump-synced-agent"): void;
  (e: "toggle-add-rule"): void;
  (e: "open-data-folder"): void;
  (e: "save-profile-md"): void;
  (e: "save-rule", mode: "add" | "edit", draft: RuleFormDraft): void;
  (e: "cancel-add"): void;
  (e: "cancel-edit"): void;
  (e: "toggle-pin", id: string): void;
  (e: "start-edit", item: PersonaProfileItem): void;
  (e: "remove-rule", id: string): void;
  (e: "jump-note", noteRef: string): void;
}>();
</script>

<style scoped src="./personaPaneShared.css"></style>
