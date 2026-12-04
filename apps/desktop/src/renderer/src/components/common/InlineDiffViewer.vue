<template>
  <div class="idv" :style="rootStyle">
    <div class="idv-head">
      <div class="idv-head-main">
        <div class="idv-title" :title="title">{{ title }}</div>
        <div v-if="subtitle" class="idv-sub" :title="subtitle">{{ subtitle }}</div>
      </div>
      <div class="idv-head-side">
        <div class="idv-mode-switch" role="tablist" aria-label="对比视图模式">
          <button
            type="button"
            role="tab"
            class="idv-mode-btn"
            :class="{ 'is-active': viewTab === 'diff' }"
            :aria-selected="viewTab === 'diff'"
            @click="viewTab = 'diff'"
          >
            改动对比
          </button>
          <button
            type="button"
            role="tab"
            class="idv-mode-btn"
            :class="{ 'is-active': viewTab === 'full' }"
            :aria-selected="viewTab === 'full'"
            @click="viewTab = 'full'"
          >
            {{ fullViewLabel }}
          </button>
        </div>
        <slot name="actions" />
        <button
          v-if="closable"
          type="button"
          class="idv-close"
          data-tip="关闭对比"
          aria-label="关闭对比"
          @click="emit('close')"
        >
          <LineIcon name="x" :size="14" />
        </button>
      </div>
    </div>

    <div v-if="viewTab === 'diff'" class="idv-legend">
      <div class="idv-legend-summary">
        <span v-if="!hasChanges" class="idv-legend-same">两份内容完全一致，无需变动</span>
        <template v-else>
          <span v-if="diff.removedCount > 0" class="idv-legend-chip is-del">
            <span class="idv-tag is-del">删</span>
            <span>{{ removedLabel }}</span>
            <strong>{{ diff.removedCount }} 行</strong>
          </span>
          <span v-if="diff.addedCount > 0" class="idv-legend-chip is-add">
            <span class="idv-tag is-add">增</span>
            <span>{{ addedLabel }}</span>
            <strong>{{ diff.addedCount }} 行</strong>
          </span>
        </template>
      </div>
      <div v-if="hasCollapsedRows" class="idv-legend-tools">
        <button type="button" class="idv-expand-all" @click="toggleExpandAll">
          {{ allCollapsedExpanded ? "仅看改动" : "展开全部未改动" }}
        </button>
      </div>
    </div>

    <div class="idv-body" :class="{ 'is-full': viewTab === 'full' }">
      <template v-if="viewTab === 'diff'">
        <div v-if="!hasChanges" class="idv-empty">两份内容完全一致，应用操作不会产生文本变动</div>
        <template v-else>
          <template v-for="(row, idx) in diff.rows" :key="idx">
            <button
              v-if="row.type === 'collapsed' && !isExpanded(idx)"
              type="button"
              class="idv-collapsed"
              @click="toggleExpand(idx)"
            >
              <LineIcon name="chevron-right" :size="12" />
              <span>展开未改动内容 · {{ row.hiddenCount ?? row.hiddenRows?.length ?? 0 }} 行</span>
            </button>
            <template v-else-if="row.type === 'collapsed'">
              <button type="button" class="idv-collapsed is-open" @click="toggleExpand(idx)">
                <LineIcon name="chevron-down" :size="12" />
                <span>收起未改动内容 · {{ row.hiddenCount ?? row.hiddenRows?.length ?? 0 }} 行</span>
              </button>
              <div
                v-for="(h, hIdx) in row.hiddenRows || []"
                :key="`${idx}-${hIdx}`"
                class="idv-row idv-equal"
              >
                <span class="idv-ln">{{ displayLineNum(h) }}</span>
                <span class="idv-state" />
                <span class="idv-text">{{ h.text }}</span>
              </div>
            </template>
            <div
              v-else
              class="idv-row"
              :class="{
                'idv-add': row.type === 'add',
                'idv-del': row.type === 'del',
                'idv-equal': row.type === 'equal'
              }"
            >
              <span class="idv-ln">{{ displayLineNum(row) }}</span>
              <span class="idv-state">
                <span v-if="row.type === 'del'" class="idv-tag is-del">删</span>
                <span v-else-if="row.type === 'add'" class="idv-tag is-add">增</span>
              </span>
              <span class="idv-text">{{ row.text }}</span>
            </div>
          </template>
        </template>
      </template>

      <template v-else>
        <div v-if="afterLines.length === 0" class="idv-empty">（{{ fullViewLabel }}为空白内容）</div>
        <div v-else class="idv-full-wrap">
          <div v-for="(line, lineIdx) in afterLines" :key="lineIdx" class="idv-full-row">
            <span class="idv-ln">{{ lineIdx + 1 }}</span>
            <span class="idv-text">{{ line }}</span>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 行级 Diff 内嵌查看器：规则历史快照对比、同步画像预览、积木来源漂移对比共用。
 * - 采用单栏行号 + 语义徽标（「删」/「增」）消除双行号与 `- -` Markdown 列表符号混淆
 * - 支持「改动对比 | 快照/目标全文」一键切换及整页未改动行批量展开/收起
 */
import { computed, getCurrentInstance, reactive, ref, watch } from "vue";
import { computeLineDiff, type DiffRow } from "../../utils/lineDiff.js";
import LineIcon from "../icons/LineIcon.vue";

const props = withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    beforeText: string;
    afterText: string;
    beforeLabel?: string;
    afterLabel?: string;
    removedLabel?: string;
    addedLabel?: string;
    fullViewLabel?: string;
    contextLines?: number;
    maxHeight?: string;
  }>(),
  {
    subtitle: "",
    beforeLabel: "当前版本",
    afterLabel: "目标版本",
    removedLabel: "将被移除",
    addedLabel: "将被新增",
    fullViewLabel: "目标全文",
    contextLines: 3,
    maxHeight: "calc(100vh - 280px)"
  }
);

const emit = defineEmits<{
  (e: "close"): void;
}>();

/** 仅当父级监听了 @close 才显示关闭按钮 */
const closable = Boolean(getCurrentInstance()?.vnode.props?.onClose);

const viewTab = ref<"diff" | "full">("diff");
const diff = computed(() => computeLineDiff(props.beforeText, props.afterText, props.contextLines));
const hasChanges = computed(() => diff.value.hasChanges);
const rootStyle = computed(() => ({ "--idv-max-height": props.maxHeight }));

const afterLines = computed(() => {
  const normalized = String(props.afterText ?? "").replace(/\r\n/g, "\n");
  if (!normalized) return [];
  const lines = normalized.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
});

const expanded = reactive<Record<number, boolean>>({});

watch(
  () => [props.beforeText, props.afterText, props.contextLines],
  () => {
    viewTab.value = "diff";
    for (const key of Object.keys(expanded)) delete expanded[Number(key)];
  }
);

const collapsedIndices = computed(() => {
  const indices: number[] = [];
  diff.value.rows.forEach((row, idx) => {
    if (row.type === "collapsed") indices.push(idx);
  });
  return indices;
});

const hasCollapsedRows = computed(() => collapsedIndices.value.length > 0);
const allCollapsedExpanded = computed(
  () => hasCollapsedRows.value && collapsedIndices.value.every((idx) => Boolean(expanded[idx]))
);

function displayLineNum(row: DiffRow): number | string {
  if (row.type === "del") return row.lineBefore ?? "";
  if (row.type === "add") return row.lineAfter ?? "";
  return row.lineAfter ?? row.lineBefore ?? "";
}

function isExpanded(idx: number): boolean {
  return Boolean(expanded[idx]);
}

function toggleExpand(idx: number): void {
  expanded[idx] = !expanded[idx];
}

function toggleExpandAll(): void {
  const next = !allCollapsedExpanded.value;
  for (const idx of collapsedIndices.value) {
    expanded[idx] = next;
  }
}
</script>

<style scoped>
.idv {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-canvas);
  overflow: hidden;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}

.idv-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px 9px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-list);
  flex: none;
  flex-wrap: wrap;
}

.idv-head-main {
  min-width: 0;
  flex: 1 1 180px;
}

.idv-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.idv-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.idv-head-side {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  flex-wrap: wrap;
}

.idv-mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-canvas);
  gap: 2px;
}

.idv-mode-btn {
  height: 24px;
  padding: 0 10px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-2);
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.idv-mode-btn:hover {
  color: var(--text-1);
  background: var(--bg-subtle);
}

.idv-mode-btn.is-active {
  background: var(--btn-ink, #161d29);
  color: #ffffff;
}

.idv-close {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.idv-close:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

.idv-legend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-canvas);
  font-size: 11.5px;
  color: var(--text-2);
  flex: none;
  flex-wrap: wrap;
}

.idv-legend-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.idv-legend-same {
  color: var(--text-3);
}

.idv-legend-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.idv-legend-chip strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.idv-legend-chip.is-del {
  color: #9f2d2d;
}

.idv-legend-chip.is-add {
  color: #166c46;
}

.idv-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  border-radius: 4px;
  font-family: "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  user-select: none;
  flex: none;
}

.idv-tag.is-del {
  background: rgba(220, 76, 76, 0.15);
  color: #b42318;
}

.idv-tag.is-add {
  background: rgba(34, 160, 107, 0.16);
  color: #157347;
}

.idv-legend-tools {
  display: flex;
  align-items: center;
  flex: none;
}

.idv-expand-all {
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--text-2);
  font-size: 11.5px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.idv-expand-all:hover {
  background: var(--bg-subtle);
  border-color: var(--border);
  color: var(--text-1);
}

.idv-body {
  flex: 1 1 auto;
  min-height: 0;
  max-height: var(--idv-max-height, calc(100vh - 280px));
  overflow: auto;
  font-family: Consolas, "Cascadia Mono", "SFMono-Regular", monospace;
  font-size: 12px;
  line-height: 1.65;
}

.idv-body::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.idv-body::-webkit-scrollbar-track {
  background: transparent;
}

.idv-body::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.idv-body:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.22);
}

.idv-empty {
  padding: 28px 14px;
  text-align: center;
  color: var(--text-3);
  font-family: "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
  font-size: 12.5px;
}

.idv-collapsed {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 14px;
  border: none;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-2);
  font-size: 11.5px;
  font-family: "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
  cursor: pointer;
  text-align: left;
  transition: background 0.12s ease, color 0.12s ease;
}

.idv-collapsed:first-child {
  border-top: none;
}

.idv-collapsed:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

.idv-row {
  display: grid;
  grid-template-columns: 44px 32px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
  border-left: 3px solid transparent;
  transition: background 0.08s ease;
}

.idv-ln {
  padding: 2px 8px 2px 6px;
  text-align: right;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  user-select: none;
  border-right: 1px solid var(--border);
  background: rgba(248, 249, 251, 0.55);
}

.idv-state {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 4px;
  user-select: none;
}

.idv-text {
  padding: 2px 14px 2px 4px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  min-width: 0;
  color: var(--text-1);
}

.idv-add {
  border-left-color: #22a06b;
  background: rgba(34, 160, 107, 0.085);
}

.idv-add .idv-ln {
  background: rgba(34, 160, 107, 0.1);
  border-right-color: rgba(34, 160, 107, 0.22);
  color: #157347;
}

.idv-del {
  border-left-color: #dc4c4c;
  background: rgba(220, 76, 76, 0.075);
}

.idv-del .idv-ln {
  background: rgba(220, 76, 76, 0.09);
  border-right-color: rgba(220, 76, 76, 0.2);
  color: #b42318;
}

.idv-equal .idv-text {
  color: var(--text-2);
}

.idv-equal:hover {
  background: rgba(22, 29, 41, 0.025);
}

.idv-full-wrap {
  display: flex;
  flex-direction: column;
}

.idv-full-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
}

.idv-full-row:hover {
  background: rgba(22, 29, 41, 0.025);
}

.idv-full-row .idv-text {
  padding-left: 12px;
}
</style>
