<template>
  <div v-if="visible" class="update-banner" :class="`is-${state.phase}`" role="status" aria-live="polite">
    <div class="update-banner-main">
      <div class="update-banner-title">
        <template v-if="state.phase === 'available'">发现新版本</template>
        <template v-else-if="state.phase === 'downloading'">正在下载更新</template>
        <template v-else-if="state.phase === 'downloaded'">更新包已就绪</template>
        <template v-else-if="state.phase === 'checking'">正在检查更新…</template>
        <template v-else-if="state.phase === 'error'">
          {{ failedAction === 'download' ? '下载更新失败' : '检查更新失败' }}
        </template>
        <span v-if="versionCompareText" class="update-banner-ver">{{ versionCompareText }}</span>
      </div>

      <div v-if="metaText" class="update-banner-meta">{{ metaText }}</div>

      <ul v-if="noteLines.length && (state.phase === 'available' || state.phase === 'downloaded')" class="update-banner-notes">
        <li v-for="(line, i) in noteLines" :key="i">{{ line }}</li>
      </ul>

      <div v-if="state.phase === 'downloading'" class="update-banner-progress-wrap">
        <div class="update-banner-bar">
          <i :style="{ width: `${state.progressPercent ?? 0}%` }" />
        </div>
        <div class="update-banner-progress-text">
          <span>{{ state.progressPercent ?? 0 }}%</span>
          <span>{{ progressDetail }}</span>
        </div>
      </div>

      <div v-else-if="state.phase === 'checking'" class="update-banner-hint">
        正在连接 GitHub Releases 检测新版本，请稍候…
      </div>
      <div v-else-if="state.phase === 'error' && state.error" class="update-banner-error">
        {{ state.error }}
      </div>
      <div v-else-if="state.phase === 'downloaded'" class="update-banner-hint">
        重启后自动完成安装，本地题库与笔记会完整保留。
      </div>
    </div>

    <div class="update-banner-actions">
      <template v-if="state.phase === 'available'">
        <button type="button" class="btn btn-sm btn-primary" @click="onDownload">立即更新</button>
        <button type="button" class="btn btn-sm" @click="onSkipVersion">跳过此版本</button>
        <button type="button" class="btn btn-sm" @click="onDismissCurrent">稍后</button>
        <button type="button" class="btn btn-sm" @click="onOpenReleases">下载页</button>
      </template>
      <template v-else-if="state.phase === 'downloading'">
        <button type="button" class="btn btn-sm" @click="dismissedDownloading = true">后台下载</button>
      </template>
      <template v-else-if="state.phase === 'downloaded'">
        <button type="button" class="btn btn-sm btn-primary" @click="onInstall">重启并安装</button>
        <button type="button" class="btn btn-sm" @click="dismissedDownloaded = true">稍后</button>
      </template>
      <template v-else-if="state.phase === 'error'">
        <button type="button" class="btn btn-sm btn-primary" @click="onRetry">重试</button>
        <button type="button" class="btn btn-sm" @click="onOpenReleases">前往下载页</button>
        <button type="button" class="btn btn-sm" @click="dismissedError = true">关闭</button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 自动更新卡片：版本对比 + 大小/发布日期 + 可滚动逐条说明 + 实时速度进度 + 跳过/重试。
 * 纯文本插值渲染更新说明（不使用 v-html），对外暴露 open() 并响应 openSeq 重新唤起。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { AppUpdateState } from "../../../shared/updaterIpcContract.js";

function formatBytes(n: unknown, perSecond = false): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  const suffix = perSecond ? "/s" : "";
  if (n === 0) return `0 B${suffix}`;
  if (n >= 1024 ** 3) return `${Number((n / 1024 ** 3).toFixed(1))} GB${suffix}`;
  if (n >= 1024 ** 2) return `${Number((n / 1024 ** 2).toFixed(1))} MB${suffix}`;
  if (n >= 1024) return `${Number((n / 1024).toFixed(1))} KB${suffix}`;
  return `${Math.round(n)} B${suffix}`;
}

const props = withDefaults(defineProps<{ openSeq?: number }>(), { openSeq: 0 });

const emit = defineEmits<{
  (e: "update-available", hasUpdate: boolean): void;
  (e: "phase-change", phase: AppUpdateState["phase"]): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const state = ref<AppUpdateState>({
  phase: "idle",
  currentVersion: "",
  releaseUrl: "https://github.com/wufeng1234567/myvibe/releases"
});
const dismissedVersion = ref("");
const dismissedDownloaded = ref(false);
const dismissedDownloading = ref(false);
const dismissedError = ref(false);
const manualOpen = ref(false);
const failedAction = ref<"check" | "download">("check");
let stopListen: (() => void) | undefined;

const versionCompareText = computed(() => {
  if (!state.value.latestVersion) return "";
  return `v${state.value.currentVersion || "?"} → v${state.value.latestVersion}`;
});

const metaText = computed(() => {
  const size = state.value.fileSizeBytes || state.value.total;
  const parts: string[] = [];
  if (size) parts.push(`安装包 ${formatBytes(size)}`);
  if (state.value.releaseDate) parts.push(`发布于 ${state.value.releaseDate.slice(0, 10)}`);
  return parts.join(" · ");
});

const noteLines = computed(() => {
  if (state.value.releaseNoteLines?.length) return state.value.releaseNoteLines;
  if (state.value.releaseNotes) {
    return state.value.releaseNotes
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 40);
  }
  return [];
});

const progressDetail = computed(() => {
  const done = formatBytes(state.value.transferred ?? 0) || "0 B";
  const totalSize = state.value.total || state.value.fileSizeBytes;
  const total = totalSize ? formatBytes(totalSize) : "…";
  const speed = formatBytes(state.value.bytesPerSecond || 0, true);
  return `${done} / ${total} · ${speed}`;
});

const visible = computed(() => {
  const s = state.value;
  if (s.phase === "available") {
    const latest = s.latestVersion || "seen";
    if (manualOpen.value) return true;
    if (s.skippedVersion && s.skippedVersion === s.latestVersion) return false;
    return dismissedVersion.value !== latest;
  }
  if (s.phase === "downloading") return !dismissedDownloading.value || manualOpen.value;
  if (s.phase === "checking") return Boolean(s.manual || manualOpen.value);
  if (s.phase === "downloaded") return !dismissedDownloaded.value || manualOpen.value;
  if (s.phase === "error") return Boolean(s.manual || manualOpen.value) && !dismissedError.value;
  return false;
});

function applyState(next: AppUpdateState): void {
  const prevPhase = state.value.phase;
  state.value = next;
  emit("phase-change", next.phase);
  if (next.phase === "available" && prevPhase !== "available") {
    dismissedVersion.value = "";
    manualOpen.value = next.manual === true;
  }
  if (next.phase === "checking") dismissedError.value = false;
  if (next.phase === "downloaded") {
    dismissedDownloaded.value = false;
    dismissedDownloading.value = false;
  }
  if (next.phase === "error" && next.manual) {
    dismissedError.value = false;
    if (prevPhase !== "downloading") failedAction.value = "check";
  }
  if (next.phase === "idle" || next.phase === "not-available") manualOpen.value = false;
  emit("update-available", next.phase === "available" || next.phase === "downloaded" || next.phase === "downloading");
  if (next.manual && next.phase !== prevPhase && next.phase === "not-available") {
    emit("notify", `当前已是最新版本 (v${next.currentVersion})`);
  }
}

function open(): void {
  manualOpen.value = true;
  dismissedVersion.value = "";
  dismissedDownloaded.value = false;
  dismissedDownloading.value = false;
  dismissedError.value = false;
}

defineExpose({ open });
watch(() => props.openSeq, (seq, prev) => {
  if (seq > 0 && seq !== prev) open();
});

async function onDownload(): Promise<void> {
  failedAction.value = "download";
  manualOpen.value = false;
  try {
    const next = await window.myvibe.downloadUpdate();
    if (next) applyState(next);
  } catch (err) {
    emit("notify", `下载更新失败：${err instanceof Error ? err.message : String(err)}`, true);
  }
}

async function onInstall(): Promise<void> {
  try {
    await window.myvibe.installUpdate();
  } catch (err) {
    emit("notify", `启动安装失败：${err instanceof Error ? err.message : String(err)}`, true);
  }
}

async function onRetry(): Promise<void> {
  if (failedAction.value === "download" && state.value.latestVersion) {
    await onDownload();
    return;
  }
  failedAction.value = "check";
  try {
    const next = await window.myvibe.checkForUpdates();
    if (next) applyState(next);
  } catch (err) {
    emit("notify", `检查更新失败：${err instanceof Error ? err.message : String(err)}`, true);
  }
}

function onDismissCurrent(): void {
  dismissedVersion.value = state.value.latestVersion || "seen";
  manualOpen.value = false;
}

async function onSkipVersion(): Promise<void> {
  const version = state.value.latestVersion;
  onDismissCurrent();
  if (!version) return;
  try {
    const next = await window.myvibe.skipUpdateVersion(version);
    if (next) {
      state.value = next;
      emit("phase-change", next.phase);
    }
    emit("notify", `已跳过 v${version}，下次手动检查更新仍可发现该版本`);
  } catch (err) {
    emit("notify", `跳过版本失败：${err instanceof Error ? err.message : String(err)}`, true);
  }
}

function onOpenReleases(): void {
  void window.myvibe.openReleasePage();
}

onMounted(async () => {
  stopListen = window.myvibe.onUpdateStatus?.((next) => applyState(next));
  try {
    const init = await window.myvibe.getUpdateState?.();
    if (init) applyState(init);
  } catch {
    // 忽略纯浏览器环境或初始化异常
  }
});

onBeforeUnmount(() => {
  stopListen?.();
});
</script>

<style scoped>
.update-banner {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 90;
  width: min(420px, calc(100vw - 32px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--bg-canvas);
  color: var(--text-1);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
}
.update-banner.is-error { border-color: var(--danger-border); }
.update-banner-main { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.update-banner-title { font-size: 13.5px; font-weight: 600; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.update-banner-ver { font-size: 12.5px; font-weight: 600; color: var(--text-2); font-variant-numeric: tabular-nums; }
.update-banner-meta { font-size: 11.5px; color: var(--text-2); }
.update-banner-notes {
  margin: 2px 0 0;
  padding: 6px 8px 6px 24px;
  max-height: 156px;
  overflow-y: auto;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-2);
  background: var(--bg-subtle);
  border-radius: 6px;
  word-break: break-word;
}
.update-banner-notes li { margin: 2px 0; }
.update-banner-progress-wrap { display: flex; flex-direction: column; gap: 5px; }
.update-banner-progress-text { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--text-2); font-variant-numeric: tabular-nums; }
.update-banner-bar { height: 6px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; }
.update-banner-bar i { display: block; height: 100%; background: var(--btn-ink); transition: width 0.2s ease; }
.update-banner-error { font-size: 12px; line-height: 1.5; color: var(--text-1); word-break: break-word; }
.update-banner-hint { font-size: 12px; line-height: 1.5; color: var(--text-2); }
.update-banner-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
</style>
