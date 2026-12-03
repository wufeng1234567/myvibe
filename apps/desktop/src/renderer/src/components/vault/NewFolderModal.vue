<template>
  <div v-if="visible" class="modal-mask" @click.self="$emit('close')">
    <div class="modal-card" style="max-width: 460px">
      <div class="section-bar" style="margin-bottom: 12px">
        <h3 style="margin: 0; font-size: 15px">新建文件夹</h3>
        <span class="meta-line" style="margin-top: 0">{{ targetLabel }}</span>
      </div>
      <div class="form-stack">
        <div class="field-group">
          <label class="field-label">文件夹名称</label>
          <input
            ref="inputRef"
            v-model="name"
            class="input"
            placeholder="例如：归档"
            @keydown.enter.prevent="submit"
            @keydown.esc.prevent="$emit('close')"
          />
          <div v-if="error" class="field-error">{{ error }}</div>
          <div v-else class="field-hint">非法字符（\ / : * ? " &lt; &gt; |）会自动剔除；重名会提示。</div>
        </div>
      </div>
      <div class="opener-actions" style="margin-top: 14px; display: flex; gap: 8px; justify-content: flex-end">
        <button type="button" class="btn btn-sm" @click="$emit('close')">取消</button>
        <button type="button" class="btn btn-sm btn-primary" @click="submit">创建</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

const props = defineProps<{ visible: boolean; targetLabel?: string }>();
const emit = defineEmits<{ (e: "close"): void; (e: "confirm", name: string): void }>();

const name = ref("");
const error = ref("");
const inputRef = ref<HTMLInputElement | null>(null);

watch(
  () => props.visible,
  async (v) => {
    error.value = "";
    if (v) {
      name.value = "";
      await nextTick();
      inputRef.value?.focus();
    }
  }
);

function submit() {
  const raw = name.value.trim();
  if (!raw) {
    error.value = "请输入文件夹名称";
    return;
  }
  if (!/[^\\/:*?"<>|\s]/.test(raw)) {
    error.value = "名称不能只包含空格或非法字符";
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
.field-hint {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--text-3, #8c929f);
  line-height: 1.5;
}
</style>
