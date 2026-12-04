<template>
  <Teleport to="body">
    <div v-if="visible" class="modal-mask global-search-mask" @mousedown.self="$emit('close')">
      <div class="global-search-card" role="dialog" aria-modal="true" aria-label="全局跨核搜索">
        <div class="global-search-head">
          <LineIcon name="search" :size="15" />
          <input
            ref="inputRef"
            :value="query"
            class="global-search-input"
            placeholder="全局搜索文件台文档、经验笔记、代码轮子、开发画像或模型..."
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
            @input="onInput(($event.target as HTMLInputElement).value)"
            @keydown.down.prevent="moveActive(1)"
            @keydown.up.prevent="moveActive(-1)"
            @keydown.enter.prevent="confirmActive"
            @keydown.escape.prevent="$emit('close')"
          />
          <button v-if="query" type="button" class="stage-find-nav" title="清空" @click="clearInput">
            <LineIcon name="x" :size="13" />
          </button>
          <kbd class="global-search-esc">ESC</kbd>
        </div>

        <div class="global-search-body">
          <div v-if="loading && flatResults.length === 0" class="global-search-empty">
            正在跨核检索...
          </div>
          <div v-else-if="flatResults.length === 0" class="global-search-empty">
            未找到与「{{ query }}」匹配的文档、经验笔记或代码轮子
          </div>
          <template v-else>
            <div v-for="group in groupedSections" :key="group.key" class="global-search-group">
              <div class="global-search-group-title">{{ group.label }} ({{ group.items.length }})</div>
              <button
                v-for="item in group.items"
                :key="item.uid"
                type="button"
                class="global-search-item"
                :class="{ active: activeUid === item.uid }"
                @mouseenter="activeUid = item.uid"
                @click="selectEntry(item)"
              >
                <span class="global-search-item-icon">
                  <img
                    v-if="item.iconUrl"
                    :src="item.iconUrl"
                    alt=""
                    class="global-search-agent-icon"
                  />
                  <LineIcon v-else :name="item.icon" :size="14" />
                </span>
                <div class="global-search-item-main">
                  <div class="global-search-item-top">
                    <span class="global-search-item-title">{{ item.title }}</span>
                    <span v-if="item.badge" class="badge">{{ item.badge }}</span>
                  </div>
                  <div v-if="item.sub" class="global-search-item-sub">{{ item.sub }}</div>
                </div>
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * Ctrl+K 跨核全局快速检索与跳转面板：
 * 同时查询文件台全文索引、四层经验笔记与代码轮子仓库，一键跳转定位直达具体文件/页码/笔记/代码组件。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { getBuiltinAgentIconDataUrl } from "../../utils/agentBrandMarks.js";
import { getCachedAgentEntries, warmAgentRulesStore } from "../../utils/agentRulesStore.js";
import { formatNoteTopic, getFileCategoryIcon, type LineIconName } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";

interface SearchEntryItem {
  uid: string;
  kind: "vault" | "note" | "brick" | "persona" | "agent" | "ai";
  id: string;
  title: string;
  sub: string;
  badge?: string;
  locator?: string;
  personaTab?: "rules" | "candidates";
  icon: LineIconName;
  iconUrl?: string;
}

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "jump-vault", payload: { id: string; query: string; locator?: string }): void;
  (e: "jump-note", id: string): void;
  (e: "jump-brick", id: string): void;
  (e: "jump-persona", payload: { itemId: string; tab: "rules" | "candidates" }): void;
  (e: "jump-agent", agentId: string): void;
  (e: "jump-ai", modelId: string): void;
}>();

const inputRef = ref<HTMLInputElement | null>(null);
const query = ref("");
const composing = ref(false);
const loading = ref(false);
const vaultItems = ref<SearchEntryItem[]>([]);
const noteItems = ref<SearchEntryItem[]>([]);
const brickItems = ref<SearchEntryItem[]>([]);
const personaItems = ref<SearchEntryItem[]>([]);
const agentItems = ref<SearchEntryItem[]>([]);
const aiItems = ref<SearchEntryItem[]>([]);
const activeUid = ref("");
let debounceTimer: number | undefined;
let searchSeq = 0;

const groupedSections = computed(() => {
  const sections: Array<{ key: string; label: string; items: SearchEntryItem[] }> = [];
  if (vaultItems.value.length > 0) {
    sections.push({ key: "vault", label: "文件台", items: vaultItems.value });
  }
  if (noteItems.value.length > 0) {
    sections.push({ key: "notes", label: "经验笔记", items: noteItems.value });
  }
  if (brickItems.value.length > 0) {
    sections.push({ key: "bricks", label: "代码轮子", items: brickItems.value });
  }
  if (personaItems.value.length > 0) {
    sections.push({ key: "persona", label: "开发画像", items: personaItems.value });
  }
  if (agentItems.value.length > 0) {
    sections.push({ key: "agents", label: "Agent 规则", items: agentItems.value });
  }
  if (aiItems.value.length > 0) {
    sections.push({ key: "ai", label: "模型网关", items: aiItems.value });
  }
  return sections;
});

const flatResults = computed<SearchEntryItem[]>(() => groupedSections.value.flatMap((s) => s.items));

async function runSearch() {
  const seq = ++searchSeq;
  const q = query.value.trim();
  loading.value = true;
  if (!q) {
    aiItems.value = [];
    agentItems.value = [];
  }

  // 独立非阻塞查询本机 Agent 规则清单（先用内存/SWR缓存 0ms 响应，后台静默更新）
  if (q) {
    const applyAgentMatches = (list: ReturnType<typeof getCachedAgentEntries>) => {
      if (seq !== searchSeq || query.value.trim() !== q) return;
      const lowerQ = q.toLowerCase();
      agentItems.value = list
        .filter((a) =>
          `${a.name} ${a.fileName} ${a.filePath} ${(a.detectedForms || []).join(" ")} agent agents.md`
            .toLowerCase()
            .includes(lowerQ)
        )
        .slice(0, 4)
        .map((a) => ({
          uid: `agent:${a.id}`,
          kind: "agent" as const,
          id: a.id,
          title: a.name,
          sub: a.filePath,
          badge: a.syncEnabled ? "已同步" : a.fileExists ? a.fileName : a.clientInstalled ? "待创建" : "未安装",
          icon: "terminal" as const,
          iconUrl: a.iconDataUrl || getBuiltinAgentIconDataUrl(a.id, a.name)
        }));
      if (flatResults.value.length > 0 && !flatResults.value.some((i) => i.uid === activeUid.value)) {
        activeUid.value = flatResults.value[0].uid;
      }
    };

    const cachedAgents = getCachedAgentEntries();
    if (cachedAgents.length > 0) {
      applyAgentMatches(cachedAgents);
    }
    void warmAgentRulesStore()
      .then((list) => applyAgentMatches(list))
      .catch(() => {
        if (seq === searchSeq && cachedAgents.length === 0) agentItems.value = [];
      });
  }

  // 独立非阻塞查询网关模型目录：网关离线时绝不卡死文件/笔记/轮子首屏呈现
  if (q) {
    void window.myvibe
      .listGatewayModels({ forceRefresh: false, timeoutMs: 1200 })
      .then((aiCat) => {
        if (seq !== searchSeq || query.value.trim() !== q) return;
        if (!aiCat?.ok) {
          aiItems.value = [];
          return;
        }
        const lowerQ = q.toLowerCase();
        aiItems.value = aiCat.models
          .filter((m) =>
            `${m.id} ${m.displayName} ${m.magpieLabel || ""} ${m.inputModalities.join(" ")}`
              .toLowerCase()
              .includes(lowerQ)
          )
          .slice(0, 4)
          .map((m) => ({
            uid: `ai:${m.id}`,
            kind: "ai" as const,
            id: m.id,
            title: m.displayName,
            sub: `${m.id} · 输入模态: ${m.inputModalities.join("/")}`,
            badge: m.isMultimodal ? "多模态" : "纯文本",
            icon: "sparkles" as const
          }));
        if (flatResults.value.length > 0 && !flatResults.value.some((i) => i.uid === activeUid.value)) {
          activeUid.value = flatResults.value[0].uid;
        }
      })
      .catch(() => {
        if (seq === searchSeq) aiItems.value = [];
      });
  }

  try {
    const [vRes, nRes, bRes, pOv] = await Promise.all([
      q
        ? window.myvibe.searchVault({ query: q, limit: 6 })
        : window.myvibe.listVaultFiles().then((r) => r.items.slice(0, 5)),
      window.myvibe.listNotes({ query: q || undefined }).then((list) => list.slice(0, 5)),
      window.myvibe.listBricks({ query: q || undefined }).then((list) => list.slice(0, 5)),
      window.myvibe.getPersonaOverview().catch(() => null)
    ]);

    if (seq !== searchSeq) return;

    vaultItems.value = vRes.map((v) => {
      const locator = "matchedLocator" in v ? v.matchedLocator : undefined;
      const snippet = "snippet" in v && v.snippet ? v.snippet : v.resolvedPath;
      return {
        uid: `vault:${v.id}`,
        kind: "vault",
        id: v.id,
        title: v.title,
        sub: snippet,
        badge: locator || v.formatLabel,
        locator,
        icon: getFileCategoryIcon(v.category)
      };
    });

    noteItems.value = nRes.map((n) => ({
      uid: `note:${n.id}`,
      kind: "note",
      id: n.id,
      title: n.title,
      sub: n.summary || n.id,
      badge: formatNoteTopic(n.topic),
      icon: "book"
    }));

    brickItems.value = bRes.map((b) => ({
      uid: `brick:${b.id}`,
      kind: "brick",
      id: b.id,
      title: b.title || b.name,
      sub: b.summary || b.id,
      badge: `v${b.version}`,
      icon: "blocks"
    }));

    if (pOv) {
      const lowerQ = q.toLowerCase();
      const matchedRules: SearchEntryItem[] = [];
      const rulesPool = q
        ? pOv.profileItems.filter((p) =>
            `${p.rule} ${p.when || ""} ${p.dont || ""} ${p.scope || ""} ${p.noteRef || ""}`
              .toLowerCase()
              .includes(lowerQ)
          )
        : (pOv.profileItems.filter((p) => p.pinned).length > 0
            ? pOv.profileItems.filter((p) => p.pinned)
            : pOv.profileItems
          ).slice(0, 3);

      for (const p of rulesPool) {
        matchedRules.push({
          uid: `persona-rule:${p.id}`,
          kind: "persona",
          id: p.id,
          personaTab: "rules",
          title: p.rule,
          sub: [p.when ? `场景：${p.when}` : "", p.dont ? `禁：${p.dont}` : "", p.noteRef || ""]
            .filter(Boolean)
            .join(" · ") || p.scope,
          badge: p.pinned ? "常驻置顶" : p.scope || "global",
          icon: "user"
        });
      }

      if (q) {
        for (const c of pOv.candidates) {
          if (`${c.rule} ${c.evidence || ""} ${c.scope || ""}`.toLowerCase().includes(lowerQ)) {
            matchedRules.push({
              uid: `persona-cand:${c.id}`,
              kind: "persona",
              id: c.id,
              personaTab: "candidates",
              title: c.rule,
              sub: c.evidence || c.scope,
              badge: "待确认习惯",
              icon: "user"
            });
          }
        }
      }

      personaItems.value = matchedRules.slice(0, 5);
    } else {
      personaItems.value = [];
    }

    if (flatResults.value.length > 0 && !flatResults.value.some((i) => i.uid === activeUid.value)) {
      activeUid.value = flatResults.value[0].uid;
    }
  } finally {
    if (seq === searchSeq) loading.value = false;
  }
}

function scheduleSearch() {
  if (debounceTimer) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    void runSearch();
  }, 120);
}

function onInput(val: string) {
  query.value = val;
  if (!composing.value) {
    scheduleSearch();
  }
}

function onCompositionEnd(val: string) {
  composing.value = false;
  query.value = val;
  scheduleSearch();
}

function clearInput() {
  query.value = "";
  void runSearch();
  void nextTick(() => inputRef.value?.focus());
}

function moveActive(delta: number) {
  const list = flatResults.value;
  if (list.length === 0) return;
  const idx = list.findIndex((i) => i.uid === activeUid.value);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  activeUid.value = list[nextIdx].uid;
}

function selectEntry(item: SearchEntryItem) {
  const q = query.value.trim();
  emit("close");
  if (item.kind === "vault") {
    emit("jump-vault", { id: item.id, query: q, locator: item.locator });
  } else if (item.kind === "note") {
    emit("jump-note", item.id);
  } else if (item.kind === "persona") {
    emit("jump-persona", { itemId: item.id, tab: item.personaTab || "rules" });
  } else if (item.kind === "agent") {
    emit("jump-agent", item.id);
  } else if (item.kind === "ai") {
    emit("jump-ai", item.id);
  } else {
    emit("jump-brick", item.id);
  }
}

function confirmActive() {
  const target = flatResults.value.find((i) => i.uid === activeUid.value) || flatResults.value[0];
  if (target) selectEntry(target);
}

watch(
  () => props.visible,
  (open) => {
    if (!open) return;
    void runSearch();
    void nextTick(() => {
      inputRef.value?.focus();
      inputRef.value?.select();
    });
  }
);

onBeforeUnmount(() => {
  if (debounceTimer) window.clearTimeout(debounceTimer);
});
</script>
