<template>
  <div ref="rootRef" class="ff-bar">
    <!-- 左侧主范围分段（严格 30px 等高单行，不换行） -->
    <div v-if="scopes && scopes.length > 0" class="ff-scopes" role="tablist">
      <button
        v-for="sc in scopes"
        :key="sc.value"
        type="button"
        role="tab"
        class="ff-scope-btn"
        :class="{
          'is-active': activeScope === sc.value,
          'is-danger': sc.tone === 'danger'
        }"
        @click="$emit('update:activeScope', sc.value)"
      >
        <span>{{ sc.label }}</span>
        <span v-if="typeof sc.count === 'number'" class="ff-scope-count">{{ sc.count }}</span>
      </button>
    </div>

    <!-- 右侧合并后的唯一「筛选」触发器（与左侧严格同高 30px 水平对齐） -->
    <div class="ff-popover-anchor">
      <button
        type="button"
        class="ff-unified-btn"
        :class="{ 'is-selected': totalSelectedCount > 0, 'is-open': isOpen }"
        @click="togglePanel"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
        <span>{{ triggerLabel }}</span>
        <span
          v-if="totalSelectedCount > 0"
          class="ff-clear-inline"
          title="清除全部筛选"
          @click.stop="clearAll"
        >
          ×
        </span>
      </button>

      <!-- 统一多维筛选浮层：一个入口聚合所有筛选维度与视图控制 -->
      <div v-if="isOpen" class="ff-popover" role="dialog">
        <!-- 多维度顶部切换标签（如：格式 | 目录） -->
        <div v-if="facets.length > 1" class="ff-dim-tabs">
          <button
            v-for="dim in facets"
            :key="dim.key"
            type="button"
            class="ff-dim-tab"
            :class="{ 'is-active': currentDimKey === dim.key }"
            @click="switchDim(dim.key)"
          >
            <span>{{ dim.label }}</span>
            <span v-if="getSelected(dim.key).length > 0" class="ff-dim-badge">
              {{ getSelected(dim.key).length }}
            </span>
          </button>
        </div>

        <template v-if="activeDim">
          <div v-if="activeDim.searchable || activeDim.options.length > 8" class="ff-pop-search">
            <input
              v-model="facetKeyword"
              type="text"
              class="ff-pop-input"
              :placeholder="activeDim.searchPlaceholder || `搜索${activeDim.label}...`"
            />
          </div>

          <div class="ff-pop-list">
            <div v-if="filteredGroups.length === 0" class="ff-pop-empty">无匹配项</div>

            <template v-for="grp in filteredGroups" :key="grp.groupName || '__default'">
              <div v-if="grp.groupName" class="ff-pop-group-label">{{ grp.groupName }}</div>
              <button
                v-for="opt in grp.items"
                :key="opt.value"
                type="button"
                class="ff-pop-item"
                :class="{ 'is-checked': isOptionChecked(activeDim.key, opt.value) }"
                :title="opt.hint || opt.label"
                @click="toggleOption(activeDim, opt.value)"
              >
                <span class="ff-check-box" aria-hidden="true">
                  <svg
                    v-if="isOptionChecked(activeDim.key, opt.value)"
                    width="10"
                    height="10"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="3"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                </span>
                <span class="ff-opt-label">{{ opt.label }}</span>
                <span v-if="typeof opt.count === 'number'" class="ff-opt-count">{{ opt.count }}</span>
              </button>
            </template>
          </div>
        </template>

        <!-- 底部附加操作槽（例如分组/平铺切换）与一键重置 -->
        <div v-if="$slots.extra || totalSelectedCount > 0" class="ff-pop-footer">
          <div v-if="$slots.extra" class="ff-extra-slot">
            <slot name="extra" />
          </div>
          <button
            v-if="totalSelectedCount > 0"
            type="button"
            class="ff-reset-btn"
            @click="clearAll"
          >
            重置筛选 ({{ totalSelectedCount }})
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 统一单入口紧凑多维筛选组件（FacetFilterBar v1.1）：
 * - 外部仅保留「左侧主范围胶囊」+「右侧单个筛选按钮」，严格 30px 等高单行不折行
 * - 点击「筛选」在单一浮层内切换「格式 / 目录」等多维度多选条件与视图开关，彻底消除多按钮杂乱与错位
 */
import { computed, ref } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import type {
  ActiveFacetValues,
  FacetDimension,
  FacetOptionItem,
  FacetScopeItem
} from "./facetFilterTypes.js";

const props = withDefaults(
  defineProps<{
    scopes?: FacetScopeItem[];
    activeScope?: string;
    facets: FacetDimension[];
    modelValue: ActiveFacetValues;
  }>(),
  {
    scopes: () => [],
    activeScope: "all"
  }
);

const emit = defineEmits<{
  (e: "update:activeScope", scope: string): void;
  (e: "update:modelValue", next: ActiveFacetValues): void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const activeDimKey = ref("");
const facetKeyword = ref("");

const currentDimKey = computed(() => {
  if (activeDimKey.value && props.facets.some((d) => d.key === activeDimKey.value)) {
    return activeDimKey.value;
  }
  return props.facets[0]?.key || "";
});

const activeDim = computed(() => props.facets.find((d) => d.key === currentDimKey.value) || null);

const totalSelectedCount = computed(() =>
  props.facets.reduce((sum, dim) => sum + (props.modelValue[dim.key]?.length || 0), 0)
);

const triggerLabel = computed(() =>
  totalSelectedCount.value > 0 ? `筛选 · ${totalSelectedCount.value}` : "筛选"
);

function getSelected(key: string): string[] {
  return props.modelValue[key] || [];
}

function isOptionChecked(key: string, val: string): boolean {
  return getSelected(key).includes(val);
}

function togglePanel() {
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    facetKeyword.value = "";
    if (!activeDimKey.value && props.facets.length > 0) {
      activeDimKey.value = props.facets[0].key;
    }
  }
}

function switchDim(key: string) {
  activeDimKey.value = key;
  facetKeyword.value = "";
}

function toggleOption(dim: FacetDimension, value: string) {
  const current = getSelected(dim.key);
  const exists = current.includes(value);
  let nextList: string[];

  if (dim.multiple === false) {
    nextList = exists ? [] : [value];
  } else {
    nextList = exists ? current.filter((v) => v !== value) : [...current, value];
  }

  emit("update:modelValue", {
    ...props.modelValue,
    [dim.key]: nextList
  });
}

function clearAll() {
  const cleared: ActiveFacetValues = {};
  for (const dim of props.facets) {
    cleared[dim.key] = [];
  }
  emit("update:modelValue", cleared);
  isOpen.value = false;
}

const filteredGroups = computed<Array<{ groupName: string; items: FacetOptionItem[] }>>(() => {
  const dim = activeDim.value;
  if (!dim) return [];
  const kw = facetKeyword.value.trim().toLowerCase();
  const matched = kw
    ? dim.options.filter(
        (o) =>
          o.label.toLowerCase().includes(kw) ||
          (o.hint && o.hint.toLowerCase().includes(kw)) ||
          (o.group && o.group.toLowerCase().includes(kw))
      )
    : dim.options;

  const groups: Array<{ groupName: string; items: FacetOptionItem[] }> = [];
  const map = new Map<string, FacetOptionItem[]>();

  for (const item of matched) {
    const g = item.group || "";
    let bucket = map.get(g);
    if (!bucket) {
      bucket = [];
      map.set(g, bucket);
      groups.push({ groupName: g, items: bucket });
    }
    bucket.push(item);
  }
  return groups;
});

function onDocPointerDown(e: MouseEvent) {
  if (!isOpen.value) return;
  const target = e.target as Node | null;
  if (rootRef.value && target && !rootRef.value.contains(target)) {
    isOpen.value = false;
  }
}

function onDocKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && isOpen.value) {
    isOpen.value = false;
  }
}

useActiveDomListeners(() => {
  document.addEventListener("mousedown", onDocPointerDown);
  document.addEventListener("keydown", onDocKeyDown);
  return () => {
    document.removeEventListener("mousedown", onDocPointerDown);
    document.removeEventListener("keydown", onDocKeyDown);
    isOpen.value = false;
  };
});
</script>

<style scoped>
.ff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: nowrap;
  position: relative;
  min-width: 0;
}

.ff-scopes {
  height: 30px;
  display: flex;
  align-items: center;
  background: var(--bg-subtle, #f3f4f6);
  border: 1px solid var(--border, #e6e8ec);
  border-radius: 8px;
  padding: 2px;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.ff-scopes::-webkit-scrollbar {
  display: none;
}

.ff-scope-btn {
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-2, #585e6a);
  font-size: 11.5px;
  font-family: inherit;
  padding: 0 5px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2.5px;
  flex: 1 0 auto;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.ff-scope-btn:hover {
  color: var(--text-1, #121721);
}

.ff-scope-btn.is-active {
  background: var(--bg-canvas, #ffffff);
  color: var(--text-1, #121721);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(18, 23, 33, 0.06);
}

.ff-scope-btn.is-danger {
  color: var(--danger-text, #9e2222);
}

.ff-scope-count {
  font-size: 10.5px;
  opacity: 0.72;
}

/* 定位上下文交由整行 .ff-bar 承接，防止窄栏下向左侧溢出被 list-pane 裁切 */
.ff-popover-anchor {
  position: static;
  flex: none;
}

.ff-unified-btn {
  height: 30px;
  min-width: 74px;
  border: 1px solid var(--border, #e6e8ec);
  background: var(--bg-canvas, #ffffff);
  color: var(--text-2, #585e6a);
  border-radius: 8px;
  padding: 0 9px;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.ff-unified-btn:hover,
.ff-unified-btn.is-open {
  border-color: var(--border-strong, #d3d6de);
  color: var(--text-1, #121721);
  background: var(--bg-subtle, #f3f4f6);
}

.ff-unified-btn.is-selected {
  background: var(--btn-ink, #161d29);
  border-color: var(--btn-ink, #161d29);
  color: #ffffff;
  font-weight: 500;
}

.ff-clear-inline {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  margin-left: 1px;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1;
  opacity: 0.85;
}

.ff-clear-inline:hover {
  background: rgba(255, 255, 255, 0.24);
  opacity: 1;
}

.ff-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: min(304px, 100%);
  max-width: 100%;
  box-sizing: border-box;
  background: var(--bg-canvas, #ffffff);
  border: 1px solid var(--border-strong, #d3d6de);
  border-radius: 10px;
  box-shadow: 0 14px 32px rgba(18, 23, 33, 0.14);
  z-index: 35;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.ff-dim-tabs {
  display: flex;
  border-bottom: 1px solid var(--border, #e6e8ec);
  background: var(--bg-sidebar, #f7f7f8);
  padding: 4px 4px 0;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}

.ff-dim-tabs::-webkit-scrollbar {
  display: none;
}

.ff-dim-tab {
  flex: 1 0 auto;
  height: 28px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--text-2, #585e6a);
  font-size: 11.5px;
  font-family: inherit;
  padding: 0 5px;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.ff-dim-tab.is-active {
  color: var(--text-1, #121721);
  font-weight: 600;
  border-bottom-color: var(--btn-ink, #161d29);
}

.ff-dim-badge {
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--btn-ink, #161d29);
  color: #ffffff;
  font-size: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ff-pop-search {
  padding: 7px 8px;
  border-bottom: 1px solid var(--border, #e6e8ec);
}

.ff-pop-input {
  width: 100%;
  height: 28px;
  border: 1px solid var(--border, #e6e8ec);
  border-radius: 6px;
  padding: 0 8px;
  font-size: 12px;
  font-family: inherit;
  color: var(--text-1, #121721);
  background: var(--bg-list, #fcfcfd);
}

.ff-pop-input:focus {
  outline: none;
  border-color: var(--btn-ink, #161d29);
}

.ff-pop-list {
  max-height: 228px;
  overflow-y: auto;
  padding: 5px;
}

.ff-pop-list::-webkit-scrollbar {
  width: 4px;
}

.ff-pop-list::-webkit-scrollbar-track {
  background: transparent;
}

.ff-pop-list::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.ff-pop-list:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.18);
}

.ff-pop-group-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-3, #8c929f);
  padding: 5px 7px 3px;
}

.ff-pop-item {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-1, #121721);
  border-radius: 6px;
  padding: 5px 7px;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 7px;
  text-align: left;
}

.ff-pop-item:hover {
  background: var(--bg-subtle, #f3f4f6);
}

.ff-check-box {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid var(--border-strong, #d3d6de);
  background: var(--bg-canvas, #ffffff);
  display: inline-grid;
  place-items: center;
  flex: none;
  color: #ffffff;
}

.ff-pop-item.is-checked .ff-check-box {
  background: var(--btn-ink, #161d29);
  border-color: var(--btn-ink, #161d29);
}

.ff-opt-label {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ff-opt-count {
  flex: none;
  font-size: 11px;
  color: var(--text-3, #8c929f);
}

.ff-pop-empty {
  padding: 14px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--text-3, #8c929f);
}

.ff-pop-footer {
  border-top: 1px solid var(--border, #e6e8ec);
  padding: 6px 8px;
  background: var(--bg-list, #fcfcfd);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 6px;
}

.ff-extra-slot {
  display: flex;
  align-items: center;
}

.ff-reset-btn {
  margin-left: auto;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-2, #585e6a);
  font-size: 11.5px;
  font-family: inherit;
  padding: 0 6px;
  cursor: pointer;
  border-radius: 5px;
}

.ff-reset-btn:hover {
  background: var(--bg-hover, #eceef1);
  color: var(--text-1, #121721);
}
</style>
