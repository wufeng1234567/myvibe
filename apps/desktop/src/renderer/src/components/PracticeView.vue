<template>
  <div
    ref="rootRef"
    class="practice-workbench"
    :class="{
      'is-stage-fullscreen': workspaceMode === 'problems' && editorFullscreen,
      'is-editor-fullscreen': workspaceMode === 'problems' && editorFullscreen
    }"
  >
    <PracticeGuidePane
      v-if="workspaceMode === 'guide'"
      :problems="problems"
      :active-lesson-id="activeGuideLessonId"
      @update:active-lesson-id="setActiveGuideLessonId"
      @switch-mode="setWorkspaceMode"
      @try-snippet="trySnippetInScratchpad"
      @open-problem="openProblemFromGuide"
    />

    <PracticeScratchpadPane
      v-else-if="workspaceMode === 'scratchpad'"
      :editor-font-size="settings?.editorFontSize"
      @update:editor-font-size="setEditorFontSize"
      :strict-type-check="settings?.strictTypeCheck"
      :pending-snippet="pendingScratchpadSnippet"
      @switch-mode="setWorkspaceMode"
      @snippet-consumed="clearPendingSnippet"
      @notify="notify"
    />

    <template v-else>
      <PracticeListPane
        v-if="!editorFullscreen && !listCollapsed"
        :problems="filteredProblems"
        :total-count="problems.length"
        :selected-id="selectedProblemId"
        :loading="listLoading"
        :category="category"
        :difficulty="difficulty"
        :source-type="sourceType"
        :status-filter="statusFilter"
        :search-query="searchQuery"
        @select="selectProblem"
        @open-generate="onOpenGenerate"
        @collapse="listCollapsed = true"
        @delete-custom="deleteCustomProblem"
        @reset-filters="resetFilters"
        @update:category="category = $event"
        @update:difficulty="difficulty = $event"
        @update:source-type="sourceType = $event"
        @update:status-filter="statusFilter = $event"
        @update:search-query="searchQuery = $event"
      />

      <PaneResizer
        v-if="!editorFullscreen && !listCollapsed"
        storage-key="myvibe:pane-width:practice-list"
        css-var="--practice-list-width"
        :default-width="256"
        :min-width="236"
        :max-width="340"
        :min-opposite-width="640"
      />

      <div
        class="practice-main-stage"
        :class="{ 'is-problem-docked': problemDrawerOpen && problemDrawerMode === 'docked' }"
      >
        <PracticeProblemPane
          v-if="problemDrawerOpen"
          :detail="detail"
          :problems="problems"
          :loading="detailLoading"
          :detail-tab="detailTab"
          :drawer-mode="problemDrawerMode"
          :current-code="code"
          :editing-disabled="judging || detailLoading"
          @update:detail-tab="detailTab = $event"
          @toggle-mode="toggleProblemDrawerMode"
          @close="problemDrawerOpen = false"
          @unlock-solution="unlockSolution"
          @start-blind-retry="startBlindRetry"
          @load-submission-code="loadSubmissionCode"
          @jump-vault="(payload) => emit('jump-vault', payload)"
          @jump-note="(id) => emit('jump-note', id)"
          @open-lesson="openGuideLesson"
          @open-problem="(id) => selectProblem(id)"
          @notify="notify"
        />

        <PaneResizer
          v-if="problemDrawerOpen && problemDrawerMode === 'docked'"
          class="practice-problem-docked-resizer"
          storage-key="myvibe:pane-width:practice-problem-docked"
          css-var="--practice-problem-docked-width"
          :default-width="360"
          :min-width="280"
          :max-width="760"
          :min-opposite-width="320"
        />

        <PracticeEditorPane
          :detail="detail"
          :detail-loading="detailLoading"
          :code="code"
          :judging="judging"
          :judge-result="judgeResult"
          :judge-mode-tag="judgeModeTag"
          :judge-drawer-open="judgeDrawerOpen"
          :list-collapsed="listCollapsed"
          :editor-fullscreen="editorFullscreen"
          :problem-drawer-open="problemDrawerOpen"
          :timer-duration-min="timerDurationMin"
          :timer-running="timerRunning"
          :elapsed-seconds="elapsedSeconds"
          :formatted-timer="formattedTimer"
          :is-overtime="isOvertime"
          :editor-font-size="settings?.editorFontSize"
      @update:editor-font-size="setEditorFontSize"
          :strict-type-check="settings?.strictTypeCheck"
          :exporting-pitfall="exportingPitfall"
          :last-exported-note-id="lastExportedNoteId"
          @update:code="updateCode"
          @update:judge-drawer-open="judgeDrawerOpen = $event"
          @expand-list="listCollapsed = false"
          @toggle-problem="problemDrawerOpen = !problemDrawerOpen"
          @toggle-fullscreen="editorFullscreen = !editorFullscreen"
          @set-timer-duration="setTimerDuration"
          @toggle-timer="toggleTimer"
          @reset-timer="resetTimer"
          @reset-draft="resetDraft"
          @run-dry="runJudge(true)"
          @submit="runJudge(false)"
          @export-pitfall="exportPitfallNote"
          @jump-note="emit('jump-note', $event)"
          @switch-mode="setWorkspaceMode"
          @notify="notify"
        />
      </div>
    </template>

    <PracticeGenerateModal
      :visible="generateModalOpen"
      :initial-source-ref="generateInitialSource"
      :settings="settings"
      @close="closeGenerateModal"
      @generated="onModalGenerated"
      @jump-ai="onJumpAiFromModal"
      @notify="notify"
      @settings-updated="updatePracticeSettings"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 「古法编程」(`practice`) 专项训练工作台视图壳：
 * 串联可折叠题库栏、悬浮/停靠可切换的题面抽屉与全屏友好零补全 TypeScript 编辑/沙箱判题台。
 */
import type { PracticeSourceRef } from "@myvibe/core";
import { ref, watch } from "vue";
import PaneResizer from "./common/PaneResizer.vue";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import PracticeEditorPane from "./practice/PracticeEditorPane.vue";
import PracticeGenerateModal from "./practice/PracticeGenerateModal.vue";
import PracticeGuidePane from "./practice/PracticeGuidePane.vue";
import PracticeListPane from "./practice/PracticeListPane.vue";
import PracticeProblemPane from "./practice/PracticeProblemPane.vue";
import PracticeScratchpadPane from "./practice/PracticeScratchpadPane.vue";
import { usePracticeController } from "./practice/usePracticeController.js";

const props = defineProps<{
  focusJump?: { vaultId?: string; vaultTitle?: string; openGenerateModal?: boolean; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "jump-vault", payload: { id: string; query?: string; locator?: string }): void;
  (e: "jump-note", id: string): void;
  (e: "jump-ai"): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);
const generateModalOpen = ref(false);
const generateInitialSource = ref<PracticeSourceRef | null>(null);

const {
  selectedProblemId, category, difficulty, sourceType, statusFilter, searchQuery,
  detailTab, timerDurationMin, listCollapsed, problemDrawerOpen, problemDrawerMode, editorFullscreen,
  workspaceMode, activeGuideLessonId, pendingScratchpadSnippet,
  problems, filteredProblems, settings, detail, listLoading, detailLoading, code, judging,
  judgeResult, judgeModeTag, judgeDrawerOpen, timerRunning, elapsedSeconds, formattedTimer, isOvertime,
  exportingPitfall, lastExportedNoteId,
  selectProblem, updateCode, loadSubmissionCode, runJudge, resetDraft, unlockSolution, startBlindRetry,
  deleteCustomProblem, resetFilters, toggleTimer, resetTimer, setTimerDuration,
  toggleProblemDrawerMode, setWorkspaceMode, setActiveGuideLessonId, openGuideLesson,
  trySnippetInScratchpad, clearPendingSnippet, openProblemFromGuide,
  exportPitfallNote, handleProblemsGenerated, setEditorFontSize, updatePracticeSettings
} = usePracticeController({ notify, onRefreshStatus: () => emit("refresh-status") });

const rootRef = ref<HTMLElement | null>(null);
const listScrollRef = ref<HTMLElement | null>(null);
const problemScrollRef = ref<HTMLElement | null>(null);

useScrollAnchor("practice:list", listScrollRef);
useScrollAnchor(
  () => `practice:detail:${selectedProblemId.value}:${detailTab.value}`,
  problemScrollRef
);

function syncPracticeScrollEls(): void {
  const root = rootRef.value;
  const listEl = root?.querySelector<HTMLElement>(".practice-list-scroll") ?? null;
  if (listScrollRef.value !== listEl) listScrollRef.value = listEl;
  const detailEl = root?.querySelector<HTMLElement>(".practice-problem-scroll") ?? null;
  if (problemScrollRef.value !== detailEl) problemScrollRef.value = detailEl;
}

watch(
  [
    rootRef, workspaceMode, editorFullscreen, listCollapsed, problemDrawerOpen,
    selectedProblemId, detailTab, detailLoading
  ],
  syncPracticeScrollEls,
  { flush: "post" }
);

function onOpenGenerate(): void {
  generateInitialSource.value = null;
  generateModalOpen.value = true;
}

function closeGenerateModal(): void {
  generateModalOpen.value = false;
  generateInitialSource.value = null;
}

function onJumpAiFromModal(): void {
  closeGenerateModal();
  emit("jump-ai");
}

async function onModalGenerated(res: { problemIds: string[]; repairedCount: number; count: number }): Promise<void> {
  await handleProblemsGenerated(res.problemIds);
  const repairNote = res.repairedCount > 0 ? `（含 ${res.repairedCount} 题自动修复验题）` : "";
  notify(`已生成 ${res.count} 道古法编程题并自动打开${repairNote}`);
}

watch(
  () => props.focusJump?.seq,
  () => {
    const jump = props.focusJump;
    if (!jump?.openGenerateModal) return;
    setWorkspaceMode("problems");
    generateInitialSource.value =
      jump.vaultId && jump.vaultTitle ? { kind: "vault", id: jump.vaultId, title: jump.vaultTitle } : null;
    generateModalOpen.value = true;
  },
  { immediate: true }
);
</script>
