<template>
  <aside class="quiz-side">
    <div class="quiz-side-head">
      <h2 class="quiz-side-title">我的题库</h2>
      <div class="quiz-side-head-actions">
        <button type="button" class="btn btn-sm" :disabled="loading" @click="emit('refresh')">刷新</button>
        <button type="button" class="btn btn-sm quiz-side-collapse-btn" title="收起题库栏" aria-label="收起题库栏" @click="emit('collapse')">«</button>
      </div>
    </div>
    <div class="quiz-side-import-bar">
      <button type="button" class="btn btn-primary btn-sm quiz-full-btn" @click="emit('open-import')">导入 / 模板</button>
    </div>

    <div v-if="!loading && banks.length === 0" class="quiz-empty quiz-side-empty">
      <p>还没有题库。</p>
      <p>可导入本地 JSON 模板，或一键导入示例题库试刷。</p>
      <div class="quiz-empty-btns">
        <button type="button" class="btn btn-primary btn-sm" @click="emit('open-import')">导入 / 模板</button>
        <button type="button" class="btn btn-sm" @click="emit('import-sample')">导入示例题库</button>
      </div>
    </div>

    <ul v-else class="quiz-bank-list">
      <li v-for="b in banks" :key="b.id" class="quiz-bank-item">
        <div v-if="editingBankId === b.id" class="quiz-bank-card active quiz-bank-rename-box">
          <input
            ref="renameInputRef"
            v-model="renameDraft"
            class="quiz-input quiz-bank-rename-input"
            type="text"
            maxlength="120"
            aria-label="新题库名称"
            @keydown.enter.prevent="onRenameEnter($event, b.id)"
            @keydown.esc.prevent="cancelRename"
            @blur="cancelRename"
          />
        </div>
        <button
          v-else
          type="button"
          class="quiz-bank-card"
          :class="{ active: b.id === selectedBankId }"
          @click="emit('select', b.id)"
        >
          <span class="quiz-bank-name">{{ b.name }}</span>
          <span class="quiz-bank-meta">
            {{ b.questionCount }} 题 · 已答 {{ b.answered }}<template v-if="b.wrong > 0"> · <strong class="quiz-bank-wrong">错 {{ b.wrong }}</strong></template> · 正确率 {{ b.accuracy }}%
          </span>
          <span v-if="b.sourceFile" class="quiz-bank-file" :title="b.sourceFile">{{ sourceBaseName(b.sourceFile) }}</span>
          <span class="quiz-bank-bar"><i :style="{ width: `${b.questionCount ? (b.answered / b.questionCount) * 100 : 0}%` }" /></span>
        </button>
        <div v-if="editingBankId !== b.id" class="quiz-bank-actions">
          <button type="button" class="quiz-bank-action-btn" title="重命名题库" @click.stop="startRename(b)">✎</button>
          <button type="button" class="quiz-bank-action-btn is-del" title="删除题库" @click.stop="emit('remove', b)">×</button>
        </div>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import { nextTick, ref } from "vue";
import type { QuizBankSummary } from "@myvibe/core";

defineProps<{ banks: QuizBankSummary[]; selectedBankId: string | null; loading: boolean }>();
const emit = defineEmits<{
  (e: "select", bankId: string): void;
  (e: "remove", b: QuizBankSummary): void;
  (e: "rename", bankId: string, name: string): void;
  (e: "refresh"): void;
  (e: "collapse"): void;
  (e: "open-import"): void;
  (e: "import-sample"): void;
}>();

const editingBankId = ref<string | null>(null);
const renameDraft = ref("");
const renameInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null);

function sourceBaseName(raw: string): string {
  return raw.split(/[\\/]/).pop() || raw;
}

function startRename(b: QuizBankSummary): void {
  editingBankId.value = b.id;
  renameDraft.value = b.name;
  void nextTick(() => {
    const el = Array.isArray(renameInputRef.value) ? renameInputRef.value[0] : renameInputRef.value;
    el?.focus();
    el?.select();
  });
}

function cancelRename(): void {
  editingBankId.value = null;
}

function onRenameEnter(e: KeyboardEvent, bankId: string): void {
  if (e.isComposing) return;
  commitRename(bankId);
}

function commitRename(bankId: string): void {
  const name = renameDraft.value.trim();
  editingBankId.value = null;
  if (name) emit("rename", bankId, name);
}
</script>
