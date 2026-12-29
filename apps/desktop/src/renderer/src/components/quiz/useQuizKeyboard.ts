/**
 * 刷题页键盘快捷键：←/→ 切题、1-4/A-D 选选项、Enter 提交客观题、Ctrl+Enter 提交主观题、Esc 关弹窗。
 * 自动避开输入框、弹窗、灯箱打开期间及带修饰键的组合键。
 */
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, type Ref } from "vue";
import type { QuizQuestion } from "@myvibe/core";
import { useGlobalLightboxState } from "../../utils/lightboxBus.js";

export interface QuizKeyboardContext {
  modalOpen: Ref<boolean>;
  editingOpen: Ref<boolean>;
  viewMode?: Ref<"waterfall" | "single">;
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
    const target = e.target as HTMLElement | null;
    const isWaterfall = ctx.viewMode?.value === "waterfall";
    if (e.ctrlKey && e.key === "Enter") {
      const q = ctx.currentQuestion.value;
      // 瀑布流下仅允许在当前题卡片内触发 Ctrl+Enter，避免误提交其他卡片的简答
      const insideOtherCard =
        isWaterfall && q && target?.closest?.('[id^="quiz-q-"]')?.id !== `quiz-q-${q.id}`;
      if (!insideOtherCard && q?.type === "short" && ctx.canSubmitShort(q)) {
        e.preventDefault();
        ctx.submitShort(q);
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); ctx.prevQuestion(); return; }
    if (e.key === "ArrowRight") { e.preventDefault(); ctx.nextQuestion(); return; }
    // 瀑布流模式下屏幕同时展示多题，禁用作用于 cursor 的选选项/回车提交热键防止误答
    if (isWaterfall) return;
    const q = ctx.currentQuestion.value;
    if (!q) return;
    if (e.key === "Enter" && q.type !== "short" && ctx.canSubmitObjective(q)) {
      e.preventDefault();
      ctx.submitObjective(q);
      return;
    }
    let idx = -1;
    if (/^[1-8]$/.test(e.key)) idx = Number(e.key) - 1;
    else if (/^[a-hA-H]$/.test(e.key)) idx = e.key.toUpperCase().charCodeAt(0) - 65;
    const keys = ctx.displayKeys(q);
    if (idx >= 0 && idx < keys.length && q.type !== "fill" && q.type !== "short") {
      e.preventDefault();
      ctx.chooseOption(q, keys[idx]);
    }
  }

  let attached = false;
  function attach(): void {
    if (attached) return;
    window.addEventListener("keydown", onKeydown);
    attached = true;
  }
  function detach(): void {
    if (!attached) return;
    window.removeEventListener("keydown", onKeydown);
    attached = false;
  }

  onMounted(attach);
  onActivated(attach);
  onDeactivated(detach);
  onBeforeUnmount(detach);
}
