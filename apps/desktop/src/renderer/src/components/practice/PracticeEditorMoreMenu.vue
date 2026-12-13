<template>
  <div ref="wrapRef" class="practice-more-wrap">
    <button
      type="button"
      class="btn btn-sm"
      :class="{ active: menuOpen }"
      data-testid="practice-editor-more-btn"
      data-tip="排版、模板、全屏与计时设置"
      aria-label="更多操作"
      @click="menuOpen = !menuOpen"
    >
      <LineIcon name="more" :size="14" />
    </button>

    <div v-if="menuOpen" class="practice-more-menu" role="menu">
      <button
        type="button"
        class="practice-more-item"
        :disabled="actionsDisabled"
        @click="onFormat"
      >
        <span>整理缩进</span>
        <span class="practice-more-kbd">Ctrl+L</span>
      </button>
      <button
        type="button"
        class="practice-more-item"
        :disabled="actionsDisabled"
        @click="onResetDraft"
      >
        <span>重置模板</span>
      </button>
      <button
        type="button"
        class="practice-more-item"
        @click="onToggleFullscreen"
      >
        <span>{{ editorFullscreen ? "退出全屏" : "全屏写代码" }}</span>
        <span v-if="editorFullscreen" class="practice-more-kbd">Esc</span>
      </button>

      <div class="practice-more-divider" />

      <div class="practice-more-timer-row">
        <span>计时</span>
        <div class="practice-more-pills">
          <button
            v-for="preset in [30, 45, 0]"
            :key="preset"
            type="button"
            class="practice-more-pill"
            :class="{ active: timerDurationMin === preset }"
            @click="emit('set-timer-duration', preset)"
          >
            {{ preset === 0 ? "不限时" : `${preset}m` }}
          </button>
          <button
            type="button"
            class="practice-more-pill"
            data-tip="计时清零"
            @click="onResetTimer"
          >
            清零
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 刷题编辑区右上角精简「更多」菜单：收纳整理缩进、重置模板、全屏切换与计时预设。 */
import { onDeactivated, ref } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import LineIcon from "../icons/LineIcon.vue";
import "./practiceToolbarMenu.css";

defineProps<{
  actionsDisabled: boolean;
  editorFullscreen: boolean;
  timerDurationMin: number;
}>();

const emit = defineEmits<{
  (e: "format-code"): void;
  (e: "reset-draft"): void;
  (e: "toggle-fullscreen"): void;
  (e: "set-timer-duration", min: number): void;
  (e: "reset-timer"): void;
}>();

const wrapRef = ref<HTMLElement | null>(null);
const menuOpen = ref(false);

function onFormat(): void { menuOpen.value = false; emit("format-code"); }
function onResetDraft(): void { menuOpen.value = false; emit("reset-draft"); }
function onToggleFullscreen(): void { menuOpen.value = false; emit("toggle-fullscreen"); }
function onResetTimer(): void { menuOpen.value = false; emit("reset-timer"); }

useActiveDomListeners(() => {
  const onDocPointerDown = (e: PointerEvent) => {
    if (!menuOpen.value) return;
    const target = e.target as Node | null;
    if (wrapRef.value && target && !wrapRef.value.contains(target)) {
      menuOpen.value = false;
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && menuOpen.value) {
      menuOpen.value = false;
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown);
  window.addEventListener("keydown", onKeyDown);
  return () => {
    document.removeEventListener("pointerdown", onDocPointerDown);
    window.removeEventListener("keydown", onKeyDown);
  };
});

onDeactivated(() => {
  menuOpen.value = false;
});
</script>
