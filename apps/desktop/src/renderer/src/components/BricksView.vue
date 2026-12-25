<template>
  <div ref="rootRef" class="split-pane" :class="{ 'has-detail': Boolean(detail || creating) }">
    <aside class="list-pane">
      <div class="list-toolbar">
        <div class="search-row">
          <div class="search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              :value="query"
              class="input"
              placeholder="搜索代码轮子..."
              @compositionstart="isComposing = true"
              @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
              @input="onQueryInput(($event.target as HTMLInputElement).value)"
              @keydown.enter="onEnterSearch"
            />
          </div>
          <button type="button" class="btn btn-primary" @click="startNew">
            <LineIcon name="plus" :size="14" />
            <span>新建</span>
          </button>
        </div>

        <div v-if="knownCategories.length > 0" class="chips">
          <button type="button" class="chip" :class="{ active: category === '' }" @click="setCategory('')">
            全部
          </button>
          <button
            v-for="cat in knownCategories"
            :key="cat.key"
            type="button"
            class="chip"
            :class="{ active: category === cat.key }"
            @click="setCategory(cat.key)"
          >
            {{ cat.label }}
          </button>
        </div>
      </div>

      <div ref="listScrollRef" class="list-scroll">
        <template v-if="listLoading && bricks.length === 0">
          <div v-for="n in 5" :key="`sk-${n}`" class="item-card agent-skeleton-card" aria-hidden="true">
            <div class="card-top">
              <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '44%' : '58%' }" />
              <div class="mv-sk mv-sk-pill" />
            </div>
            <div class="mv-sk mv-sk-path" :style="{ width: n % 3 === 0 ? '62%' : '48%' }" />
            <div class="mv-sk mv-sk-path" :style="{ width: n % 2 === 0 ? '84%' : '72%' }" />
          </div>
        </template>
        <div v-else-if="bricks.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="blocks" :size="22" /></div>
          <div>暂无匹配的代码轮子</div>
        </div>
        <div
          v-for="b in bricks"
          :key="b.id"
          class="item-card"
          :class="{ selected: selectedId === b.id }"
          @click="selectBrick(b.id)"
        >
          <div class="card-top">
            <div class="card-title">{{ b.title || b.name }}</div>
            <span v-if="b.hasSensitiveHint" class="badge warn">含敏感提示</span>
            <span v-else class="badge">v{{ b.version }}</span>
          </div>
          <div class="meta-line">{{ b.id }} · {{ (b.stack || []).join(" / ") || b.categoryLabel }}</div>
          <div class="meta-line">{{ b.summary }}</div>
        </div>
      </div>
    </aside>

    <PaneResizer
      storage-key="myvibe:pane-width:bricks"
      :default-width="332"
      :min-width="240"
      :max-width="580"
    />

    <section class="detail-pane">
      <BrickEditorPane
        v-if="creating"
        :key="editorKey"
        v-model:origin-draft="originDraft"
        :form="form"
        @save="submitBrick(false)"
        @cancel="creating = false"
        @notify="notify"
      />
      <BrickDetailPane
        v-else-if="detail"
        v-model:origin-compare-open="originCompareOpen"
        v-model:view-file-tab="viewFileTab"
        :detail="detail"
        :origin-status="originStatus"
        :origin-pulling="originPulling"
        :referencing-notes="referencingNotes"
        @back="clearSelection"
        @edit="editCurrent"
        @remove="removeBrick"
        @pull-origin="pullFromOrigin(false)"
        @jump-note="(id) => emit('jump-note', id)"
        @notify="notify"
      />
      <div v-else class="empty-state">
        <div class="empty-icon-well"><LineIcon name="blocks" :size="22" /></div>
        <div>从左侧选择一个代码轮子查看说明与源码</div>
      </div>
    </section>

    <!-- 本地软警告二次确认弹窗 -->
    <div v-if="pendingWarnings.length > 0" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--warn-text)">检测到疑似敏感信息（软警告）</h3>
        <div class="alert-box warn">
          <div v-for="(w, idx) in pendingWarnings" :key="idx">
            • {{ w.label }}：{{ formatSecurityRule(w.rule) }}（{{ w.sample }}）
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 14px">
          本地开发调试可确认后继续保存（将自动标记为“对外导出前需处理”）。确认仍保存到本地吗？
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px">
          <button type="button" class="btn" @click="pendingWarnings = []">
            {{ pendingAction === "pull" ? "取消同步" : "返回脱敏" }}
          </button>
          <button type="button" class="btn btn-warn" @click="confirmPendingWarnings">
            {{ pendingAction === "pull" ? "确认仍同步" : "确认仍保存到本地" }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 代码轮子管理视图（外壳）：
 * 持有列表检索 / 分类 / 选中详情 / 新建表单 / 来源绑定草稿等状态与保存、删除、同步来源流程，
 * 具体界面拆分到 bricks/：BrickEditorPane（新建/更新表单）、BrickRepoExtractor（从项目选文件）、
 * BrickDetailPane（详情与投递）、BrickOriginCompare（对比源项目）。
 * 支持实时检索、多文件源码标签页新建/更新（保留已有 stack/tags/aliases）、Markdown 契约预览及软警告放行保存。
 */
import type {
  BrickFileEntry,
  BrickMeta,
  BrickOriginStatus,
  NoteMeta,
  SensitiveWarning
} from "@myvibe/core";
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatSecurityRule } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { getCachedBricks, recordRecentVisit, setCachedBricks } from "../utils/workbenchSwrStore.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import BrickDetailPane from "./bricks/BrickDetailPane.vue";
import BrickEditorPane from "./bricks/BrickEditorPane.vue";
import {
  buildOriginDraftForEdit,
  createEmptyBrickForm,
  splitList,
  type BrickFormState,
  type BrickOriginDraft
} from "./bricks/brickFormUtils.js";
import { useLocalGitRepos } from "./bricks/useLocalGitRepos.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

const props = defineProps<{
  focusTargetId?: string | null;
  focusSeq?: number;
}>();

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "jump-note", id: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const savedBricksState = getUiSessionState().bricks;
let bricksSessionSettled = Boolean(props.focusTargetId || !savedBricksState?.selectedId);

const query = ref(savedBricksState?.query || "");
const isComposing = ref(false);
const category = ref(savedBricksState?.category || "");
const knownCategories = ref<Array<{ key: string; label: string }>>([]);
const bricks = ref<BrickMeta[]>(getCachedBricks() ?? []);
const listLoading = ref(bricks.value.length === 0);
const allNotes = ref<NoteMeta[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: BrickMeta; brickMd: string; files: BrickFileEntry[] } | null>(null);
const creating = ref(false);
/** 每次进入新建/编辑时递增，用 key 重建编辑区以重置其本地 UI 状态 */
const editorKey = ref(0);
const pendingWarnings = ref<SensitiveWarning[]>([]);
const pendingAction = ref<"submit" | "pull">("submit");
/** 从本机项目导入时记录的 积木文件 → 源仓相对路径 映射，保存时随 publishBrick 一并登记 */
const originDraft = ref<BrickOriginDraft | null>(null);
const originStatus = ref<BrickOriginStatus | null>(null);
const originCompareOpen = ref(false);
const originPulling = ref(false);
const viewFileTab = ref(savedBricksState?.viewFileTab || "__all__");
const form = reactive<BrickFormState>(createEmptyBrickForm());
const { ensureLoaded: ensureLocalReposLoaded } = useLocalGitRepos();
let searchTimer: number | undefined;
/** 详情请求序号：快速连点时仅最后一次请求的结果生效 */
let selectSeq = 0;

const rootRef = ref<HTMLElement | null>(null);
const listScrollRef = ref<HTMLElement | null>(null);
const detailScrollRef = ref<HTMLElement | null>(null);

useScrollAnchor("bricks:list", listScrollRef);
useScrollAnchor(
  () => `bricks:detail:${selectedId.value || ""}:${viewFileTab.value}`,
  detailScrollRef
);

/** 详情滚动容器在子组件内部，随新建/详情/对比分支重建时同步绑定实际滚动元素 */
watch(
  [rootRef, selectedId, detail, creating, originCompareOpen],
  async () => {
    await nextTick();
    detailScrollRef.value =
      rootRef.value?.querySelector<HTMLElement>(".detail-pane .detail-scroll") || null;
  },
  { immediate: true }
);

const referencingNotes = computed(() => {
  if (!detail.value) return [];
  const bid = detail.value.meta.id;
  return allNotes.value.filter((n) => Array.isArray(n.relatedBricks) && n.relatedBricks.includes(bid));
});

function clearSelection() {
  selectSeq += 1; // 作废进行中的详情请求，避免迟到结果把已清空的详情又填回
  detail.value = null;
  selectedId.value = null;
  originStatus.value = null;
  originCompareOpen.value = false;
  viewFileTab.value = "__all__";
}

function onQueryInput(val: string) {
  query.value = val;
  if (isComposing.value) return;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    void reload();
  }, 180);
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  query.value = val;
  if (searchTimer) window.clearTimeout(searchTimer);
  void reload();
}

function onEnterSearch() {
  if (isComposing.value) return;
  if (searchTimer) window.clearTimeout(searchTimer);
  void reload();
}

function setCategory(next: string) {
  category.value = next;
  void reload();
}

async function reloadNotesIndex() {
  try {
    allNotes.value = await window.myvibe.listNotes();
  } catch {
    // 忽略次要反向关联加载异常
  }
}

async function reload() {
  const q = query.value.trim() || undefined;
  const c = category.value || undefined;
  listLoading.value = true;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.listBricks({ query: q, category: c })
  );
  listLoading.value = false;
  if (res) {
    bricks.value = res;
    if (!q && !c) {
      setCachedBricks(res);
      const catMap = new Map<string, string>();
      for (const b of res) {
        if (b.category && !catMap.has(b.category)) {
          catMap.set(b.category, b.categoryLabel || b.category);
        }
      }
      knownCategories.value = [...catMap.entries()].map(([key, label]) => ({ key, label }));
    }
  }
}

async function selectBrick(id: string) {
  creating.value = false;
  viewFileTab.value = "__all__";
  if (selectedId.value !== id) {
    originStatus.value = null;
    originCompareOpen.value = false;
  }
  selectedId.value = id;
  const seq = ++selectSeq;
  void reloadNotesIndex();
  const res = await runWithErrorToast(notify, () => window.myvibe.getBrick(id, true));
  // 请求期间又点了别的积木（或清空了选择）：丢弃过期结果
  if (seq !== selectSeq) return;
  if (res) {
    detail.value = {
      meta: res.meta,
      brickMd: res.brickMd,
      files: res.files || []
    };
    void loadOriginStatus(id);
    recordRecentVisit({
      uid: `brick:${res.meta.id}`,
      kind: "brick",
      id: res.meta.id,
      title: res.meta.title || res.meta.name || res.meta.id,
      sub: res.meta.summary || res.meta.id,
      badge: `v${res.meta.version}`
    });
  }
}

/** 加载积木与本机源码仓的漂移状态（静默，失败不打扰） */
async function loadOriginStatus(id: string) {
  try {
    const status = await window.myvibe.getBrickOriginStatus(id);
    if (selectedId.value !== id) return;
    originStatus.value = status;
    if (!status.linked || !status.hasDrift) originCompareOpen.value = false;
  } catch {
    if (selectedId.value === id) originStatus.value = null;
  }
}

/** 用源项目最新代码覆盖当前积木并升版；命中敏感软警告时转入二次确认 */
async function pullFromOrigin(allowSensitive: boolean) {
  if (!detail.value || originPulling.value) return;
  const id = detail.value.meta.id;
  pendingWarnings.value = [];
  originPulling.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.pullBrickFromOrigin(toIpcPlain({ brickId: id, allowSensitive }))
    );
    if (!res) return;
    if (res.requiresConfirmation) {
      pendingAction.value = "pull";
      pendingWarnings.value = res.securityWarnings || [];
      return;
    }
    if (!res.saved) {
      notify("同步未生效，请重试", true);
      return;
    }
    originCompareOpen.value = false;
    await reload();
    emit("refresh-status");
    await selectBrick(id);
    notify(res.version ? `已同步源项目并升级至 v${res.version}` : "已同步源项目最新代码");
  } finally {
    originPulling.value = false;
  }
}

function confirmPendingWarnings() {
  if (pendingAction.value === "pull") {
    void pullFromOrigin(true);
  } else {
    void submitBrick(true);
  }
}

/** 进入新建/编辑态：重建编辑区（key 递增）并展示 */
function openEditor() {
  editorKey.value += 1;
  creating.value = true;
}

function startNew() {
  originDraft.value = null;
  Object.assign(form, createEmptyBrickForm());
  openEditor();
}

/**
 * 以当前详情为基础进入「更新版本」。
 * 已绑定本机源仓且有漂移时，来源草稿会保留未变更的已绑定文件，避免保存后 brick-origins.json 丢失这些绑定。
 */
async function editCurrent() {
  const current = detail.value;
  if (!current) return;
  const draft = await buildOriginDraftForEdit(originStatus.value, current.files);
  if (detail.value !== current) return; // 等待期间已切换/清空选择
  originDraft.value = draft;
  const m = current.meta;
  form.id = m.id;
  form.categoryLabel = m.categoryLabel || "";
  form.title = m.title || "";
  form.aliasesText = (m.aliases || []).join(", ");
  form.summary = m.summary || "";
  form.stackText = (m.stack || []).join(", ");
  form.tagsText = (m.tags || []).join(", ");
  form.brickMd = current.brickMd;
  form.files =
    current.files.length > 0
      ? current.files.map((f) => ({ path: f.path, content: f.content }))
      : [{ path: "index.ts", content: "" }];
  openEditor();
}

/** 保存（新建/更新）代码轮子；命中敏感软警告且未放行时转入二次确认 */
async function submitBrick(allowSensitive: boolean) {
  pendingWarnings.value = [];
  const filePaths = new Set(form.files.map((f) => f.path.trim()));
  const originLinks = (originDraft.value?.files ?? []).filter((l) => filePaths.has(l.brickPath));
  const origin =
    originDraft.value && originLinks.length > 0
      ? { repoPath: originDraft.value.repoPath, files: originLinks }
      : undefined;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.publishBrick(
      toIpcPlain({
        id: form.id.trim(),
        categoryLabel: form.categoryLabel.trim() || undefined,
        title: form.title.trim() || undefined,
        aliases: splitList(form.aliasesText),
        summary: form.summary.trim(),
        stack: splitList(form.stackText),
        tags: splitList(form.tagsText),
        brickMd: form.brickMd,
        files: form.files.map((f) => ({ path: f.path.trim(), content: f.content })),
        allowSensitive,
        origin
      })
    )
  );
  if (!res) return;

  if (res.requiresConfirmation) {
    pendingAction.value = "submit";
    pendingWarnings.value = res.securityWarnings || [];
    return;
  }

  creating.value = false;
  originDraft.value = null;
  await reload();
  emit("refresh-status");
  if (res.id) await selectBrick(res.id);
  notify(res.hasSensitiveHint ? "代码轮子已保存（含敏感软警告标记）" : "代码轮子已保存到本地");
}

async function removeBrick() {
  if (!detail.value) return;
  const id = detail.value.meta.id;
  const res = await runWithErrorToast(notify, () => window.myvibe.deleteBrick(id));
  if (!res) return;
  clearSelection();
  await reload();
  emit("refresh-status");
  notify("已删除代码轮子");
}

function onBrickKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && creating.value && pendingWarnings.value.length === 0) {
    e.preventDefault();
    void submitBrick(false);
  }
}

watch(
  [() => props.focusTargetId, () => props.focusSeq],
  ([id]) => {
    if (id) {
      bricksSessionSettled = true;
      void selectBrick(id);
    }
  },
  { immediate: true }
);

watch([selectedId, category, viewFileTab, query], ([sid, cat, tab, q]) => {
  if (!bricksSessionSettled) return;
  patchUiSessionState({
    bricks: { selectedId: sid, category: cat, viewFileTab: tab, query: q }
  });
});

/** 仅在本页处于激活态时监听全局键盘（KeepAlive 缓存页不抢 Ctrl+S） */
useActiveDomListeners(() => {
  window.addEventListener("keydown", onBrickKeyDown);
  return () => window.removeEventListener("keydown", onBrickKeyDown);
});

let firstActivation = true;

/** 回到本页：编辑中不动表单，否则静默刷新列表与当前来源状态 */
onActivated(() => {
  if (firstActivation) {
    firstActivation = false;
    return;
  }
  if (creating.value) return;
  void reload();
  if (selectedId.value) void loadOriginStatus(selectedId.value);
});

onMounted(async () => {
  await reload();
  if (!bricksSessionSettled) {
    bricksSessionSettled = true;
    const savedId = savedBricksState?.selectedId;
    if (!props.focusTargetId && selectedId.value === null && savedId) {
      if (bricks.value.some((b) => b.id === savedId)) {
        const wantTab = savedBricksState?.viewFileTab;
        await selectBrick(savedId);
        if (
          wantTab &&
          detail.value &&
          (wantTab === "__all__" || detail.value.files.some((f) => f.path === wantTab))
        ) {
          viewFileTab.value = wantTab;
        }
      } else {
        patchUiSessionState({ bricks: { selectedId: null, viewFileTab: "__all__" } });
      }
    }
  }
  void reloadNotesIndex();
  void ensureLocalReposLoaded();
});

onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});
</script>
