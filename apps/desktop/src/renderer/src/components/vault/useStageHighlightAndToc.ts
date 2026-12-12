/**
 * 文件台预览舞台的「文内高亮 + 文档大纲」组合式函数：
 * - 页内查找状态（本地查询词、命中 `<mark>` 列表、当前命中序号）与上下跳转
 * - 按查询词自动展开超长代码行 / 切换至命中 Excel 工作表，再渲染 DOM 高亮并滚动定位
 * - Word / PPT / Markdown 的标题大纲提取、点击跳转与滚动联动（scroll spy）
 * 高亮宿主由 `bindHighlightHost` 函数 ref 绑定，既可挂到普通元素，也可挂到子组件（取其 `$el`）。
 */
import { computed, nextTick, ref, type ComponentPublicInstance, type Ref } from "vue";
import {
  applyDomTextHighlights,
  clearDomTextHighlights,
  extractSearchTerms
} from "../../utils/highlight.js";

export interface DocTocItem {
  idx: number;
  level: 1 | 2 | 3;
  text: string;
}

export interface StageHighlightOptions {
  /** 左侧全局搜索词（初始化本地查找词用） */
  searchQuery: () => string;
  /** 命中分段的 locator（如 `Lines 10-20`、`Sheet: Foo`） */
  matchedLocator: () => string | undefined;
  /** 是否处于内联编辑态 */
  editingInline: () => boolean;
  /** 是否为打开即编辑的纯文本 */
  isDirectText: () => boolean;
  previewKind: Ref<string>;
  viewMode: Ref<"rich" | "source" | "chunks">;
  visibleLineLimit: Ref<number>;
  sourceLines: Ref<string[]>;
  sheets: Ref<ReadonlyArray<{ name: string; rows: ReadonlyArray<ReadonlyArray<unknown>> }>>;
  activeSheetIdx: Ref<number>;
}

const TOC_KINDS = ["word_html", "presentation", "markdown"];

export function useStageHighlightAndToc(opts: StageHighlightOptions) {
  const highlightHostRef = ref<HTMLElement | null>(null);

  /** 函数 ref：元素直接取自身，子组件取其根 `$el` */
  function bindHighlightHost(target: Element | ComponentPublicInstance | null) {
    if (!target) {
      highlightHostRef.value = null;
      return;
    }
    const el = target instanceof Element ? target : (target as ComponentPublicInstance).$el;
    highlightHostRef.value = el instanceof HTMLElement ? el : null;
  }

  const localFindQuery = ref(opts.searchQuery() || "");
  const matchMarks = ref<HTMLElement[]>([]);
  const activeMatchIdx = ref(0);

  const tocItems = ref<DocTocItem[]>([]);
  const tocOpen = ref(typeof window === "undefined" ? true : window.innerWidth >= 900);
  const activeTocIdx = ref(0);

  const effectiveQuery = computed(() => localFindQuery.value.trim());
  const showDirectEditor = computed(() => opts.isDirectText() && !effectiveQuery.value);
  const hasDocToc = computed(
    () =>
      !opts.editingInline() &&
      opts.viewMode.value === "rich" &&
      TOC_KINDS.includes(opts.previewKind.value) &&
      tocItems.value.length >= 2
  );

  /** 提取当前宿主内的 h1-h3 作为大纲，并打上 `data-toc-idx` 供跳转 */
  async function extractDomHeadings() {
    await nextTick();
    if (
      opts.editingInline() ||
      opts.viewMode.value !== "rich" ||
      !TOC_KINDS.includes(opts.previewKind.value)
    ) {
      tocItems.value = [];
      return;
    }
    const host = highlightHostRef.value;
    if (!host) {
      tocItems.value = [];
      return;
    }
    const nodes = Array.from(host.querySelectorAll("h1, h2, h3"));
    const items: DocTocItem[] = [];
    nodes.forEach((node) => {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (!text) return;
      const idx = items.length;
      const tag = node.tagName.toUpperCase();
      const level: 1 | 2 | 3 = tag === "H1" ? 1 : tag === "H2" ? 2 : 3;
      node.setAttribute("data-toc-idx", String(idx));
      items.push({ idx, level, text });
    });
    tocItems.value = items;
    if (activeTocIdx.value >= items.length) activeTocIdx.value = 0;
  }

  function scrollToTocHeading(idx: number) {
    activeTocIdx.value = idx;
    const host = highlightHostRef.value;
    if (!host) return;
    const el = host.querySelector(`[data-toc-idx="${idx}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  /** 滚动联动：根据宿主滚动位置高亮当前所在章节 */
  function onDocScroll() {
    const host = highlightHostRef.value;
    if (!host || tocItems.value.length < 2) return;
    const hostTop = host.getBoundingClientRect().top;
    let current = 0;
    for (const item of tocItems.value) {
      const el = host.querySelector(`[data-toc-idx="${item.idx}"]`);
      if (!el) continue;
      if (el.getBoundingClientRect().top - hostTop <= 56) {
        current = item.idx;
      } else {
        break;
      }
    }
    activeTocIdx.value = current;
  }

  function focusActiveMark(scroll: boolean) {
    matchMarks.value.forEach((el, idx) => {
      el.classList.toggle("is-current", idx === activeMatchIdx.value);
    });
    if (scroll && matchMarks.value[activeMatchIdx.value]) {
      matchMarks.value[activeMatchIdx.value].scrollIntoView({
        block: "center",
        behavior: "smooth"
      });
    }
  }

  function stepMatch(delta: number) {
    const len = matchMarks.value.length;
    if (len === 0) return;
    activeMatchIdx.value = (activeMatchIdx.value + delta + len) % len;
    focusActiveMark(true);
  }

  function clearLocalFind() {
    localFindQuery.value = "";
    clearDomTextHighlights(highlightHostRef.value);
    matchMarks.value = [];
    activeMatchIdx.value = 0;
  }

  /** 工具栏输入（已处理输入法组合态）后更新查询词并重新高亮 */
  function setFindQuery(val: string) {
    localFindQuery.value = val;
    void refreshStageHighlights(true);
  }

  /** 根据当前查询自动展开超长代码行或切换至含匹配项的 Excel 工作表，随后渲染 DOM 高亮并滚动定位 */
  async function refreshStageHighlights(autoScroll = true) {
    const q = effectiveQuery.value;
    if (!q || (opts.editingInline() && !opts.isDirectText()) || showDirectEditor.value) {
      await nextTick();
      clearDomTextHighlights(highlightHostRef.value);
      matchMarks.value = [];
      activeMatchIdx.value = 0;
      return;
    }

    const lowerTerms = extractSearchTerms(q).map((t) => t.toLowerCase());
    const kind = opts.previewKind.value;
    const matchedLocator = opts.matchedLocator();
    const lines = opts.sourceLines.value;
    const isSourceLike = kind === "code" || opts.viewMode.value === "source";

    // 若命中 locator 指定了代码行范围，自动扩容可见行以便直达
    const lineRangeMatch = matchedLocator?.match(/^Lines\s+(\d+)-(\d+)/i);
    if (lineRangeMatch && isSourceLike) {
      const endLine = Number(lineRangeMatch[2]);
      if (Number.isFinite(endLine) && endLine > opts.visibleLineLimit.value && endLine <= 20000) {
        opts.visibleLineLimit.value = Math.min(lines.length, endLine + 160);
      }
    }

    // 若在代码/纯文本中命中行超出初始 800 行，自动扩容可见行数以便直接定位
    if (isSourceLike && lines.length > opts.visibleLineLimit.value) {
      const hitLineIdx = lines.findIndex((line) => {
        const l = line.toLowerCase();
        return lowerTerms.some((t) => l.includes(t));
      });
      if (hitLineIdx >= opts.visibleLineLimit.value && hitLineIdx < 8000) {
        opts.visibleLineLimit.value = Math.min(lines.length, hitLineIdx + 200);
      }
    }

    // Excel 直达定位：优先切至 matchedLocator 命中的工作表，其次扫描首个含关键词的 Sheet
    const sheets = opts.sheets.value;
    if (kind === "spreadsheet" && sheets.length > 1) {
      const locSheet = matchedLocator
        ?.match(/^Sheet:\s*(.+?)(?:\s+\(Part\s+\d+\/\d+\))?$/i)?.[1]
        ?.trim();
      const locIdx = locSheet
        ? sheets.findIndex((s) => s.name.trim().toLowerCase() === locSheet.toLowerCase())
        : -1;
      if (locIdx !== -1 && autoScroll) {
        opts.activeSheetIdx.value = locIdx;
      } else {
        const sheetHasHit = (idx: number) =>
          sheets[idx]?.rows.some((r) =>
            r.some((cell) => {
              const c = String(cell || "").toLowerCase();
              return lowerTerms.some((t) => c.includes(t));
            })
          );
        if (!sheetHasHit(opts.activeSheetIdx.value)) {
          const targetIdx = sheets.findIndex((_, i) => sheetHasHit(i));
          if (targetIdx !== -1) {
            opts.activeSheetIdx.value = targetIdx;
          }
        }
      }
    }

    await nextTick();
    const marks = applyDomTextHighlights(highlightHostRef.value, q, 600);
    matchMarks.value = marks;
    activeMatchIdx.value = 0;
    focusActiveMark(autoScroll);
    void extractDomHeadings();
  }

  return {
    highlightHostRef,
    bindHighlightHost,
    localFindQuery,
    effectiveQuery,
    showDirectEditor,
    matchMarks,
    activeMatchIdx,
    tocItems,
    tocOpen,
    activeTocIdx,
    hasDocToc,
    extractDomHeadings,
    scrollToTocHeading,
    onDocScroll,
    stepMatch,
    clearLocalFind,
    setFindQuery,
    refreshStageHighlights
  };
}
