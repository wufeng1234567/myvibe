<template>
  <div v-if="fileCount > 0" class="modal-mask" @click.self="$emit('cancel')">
    <div class="modal-card">
      <h3 style="margin: 0 0 10px; font-size: 15px">
        添加至文件台（{{ summaryLabel }}）
      </h3>
      <div style="margin-bottom: 14px">
        <label class="field-label">标签（可选，逗号分隔）</label>
        <input v-model="tagsText" class="input" placeholder="如：项目文档, 合同" @keydown.enter="submit('linked')" />
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap">
        <button type="button" class="btn" @click="$emit('cancel')">取消</button>
        <button type="button" class="btn" @click="submit('linked')">原地链接</button>
        <button type="button" class="btn btn-primary" @click="submit('managed')">拷贝托管</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 极简双源入库选择弹窗：支持单文件、多文件及递归解析后的文件夹一键选择「原地链接」或「拷贝托管」。
 */
import type { SourceMode } from "@myvibe/core";
import { computed, ref } from "vue";

const props = defineProps<{
  fileCount: number;
  folderCount: number;
}>();

const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "confirm", mode: SourceMode, tagsText: string): void;
}>();

const tagsText = ref("");

const summaryLabel = computed(() => {
  if (props.folderCount > 0) {
    return `${props.folderCount} 个文件夹 · 共 ${props.fileCount} 个文件`;
  }
  return `共 ${props.fileCount} 个文件`;
});

function submit(mode: SourceMode) {
  const tags = tagsText.value;
  tagsText.value = "";
  emit("confirm", mode, tags);
}
</script>
