<template>
  <aside class="list-pane">
    <div class="list-toolbar">
      <div class="search-row">
        <div class="search-box">
          <span class="search-icon"><LineIcon name="search" :size="14" /></span>
          <input
            :value="query"
            class="input"
            :class="{ 'has-clear': Boolean(query) }"
            placeholder="搜索经验笔记..."
            @compositionstart="isComposing = true"
            @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
            @input="onQueryInput(($event.target as HTMLInputElement).value)"
            @keydown.enter="onEnterSearch"
          />
          <button
            v-if="query"
            type="button"
            class="search-clear-btn"
            title="清空搜索"
            @click="clearSearch"
          >
            <LineIcon name="x" :size="12" />
          </button>
        </div>
        <button type="button" class="btn btn-primary notes-new-btn" @click="emit('create')">
          <LineIcon name="plus" :size="14" />
          <span>新建</span>
        </button>
      </div>

      <FacetFilterBar
        v-model:active-scope="topic"
        v-model="selectedFacets"
        :scopes="TOPIC_SCOPE_ITEMS"
        :facets="noteFacets"
      >
        <template #extra>
          <div class="notes-pop-modes" role="group" aria-label="列表分组方式">
            <span class="notes-pop-label">视图</span>
            <button
              v-for="m in GROUP_MODE_OPTIONS"
              :key="m.value"
              type="button"
              class="view-switch-inline"
              :class="{ 'is-active': groupMode === m.value }"
              :data-tip="m.tip"
              @click="groupMode = m.value"
            >
              <span>{{ m.label }}</span>
            </button>
          </div>
        </template>
      </FacetFilterBar>
    </div>

    <div class="list-scroll">
      <template v-if="listLoading && notes.length === 0">
        <div v-for="n in 5" :key="`sk-${n}`" class="item-card agent-skeleton-card flat-row" aria-hidden="true">
          <div class="card-top">
            <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '46%' : '60%' }" />
            <div class="mv-sk mv-sk-pill" />
          </div>
          <div class="mv-sk mv-sk-path" :style="{ width: n % 3 === 0 ? '52%' : '40%' }" />
          <div class="mv-sk mv-sk-path" :style="{ width: n % 2 === 0 ? '86%' : '74%' }" />
        </div>
      </template>

      <template v-else>
        <div v-if="groupMode !== 'flat' && filteredNotes.length > 0" class="group-summary-bar">
          <span>{{ groupedSections.length }} 个{{ groupMode === 'domain' ? '端层' : '分组' }} · {{ filteredNotes.length }} 篇</span>
          <div class="summary-actions">
            <button
              v-if="groupedSections.length > 1"
              type="button"
              class="link-action-btn"
              @click="toggleAllGroups"
            >
              {{ allGroupsExpanded ? '全部收起' : '全部展开' }}
            </button>
          </div>
        </div>

        <div v-if="filteredNotes.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="book" :size="22" /></div>
          <div>暂无匹配的经验笔记</div>
          <button v-if="hasAnyFilterActive" type="button" class="btn btn-sm" @click="resetAllFilters">
            清除筛选条件
          </button>
        </div>

        <template v-else-if="groupMode === 'flat'">
          <div
            v-for="n in filteredNotes"
            :key="n.id"
            class="item-card note-card flat-row"
            :class="{ selected: selectedId === n.id }"
            :title="n.id"
            @click="emit('select', n.id)"
          >
            <div class="card-top">
              <div class="card-title">{{ n.title }}</div>
              <span v-if="n.hasSensitiveHint" class="badge warn">含敏感提示</span>
              <span v-else class="badge">{{ formatNoteTopic(n.topic) }}</span>
            </div>
            <div class="note-card-meta">
              <span class="note-pill is-domain" :data-domain="n.domain || 'engineering'">
                {{ formatNoteDomain(n.domain) }}
              </span>
              <template v-if="n.projects && n.projects.length > 0">
                <span v-for="proj in n.projects" :key="proj" class="note-pill is-project">{{ proj }}</span>
              </template>
              <span v-if="n.stack && n.stack.length > 0" class="note-card-stack">
                {{ n.stack.slice(0, 3).join(' · ') }}
              </span>
            </div>
            <div class="meta-line">{{ n.summary }}</div>
          </div>
        </template>

        <template v-else>
          <CollapsibleFolderSection
            v-for="section in groupedSections"
            :key="section.key"
            :title="section.title"
            :hint="section.hint"
            :count="section.items.length"
            :badge-text="section.badgeText"
            :badge-tone="section.badgeTone"
            :expanded="isSectionExpanded(section.key)"
            :constrain-height="section.items.length > 8"
            :max-body-height="340"
            @toggle="toggleSection(section.key)"
          >
            <div
              v-for="n in section.items"
              :key="`${section.key}::${n.id}`"
              class="item-card note-card note-card-in-group"
              :class="{ selected: selectedId === n.id }"
              :title="n.id"
              @click="emit('select', n.id)"
            >
              <div class="card-top">
                <div class="card-title">{{ n.title }}</div>
                <span v-if="n.hasSensitiveHint" class="badge warn">含敏感提示</span>
                <span v-else class="badge">{{ formatNoteTopic(n.topic) }}</span>
              </div>
              <div
                v-if="
                  groupMode !== 'domain' ||
                  (groupMode !== 'project' && n.projects && n.projects.length > 0) ||
                  (n.stack && n.stack.length > 0)
                "
                class="note-card-meta"
              >
                <span
                  v-if="groupMode !== 'domain'"
                  class="note-pill is-domain"
                  :data-domain="n.domain || 'engineering'"
                >
                  {{ formatNoteDomain(n.domain) }}
                </span>
                <template v-if="groupMode !== 'project' && n.projects && n.projects.length > 0">
                  <span v-for="proj in n.projects" :key="proj" class="note-pill is-project">{{ proj }}</span>
                </template>
                <span v-if="n.stack && n.stack.length > 0" class="note-card-stack">
                  {{ n.stack.slice(0, 3).join(' · ') }}
                </span>
              </div>
              <div class="meta-line">{{ n.summary }}</div>
            </div>
          </CollapsibleFolderSection>
        </template>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 经验笔记左侧列表栏：搜索框（含输入法合成与 180ms 防抖）、体裁/四维 facet 筛选、分组视图切换，
 * 以及按端层/项目吸顶分组或平铺的笔记卡片列表。
 *
 * 筛选状态（query/topic/groupMode/facets/expandedGroups）以 v-model 形式由外壳持有并持久化；
 * 本组件只负责派生数据（筛选、分组、facet 候选）与分组自动展开。数据加载由外壳完成，
 * 搜索词变化时通过 `search` 事件通知外壳重新拉取列表。
 */
import type { NoteMeta } from "@myvibe/core";
import { NOTE_DOMAINS } from "@myvibe/core/browser";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { NotesGroupMode } from "../../../../shared/uiSessionState.js";
import { formatNoteDomain, formatNoteTopic } from "../../utils/i18nLabels.js";
import CollapsibleFolderSection from "../common/CollapsibleFolderSection.vue";
import FacetFilterBar from "../common/FacetFilterBar.vue";
import type { ActiveFacetValues, FacetScopeItem } from "../common/facetFilterTypes.js";
import LineIcon from "../icons/LineIcon.vue";
import {
  buildNoteFacets,
  filterByTopic,
  filterNotesByFacets,
  findGroupKeysForNote,
  groupNotes,
  isFilteringActive
} from "./notesFilter.js";

const props = defineProps<{
  notes: NoteMeta[];
  listLoading: boolean;
  selectedId: string | null;
}>();

const emit = defineEmits<{
  (e: "select", id: string): void;
  (e: "create"): void;
  /** 搜索词已提交（防抖/回车/清空/重置筛选），外壳应按当前 query 重新拉取列表 */
  (e: "search"): void;
}>();

const query = defineModel<string>("query", { required: true });
const topic = defineModel<string>("topic", { required: true });
const groupMode = defineModel<NotesGroupMode>("groupMode", { required: true });
const selectedFacets = defineModel<ActiveFacetValues>("selectedFacets", { required: true });
const expandedGroups = defineModel<Set<string>>("expandedGroups", { required: true });
/** 是否已完成首次「默认全展开」初始化（决定 expandedGroups 是否需要持久化） */
const groupsInitialized = defineModel<boolean>("groupsInitialized", { required: true });

const GROUP_MODE_OPTIONS: ReadonlyArray<{ value: NotesGroupMode; label: string; tip: string }> = [
  { value: "domain", label: "端层", tip: "按前端、后端、全栈等技术端层分组" },
  { value: "project", label: "项目", tip: "按专属项目与跨项目通用分组" },
  { value: "flat", label: "平铺", tip: "直接平铺列出全部笔记" }
];

const TOPIC_SCOPE_ITEMS: FacetScopeItem[] = [
  { value: "", label: "全部" },
  { value: "prefs", label: "偏好" },
  { value: "pitfalls", label: "避坑" },
  { value: "patterns", label: "方案" },
  { value: "refs", label: "档案" }
];

const isComposing = ref(false);
let searchTimer: number | undefined;

const topicFilteredNotes = computed(() => filterByTopic(props.notes, topic.value));
const noteFacets = computed(() =>
  buildNoteFacets(topicFilteredNotes.value, selectedFacets.value, NOTE_DOMAINS, formatNoteDomain)
);
const filteredNotes = computed(() => filterNotesByFacets(topicFilteredNotes.value, selectedFacets.value));
const groupedSections = computed(() =>
  groupNotes(filteredNotes.value, groupMode.value, NOTE_DOMAINS, formatNoteDomain)
);
const isActivelyFiltering = computed(() => isFilteringActive(query.value, selectedFacets.value));
const hasAnyFilterActive = computed(() => Boolean(topic.value) || isActivelyFiltering.value);

/** 分组变化时维护展开集合：首次全展开；新分组模式首次出现全展开；选中笔记所在分组自动展开 */
watch(
  [groupedSections, () => props.selectedId, isActivelyFiltering],
  ([sections]) => {
    if (sections.length === 0) return;
    if (!groupsInitialized.value) {
      groupsInitialized.value = true;
      expandedGroups.value = new Set(sections.map((s) => s.key));
      return;
    }
    const next = new Set(expandedGroups.value);
    let changed = false;
    const modePrefix = `${groupMode.value}:`;
    if (![...next].some((k) => k.startsWith(modePrefix))) {
      for (const s of sections) {
        if (!next.has(s.key)) {
          next.add(s.key);
          changed = true;
        }
      }
    }
    if (props.selectedId) {
      for (const k of findGroupKeysForNote(sections, props.selectedId)) {
        if (!next.has(k)) {
          next.add(k);
          changed = true;
        }
      }
    }
    if (changed) expandedGroups.value = next;
  },
  { immediate: true }
);

function isSectionExpanded(key: string): boolean {
  if (isActivelyFiltering.value) return true;
  return expandedGroups.value.has(key);
}

function toggleSection(key: string) {
  const next = new Set(expandedGroups.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedGroups.value = next;
}

const allGroupsExpanded = computed(
  () => groupedSections.value.length > 0 && groupedSections.value.every((s) => isSectionExpanded(s.key))
);

function toggleAllGroups() {
  const next = new Set(expandedGroups.value);
  const collapse = allGroupsExpanded.value;
  for (const s of groupedSections.value) {
    if (collapse) next.delete(s.key);
    else next.add(s.key);
  }
  expandedGroups.value = next;
}

function clearSearchTimer() {
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = undefined;
}

/** 清空体裁、四维筛选与搜索词 */
function resetAllFilters() {
  clearSearchTimer();
  isComposing.value = false;
  topic.value = "";
  selectedFacets.value = { domain: [], project: [], stack: [], tag: [] };
  if (query.value.trim()) {
    query.value = "";
    emit("search");
  }
}

function onQueryInput(val: string) {
  query.value = val;
  if (isComposing.value) return;
  clearSearchTimer();
  searchTimer = window.setTimeout(() => emit("search"), 180);
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  query.value = val;
  clearSearchTimer();
  emit("search");
}

function clearSearch() {
  clearSearchTimer();
  isComposing.value = false;
  query.value = "";
  emit("search");
}

function onEnterSearch() {
  if (isComposing.value) return;
  clearSearchTimer();
  emit("search");
}

onBeforeUnmount(clearSearchTimer);
</script>

<style scoped>
.notes-new-btn {
  min-width: 74px;
  height: 34px;
  padding: 0 10px;
  justify-content: center;
  flex: none;
}

.notes-pop-modes {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.notes-pop-label {
  font-size: 11px;
  color: var(--text-3);
  margin-right: 3px;
  white-space: nowrap;
}

.note-card-in-group {
  margin-bottom: 6px;
}

.note-card-in-group:last-child {
  margin-bottom: 2px;
}

.note-card-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
}

.note-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.note-pill.is-domain {
  background: #eff4ff;
  color: #1d4ed8;
  border: 1px solid #dbeafe;
}

.note-pill.is-domain[data-domain="backend"] {
  background: #ecfdf5;
  color: #047857;
  border-color: #d1fae5;
}

.note-pill.is-domain[data-domain="fullstack"] {
  background: #f5f3ff;
  color: #6d28d9;
  border-color: #ede9fe;
}

.note-pill.is-domain[data-domain="mobile"] {
  background: #fff7ed;
  color: #c2410c;
  border-color: #ffedd5;
}

.note-pill.is-domain[data-domain="desktop"] {
  background: #f0f9ff;
  color: #0369a1;
  border-color: #e0f2fe;
}

.note-pill.is-domain[data-domain="ai"] {
  background: #fdf2f8;
  color: #be185d;
  border-color: #fce7f3;
}

.note-pill.is-domain[data-domain="engineering"] {
  background: var(--bg-subtle);
  color: var(--text-2);
  border-color: var(--border);
}

.note-pill.is-domain[data-domain="personal"] {
  background: #fefce8;
  color: #a16207;
  border-color: #fef08a;
}

.note-pill.is-project {
  background: var(--btn-ink);
  color: #ffffff;
  border: 1px solid var(--btn-ink);
  font-weight: 600;
}

.note-card-stack {
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
</style>
