<template>
  <div v-if="open" class="modal-mask" @click.self="emit('close')">
    <div class="modal-card">
      <h3 class="modal-plain-title">
        {{ sourceMode === "managed" ? "输入文件夹路径（拷贝托管）" : "输入文件夹路径（原地链接）" }}
      </h3>
      <input
        v-model="pathDraft"
        class="input"
        placeholder="例如：D:\资料\项目文档"
        @keydown.enter="emit('confirm')"
      />
      <div class="modal-actions">
        <button type="button" class="btn" @click="emit('close')">取消</button>
        <button type="button" class="btn btn-primary" @click="emit('confirm')">确认纳管</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Web 调试模式下的「粘贴目录路径」批量纳管弹窗（浏览器无原生目录选择器时使用）。
 * 路径草稿通过 v-model:pathDraft 与 ExportView 同步。
 */
import type { SourceMode } from "@myvibe/core";

defineProps<{
  open: boolean;
  sourceMode: SourceMode;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "confirm"): void;
}>();

const pathDraft = defineModel<string>("pathDraft", { required: true });
</script>

<style scoped>
.modal-plain-title {
  margin: 0 0 10px;
  font-size: 15px;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
}
</style>
