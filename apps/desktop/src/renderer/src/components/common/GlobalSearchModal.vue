<template>
  <Teleport to="body">
    <div v-if="visible" class="modal-mask global-search-mask" @mousedown.self="$emit('close')">
      <div class="global-search-card" role="dialog" aria-modal="true" aria-label="全局搜索">
        <div class="global-search-head">
          <LineIcon name="search" :size="15" />
          <input
            ref="inputRef"
            :value="query"
            class="global-search-input"
            placeholder="搜索文件、笔记、轮子、题库、面试题、历史对话、画像或模型..."
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
            @input="onInput(($event.target as HTMLInputElement).value)"
            @keydown.down.prevent="moveActive(1)"
            @keydown.up.prevent="moveActive(-1)"
            @keydown.enter.prevent="confirmActive"
            @keydown.escape.prevent="$emit('close')"
          />
          <button v-if="query" type="button" class="stage-find-nav" data-tip="清空" @click="clearInput">
            <LineIcon name="x" :size="13" />
          </button>
          <kbd class="global-search-esc">ESC</kbd>
        </div>

        <div class="global-search-body">
          <div v-if="flatResults.length === 0" class="global-search-empty">
            <template v-if="loading">正在检索...</template>
            <template v-else-if="query.trim()">未找到与「{{ query.trim() }}」相关的内容</template>
            <template v-else>输入关键词开始搜索</template>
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
 * Ctrl+K 全局快速检索与跳转面板：
 * - 空查询 0ms 直出「最近访问」+ 常驻画像规则 + 缓存笔记/轮子/文件
 * - 有查询时先用 SWR 缓存本地匹配首帧直出，再后台全文检索替换结果
 * - 覆盖文件台、经验笔记、代码轮子、开发画像、Agent 全局/项目级规则与网关模型
 */
import type {
  AgentGlobalRuleEntry,
  BrickMeta,
  DialogueSearchHit,
  GatewayCatalogResult,
  NoteMeta,
  PersonaOverview,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey,
  VaultAsset,
  VaultSearchHit
} from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { getBuiltinAgentIconDataUrl } from "../../utils/agentBrandMarks.js";
import { getCachedAgentEntries, warmAgentRulesStore } from "../../utils/agentRulesStore.js";
import {
  formatNoteDomain,
  formatNoteTopic,
  getFileCategoryIcon,
  type LineIconName
} from "../../utils/i18nLabels.js";
import { patchUiSessionState } from "../../utils/uiSessionStore.js";
import {
  getCachedAllProjectRules,
  getCachedBricks,
  getCachedGatewayCatalog,
  getCachedNotes,
  getCachedPersonaOverview,
  getCachedVaultItems,
  getRecentVisits,
  recordRecentVisit,
  warmAllProjectRules,
  warmBricks,
  warmGatewayCatalog,
  warmNotes,
  warmPersonaOverview,
  warmVaultItems,
  type RecentVisitItem
} from "../../utils/workbenchSwrStore.js";
import {
  buildInterviewSearchItems,
  buildQuizSearchItems,
  fetchGlobalSearchExtras,
  NAVIGATE_TAB_EVENT,
  SELECT_INTERVIEW_QUESTION_EVENT,
  SELECT_QUIZ_BANK_EVENT,
  type GlobalSearchExtrasData
} from "./globalSearchExtras.js";
import LineIcon from "../icons/LineIcon.vue";

type SearchKind =
  | "vault"
  | "note"
  | "brick"
  | "dialogue"
  | "persona"
  | "agent"
  | "project-rule"
  | "ai"
  | "quiz"
  | "interview";

interface SearchEntryItem {
  uid: string;
  kind: SearchKind;
  id: string;
  title: string;
  sub: string;
  badge?: string;
  locator?: string;
  dialogueUri?: string;
  dialogueCopyText?: string;
  personaTab?: "rules" | "candidates";
  repoPath?: string;
  fileKey?: ProjectRuleFileKey;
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
  (e: "select-dialogue", payload: { title: string; copyText: string; conversationUri?: string }): void;
  (e: "jump-persona", payload: { itemId: string; tab: "rules" | "candidates" }): void;
  (e: "jump-agent", agentId: string): void;
  (e: "jump-project-rule", payload: { repoPath: string; fileKey: ProjectRuleFileKey }): void;
  (e: "jump-ai", modelId: string): void;
  (e: "navigate", tab: "quiz" | "interview"): void;
}>();

const RECENT_UID_PREFIX = "recent:";

const inputRef = ref<HTMLInputElement | null>(null);
const query = ref("");
const composing = ref(false);
const loading = ref(false);
const recentItems = ref<SearchEntryItem[]>([]);
const vaultItems = ref<SearchEntryItem[]>([]);
const noteItems = ref<SearchEntryItem[]>([]);
const brickItems = ref<SearchEntryItem[]>([]);
const dialogueItems = ref<SearchEntryItem[]>([]);
const personaItems = ref<SearchEntryItem[]>([]);
const agentItems = ref<SearchEntryItem[]>([]);
const projectRuleItems = ref<SearchEntryItem[]>([]);
const aiItems = ref<SearchEntryItem[]>([]);
const quizItems = ref<SearchEntryItem[]>([]);
const interviewItems = ref<SearchEntryItem[]>([]);
const activeUid = ref("");
let debounceTimer: number | undefined;
let searchSeq = 0;
let extraCache: GlobalSearchExtrasData | null = null;
let extraSeq = 0;

const groupedSections = computed(() => {
  const defs: Array<{ key: string; label: string; items: SearchEntryItem[] }> = [
    { key: "recent", label: "最近访问", items: recentItems.value },
    { key: "persona-pinned", label: "开发画像", items: query.value.trim() ? [] : personaItems.value },
    { key: "vault", label: "文件台", items: vaultItems.value },
    { key: "notes", label: "经验笔记", items: noteItems.value },
    { key: "bricks", label: "代码轮子", items: brickItems.value },
    { key: "dialogues", label: "历史对话", items: dialogueItems.value },
    { key: "persona", label: "开发画像", items: query.value.trim() ? personaItems.value : [] },
    { key: "agents", label: "Agent 规则", items: agentItems.value },
    { key: "project-rules", label: "项目规则", items: projectRuleItems.value },
    { key: "ai", label: "模型网关", items: aiItems.value },
    { key: "quiz", label: "题库刷题", items: quizItems.value },
    { key: "interview", label: "模拟面试", items: interviewItems.value }
  ];
  return defs.filter((s) => s.items.length > 0);
});

const flatResults = computed<SearchEntryItem[]>(() => groupedSections.value.flatMap((s) => s.items));

function ensureActive() {
  const list = flatResults.value;
  if (list.length > 0 && !list.some((i) => i.uid === activeUid.value)) {
    activeUid.value = list[0].uid;
  }
}

const MODAL_CJK_SEG =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh-CN", { granularity: "word" })
    : null;

function extractMatchLeafTerms(rawQ: string): string[] {
  const clean = rawQ.trim().toLowerCase();
  if (!clean) return [];
  const tokens = clean.split(/[\s,，、;；/|]+/).filter(Boolean);
  const terms = new Set<string>();
  for (const tok of tokens) {
    if (/^[\w.-]+$/.test(tok) && !tok.includes("-")) {
      const trimmed = tok.replace(/^_+|_+$/g, "");
      if (trimmed) terms.add(trimmed);
      continue;
    }
    const subParts = tok.match(/[\u4e00-\u9fff]+|[a-z0-9_]+/g) || [tok];
    for (const sp of subParts) {
      if (/^[\u4e00-\u9fff]+$/.test(sp)) {
        if (sp.length <= 2 || !MODAL_CJK_SEG) {
          terms.add(sp);
          continue;
        }
        const words: string[] = [];
        for (const seg of MODAL_CJK_SEG.segment(sp)) {
          if (!seg.isWordLike) continue;
          const w = seg.segment.trim();
          if (w) words.push(w);
        }
        let singleBuf = "";
        const flushBuf = (nextWord?: string) => {
          if (!singleBuf) return;
          if (singleBuf.length >= 2) {
            for (let i = 0; i <= singleBuf.length - 2; i += 1) {
              terms.add(singleBuf.slice(i, i + 2));
            }
          } else if (nextWord && nextWord.length >= 1) {
            terms.add(`${singleBuf}${nextWord[0]}`);
          } else {
            terms.add(singleBuf);
          }
          singleBuf = "";
        };
        for (const w of words) {
          if (w.length === 1) {
            singleBuf += w;
          } else {
            flushBuf(w);
            terms.add(w);
          }
        }
        flushBuf();
      } else {
        const trimmed = sp.replace(/^_+|_+$/g, "");
        if (trimmed) terms.add(trimmed);
      }
    }
  }
  return [...terms];
}

function includesQ(hay: string, lowerQ: string): boolean {
  const clean = lowerQ.trim();
  if (!clean) return true;
  const lowerHay = hay.toLowerCase();
  if (lowerHay.includes(clean)) return true;
  const terms = extractMatchLeafTerms(clean);
  return terms.length > 0 && terms.every((t) => lowerHay.includes(t));
}

function applyExtraMatches(q: string) {
  const lowerQ = q.toLowerCase();
  quizItems.value = extraCache ? buildQuizSearchItems(extraCache.quizBanks, lowerQ, includesQ) : [];
  interviewItems.value = extraCache ? buildInterviewSearchItems(extraCache.interviewQuestions, lowerQ, includesQ) : [];
}

function loadExtras() {
  const seq = ++extraSeq;
  extraCache = null;
  applyExtraMatches(query.value.trim());
  void fetchGlobalSearchExtras()
    .then((res) => {
      if (seq !== extraSeq) return;
      extraCache = res;
      if (!props.visible) return;
      applyExtraMatches(query.value.trim());
      ensureActive();
    })
    .catch(() => {});
}

// ───────── 条目映射 ─────────
function mapVault(v: VaultAsset | VaultSearchHit): SearchEntryItem {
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
}

function mapNote(n: NoteMeta): SearchEntryItem {
  const projectLabel = Array.isArray(n.projects) && n.projects.length > 0 ? n.projects.join("/") : "";
  const badgeParts = [formatNoteTopic(n.topic), n.domain ? formatNoteDomain(n.domain) : "", projectLabel].filter(Boolean);
  return {
    uid: `note:${n.id}`,
    kind: "note",
    id: n.id,
    title: n.title,
    sub: n.summary || n.id,
    badge: badgeParts.join(" · "),
    icon: "book"
  };
}

function mapBrick(b: BrickMeta): SearchEntryItem {
  return {
    uid: `brick:${b.id}`,
    kind: "brick",
    id: b.id,
    title: b.title || b.name,
    sub: b.summary || b.id,
    badge: `v${b.version}`,
    icon: "blocks"
  };
}

function mapDialogue(d: DialogueSearchHit): SearchEntryItem {
  const cleanQ = d.userQuery.replace(/\s+/g, " ").trim();
  const title = cleanQ.length > 72 ? `${cleanQ.slice(0, 72)}…` : cleanQ || d.sessionId;
  const dateShort = (d.createdAt || "").slice(0, 10);
  const badge = [d.workspaceLabel, dateShort].filter(Boolean).join(" · ");
  const lines = [
    `用户提问：${cleanQ}`,
    d.assistantSummary ? `回复摘要：${d.assistantSummary}` : "",
    d.mentionedFiles.length > 0 ? `提及文件：${d.mentionedFiles.join(", ")}` : "",
    d.conversationUri ? `会话链接：${d.conversationUri}` : `会话 ID：${d.sessionId}`
  ].filter(Boolean);
  return {
    uid: `dialogue:${d.turnId}`,
    kind: "dialogue",
    id: d.turnId,
    title,
    sub: d.snippet || d.assistantSummary,
    badge,
    dialogueUri: d.conversationUri,
    dialogueCopyText: lines.join("\n"),
    icon: "history"
  };
}

function mapAgent(a: AgentGlobalRuleEntry): SearchEntryItem {
  return {
    uid: `agent:${a.id}`,
    kind: "agent",
    id: a.id,
    title: a.name,
    sub: a.filePath,
    badge: a.syncEnabled ? "已同步" : a.fileExists ? a.fileName : a.clientInstalled ? "待创建" : "未安装",
    icon: "terminal",
    iconUrl: a.iconDataUrl || getBuiltinAgentIconDataUrl(a.id, a.name)
  };
}

function mapProjectRule(r: ProjectAgentRuleEntry): SearchEntryItem {
  return {
    uid: `project-rule:${r.repoPath}|${r.fileKey}`,
    kind: "project-rule",
    id: `${r.repoPath}|${r.fileKey}`,
    title: r.fileName,
    sub: r.filePath,
    badge: `项目 · ${r.repoName}`,
    repoPath: r.repoPath,
    fileKey: r.fileKey,
    icon: "terminal"
  };
}

function mapRecent(v: RecentVisitItem): SearchEntryItem {
  let icon: LineIconName = "history";
  let iconUrl: string | undefined;
  if (v.kind === "vault") {
    const asset = getCachedVaultItems()?.items.find((a) => a.id === v.id);
    icon = asset ? getFileCategoryIcon(asset.category) : "folder";
  } else if (v.kind === "note") {
    icon = "book";
  } else if (v.kind === "brick") {
    icon = "blocks";
  } else if (v.kind === "agent") {
    icon = "terminal";
    const agent = getCachedAgentEntries().find((a) => a.id === v.id);
    iconUrl = agent?.iconDataUrl || getBuiltinAgentIconDataUrl(v.id, v.title);
  } else {
    icon = "terminal";
  }
  return {
    uid: `${RECENT_UID_PREFIX}${v.uid}`,
    kind: v.kind,
    id: v.id,
    title: v.title,
    sub: v.sub,
    badge: v.badge,
    repoPath: v.repoPath,
    fileKey: v.fileKey,
    icon,
    iconUrl
  };
}

// ───────── 本地缓存匹配（0ms 首帧） ─────────
function applyPersonaMatches(pOv: PersonaOverview | null, q: string) {
  if (!pOv) {
    personaItems.value = [];
    return;
  }
  const lowerQ = q.toLowerCase();
  const matched: SearchEntryItem[] = [];
  const pinned = pOv.profileItems.filter((p) => p.pinned);
  const rulesPool = q
    ? pOv.profileItems.filter((p) =>
        includesQ(`${p.rule} ${p.when || ""} ${p.dont || ""} ${p.scope || ""} ${p.noteRef || ""}`, lowerQ)
      )
    : (pinned.length > 0 ? pinned : pOv.profileItems).slice(0, 3);

  for (const p of rulesPool) {
    matched.push({
      uid: `persona-rule:${p.id}`,
      kind: "persona",
      id: p.id,
      personaTab: "rules",
      title: p.rule,
      sub:
        [p.when ? `场景：${p.when}` : "", p.dont ? `禁：${p.dont}` : "", p.noteRef || ""]
          .filter(Boolean)
          .join(" · ") || p.scope,
      badge: p.pinned ? "常驻置顶" : p.scope || "global",
      icon: "user"
    });
  }

  if (q) {
    for (const c of pOv.candidates) {
      if (includesQ(`${c.rule} ${c.evidence || ""} ${c.scope || ""}`, lowerQ)) {
        matched.push({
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
  personaItems.value = matched.slice(0, 5);
}

function applyAgentMatches(list: AgentGlobalRuleEntry[], q: string) {
  if (!q) {
    agentItems.value = [];
    return;
  }
  const lowerQ = q.toLowerCase();
  agentItems.value = list
    .filter((a) =>
      includesQ(`${a.name} ${a.fileName} ${a.filePath} ${(a.detectedForms || []).join(" ")} agent agents.md`, lowerQ)
    )
    .slice(0, 4)
    .map(mapAgent);
}

function applyProjectRuleMatches(list: ProjectAgentRuleEntry[] | null, q: string) {
  if (!q || !list) {
    projectRuleItems.value = [];
    return;
  }
  const lowerQ = q.toLowerCase();
  projectRuleItems.value = list
    .filter((r) => includesQ(`${r.repoName} ${r.fileName} ${r.filePath} ${r.clientHint}`, lowerQ))
    .sort((a, b) => Number(b.fileExists) - Number(a.fileExists))
    .slice(0, 4)
    .map(mapProjectRule);
}

function applyAiMatches(cat: GatewayCatalogResult | null, q: string) {
  if (!q || !cat?.ok) {
    aiItems.value = [];
    return;
  }
  const lowerQ = q.toLowerCase();
  aiItems.value = cat.models
    .filter((m) => includesQ(`${m.id} ${m.displayName} ${m.magpieLabel || ""} ${m.inputModalities.join(" ")}`, lowerQ))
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
}

/** 用 SWR 缓存同步绘制当前查询的全部分组（不发起任何 IPC） */
function paintFromCache(q: string) {
  const lowerQ = q.toLowerCase();
  recentItems.value = q ? [] : getRecentVisits(6).map(mapRecent);

  const vaultCache = getCachedVaultItems()?.items || [];
  vaultItems.value = (q
    ? vaultCache.filter((v) => includesQ(`${v.title} ${v.resolvedPath} ${(v.tags || []).join(" ")}`, lowerQ))
    : vaultCache
  )
    .slice(0, q ? 6 : 5)
    .map(mapVault);

  const notesCache = getCachedNotes() || [];
  noteItems.value = (q
    ? notesCache.filter((n) => includesQ(`${n.title} ${n.summary || ""} ${n.id} ${n.topic}`, lowerQ))
    : notesCache
  )
    .slice(0, 5)
    .map(mapNote);

  const bricksCache = getCachedBricks() || [];
  brickItems.value = (q
    ? bricksCache.filter((b) => includesQ(`${b.title || ""} ${b.name} ${b.summary || ""} ${b.id}`, lowerQ))
    : bricksCache
  )
    .slice(0, 5)
    .map(mapBrick);

  if (!q) {
    dialogueItems.value = [];
  }
  applyPersonaMatches(getCachedPersonaOverview(), q);
  applyAgentMatches(getCachedAgentEntries(), q);
  applyProjectRuleMatches(getCachedAllProjectRules(), q);
  applyAiMatches(getCachedGatewayCatalog(), q);
  applyExtraMatches(q);
  ensureActive();
}

/** 打开面板时静默预热辅助数据源，完成后按当时的查询重新匹配 */
function warmAuxSources() {
  const reapply = (fn: (q: string) => void) => {
    if (!props.visible) return;
    fn(query.value.trim());
    ensureActive();
  };
  void warmAgentRulesStore()
    .then((list) => reapply((q) => applyAgentMatches(list, q)))
    .catch(() => {});
  void warmAllProjectRules()
    .then((list) => reapply((q) => applyProjectRuleMatches(list, q)))
    .catch(() => {});
  void warmGatewayCatalog()
    .then((cat) => reapply((q) => applyAiMatches(cat, q)))
    .catch(() => {});
  void warmPersonaOverview()
    .then((ov) => reapply((q) => applyPersonaMatches(ov, q)))
    .catch(() => {});
}

// ───────── 后台实时检索（替换缓存首帧） ─────────
async function runSearch() {
  const seq = ++searchSeq;
  const q = query.value.trim();
  loading.value = true;
  try {
    const [vRes, nRes, bRes, dRes] = await Promise.all([
      q
        ? window.myvibe.searchVault({ query: q, limit: 6 }).catch(() => null)
        : warmVaultItems()
            .then((r) => r.items.slice(0, 5))
            .catch(() => null),
      (q ? window.myvibe.listNotes({ query: q }) : warmNotes())
        .then((list) => list.slice(0, 5))
        .catch(() => null),
      (q ? window.myvibe.listBricks({ query: q }) : warmBricks())
        .then((list) => list.slice(0, 5))
        .catch(() => null),
      q
        ? window.myvibe.searchDialogues({ query: q, limit: 6 }).catch(() => null)
        : Promise.resolve([] as DialogueSearchHit[])
    ]);

    if (seq !== searchSeq || query.value.trim() !== q) return;

    if (vRes) vaultItems.value = vRes.map(mapVault);
    if (nRes) noteItems.value = nRes.map(mapNote);
    if (bRes) brickItems.value = bRes.map(mapBrick);
    if (dRes) dialogueItems.value = dRes.map(mapDialogue);
    ensureActive();
  } finally {
    if (seq === searchSeq) loading.value = false;
  }
}

function cancelPendingSearch() {
  if (debounceTimer !== undefined) {
    window.clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }
}

function scheduleSearch() {
  paintFromCache(query.value.trim());
  cancelPendingSearch();
  debounceTimer = window.setTimeout(() => {
    debounceTimer = undefined;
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
  cancelPendingSearch();
  composing.value = false;
  query.value = val;
  scheduleSearch();
}

function clearInput() {
  cancelPendingSearch();
  composing.value = false;
  query.value = "";
  paintFromCache("");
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

function rememberVisit(item: SearchEntryItem) {
  if (item.kind === "persona" || item.kind === "ai" || item.kind === "dialogue" || item.kind === "quiz" || item.kind === "interview") return;
  const baseUid = item.uid.startsWith(RECENT_UID_PREFIX) ? item.uid.slice(RECENT_UID_PREFIX.length) : item.uid;
  recordRecentVisit({
    uid: baseUid,
    kind: item.kind,
    id: item.id,
    title: item.title,
    sub: item.sub,
    badge: item.badge,
    repoPath: item.repoPath,
    fileKey: item.fileKey
  });
}

function switchTab(tab: "quiz" | "interview"): void {
  emit("navigate", tab);
  patchUiSessionState({ activeTab: tab });
  window.dispatchEvent(new CustomEvent(NAVIGATE_TAB_EVENT, { detail: tab }));
  if (typeof document === "undefined") return;
  const navBtn = document.querySelector<HTMLButtonElement>(`button[data-tab-id="${tab}"]`);
  if (navBtn && !navBtn.classList.contains("active")) navBtn.click();
}

function openQuizBank(id: string): void {
  patchUiSessionState({ quiz: { selectedBankId: id } });
  switchTab("quiz");
  window.dispatchEvent(new CustomEvent(SELECT_QUIZ_BANK_EVENT, { detail: id }));
}

function openInterviewQuestion(id: string): void {
  patchUiSessionState({ interview: { selectedId: id } });
  switchTab("interview");
  window.dispatchEvent(new CustomEvent(SELECT_INTERVIEW_QUESTION_EVENT, { detail: id }));
}

function selectEntry(item: SearchEntryItem) {
  const q = query.value.trim();
  rememberVisit(item);
  emit("close");
  if (item.kind === "vault") {
    emit("jump-vault", { id: item.id, query: q, locator: item.locator });
  } else if (item.kind === "note") {
    emit("jump-note", item.id);
  } else if (item.kind === "dialogue") {
    emit("select-dialogue", {
      title: item.title,
      copyText: item.dialogueCopyText || `${item.title}\n${item.sub}`,
      conversationUri: item.dialogueUri
    });
  } else if (item.kind === "persona") {
    emit("jump-persona", { itemId: item.id, tab: item.personaTab || "rules" });
  } else if (item.kind === "agent") {
    emit("jump-agent", item.id);
  } else if (item.kind === "project-rule") {
    if (item.repoPath && item.fileKey) {
      emit("jump-project-rule", { repoPath: item.repoPath, fileKey: item.fileKey });
    }
  } else if (item.kind === "ai") {
    emit("jump-ai", item.id);
  } else if (item.kind === "quiz") {
    openQuizBank(item.id);
  } else if (item.kind === "interview") {
    openInterviewQuestion(item.id);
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
    activeUid.value = "";
    paintFromCache(query.value.trim());
    loadExtras();
    warmAuxSources();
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
