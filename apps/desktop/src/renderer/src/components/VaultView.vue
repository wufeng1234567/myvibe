<template>
  <div class="split-pane">
    <!-- Left Column: Dropzone + Search + Vault List -->
    <div class="panel">
      <div class="panel-head">
        <div
          class="dropzone"
          :class="{ dragging }"
          style="width: 100%"
          @dragover.prevent="dragging = true"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDropFiles"
        >
          <div>拖入任意本地文件到此处（Word / PDF / HTML / Markdown / 源码）</div>
          <div style="margin-top: 6px; display: flex; justify-content: center; gap: 8px">
            <button class="btn" @click="pickFilesDialog">选择文件</button>
            <button class="btn" @click="reloadList">刷新</button>
          </div>
        </div>

        <div style="display: flex; gap: 6px; width: 100%">
          <input
            v-model="searchQuery"
            class="input"
            placeholder="全文检索文件名、标签、伴生便签或正文..."
            @keydown.enter="reloadList"
          />
          <button class="btn btn-primary" @click="reloadList">搜索</button>
        </div>

        <div class="chips">
          <button class="chip" :class="{ active: activeFilter === 'all' }" @click="setFilter('all')">
            全部 ({{ allTotal }})
          </button>
          <button
            class="chip"
            :class="{ active: activeFilter === 'light_text' }"
            @click="setFilter('light_text')"
          >
            轻文本直读
          </button>
          <button
            class="chip"
            :class="{ active: activeFilter === 'heavy_doc' }"
            @click="setFilter('heavy_doc')"
          >
            重格式原件
          </button>
          <button
            class="chip"
            :class="{ active: activeFilter === 'missing_source' }"
            @click="setFilter('missing_source')"
          >
            失效断链
          </button>
        </div>
      </div>

      <div class="panel-scroll">
        <div v-if="items.length === 0" class="meta-line" style="padding: 18px 4px; text-align: center">
          暂无匹配文件。可直接把本地文档拖进来，自行选择「原地链接」或「拷贝托管」。
        </div>
        <div
          v-for="item in items"
          :key="item.id"
          class="item-card"
          :class="{ selected: selectedId === item.id }"
          @click="selectItem(item.id)"
        >
          <div class="card-top">
            <div class="card-title">{{ item.title }}</div>
            <span class="badge" :class="item.indexStatus === 'missing_source' ? 'danger' : 'accent'">
              {{ item.sourceMode === 'linked' ? '外部链接' : '本地托管' }}
            </span>
          </div>
          <div class="meta-line">
            <span>{{ item.ext || 'file' }}</span>
            <span> · {{ item.openMode === 'inline_edit' ? '内嵌读写' : '系统打开' }}</span>
            <span v-if="item.indexStatus === 'missing_source'" style="color: var(--danger-text)">
              · 原件失联
            </span>
            <span v-else-if="item.chunkCount > 0"> · {{ item.chunkCount }} 片段</span>
          </div>
          <div v-if="item.snippet || item.companionPreview" class="meta-line">
            {{ item.snippet || item.companionPreview }}
          </div>
        </div>
      </div>
    </div>

    <!-- Right Column: Graded Viewer + Companion Note -->
    <div class="panel">
      <template v-if="detail">
        <div class="panel-head" style="justify-content: space-between">
          <div style="min-width: 0">
            <div style="font-weight: 700; font-size: 14.5px">{{ detail.asset.title }}</div>
            <div class="meta-line">{{ detail.asset.resolvedPath }}</div>
          </div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap">
            <button
              v-if="detail.asset.indexStatus === 'missing_source'"
              class="btn btn-warn"
              @click="relocateCurrent"
            >
              重新定位原件
            </button>
            <button
              v-if="detail.asset.openMode === 'external_app' && detail.asset.indexStatus !== 'missing_source'"
              class="btn btn-primary"
              @click="openInSystem"
            >
              用系统默认程序打开
            </button>
            <button
              v-if="detail.asset.indexStatus !== 'missing_source'"
              class="btn"
              @click="locateInFolder"
            >
              在文件夹中定位
            </button>
            <button class="btn btn-danger" @click="removeCurrent">移除记录</button>
          </div>
        </div>

        <div class="panel-scroll" style="display: grid; grid-template-rows: minmax(220px, 1fr) auto; gap: 14px">
          <!-- Graded Content Area -->
          <div style="min-height: 0; display: flex; flex-direction: column">
            <template v-if="detail.asset.openMode === 'inline_edit' && detail.asset.indexStatus !== 'missing_source'">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px">
                <span class="meta-line">轻文本模式：可直接在拾叶内阅读并实时编辑原文件</span>
                <div style="display: flex; gap: 6px">
                  <button class="btn" @click="editingInline = !editingInline">
                    {{ editingInline ? '切换阅读预览' : '切换编辑源码' }}
                  </button>
                  <button v-if="editingInline" class="btn btn-primary" @click="saveInline">
                    保存文件内容
                  </button>
                </div>
              </div>
              <textarea
                v-if="editingInline"
                v-model="inlineDraft"
                class="textarea"
                style="flex: 1; min-height: 240px; font-family: Consolas, monospace"
              />
              <div
                v-else
                class="md-body"
                style="flex: 1; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; padding: 12px"
                v-html="inlinePreviewHtml"
              />
            </template>

            <template v-else>
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px">
                <span class="meta-line">
                  重格式只读检索索引（状态：{{ detail.asset.indexStatus }} · 点击上方按钮用 WPS/阅读器/浏览器保真打开）
                </span>
              </div>
              <div
                v-if="detail.chunks.length === 0"
                class="alert-box warn"
                style="margin-top: 4px"
              >
                未提取到可检索纯文本（可能是扫描件或二进制格式），你依然可以通过右侧/下方「伴生便签」与标签检索定位它。
              </div>
              <div v-else style="display: flex; flex-direction: column; gap: 8px; overflow-y: auto">
                <div
                  v-for="chunk in detail.chunks"
                  :key="chunk.chunkIndex"
                  class="item-card"
                  style="margin-bottom: 0"
                  @click="loadFullChunk(chunk.chunkIndex)"
                >
                  <div class="card-top">
                    <span class="badge accent">{{ chunk.locator }}</span>
                    <span class="meta-line">~{{ chunk.tokenEstimate }} tokens（点击查看完整分段）</span>
                  </div>
                  <div class="meta-line">{{ activeChunkIndex === chunk.chunkIndex ? activeChunkText : chunk.preview }}</div>
                </div>
              </div>
            </template>
          </div>

          <!-- Companion Markdown Card -->
          <div style="border-top: 1px solid var(--border); padding-top: 10px">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px">
              <strong>伴生便签卡片 & 标签（独立存放在拾叶数据区，不修改外部原目录）</strong>
              <button class="btn btn-primary" @click="saveCompanion">保存便签与标签</button>
            </div>
            <input
              v-model="companionTagsText"
              class="input"
              style="margin-bottom: 6px"
              placeholder="逗号分隔标签，例如：合同, 架构评审, PDF"
            />
            <textarea
              v-model="companionDraft"
              class="textarea"
              rows="4"
              placeholder="在此记录该文件的摘要、核心结论或个人批注（支持 Markdown）..."
            />
          </div>
        </div>
      </template>

      <div v-else class="panel-scroll" style="display: grid; place-items: center; color: var(--text-3)">
        从左侧选择一个文件，或直接把文件拖入拾叶工作台
      </div>
    </div>

    <!-- Ingest Mode Modal (managed vs linked) -->
    <div v-if="pendingPaths.length > 0" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px">入库方式选择（{{ pendingPaths.length }} 个文件）</h3>
        <div class="meta-line" style="margin-bottom: 10px">
          <div>• <strong>原地链接 (linked)</strong>：仅登记外部绝对路径，不拷贝大原件、绝不写入原目录。</div>
          <div>• <strong>拷贝托管 (managed)</strong>：复制原件至拾叶本地 blobs 托管区，后续移动原文件也不丢链。</div>
        </div>
        <div style="margin-bottom: 10px">
          <label class="meta-line">附加标签（可选，逗号分隔）：</label>
          <input v-model="pendingTags" class="input" placeholder="例如：简历资料, 需求文档" />
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px">
          <button class="btn" @click="pendingPaths = []">取消</button>
          <button class="btn" @click="confirmIngest('linked')">原地链接 (linked)</button>
          <button class="btn btn-primary" @click="confirmIngest('managed')">拷贝托管 (managed)</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { renderMarkdown } from "../utils/markdown.js";

const emit = defineEmits<{ (e: "refresh-status"): void; (e: "notify", msg: string): void }>();

interface VaultListItem {
  id: string;
  title: string;
  subKind: string;
  sourceMode: "managed" | "linked";
  openMode: "inline_edit" | "external_app";
  ext: string;
  resolvedPath: string;
  indexStatus: string;
  tags: string[];
  chunkCount: number;
  companionPreview?: string;
  snippet?: string;
}

const searchQuery = ref("");
const activeFilter = ref<"all" | "light_text" | "heavy_doc" | "missing_source">("all");
const allTotal = ref(0);
const items = ref<VaultListItem[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{
  asset: VaultListItem;
  companionMarkdown: string;
  inlineContent?: string;
  chunks: Array<{ chunkIndex: number; locator: string; tokenEstimate: number; preview: string }>;
} | null>(null);

const editingInline = ref(false);
const inlineDraft = ref("");
const companionDraft = ref("");
const companionTagsText = ref("");
const activeChunkIndex = ref<number | null>(null);
const activeChunkText = ref("");
const dragging = ref(false);
const pendingPaths = ref<string[]>([]);
const pendingTags = ref("");

const inlinePreviewHtml = computed(() => {
  if (!detail.value) return "";
  const content = inlineDraft.value;
  if ([".md", ".markdown"].includes(detail.value.asset.ext)) {
    return renderMarkdown(content);
  }
  return renderMarkdown(`\`\`\`\n${content}\n\`\`\``);
});

async function reloadList() {
  const allRes = await window.myvibe.listVaultFiles();
  allTotal.value = allRes.allTotal;

  if (searchQuery.value.trim()) {
    const hits = await window.myvibe.searchVault({
      query: searchQuery.value.trim(),
      subKind:
        activeFilter.value === "light_text" || activeFilter.value === "heavy_doc"
          ? activeFilter.value
          : undefined
    });
    items.value = hits;
  } else {
    const filters: Record<string, string> = {};
    if (activeFilter.value === "light_text" || activeFilter.value === "heavy_doc") {
      filters.subKind = activeFilter.value;
    } else if (activeFilter.value === "missing_source") {
      filters.status = "missing_source";
    }
    const filtered = await window.myvibe.listVaultFiles(filters);
    items.value = filtered.items;
  }
}

function setFilter(f: "all" | "light_text" | "heavy_doc" | "missing_source") {
  activeFilter.value = f;
  void reloadList();
}

async function selectItem(id: string) {
  selectedId.value = id;
  editingInline.value = false;
  activeChunkIndex.value = null;
  activeChunkText.value = "";
  const res = await window.myvibe.getVaultDetail(id);
  detail.value = res;
  inlineDraft.value = res.inlineContent || "";
  companionDraft.value = res.companionMarkdown || "";
  companionTagsText.value = (res.asset.tags || []).join(", ");
}

function onDropFiles(e: DragEvent) {
  dragging.value = false;
  const files = Array.from(e.dataTransfer?.files || []);
  const paths = files.map((f) => window.myvibe.getPathForFile(f)).filter(Boolean);
  if (paths.length > 0) {
    pendingPaths.value = paths;
  }
}

async function pickFilesDialog() {
  const picked = await window.myvibe.pickFiles();
  if (picked.length > 0) {
    pendingPaths.value = picked;
  }
}

async function confirmIngest(sourceMode: "managed" | "linked") {
  const paths = [...pendingPaths.value];
  const tags = pendingTags.value
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  pendingPaths.value = [];
  pendingTags.value = "";
  const ingested = await window.myvibe.ingestVaultFiles({ paths, sourceMode, tags });
  await reloadList();
  emit("refresh-status");
  if (ingested.length > 0) {
    await selectItem(ingested[0].id);
    emit("notify", `已入库 ${ingested.length} 个文件（${sourceMode === "linked" ? "外部链接" : "拷贝托管"}）`);
  }
}

async function saveInline() {
  if (!detail.value) return;
  await window.myvibe.saveLightText(detail.value.asset.id, inlineDraft.value);
  await selectItem(detail.value.asset.id);
  await reloadList();
  emit("notify", "已保存原文件并刷新全文检索索引");
}

async function saveCompanion() {
  if (!detail.value) return;
  const tags = companionTagsText.value
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  await window.myvibe.saveCompanionNote(detail.value.asset.id, companionDraft.value, tags);
  await selectItem(detail.value.asset.id);
  await reloadList();
  emit("notify", "伴生便签与标签已保存");
}

async function loadFullChunk(chunkIndex: number) {
  if (!detail.value) return;
  const chunk = await window.myvibe.readFileChunk(detail.value.asset.id, chunkIndex);
  activeChunkIndex.value = chunkIndex;
  activeChunkText.value = chunk.rawText;
}

async function openInSystem() {
  if (!detail.value) return;
  await window.myvibe.openPath(detail.value.asset.resolvedPath);
}

async function locateInFolder() {
  if (!detail.value) return;
  await window.myvibe.showItemInFolder(detail.value.asset.resolvedPath);
}

async function relocateCurrent() {
  if (!detail.value) return;
  const picked = await window.myvibe.pickFiles();
  if (picked.length > 0) {
    await window.myvibe.relocateVaultFile(detail.value.asset.id, picked[0]);
    await selectItem(detail.value.asset.id);
    await reloadList();
    emit("notify", "已重新链接原件并重建索引");
  }
}

async function removeCurrent() {
  if (!detail.value) return;
  await window.myvibe.deleteVaultFile(detail.value.asset.id);
  detail.value = null;
  selectedId.value = null;
  await reloadList();
  emit("refresh-status");
  emit("notify", "已从拾叶文件台移除");
}

onMounted(() => {
  void reloadList();
});
</script>
