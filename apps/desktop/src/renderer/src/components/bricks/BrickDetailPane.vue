<template>
  <div class="detail-header">
    <div class="detail-header-left">
      <button type="button" class="btn btn-sm mobile-back-btn" @click="emit('back')">
        <LineIcon name="arrow-left" :size="14" />
        <span>返回</span>
      </button>
      <div class="detail-header-main">
        <div class="detail-title">
          <span>{{ detail.meta.title }}</span>
          <span class="badge">v{{ detail.meta.version }}</span>
          <template v-if="originStatus?.linked">
            <span
              v-if="originStatus.hasDrift"
              class="badge warn"
              :data-tip="`来源：${originStatus.repoName || originStatus.repoPath || ''}`"
            >
              源项目有更新 ({{ originDriftCount }})
            </span>
            <span v-else class="badge" :data-tip="`来源：${originStatus.repoName || originStatus.repoPath || ''}`">
              源仓已同步
            </span>
          </template>
        </div>
        <div class="detail-sub" :title="`${detail.meta.id} · ${detail.meta.summary}`">
          {{ detail.meta.id }} · {{ detail.meta.summary }}
        </div>
      </div>
    </div>
    <div class="detail-header-actions">
      <button
        v-if="originStatus?.linked && originStatus.hasDrift"
        type="button"
        class="btn btn-sm btn-warn"
        :class="{ 'is-active-tool': originCompareOpen }"
        data-tip="查看源仓库代码改动并一键同步"
        @click="emit('update:originCompareOpen', !originCompareOpen)"
      >
        <LineIcon name="git-branch" :size="14" />
        <span>对比源项目</span>
      </button>
      <div ref="deliverPopoverWrapRef" class="persona-repo-anchor">
        <button
          type="button"
          class="btn btn-sm btn-primary"
          data-tip="一键投递源码到本机项目子目录"
          @click="toggleDeliverPopover"
        >
          <LineIcon name="folder-open" :size="14" />
          <span>投递到项目</span>
          <LineIcon name="chevron-down" :size="11" />
        </button>

        <div v-if="deliverPopoverOpen" class="persona-repo-popover">
          <div class="persona-repo-head">选择目标项目并投递源码</div>
          <div class="brick-deliver-subdir">
            <span class="meta-line" style="margin-top: 0; white-space: nowrap">目标子目录</span>
            <input
              v-model="deliverSubDir"
              class="input"
              style="height: 26px; font-size: 12px"
              placeholder="如 src/components"
            />
          </div>
          <div v-if="localGitRepos.length > 0" class="persona-repo-list">
            <button
              v-for="repo in localGitRepos"
              :key="repo.path"
              type="button"
              class="persona-repo-item"
              @click="deliverToRepo(repo.path)"
            >
              <LineIcon name="folder" :size="13" />
              <span class="persona-repo-name">{{ repo.name }}</span>
              <span class="persona-repo-path">{{ repo.path }}</span>
            </button>
          </div>
          <div v-else class="persona-repo-empty">未在旁路目录发现本地项目</div>
          <div class="persona-repo-foot">
            <button type="button" class="persona-repo-other" @click="pickOtherDeliverDir">选择其他文件夹…</button>
          </div>
        </div>
      </div>
      <button type="button" class="btn btn-sm" @click="emit('edit')">
        <LineIcon name="edit" :size="14" />
        <span>更新版本</span>
      </button>
      <button type="button" class="btn btn-sm btn-danger" @click="emit('remove')">
        <LineIcon name="trash" :size="14" />
        <span>删除</span>
      </button>
    </div>
  </div>

  <div v-if="originCompareOpen && originStatus?.linked && originStatus.hasDrift" class="detail-scroll">
    <BrickOriginCompare
      :status="originStatus"
      :pulling="originPulling"
      @collapse="emit('update:originCompareOpen', false)"
      @pull="emit('pull-origin')"
    />
  </div>
  <div v-else class="detail-scroll">
    <div class="prose-wrap">
      <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
        该代码轮子在本地保存时触发了敏感信息软警告（本地允许留存，对外分享或推外部 Git 时将亮红灯提醒）。
      </div>
      <div v-if="referencingNotes.length > 0" class="knowledge-link-bar">
        <span class="knowledge-link-label">关联经验笔记</span>
        <button
          v-for="note in referencingNotes"
          :key="note.id"
          type="button"
          class="knowledge-jump-pill"
          :title="note.summary"
          @click="emit('jump-note', note.id)"
        >
          <LineIcon name="book" :size="12" />
          <span>{{ note.title }} →</span>
        </button>
      </div>
      <div class="md-body" v-html="brickHtml" />
      <h4 style="margin: 20px 0 10px">源码文件（共 {{ detail.files.length }} 个）</h4>
      <div v-if="detail.files.length > 1" class="file-tabs detail-file-tabs">
        <button
          type="button"
          class="file-tab"
          :class="{ active: viewFileTab === '__all__' }"
          @click="emit('update:viewFileTab', '__all__')"
        >
          全部 ({{ detail.files.length }})
        </button>
        <button
          v-for="f in detail.files"
          :key="f.path"
          type="button"
          class="file-tab"
          :class="{ active: viewFileTab === f.path }"
          @click="emit('update:viewFileTab', f.path)"
        >
          {{ f.path }}
        </button>
      </div>
      <div v-for="f in displayedDetailFiles" :key="f.path" style="margin-bottom: 14px">
        <div class="brick-file-head">
          <span class="brick-file-path">{{ f.path }}</span>
          <button type="button" class="btn btn-sm" @click="copySourceFile(f.path, f.content)">
            <LineIcon :name="copiedFilePath === f.path ? 'check' : 'clipboard'" :size="13" />
            <span>{{ copiedFilePath === f.path ? "已复制" : "复制" }}</span>
          </button>
        </div>
        <pre class="code-block">{{ f.content }}</pre>
      </div>
    </div>
  </div>

  <!-- Web 调试模式下输入目标目录路径投递代码轮子 -->
  <div v-if="deliverModalOpen" class="modal-mask" @click.self="deliverModalOpen = false">
    <div class="modal-card">
      <h3 style="margin: 0 0 8px; font-size: 15px">投递代码轮子到目录</h3>
      <div class="meta-line" style="margin-bottom: 10px">
        输入目标项目文件夹路径，将把「{{ detail.meta.title }}」的全部源码文件写入该目录：
      </div>
      <input
        v-model="deliverDirDraft"
        class="input"
        placeholder="例如：D:\projects\my-app\src\components"
        @keydown.enter="confirmWebDeliver"
      />
      <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
        <button type="button" class="btn" @click="deliverModalOpen = false">取消</button>
        <button type="button" class="btn btn-primary" @click="confirmWebDeliver">确认投递</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 代码轮子详情区（多根节点：头部操作条 + 内容滚动区 + Web 投递弹窗，直接填充父级 .detail-pane）：
 * 标题与来源漂移徽标、「对比源项目 / 投递到项目 / 更新版本 / 删除」操作、说明 Markdown、
 * 源码文件标签页与复制、关联经验笔记跳转。投递（弹层 + 目录选择 + applyBrickToDir）与复制反馈自包含，
 * 其余动作（返回 / 编辑 / 删除 / 同步来源）通过事件交给 BricksView。
 */
import type { BrickFileEntry, BrickMeta, BrickOriginStatus, NoteMeta } from "@myvibe/core";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";
import BrickOriginCompare from "./BrickOriginCompare.vue";
import { useLocalGitRepos } from "./useLocalGitRepos.js";

const props = defineProps<{
  detail: { meta: BrickMeta; brickMd: string; files: BrickFileEntry[] };
  originStatus: BrickOriginStatus | null;
  originCompareOpen: boolean;
  originPulling: boolean;
  /** 在经验笔记中引用了当前代码轮子的笔记 */
  referencingNotes: NoteMeta[];
  /** 源码标签页：`__all__` 或某个文件路径 */
  viewFileTab: string;
}>();

const emit = defineEmits<{
  (e: "back"): void;
  (e: "edit"): void;
  (e: "remove"): void;
  (e: "pull-origin"): void;
  (e: "jump-note", id: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "update:originCompareOpen", value: boolean): void;
  (e: "update:viewFileTab", value: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);
const { localGitRepos, ensureLoaded } = useLocalGitRepos();

const copiedFilePath = ref("");
const deliverModalOpen = ref(false);
const deliverDirDraft = ref("");
const deliverPopoverOpen = ref(false);
const deliverPopoverWrapRef = ref<HTMLElement | null>(null);
const deliverSubDir = ref("src");
let copyTimer: number | undefined;

const brickHtml = computed(() => renderMarkdown(props.detail.brickMd || ""));
const displayedDetailFiles = computed(() => {
  const files = props.detail.files;
  if (files.length <= 1 || props.viewFileTab === "__all__") return files;
  const matched = files.filter((f) => f.path === props.viewFileTab);
  return matched.length > 0 ? matched : files;
});
const originDriftCount = computed(() => {
  const s = props.originStatus;
  if (!s) return 0;
  return s.changedFiles.length > 0 ? s.changedFiles.length : s.missingRepoFiles.length;
});

/** 切换到另一个代码轮子时：按分类预设投递子目录，并收起弹层 */
watch(
  () => [props.detail.meta.id, props.detail.meta.category] as const,
  ([, category]) => {
    deliverPopoverOpen.value = false;
    const cat = (category || "").toLowerCase();
    deliverSubDir.value =
      cat === "vue" || cat === "uniapp" ? "src/components" : cat === "utils" ? "src/utils" : "src";
  },
  { immediate: true }
);

async function copySourceFile(filePath: string, content: string) {
  try {
    await navigator.clipboard.writeText(content);
    copiedFilePath.value = filePath;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copiedFilePath.value = "";
    }, 1500);
    notify(`已复制：${filePath}`);
  } catch {
    notify("剪贴板写入失败，请手动复制", true);
  }
}

async function deliverToDir(targetDir: string) {
  const id = props.detail.meta.id;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.applyBrickToDir(toIpcPlain({ id, targetDir, overwrite: true }))
  );
  if (!res) return;
  notify(`已投递 ${res.writtenFiles.length} 个源码文件至 ${res.targetDir}`);
}

async function toggleDeliverPopover() {
  const next = !deliverPopoverOpen.value;
  deliverPopoverOpen.value = next;
  if (next) await ensureLoaded();
}

/** 投递到选定项目：目标 = 项目根目录 + 归一化后的子目录（沿用项目路径的分隔符风格） */
async function deliverToRepo(repoRoot: string) {
  deliverPopoverOpen.value = false;
  const sub = deliverSubDir.value.trim().replace(/^[/\\]+|[/\\]+$/g, "");
  const sep = repoRoot.includes("\\") ? "\\" : "/";
  const normalizedSub = sub.replace(/[/\\]+/g, sep);
  const fullTarget = normalizedSub ? `${repoRoot.replace(/[/\\]+$/, "")}${sep}${normalizedSub}` : repoRoot;
  await deliverToDir(fullTarget);
}

async function pickOtherDeliverDir() {
  deliverPopoverOpen.value = false;
  if (window.myvibe.isElectron === false) {
    deliverDirDraft.value = "";
    deliverModalOpen.value = true;
    return;
  }
  const picked = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择投递代码轮子的目标文件夹")
  );
  if (picked) {
    await deliverToDir(picked);
  }
}

async function confirmWebDeliver() {
  const dir = deliverDirDraft.value.trim();
  if (!dir) return;
  deliverModalOpen.value = false;
  await deliverToDir(dir);
}

function handleOutsideDeliverPopover(e: MouseEvent) {
  if (!deliverPopoverOpen.value) return;
  const wrap = deliverPopoverWrapRef.value;
  if (wrap && !wrap.contains(e.target as Node)) {
    deliverPopoverOpen.value = false;
  }
}

/** 仅在页面激活态监听外部点击（KeepAlive 缓存页不响应） */
useActiveDomListeners(() => {
  document.addEventListener("mousedown", handleOutsideDeliverPopover, true);
  return () => document.removeEventListener("mousedown", handleOutsideDeliverPopover, true);
});

onBeforeUnmount(() => {
  if (copyTimer) window.clearTimeout(copyTimer);
});
</script>

<style scoped>
.btn.is-active-tool {
  background: var(--bg-active);
  border-color: var(--btn-ink);
}

.detail-file-tabs {
  margin-bottom: 12px;
}
</style>
