<template>
  <div v-if="visible" class="modal-mask" @click.self="$emit('close')">
    <div class="modal-card" style="max-width: 440px">
      <div class="section-bar" style="margin-bottom: 12px">
        <h3 style="margin: 0; font-size: 15px">{{ kind === "folder" ? "重命名文件夹" : "重命名文件" }}</h3>
      </div>
      <div class="form-stack">
        <div class="field-group">
          <label class="field-label">新名称</label>
          <input
            ref="inputRef"
            v-model="draft"
            class="input"
            :disabled="busy"
            @keydown.enter.prevent="submit"
            @keydown.esc.prevent="$emit('close')"
          />
          <div v-if="error" class="field-error">{{ error }}</div>
        </div>
      </div>
      <div class="opener-actions" style="margin-top: 14px; display: flex; gap: 8px; justify-content: flex-end">
        <button type="button" class="btn btn-sm" :disabled="busy" @click="$emit('close')">取消</button>
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="submit">
          {{ busy ? "保存中…" : "确认" }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 文件台文件与文件夹重命名轻量弹窗 */
import { nextTick, ref, watch } from "vue";

const props = defineProps<{
  visible: boolean;
  kind: "file" | "folder";
  initialName: string;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "confirm", newName: string): void;
}>();

const draft = ref("");
const error = ref("");
const inputRef = ref<HTMLInputElement | null>(null);

watch(
  () => props.visible,
  async (open) => {
    error.value = "";
    if (!open) return;
    draft.value = props.initialName || "";
    await nextTick();
    const el = inputRef.value;
    if (!el) return;
    el.focus();
    if (props.kind === "file") {
      const dot = draft.value.lastIndexOf(".");
      el.setSelectionRange(0, dot > 0 ? dot : draft.value.length);
    } else {
      el.select();
    }
  }
);

function submit(): void {
  if (props.busy) return;
  const raw = draft.value.trim();
  if (!raw || raw === "." || raw === "..") {
    error.value = "请输入有效名称";
    return;
  }
  if (raw.includes("/") || raw.includes("\\")) {
    error.value = "名称不能包含路径分隔符";
    return;
  }
  if (!/[^\\/:*?"<>|\s]/.test(raw)) {
    error.value = "名称不能只含非法字符或空格";
    return;
  }
  emit("confirm", raw);
}
</script>

<style scoped>
.field-error {
  margin-top: 6px;
  font-size: 12px;
  color: var(--danger-text, #c0392b);
}
</style>
