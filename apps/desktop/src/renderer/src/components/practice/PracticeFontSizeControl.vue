<template>
  <div
    class="practice-font-ctrl"
    role="group"
    aria-label="代码字号调节"
    data-testid="practice-font-ctrl"
  >
    <button
      type="button"
      class="practice-font-btn"
      data-testid="practice-font-dec"
      data-tip="缩小代码字号"
      aria-label="缩小代码字号"
      :disabled="!canDecrease"
      @click="changeBy(-1)"
    >
      A-
    </button>
    <button
      type="button"
      class="practice-font-readout"
      data-testid="practice-font-reset"
      data-tip="恢复默认字号"
      aria-label="恢复默认字号"
      :disabled="isDefault"
      @click="resetToDefault"
    >
      {{ currentSize }}px
    </button>
    <button
      type="button"
      class="practice-font-btn"
      data-testid="practice-font-inc"
      data-tip="放大代码字号"
      aria-label="放大代码字号"
      :disabled="!canIncrease"
      @click="changeBy(1)"
    >
      A+
    </button>
  </div>
</template>

<script setup lang="ts">
/** 编辑器顶部工具栏字号步进控件：支持缩小、放大与单击恢复 14px 默认值。 */
import { computed } from "vue";
import {
  clampEditorFontSize,
  DEFAULT_EDITOR_FONT_SIZE,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  stepEditorFontSize
} from "../../utils/editorFontSize.js";
import "./practiceToolbarMenu.css";

const props = defineProps<{
  editorFontSize?: number;
}>();

const emit = defineEmits<{
  (e: "update:editorFontSize", size: number): void;
}>();

const currentSize = computed(() => clampEditorFontSize(props.editorFontSize));
const canDecrease = computed(() => currentSize.value > MIN_EDITOR_FONT_SIZE);
const canIncrease = computed(() => currentSize.value < MAX_EDITOR_FONT_SIZE);
const isDefault = computed(() => currentSize.value === DEFAULT_EDITOR_FONT_SIZE);

function changeBy(delta: number): void {
  const next = stepEditorFontSize(currentSize.value, delta);
  if (next !== currentSize.value) {
    emit("update:editorFontSize", next);
  }
}

function resetToDefault(): void {
  if (currentSize.value !== DEFAULT_EDITOR_FONT_SIZE) {
    emit("update:editorFontSize", DEFAULT_EDITOR_FONT_SIZE);
  }
}
</script>
