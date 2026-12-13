<template>
  <section class="practice-guide-pane">
    <div class="practice-editor-toolbar">
      <div class="practice-editor-tools-left">
        <PracticeModeSwitch model-value="guide" @select="emit('switch-mode', $event)" />

        <template v-if="tracks.length > 1">
          <button
            v-for="track in tracks"
            :key="track.id"
            type="button"
            class="practice-guide-track-pill"
            :class="{ active: track.id === activeTrack.id }"
            @click="selectTrack(track.id)"
          >
            {{ track.label }}
          </button>
        </template>
        <span v-else class="practice-guide-track-pill active">{{ activeTrack.label }}</span>
      </div>

      <div class="practice-editor-tools-right">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="!prevLesson"
          data-testid="practice-guide-prev"
          @click="prevLesson && selectLesson(prevLesson.id)"
        >
          上一章
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="!nextLesson"
          data-testid="practice-guide-next"
          @click="nextLesson && selectLesson(nextLesson.id)"
        >
          下一章
        </button>
      </div>
    </div>

    <div class="practice-guide-body">
      <aside class="practice-guide-sidebar">
        <div class="practice-guide-side-head">
          <h3 class="practice-guide-side-title">{{ activeTrack.label }}</h3>
          <p class="practice-guide-side-sub">{{ activeTrack.subtitle }}</p>
        </div>

        <nav class="practice-guide-nav" aria-label="入门章节目录">
          <button
            v-for="lesson in trackLessons"
            :key="lesson.id"
            type="button"
            class="practice-guide-nav-item"
            :class="{ active: lesson.id === currentLesson.id }"
            :data-testid="`guide-nav-${lesson.id}`"
            @click="selectLesson(lesson.id)"
          >
            <span class="practice-guide-order">{{ String(lesson.order).padStart(2, "0") }}</span>
            <span class="practice-guide-nav-text">{{ lesson.title }}</span>
          </button>
        </nav>
      </aside>

      <main class="practice-guide-main">
        <article class="practice-guide-article">
          <header class="practice-guide-header">
            <div class="practice-guide-kicker">
              {{ activeTrack.label }} · 第 {{ currentLesson.order }} / {{ trackLessons.length }} 节
            </div>
            <h2 class="practice-guide-title">{{ currentLesson.title }}</h2>
            <p class="practice-guide-tagline">{{ currentLesson.tagline }}</p>
          </header>

          <section>
            <h4 class="practice-guide-sec-title">为什么学</h4>
            <div class="practice-guide-why">{{ currentLesson.whyLearn }}</div>
          </section>

          <section v-if="currentLesson.analogies.length > 0">
            <h4 class="practice-guide-sec-title">对照速懂</h4>
            <div class="practice-guide-table-wrap">
              <table class="practice-guide-table">
                <thead>
                  <tr>
                    <th>{{ activeTrack.targetLabel }}</th>
                    <th>{{ activeTrack.familiarLabel }}</th>
                    <th>核心区别</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, idx) in currentLesson.analogies" :key="idx">
                    <td><code>{{ row.syntax }}</code></td>
                    <td><code>{{ row.familiar }}</code></td>
                    <td>{{ row.note }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section v-if="currentLesson.snippets.length > 0">
            <h4 class="practice-guide-sec-title">可试跑范例</h4>
            <div
              v-for="snippet in currentLesson.snippets"
              :key="snippet.id"
              class="practice-guide-snippet-card"
            >
              <div class="practice-guide-snippet-head">
                <div class="practice-guide-snippet-meta">
                  <span class="practice-guide-snippet-title">{{ snippet.title }}</span>
                  <span class="practice-guide-snippet-note">{{ snippet.expectedNote }}</span>
                </div>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :data-testid="`guide-try-${snippet.id}`"
                  @click="emit('try-snippet', { code: snippet.code, strictTs: snippet.strictTs })"
                >
                  去练手台试跑
                </button>
              </div>
              <pre
                class="practice-guide-snippet-code"
              ><code v-html="highlightTypeScriptCode(snippet.code, { highlightAny: false })"></code></pre>
            </div>
          </section>

          <section v-if="currentLesson.pitfalls.length > 0">
            <h4 class="practice-guide-sec-title">常见避坑</h4>
            <ul class="practice-guide-pitfalls">
              <li v-for="(tip, idx) in currentLesson.pitfalls" :key="idx">{{ tip }}</li>
            </ul>
          </section>

          <section v-if="recommendedProblems.length > 0">
            <h4 class="practice-guide-sec-title">学完立刻练</h4>
            <div class="practice-guide-problems">
              <button
                v-for="item in recommendedProblems"
                :key="item.id"
                type="button"
                class="practice-guide-problem-chip"
                :data-testid="`guide-problem-${item.id}`"
                @click="emit('open-problem', item.id)"
              >
                <span>{{ item.title }}</span>
                <span class="practice-guide-problem-diff">{{ PRACTICE_DIFFICULTY_LABELS[item.difficulty] || item.difficulty }}</span>
                <span v-if="item.status === 'solved' || item.status === 'blind_mastered'" class="practice-guide-problem-solved">✓ 已通</span>
              </button>
            </div>
          </section>
        </article>
      </main>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 「古法编程」(`practice`) 多赛道入门学习视图：
 * - 左侧按赛道顺序展示精简章节目录，右侧呈现场景说明、旧栈思维对照与可高亮代码
 * - 支持一键把范例送入「练手台」实跑并保护原草稿，以及学完直接跳转对应练习题
 */
import type { PracticeProblemListItem } from "@myvibe/core";
import {
  PRACTICE_GUIDE_TRACKS,
  getPracticeGuideLessonById,
  listPracticeGuideLessons
} from "@myvibe/core/browser";
import { computed, ref } from "vue";
import { highlightTypeScriptCode } from "../../utils/tsSyntaxHighlight.js";
import PracticeModeSwitch, { type PracticeWorkspaceMode } from "./PracticeModeSwitch.vue";
import { PRACTICE_DIFFICULTY_LABELS } from "./usePracticeController.js";
import "./practiceGuide.css";

const props = defineProps<{
  problems: PracticeProblemListItem[];
  activeLessonId?: string;
}>();

const emit = defineEmits<{
  (e: "switch-mode", mode: PracticeWorkspaceMode): void;
  (e: "update:activeLessonId", id: string): void;
  (e: "try-snippet", snippet: { code: string; strictTs: boolean }): void;
  (e: "open-problem", problemId: string): void;
}>();

const tracks = PRACTICE_GUIDE_TRACKS;
const firstTrack = tracks[0]!;
const initialLesson = props.activeLessonId ? getPracticeGuideLessonById(props.activeLessonId) : undefined;
const activeTrackId = ref(initialLesson?.trackId ?? firstTrack.id);

const activeTrack = computed(
  () => tracks.find((t) => t.id === activeTrackId.value) ?? firstTrack
);

const trackLessons = computed(() => listPracticeGuideLessons(activeTrack.value.id));

const currentLesson = computed(() => {
  const fromProp = props.activeLessonId ? getPracticeGuideLessonById(props.activeLessonId) : undefined;
  if (fromProp && fromProp.trackId === activeTrack.value.id) return fromProp;
  return trackLessons.value[0]!;
});

const currentIndex = computed(() =>
  trackLessons.value.findIndex((item) => item.id === currentLesson.value.id)
);

const prevLesson = computed(() =>
  currentIndex.value > 0 ? trackLessons.value[currentIndex.value - 1] ?? null : null
);

const nextLesson = computed(() =>
  currentIndex.value >= 0 && currentIndex.value < trackLessons.value.length - 1
    ? trackLessons.value[currentIndex.value + 1] ?? null
    : null
);

const recommendedProblems = computed(() => {
  const byId = new Map(props.problems.map((p) => [p.id, p]));
  return currentLesson.value.practiceProblemIds
    .map((pid) => byId.get(pid))
    .filter((item): item is PracticeProblemListItem => Boolean(item));
});

function selectLesson(id: string): void {
  const target = getPracticeGuideLessonById(id);
  if (target) activeTrackId.value = target.trackId;
  emit("update:activeLessonId", id);
}

function selectTrack(trackId: string): void {
  activeTrackId.value = trackId;
  const firstInTrack = listPracticeGuideLessons(trackId)[0];
  if (firstInTrack) emit("update:activeLessonId", firstInTrack.id);
}
</script>
