<template>
  <div class="tray-capture">
    <div class="tray-capture-box" :class="{ 'is-focus': focused }">
      <textarea
        ref="inputEl"
        v-model="draft"
        class="tray-capture-input tray-scroll"
        placeholder="记下想法、命令或片段…"
        spellcheck="false"
        @focus="focused = true"
        @blur="focused = false"
        @keydown="onKeydown"
      />
      <div class="tray-capture-foot">
        <span class="tray-capture-dest" data-tip="保存到文件台的「速记」文件夹">
          <LineIcon name="folder" :size="12" />
          <span>文件台 / {{ CAPTURE_DIR }}</span>
        </span>
        <span v-if="charCount" class="tray-capture-count">{{ charCount }} 字</span>
        <button
          type="button"
          class="tray-ink-btn"
          :disabled="!canSave"
          data-tip="Ctrl+Enter"
          @click="save"
        >
          {{ saving ? "保存中…" : "保存" }}
        </button>
      </div>
    </div>

    <div v-if="saved" class="tray-capture-result is-ok">
      <LineIcon name="check" :size="14" />
      <span class="tray-capture-result-text">已保存 {{ savedName }}</span>
      <button type="button" class="tray-text-btn" @click="emit('openSaved', saved.id)">查看</button>
    </div>
    <div v-else-if="error" class="tray-capture-result is-error">
      <LineIcon name="alert" :size="14" />
      <span class="tray-capture-result-text">{{ error }}</span>
    </div>

    <section v-if="recent.length" class="tray-capture-recent">
      <header class="tray-capture-recent-head">最近速记</header>
      <button
        v-for="item in recent"
        :key="item.key"
        type="button"
        class="tray-capture-recent-row"
        @click="emit('openSaved', item.id)"
      >
        <span class="tray-capture-recent-title">{{ item.title }}</span>
        <span class="tray-capture-recent-time">{{ item.meta }}</span>
      </button>
    </section>
  </div>
</template>

<script setup lang="ts">
/** 托盘速记：草稿本地暂存不丢失，Ctrl+Enter 一键存入文件台「速记」文件夹 */
import { computed, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import { CAPTURE_DIR, splitVaultTitle, type TrayItem } from "./trayModel.js";

const DRAFT_KEY = "myvibe.tray.captureDraft";

const props = defineProps<{
  save: (text: string) => Promise<{ id: string; title: string }>;
  recent: TrayItem[];
}>();

const emit = defineEmits<{
  (e: "openSaved", id: string): void;
}>();

function readDraft(): string {
  try {
    return window.localStorage.getItem(DRAFT_KEY) || "";
  } catch {
    return "";
  }
}

const inputEl = ref<HTMLTextAreaElement | null>(null);
const draft = ref(readDraft());
const focused = ref(false);
const saving = ref(false);
const saved = ref<{ id: string; title: string } | null>(null);
const error = ref("");

const charCount = computed(() => draft.value.trim().length);
const canSave = computed(() => charCount.value > 0 && !saving.value);
const savedName = computed(() => (saved.value ? splitVaultTitle(saved.value.title).name : ""));

watch(draft, (value) => {
  if (value) {
    saved.value = null;
    error.value = "";
  }
  try {
    if (value) window.localStorage.setItem(DRAFT_KEY, value);
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    // 本地存储不可用时仅丢失草稿暂存
  }
});

async function save(): Promise<void> {
  if (!canSave.value) return;
  saving.value = true;
  error.value = "";
  try {
    saved.value = await props.save(draft.value);
    draft.value = "";
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? "");
    error.value = raw.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "") || "保存失败";
  } finally {
    saving.value = false;
    inputEl.value?.focus();
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    void save();
  }
}

defineExpose({
  focus: () => {
    const el = inputEl.value;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  },
  hasText: () => draft.value.length > 0,
  clearResult: () => {
    saved.value = null;
    error.value = "";
  }
});
</script>

<style scoped>
.tray-capture {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px 14px;
}

.tray-capture-box {
  flex: 1 1 auto;
  min-height: 170px;
  display: flex;
  flex-direction: column;
  border: 1px solid #e4e7ec;
  border-radius: 9px;
  background: #ffffff;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.tray-capture-box.is-focus {
  border-color: #c9cdd6;
  box-shadow: 0 0 0 3px rgba(22, 29, 41, 0.05);
}

.tray-capture-input {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
  padding: 12px 14px;
  font: inherit;
  font-size: 13.5px;
  line-height: 1.65;
  color: #121721;
}

.tray-capture-input::placeholder {
  color: #a3a8b3;
}

.tray-capture-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 8px 0 12px;
  border-top: 1px solid #eef0f3;
}

.tray-capture-dest {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 11.5px;
  color: #8c929f;
  white-space: nowrap;
}

.tray-capture-count {
  margin-left: auto;
  font-size: 11.5px;
  color: #a3a8b3;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.tray-capture-dest + .tray-ink-btn {
  margin-left: auto;
}

.tray-ink-btn {
  flex: none;
  height: 28px;
  padding: 0 14px;
  border: 0;
  border-radius: 6px;
  background: #161d29;
  color: #ffffff;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.tray-ink-btn:hover:not(:disabled) {
  background: #242e40;
}

.tray-ink-btn:disabled {
  background: #e6e8ed;
  color: #a3a8b3;
  cursor: default;
}

.tray-capture-result {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 6px 0 12px;
  border-radius: 8px;
  font-size: 12.5px;
}

.tray-capture-result.is-ok {
  background: #f1f5f3;
  border: 1px solid #cedbd4;
  color: #1f513b;
}

.tray-capture-result.is-error {
  background: #fdf3f3;
  border: 1px solid #ecc1c1;
  color: #9e2222;
}

.tray-capture-result-text {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tray-text-btn {
  flex: none;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.tray-text-btn:hover {
  background: rgba(31, 81, 59, 0.08);
}

.tray-capture-recent {
  flex: none;
  display: flex;
  flex-direction: column;
  margin: 0 -8px;
}

.tray-capture-recent-head {
  height: 24px;
  padding: 4px 8px 0;
  font-size: 11.5px;
  font-weight: 500;
  color: #8c929f;
  letter-spacing: 0.02em;
}

.tray-capture-recent-row {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.tray-capture-recent-row:hover {
  background: #f1f2f4;
}

.tray-capture-recent-title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  color: #3b414d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tray-capture-recent-time {
  flex: none;
  font-size: 11.5px;
  color: #a3a8b3;
  white-space: nowrap;
}
</style>
