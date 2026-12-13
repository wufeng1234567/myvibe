<template>
  <div class="qn-shell">
    <header class="qn-head">
      <div class="qn-brand" data-tip="存入文件台 / 速记">
        <LineIcon name="file-text" :size="15" />
        <span class="qn-brand-title">随手记</span>
      </div>
      <div class="qn-head-actions">
        <button
          type="button"
          class="qn-icon-btn"
          :class="{ 'is-active': alwaysOnTop }"
          data-tip="始终置顶在最前"
          @click="toggleAlwaysOnTop"
        >
          <LineIcon name="pin" :size="13" />
          <span>置顶</span>
        </button>
        <button type="button" class="qn-icon-btn" data-tip="在主窗口查看速记" @click="openInVault()">
          <LineIcon name="folder" :size="13" />
          <span>文件台</span>
        </button>
        <button type="button" class="qn-close-btn" data-tip="隐藏小窗" aria-label="关闭随手记小窗" @click="closeWindow">
          <LineIcon name="x" :size="14" />
        </button>
      </div>
    </header>

    <div class="qn-body">
      <div class="qn-card" :class="{ 'is-focus': focused }">
        <input
          v-model="titleDraft"
          type="text"
          class="qn-title-input"
          placeholder="标题（可选，不填默认取首行）"
          spellcheck="false"
          @keydown="onKeydown"
        />
        <textarea
          ref="inputEl"
          v-model="draft"
          class="qn-textarea qn-scroll"
          placeholder="随手记下想法、待办或资料片段…（切换窗口不消失）"
          spellcheck="false"
          @focus="focused = true"
          @blur="focused = false"
          @keydown="onKeydown"
        />
        <div class="qn-foot">
          <input
            v-model="tagsText"
            type="text"
            class="qn-tags-input"
            placeholder="标签（空格分隔，可选）"
            spellcheck="false"
            @keydown="onKeydown"
          />
          <span v-if="charCount" class="qn-count">{{ charCount }} 字</span>
          <button
            type="button"
            class="qn-save-btn"
            :disabled="!canSave"
            data-tip="Ctrl+Enter 保存"
            @click="save"
          >
            {{ saving ? "保存中…" : "保存" }}
          </button>
        </div>
      </div>

      <div v-if="saved" class="qn-banner is-ok">
        <LineIcon name="check" :size="14" />
        <span class="qn-banner-text">已保存 {{ savedName }}</span>
        <button type="button" class="qn-link-btn" @click="openInVault(saved.id)">查看</button>
        <button type="button" class="qn-link-btn" @click="exportNote(saved.id, savedName)">导出</button>
      </div>
      <div v-else-if="feedback" class="qn-banner" :class="feedback.isError ? 'is-error' : 'is-ok'">
        <LineIcon :name="feedback.isError ? 'alert' : 'check'" :size="14" />
        <span class="qn-banner-text">{{ feedback.text }}</span>
      </div>

      <section v-if="pendingItems.length" class="qn-recent">
        <header class="qn-recent-head">
          <span>待整理速记 ({{ pendingTotal }})</span>
          <button
            type="button"
            class="qn-ai-btn"
            data-tip="打开主窗口 AI 智能整理预览并归档"
            @click="openOrganizeInMain"
          >
            <LineIcon name="sparkles" :size="12" />
            <span>AI 整理</span>
          </button>
        </header>
        <div class="qn-recent-list qn-scroll">
          <div
            v-for="item in pendingItems"
            :key="item.id"
            class="qn-recent-row"
            role="button"
            tabindex="0"
            @click="openInVault(item.id)"
            @keydown.enter.prevent="openInVault(item.id)"
          >
            <span class="qn-recent-name">{{ item.name }}</span>
            <span class="qn-recent-time">{{ formatRelativeTime(item.updatedAt) }}</span>
            <button
              type="button"
              class="qn-mini-btn"
              data-tip="导出到本机"
              @click.stop="exportNote(item.id, item.name)"
            >
              导出
            </button>
            <button
              type="button"
              class="qn-mini-btn"
              data-tip="移入速记/已整理"
              @click.stop="archiveItem(item.id)"
            >
              归档
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 拾叶 · 随手记独立置顶小窗视图（`?window=quick-note`）：
 * - 草稿自动暂存至 localStorage 防止意外丢失；保存即入「文件台 / 速记」并广播刷新主窗口
 * - 支持一键置顶切换、导出单条随手记至本机、快速归档至「速记/已整理」与跳转文件台
 */
import type { QuickNoteItem } from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { mountGlobalMicroTip } from "../../utils/microTip.js";
import LineIcon from "../icons/LineIcon.vue";
import { formatRelativeTime, splitVaultTitle } from "../tray/trayModel.js";
import "./quickNote.css";

const DRAFT_STORAGE_KEY = "myvibe.quickNote.draft";
const TITLE_STORAGE_KEY = "myvibe.quickNote.title";

function readStore(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function cleanErr(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "").trim() || "操作失败";
}

const inputEl = ref<HTMLTextAreaElement | null>(null);
const titleDraft = ref(readStore(TITLE_STORAGE_KEY));
const draft = ref(readStore(DRAFT_STORAGE_KEY));
const tagsText = ref("");
const focused = ref(false);
const saving = ref(false);
const alwaysOnTop = ref(true);
const saved = ref<{ id: string; title: string } | null>(null);
const feedback = ref<{ text: string; isError: boolean } | null>(null);
const pendingItems = ref<QuickNoteItem[]>([]);
const pendingTotal = ref(0);
let stopSavedListener: (() => void) | undefined;
let stopMicroTip: (() => void) | undefined;

const charCount = computed(() => draft.value.trim().length);
const canSave = computed(() => charCount.value > 0 && !saving.value);
const savedName = computed(() => (saved.value ? splitVaultTitle(saved.value.title).name : ""));

watch(draft, (val) => {
  if (val) {
    saved.value = null;
    feedback.value = null;
  }
  try {
    if (val) window.localStorage.setItem(DRAFT_STORAGE_KEY, val);
    else window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // 忽略受限环境 localStorage 异常
  }
});

watch(titleDraft, (val) => {
  try {
    if (val) window.localStorage.setItem(TITLE_STORAGE_KEY, val);
    else window.localStorage.removeItem(TITLE_STORAGE_KEY);
  } catch {
    // 忽略受限环境 localStorage 异常
  }
});

async function refreshList(): Promise<void> {
  try {
    const res = await window.myvibe.listQuickNotes({ includeArchived: false, limit: 6 });
    pendingItems.value = res.items || [];
    pendingTotal.value = res.pendingCount || 0;
  } catch {
    // 列表刷新失败不阻断输入记录
  }
}

async function syncWindowState(): Promise<void> {
  try {
    const st = await window.myvibe.getQuickNoteWindowState();
    alwaysOnTop.value = st.alwaysOnTop;
  } catch {
    // 忽略非桌面环境查询
  }
}

async function toggleAlwaysOnTop(): Promise<void> {
  try {
    const res = await window.myvibe.setQuickNoteAlwaysOnTop(!alwaysOnTop.value);
    alwaysOnTop.value = res.alwaysOnTop;
  } catch (err) {
    feedback.value = { text: cleanErr(err), isError: true };
  }
}

async function save(): Promise<void> {
  if (!canSave.value) return;
  saving.value = true;
  feedback.value = null;
  try {
    const tags = tagsText.value
      .split(/[\s,，]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const asset = await window.myvibe.createQuickNote({
      content: draft.value,
      title: titleDraft.value.trim() || undefined,
      tags: tags.length > 0 ? tags : undefined
    });
    saved.value = { id: asset.id, title: asset.title };
    draft.value = "";
    titleDraft.value = "";
    tagsText.value = "";
    await refreshList();
  } catch (err) {
    feedback.value = { text: cleanErr(err), isError: true };
  } finally {
    saving.value = false;
    inputEl.value?.focus();
  }
}

async function exportNote(id: string, defaultName: string): Promise<void> {
  try {
    const outputPath = await window.myvibe.pickSaveFile({
      defaultPath: defaultName,
      title: "导出随手记到本机"
    });
    if (!outputPath) return;
    const res = await window.myvibe.exportVaultFile({ id, outputPath, overwrite: true });
    saved.value = null;
    feedback.value = { text: `已导出至 ${res.exportedPath}`, isError: false };
  } catch (err) {
    saved.value = null;
    feedback.value = { text: cleanErr(err), isError: true };
  }
}

async function archiveItem(id: string): Promise<void> {
  try {
    await window.myvibe.archiveQuickNote(id);
    feedback.value = { text: "已移入「速记/已整理」", isError: false };
    await refreshList();
  } catch (err) {
    feedback.value = { text: cleanErr(err), isError: true };
  }
}

function openInVault(vaultId?: string): void {
  void window.myvibe.openMainWorkbench({ tab: "vault", ...(vaultId ? { vaultId } : {}) });
}

function openOrganizeInMain(): void {
  void window.myvibe.openMainWorkbench({ tab: "vault", openQuickNoteOrganize: true });
}

function closeWindow(): void {
  void window.myvibe.closeQuickNoteWindow();
}

function onKeydown(e: KeyboardEvent): void {
  if (e.isComposing) return;
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void save();
  }
}

function onFocus(): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
    inputEl.value?.focus();
  }
  void refreshList();
  void syncWindowState();
}

onMounted(() => {
  stopMicroTip = mountGlobalMicroTip();
  void syncWindowState();
  void refreshList();
  inputEl.value?.focus();
  window.addEventListener("focus", onFocus);
  stopSavedListener = window.myvibe.onQuickNoteSaved?.(() => {
    void refreshList();
  });
});

onBeforeUnmount(() => {
  window.removeEventListener("focus", onFocus);
  stopMicroTip?.();
  stopSavedListener?.();
});
</script>
