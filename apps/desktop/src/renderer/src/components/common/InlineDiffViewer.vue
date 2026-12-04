<template>
  <div class="idv" :style="rootStyle">
    <div class="idv-head">
      <div class="idv-head-main">
        <div class="idv-title" :title="title">{{ title }}</div>
        <div v-if="subtitle" class="idv-sub" :title="subtitle">{{ subtitle }}</div>
      </div>
      <div class="idv-head-side">
        <span v-if="hasChanges" class="idv-pill idv-pill-add">+{{ diff.addedCount }}</span>
        <span v-if="hasChanges" class="idv-pill idv-pill-del">-{{ diff.removedCount }}</span>
        <span v-else class="idv-pill">0 改动</span>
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

    <div class="idv-legend">
      <span class="idv-legend-item"><i class="idv-dot idv-dot-del" />{{ beforeLabel }}</span>
      <span class="idv-legend-arrow">→</span>
      <span class="idv-legend-item"><i class="idv-dot idv-dot-add" />{{ afterLabel }}</span>
    </div>

    <div class="idv-body">
      <div v-if="!hasChanges" class="idv-empty">两份内容完全一致</div>
      <template v-else>
        <template v-for="(row, idx) in diff.rows" :key="idx">
          <button
            v-if="row.type === 'collapsed' && !isExpanded(idx)"
            type="button"
            class="idv-collapsed"
            @click="toggleExpand(idx)"
          >
            <LineIcon name="chevron-right" :size="12" />
            <span>展开未改动内容 ({{ row.hiddenCount ?? row.hiddenRows?.length ?? 0 }} 行)</span>
          </button>
          <template v-else-if="row.type === 'collapsed'">
            <button type="button" class="idv-collapsed is-open" @click="toggleExpand(idx)">
              <LineIcon name="chevron-down" :size="12" />
              <span>收起未改动内容 ({{ row.hiddenCount ?? row.hiddenRows?.length ?? 0 }} 行)</span>
            </button>
            <div
              v-for="(h, hIdx) in row.hiddenRows || []"
              :key="`${idx}-${hIdx}`"
              class="idv-row idv-equal"
            >
              <span class="idv-ln">{{ h.lineBefore ?? "" }}</span>
              <span class="idv-ln">{{ h.lineAfter ?? "" }}</span>
              <span class="idv-sign" />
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
            <span class="idv-ln">{{ row.lineBefore ?? "" }}</span>
            <span class="idv-ln">{{ row.lineAfter ?? "" }}</span>
            <span class="idv-sign">{{ row.type === "add" ? "+" : row.type === "del" ? "-" : "" }}</span>
            <span class="idv-text">{{ row.text }}</span>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 行级 Diff 内嵌查看器：规则历史快照对比、同步画像预览、积木来源漂移对比共用。
 * 未改动区域默认折叠为“展开未改动内容”条，点击局部展开。
 */
import { computed, getCurrentInstance, reactive, watch } from "vue";
import { computeLineDiff } from "../../utils/lineDiff.js";
import LineIcon from "../icons/LineIcon.vue";

const props = withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    beforeText: string;
    afterText: string;
    beforeLabel?: string;
    afterLabel?: string;
    contextLines?: number;
    maxHeight?: string;
  }>(),
  {
    subtitle: "",
    beforeLabel: "当前版本",
    afterLabel: "目标版本",
    contextLines: 3,
    maxHeight: "calc(100vh - 280px)"
  }
);

const emit = defineEmits<{
  (e: "close"): void;
}>();

/** 仅当父级监听了 @close 才显示关闭按钮 */
const closable = Boolean(getCurrentInstance()?.vnode.props?.onClose);

const diff = computed(() => computeLineDiff(props.beforeText, props.afterText, props.contextLines));
const hasChanges = computed(() => diff.value.hasChanges);
const rootStyle = computed(() => ({ "--idv-max-height": props.maxHeight }));

const expanded = reactive<Record<number, boolean>>({});

watch(
  () => [props.beforeText, props.afterText, props.contextLines],
  () => {
    for (const key of Object.keys(expanded)) delete expanded[Number(key)];
  }
);

function isExpanded(idx: number): boolean {
  return Boolean(expanded[idx]);
}

function toggleExpand(idx: number): void {
  expanded[idx] = !expanded[idx];
}
</script>

<style scoped>
.idv {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-canvas);
  overflow: hidden;
}

.idv-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-list);
  flex: none;
  flex-wrap: wrap;
}

.idv-head-main {
  min-width: 0;
  flex: 1 1 160px;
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
  gap: 6px;
  flex: none;
  flex-wrap: wrap;
}

.idv-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-2);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.idv-pill-add {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-text);
}

.idv-pill-del {
  background: var(--danger-bg);
  border-color: var(--danger-border);
  color: var(--danger-text);
}

.idv-close {
  width: 24px;
  height: 24px;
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
  gap: 8px;
  padding: 5px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 11.5px;
  color: var(--text-2);
  flex: none;
  flex-wrap: wrap;
}

.idv-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.idv-legend-arrow {
  color: var(--text-3);
}

.idv-dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
}

.idv-dot-del {
  background: #e9a9a9;
}

.idv-dot-add {
  background: #9ccdb2;
}

.idv-body {
  flex: 1 1 auto;
  min-height: 0;
  max-height: var(--idv-max-height, calc(100vh - 280px));
  overflow: auto;
  font-family: Consolas, "Cascadia Mono", "SFMono-Regular", monospace;
  font-size: 12px;
  line-height: 1.6;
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
  padding: 22px 12px;
  text-align: center;
  color: var(--text-3);
  font-family: inherit;
  font-size: 12.5px;
}

.idv-collapsed {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 3px 12px;
  border: none;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-3);
  font-size: 11.5px;
  font-family: "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
  cursor: pointer;
  text-align: left;
  transition: background 0.12s ease, color 0.12s ease;
}

.idv-collapsed:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

.idv-row {
  display: grid;
  grid-template-columns: 44px 44px 18px minmax(0, 1fr);
  align-items: start;
  min-width: 0;
}

.idv-ln {
  padding: 0 6px;
  text-align: right;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.idv-sign {
  text-align: center;
  color: var(--text-3);
  user-select: none;
}

.idv-text {
  padding-right: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  min-width: 0;
  color: var(--text-1);
}

.idv-add {
  background: rgba(46, 160, 100, 0.1);
}

.idv-add .idv-sign {
  color: var(--ok-text);
}

.idv-del {
  background: rgba(214, 70, 70, 0.09);
}

.idv-del .idv-sign {
  color: var(--danger-text);
}

.idv-equal .idv-text {
  color: var(--text-2);
}
</style>
