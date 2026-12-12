<template>
  <!-- 视图 1：结构化规则视图 -->
  <div class="persona-rules-view">
    <!-- 1-Click 新增规则内联表单 -->
    <PersonaRuleForm
      v-if="addingRule"
      :saving="savingRule"
      @submit="(d) => emit('save-rule', 'add', d)"
      @cancel="emit('cancel-add')"
    />

    <div v-if="!addingRule && items.length === 0" class="empty-state" style="min-height: 240px">
      <div class="meta-line">暂无长期画像规则，可从左侧待确认习惯采纳或点击右上角新增规则。</div>
    </div>
    <template v-else-if="items.length > 0">
      <div class="persona-rules-filter-wrap">
        <div class="persona-rules-filter-bar">
          <div class="search-box persona-rule-search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              v-model="ruleSearchQuery"
              class="input persona-rule-search-input"
              :class="{ 'has-clear': Boolean(ruleSearchQuery) }"
              placeholder="搜索规则、场景、禁忌或作用域..."
              @keydown.escape="clearRuleFilters"
            />
            <button
              v-if="ruleSearchQuery"
              type="button"
              class="search-clear-btn"
              title="清空搜索"
              @click="ruleSearchQuery = ''"
            >
              <LineIcon name="x" :size="12" />
            </button>
          </div>
          <select v-model="ruleScopeFilter" class="select persona-rule-scope-select" aria-label="按作用域筛选规则">
            <option value="">全部作用域</option>
            <option v-for="sc in availableRuleScopes" :key="sc.value" :value="sc.value">
              {{ sc.label }}
            </option>
          </select>
          <button
            type="button"
            class="btn btn-sm persona-pinned-toggle"
            :class="{ 'btn-primary': ruleOnlyPinned }"
            data-tip="仅查看常驻置顶规则"
            @click="ruleOnlyPinned = !ruleOnlyPinned"
          >
            常驻
          </button>
        </div>
        <div v-if="hasActiveRuleFilter" class="persona-filter-status">
          <span>匹配 {{ filteredItems.length }} / {{ items.length }} 条</span>
          <button type="button" class="link-action-btn" @click="clearRuleFilters">清除筛选</button>
        </div>
      </div>

      <div v-if="groupedSections.length === 0" class="empty-state" style="min-height: 200px">
        <div class="meta-line">未找到匹配的长期画像规则</div>
        <button type="button" class="btn btn-sm" @click="clearRuleFilters">清除筛选</button>
      </div>
      <div v-for="section in groupedSections" :key="section.key" class="persona-rule-group">
        <div class="persona-rule-group-head">
          <span>{{ section.label }}</span>
          <span class="meta-line" style="margin-top: 0">{{ section.items.length }} 条</span>
        </div>
        <div class="persona-card-list">
          <div
            v-for="item in section.items"
            :id="`persona-item-${item.id}`"
            :key="item.id"
            class="persona-item-card persona-rule-card"
            :class="{
              'is-pinned': item.pinned,
              'is-highlighted': highlightedItemId === item.id,
              'is-editing': editingRuleId === item.id
            }"
          >
            <PersonaRuleForm
              v-if="editingRuleId === item.id"
              inline
              :seed="item"
              :saving="savingRule"
              @submit="(d) => emit('save-rule', 'edit', d)"
              @cancel="emit('cancel-edit')"
            />
            <template v-else>
              <div class="persona-item-top persona-rule-top">
                <div class="persona-rule-tags">
                  <span class="tag-pill">{{ formatScopeLabel(item.scope) }}</span>
                  <span v-if="item.when" class="badge persona-when-badge" :title="item.when">{{ item.when }}</span>
                  <span
                    v-if="item.inL0 && !item.pinned"
                    class="badge persona-l0-badge"
                    data-tip="全局高频规则，已自动纳入 AGENTS.md 常驻同步"
                  >
                    常驻
                  </span>
                </div>
                <div class="persona-rule-card-actions">
                  <span class="persona-hit-count">命中 {{ item.hits }}</span>
                  <button
                    type="button"
                    class="btn btn-sm persona-pin-btn"
                    :class="{ 'btn-primary': item.pinned }"
                    :data-tip="
                      item.pinned
                        ? '已锁定在 AGENTS.md 常驻同步，点击取消置顶'
                        : '置顶后将直接写入 AGENTS.md 常驻同步'
                    "
                    @click="emit('toggle-pin', item.id)"
                  >
                    {{ item.pinned ? "已置顶" : "置顶" }}
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-icon-only persona-card-icon-btn"
                    data-tip="编辑该条规则"
                    @click="emit('start-edit', item)"
                  >
                    <LineIcon name="edit" :size="12" />
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-icon-only persona-card-icon-btn"
                    data-tip="删除该条习惯规则"
                    @click="emit('remove', item.id)"
                  >
                    <LineIcon name="trash" :size="12" />
                  </button>
                </div>
              </div>
              <div class="persona-item-rule">{{ item.rule }}</div>
              <div v-if="item.dont || item.noteRef" class="persona-rule-foot">
                <span v-if="item.dont" class="persona-rule-dont">禁：{{ item.dont }}</span>
                <button
                  v-if="item.noteRef"
                  type="button"
                  class="knowledge-jump-pill persona-note-pill"
                  data-tip="点击查看完整经验笔记"
                  @click="emit('jump-note', item.noteRef)"
                >
                  <span>{{ item.noteRef }} →</span>
                </button>
              </div>
            </template>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * 长期画像「规则视图」：内聚搜索 / 作用域 / 仅常驻 三类筛选状态与分组渲染，
 * 新增与行内编辑通过 PersonaRuleForm 完成；写操作全部 emit 给壳层。
 * 壳层通过递增 `clearFiltersSeq` 请求重置筛选（例如从其他页跳转高亮某条规则时）。
 */
import type { PersonaProfileItem } from "@myvibe/core";
import { computed, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import PersonaRuleForm from "./PersonaRuleForm.vue";
import {
  filterProfileItems,
  formatScopeLabel,
  groupProfileSections,
  listRuleScopes,
  type RuleFormDraft
} from "./personaFormatters.js";

const props = defineProps<{
  items: PersonaProfileItem[];
  addingRule: boolean;
  editingRuleId: string;
  savingRule: boolean;
  highlightedItemId: string;
  clearFiltersSeq: number;
}>();

const emit = defineEmits<{
  (e: "save-rule", mode: "add" | "edit", draft: RuleFormDraft): void;
  (e: "cancel-add"): void;
  (e: "cancel-edit"): void;
  (e: "toggle-pin", id: string): void;
  (e: "start-edit", item: PersonaProfileItem): void;
  (e: "remove", id: string): void;
  (e: "jump-note", noteRef: string): void;
}>();

const ruleSearchQuery = ref("");
const ruleScopeFilter = ref("");
const ruleOnlyPinned = ref(false);

const availableRuleScopes = computed(() => listRuleScopes(props.items));
const hasActiveRuleFilter = computed(() =>
  Boolean(ruleSearchQuery.value.trim() || ruleScopeFilter.value || ruleOnlyPinned.value)
);
const filteredItems = computed(() =>
  filterProfileItems(props.items, {
    query: ruleSearchQuery.value,
    scope: ruleScopeFilter.value,
    onlyPinned: ruleOnlyPinned.value
  })
);
const groupedSections = computed(() => groupProfileSections(filteredItems.value));

function clearRuleFilters() {
  ruleSearchQuery.value = "";
  ruleScopeFilter.value = "";
  ruleOnlyPinned.value = false;
}

watch(() => props.clearFiltersSeq, clearRuleFilters);
</script>

<style scoped src="./personaPaneShared.css"></style>
<style scoped>
.persona-rules-view {
  container-type: inline-size;
}

.persona-rules-filter-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.persona-rules-filter-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.persona-rule-search-box {
  flex: 1;
  min-width: 0;
}

.persona-rule-search-box .search-icon {
  left: 9px;
}

.persona-rule-search-input {
  height: 30px !important;
  padding-left: 30px !important;
  font-size: 12px !important;
}

.persona-rule-scope-select {
  height: 30px;
  width: auto;
  max-width: 148px;
  flex: none;
  padding: 0 24px 0 8px;
  font-size: 12px;
}

.persona-pinned-toggle {
  height: 30px;
  padding: 0 10px;
  font-size: 12px;
  flex: none;
  white-space: nowrap;
}

.persona-filter-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--text-3);
  padding: 0 2px;
}

@container (max-width: 480px) {
  .persona-rules-filter-bar {
    flex-wrap: wrap;
  }
  .persona-rule-search-box {
    flex: 1 0 100%;
  }
  .persona-rule-scope-select {
    flex: 1;
    max-width: none;
  }
}

.persona-rule-group-head {
  gap: 8px;
  white-space: nowrap;
}

.persona-rule-group-head > span:last-child {
  flex: none;
  white-space: nowrap;
}

.persona-when-badge,
.persona-l0-badge {
  height: 22px;
  display: inline-flex;
  align-items: center;
  line-height: 1;
}

.persona-l0-badge {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-text);
  font-weight: 600;
}

.persona-pin-btn {
  height: 24px !important;
  padding: 0 8px !important;
  font-size: 11.5px !important;
  line-height: 1 !important;
  border-radius: 6px !important;
}

.persona-rule-foot {
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.persona-rule-foot .persona-rule-dont {
  margin-top: 0;
}

.persona-note-pill {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
  max-width: 100%;
  margin-left: auto;
}

.persona-note-pill > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.persona-rule-card.is-editing {
  border-color: var(--btn-ink);
  background: var(--bg-sidebar);
}
</style>
