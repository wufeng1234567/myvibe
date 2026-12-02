<template>
  <div v-if="pathsCount > 0" class="modal-mask">
    <div class="modal-card">
      <h3 style="margin: 0 0 8px">选择入库方式（共 {{ pathsCount }} 个文件）</h3>
      <div class="meta-line" style="margin-bottom: 12px">
        <div>• <strong>原地链接</strong>：仅登记外部绝对路径，不拷贝大原件、绝不向原目录写入任何文件。</div>
        <div>• <strong>拷贝托管</strong>：将原件复制到拾叶本地托管目录，后续移动或删除原文件也不断链。</div>
      </div>
      <div style="margin-bottom: 12px">
        <label class="meta-line" style="display: block; margin-bottom: 4px">附加标签（可选，逗号分隔）：</label>
        <input v-model="tagsText" class="input" placeholder="例如：简历资料, 需求文档" />
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 8px">
        <button class="btn" @click="$emit('cancel')">取消</button>
        <button class="btn" @click="submit('linked')">原地链接（不拷贝）</button>
        <button class="btn btn-primary" @click="submit('managed')">拷贝托管（保留副本）</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 双源入库模式选择弹窗：供用户决定采用不拷贝大文件的「原地链接」或「拷贝托管」入库。
 */
import type { SourceMode } from "@myvibe/core";
import { ref } from "vue";

defineProps<{
  pathsCount: number;
}>();

const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "confirm", mode: SourceMode, tagsText: string): void;
}>();

const tagsText = ref("");

function submit(mode: SourceMode) {
  const tags = tagsText.value;
  tagsText.value = "";
  emit("confirm", mode, tags);
}
</script>
