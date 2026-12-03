<template>
  <div ref="rootRef" class="ff-bar">
    <!-- 主范围分段胶囊（例如：全部 / 本地 / 外链） -->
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

    <!-- 多维下拉触发胶囊（格式 / 目录等，平时仅占单行极小宽度，点击展开浮层） -->
    <div class="ff-triggers">
      <div
        v-for="dim in facets"
        :key="dim.key"
        class="ff-popover-anchor"
      >
        <button
          type="button"
          class="ff-trigger-btn"
          :class="{ 'is-selected': getSelected(dim.key).length > 0, 'is-open': openKey === dim.key }"
          @click="togglePopover(dim.key)"
        >
          <span class="ff-trigger-label">{{ formatTriggerText(dim) }}</span>
          <span
            v-if="getSelected(dim.key).length > 0"
            class="ff-clear-inline"
            title="清除此筛选"
            @click.stop="clearDimension(dim.key)"
          >
            ×
          </span>
          <svg
            v-else
            class="ff-chevron"
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>

        <!-- 浮动筛选面板：自动对齐窄栏防裁切 -->
        <div v-if="openKey === dim.key" class="ff-popover" role="dialog">
          <div v-if="dim.searchable || dim.options.length > 7" class="ff-pop-search">
            <input
              v-model="facetKeyword"
              type="text"
              class="ff-pop-input"
              :placeholder="dim.searchPlaceholder || `筛选${dim.label}...`"
            />
          </div>

          <div class="ff-pop-list">
            <div v-if="getFilteredGroups(dim).length === 0" class="ff-pop-empty">无匹配项</div>

            <template v-for="grp in getFilteredGroups(dim)" :key="grp.groupName || '__default'">
              <div v-if="grp.groupName" class="ff-pop-group-label">{{ grp.groupName }}</div>
              <button
                v-for="opt in grp.items"
                :key="opt.value"
                type="button"
                class="ff-pop-item"
                :class="{ 'is-checked': isOptionChecked(dim.key, opt.value) }"
                :title="opt.hint || opt.label"
                @click="toggleOption(dim, opt.value)"
              >
                <span class="ff-check-box" aria-hidden="true">
                  <svg
                    v-if="isOptionChecked(dim.key, opt.value)"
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

          <div v-if="getSelected(dim.key).length > 0" class="ff-pop-footer">
            <button type="button" class="ff-reset-btn" @click="clearDimension(dim.key)">
              重置{{ dim.label }}（已选 {{ getSelected(dim.key).length }}）
            </button>
          </div>
        </div>
      </div>

      <!-- 右侧扩展插槽（例如：分组/平铺切换按钮） -->
      <div v-if="$slots.extra" class="ff-extra">
        <slot name="extra" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 可复用紧凑多维筛选栏（FacetFilterBar）：
 * 专为窄侧栏（260px~360px）与高密度工作台设计，将「主范围切换 + 多维浮层多选筛选 + 视图切换」收敛于紧凑空间，
 * 既能清晰过滤格式与来源目录，又彻底避免多排平铺标签造成的界面拥挤。
 */
import { onBeforeUnmount, onMounted, ref } from "vue";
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
const openKey = ref<string | null>(null);
const facetKeyword = ref("");

function getSelected(key: string): string[] {
  return props.modelValue[key] || [];
}

function isOptionChecked(key: string, val: string): boolean {
  return getSelected(key).includes(val);
}

function formatTriggerText(dim: FacetDimension): string {
  const selected = getSelected(dim.key);
  if (selected.length === 0) return dim.label;
  const firstOpt = dim.options.find((o) => o.value === selected[0]);
  const firstName = firstOpt ? firstOpt.label : selected[0];
  if (selected.length === 1) {
    return firstName.length > 7 ? `${firstName.slice(0, 6)}…` : firstName;
  }
  return `${firstName.slice(0, 4)} +${selected.length - 1}`;
}

function togglePopover(key: string) {
  if (openKey.value === key) {
    openKey.value = null;
  } else {
    openKey.value = key;
    facetKeyword.value = "";
  }
}

function toggleOption(dim: FacetDimension, value: string) {
  const current = getSelected(dim.key);
  const exists = current.includes(value);
  let nextList: string[];

  if (dim.multiple === false) {
    nextList = exists ? [] : [value];
    openKey.value = null;
  } else {
    nextList = exists ? current.filter((v) => v !== value) : [...current, value];
  }

  emit("update:modelValue", {
    ...props.modelValue,
    [dim.key]: nextList
  });
}

function clearDimension(key: string) {
  emit("update:modelValue", {
    ...props.modelValue,
    [key]: []
  });
  if (openKey.value === key) {
    openKey.value = null;
  }
}

function getFilteredGroups(dim: FacetDimension): Array<{ groupName: string; items: FacetOptionItem[] }> {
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
}

function onDocPointerDown(e: MouseEvent) {
  if (!openKey.value) return;
  const target = e.target as Node | null;
  if (rootRef.value && target && !rootRef.value.contains(target)) {
    openKey.value = null;
  }
}

function onDocKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && openKey.value) {
    openKey.value = null;
  }
}

onMounted(() => {
  document.addEventListener("mousedown", onDocPointerDown);
  document.addEventListener("keydown", onDocKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener("mousedown", onDocPointerDown);
  document.removeEventListener("keydown", onDocKeyDown);
});
</script>

<style scoped>
.ff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  position: relative;
}

.ff-scopes {
  display: inline-flex;
  align-items: center;
  background: var(--bg-subtle, #f3f4f6);
  border: 1px solid var(--border, #e6e8ec);
  border-radius: 7px;
  padding: 2px;
  gap: 1px;
  flex: none;
}

.ff-scope-btn {
  height: 23px;
  border: none;
  background: transparent;
  color: var(--text-2, #585e6a);
  font-size: 11.5px;
  font-family: inherit;
  padding: 0 7px;
  border-radius: 5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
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
  box-shadow: 0 1px 2px rgba(18, 23, 33, 0.07);
}

.ff-scope-btn.is-danger {
  color: var(--danger-text, #9e2222);
}

.ff-scope-count {
  font-size: 10.5px;
  opacity: 0.72;
}

.ff-triggers {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
}

.ff-popover-anchor {
  position: relative;
}

.ff-trigger-btn {
  height: 26px;
  border: 1px solid var(--border, #e6e8ec);
  background: var(--bg-canvas, #ffffff);
  color: var(--text-2, #585e6a);
  border-radius: 7px;
  padding: 0 8px;
  font-size: 11.5px;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.ff-trigger-btn:hover,
.ff-trigger-btn.is-open {
  border-color: var(--border-strong, #d3d6de);
  color: var(--text-1, #121721);
  background: var(--bg-subtle, #f3f4f6);
}

.ff-trigger-btn.is-selected {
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
  border-radius: 999px;
  font-size: 12px;
  line-height: 1;
  opacity: 0.85;
}

.ff-clear-inline:hover {
  background: rgba(255, 255, 255, 0.22);
  opacity: 1;
}

.ff-chevron {
  opacity: 0.7;
}

.ff-popover {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  width: 224px;
  background: var(--bg-canvas, #ffffff);
  border: 1px solid var(--border-strong, #d3d6de);
  border-radius: 10px;
  box-shadow: 0 12px 28px rgba(18, 23, 33, 0.14);
  z-index: 30;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.ff-pop-search {
  padding: 7px 8px;
  border-bottom: 1px solid var(--border, #e6e8ec);
}

.ff-pop-input {
  width: 100%;
  height: 27px;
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
  max-height: 236px;
  overflow-y: auto;
  padding: 5px;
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
  padding: 5px 8px;
  background: var(--bg-list, #fcfcfd);
}

.ff-reset-btn {
  width: 100%;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-2, #585e6a);
  font-size: 11.5px;
  font-family: inherit;
  cursor: pointer;
  border-radius: 5px;
}

.ff-reset-btn:hover {
  background: var(--bg-hover, #eceef1);
  color: var(--text-1, #121721);
}

.ff-extra {
  display: inline-flex;
  align-items: center;
}
</style>
