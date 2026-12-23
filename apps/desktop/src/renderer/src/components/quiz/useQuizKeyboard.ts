/**
 * 刷题页键盘快捷键：←/→ 切题、1-4/A-D 选选项、Enter 提交客观题、Ctrl+Enter 提交主观题、Esc 关弹窗。
 * 自动避开输入框、弹窗、灯箱打开期间及带修饰键的组合键。
 */
import { onBeforeUnmount, onMounted, type Ref } from "vue";
import type { QuizQuestion } from "@myvibe/core";
import { useGlobalLightboxState } from "../../utils/lightboxBus.js";

export interface QuizKeyboardContext {
  modalOpen: Ref<boolean>;
  editingOpen: Ref<boolean>;
  currentQuestion: Ref<QuizQuestion | null>;
  displayKeys: (q: QuizQuestion) => string[];
  canSubmitShort: (q: QuizQuestion) => boolean;
  canSubmitObjective: (q: QuizQuestion) => boolean;
  prevQuestion: () => void;
  nextQuestion: () => void;
  submitShort: (q: QuizQuestion) => void;
  submitObjective: (q: QuizQuestion) => void;
  chooseOption: (q: QuizQuestion, key: string) => void;
  closeModals: () => void;
}

export function useQuizKeyboard(ctx: QuizKeyboardContext): void {
  const lightbox = useGlobalLightboxState();

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      if (ctx.modalOpen.value || ctx.editingOpen.value) ctx.closeModals();
      return;
    }
    if (ctx.modalOpen.value || ctx.editingOpen.value || lightbox.visible) return;
    if (e.ctrlKey && e.key === "Enter") {
      const q = ctx.currentQuestion.value;
      if (q?.type === "short" && ctx.canSubmitShort(q)) {
        e.preventDefault();
        ctx.submitShort(q);
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); ctx.prevQuestion(); return; }
    if (e.key === "ArrowRight") { e.preventDefault(); ctx.nextQuestion(); return; }
    const q = ctx.currentQuestion.value;
    if (!q) return;
    if (e.key === "Enter" && q.type !== "short" && ctx.canSubmitObjective(q)) {
      e.preventDefault();
      ctx.submitObjective(q);
      return;
    }
    let idx = -1;
    if (/^[1-4]$/.test(e.key)) idx = Number(e.key) - 1;
    else if (/^[a-dA-D]$/.test(e.key)) idx = e.key.toUpperCase().charCodeAt(0) - 65;
    const keys = ctx.displayKeys(q);
    if (idx >= 0 && idx < keys.length && q.type !== "fill" && q.type !== "short") {
      e.preventDefault();
      ctx.chooseOption(q, keys[idx]);
    }
  }

  onMounted(() => window.addEventListener("keydown", onKeydown));
  onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
}
