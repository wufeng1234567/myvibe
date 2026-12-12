/**
 * 文件台预览舞台的 Markdown 内联编辑组合式函数：
 * - 编辑/分屏模式（持久化到 localStorage）
 * - 超长 base64 内嵌图片折叠为单行占位符，并提供缩略图条的定位 / 删除操作
 * - 相对路径图片经 `getVaultRelativeImageUrl` 解析后渲染的 Markdown HTML
 */
import { computed, ref } from "vue";
import { renderMarkdown } from "../../utils/markdown.js";
import {
  createMarkdownImageVault,
  extractMarkdownEditorImages,
  foldMarkdownInlineImages,
  locateTextRangeInTextarea,
  removeMarkdownImageRange,
  unfoldMarkdownInlineImages,
  type MarkdownEditorImageItem
} from "../../utils/markdownImageCodec.js";

export type VaultMdEditMode = "edit" | "split";
const VAULT_MD_EDIT_MODE_KEY = "myvibe:vault-md:edit-mode";

function loadVaultMdEditMode(): VaultMdEditMode {
  try {
    const raw = localStorage.getItem(VAULT_MD_EDIT_MODE_KEY);
    if (raw === "edit" || raw === "split") return raw;
  } catch {
    // 忽略本地存储读取异常
  }
  return "split";
}

export interface StageMarkdownEditorOptions {
  assetId: () => string;
  fileMtimeMs: () => number;
  inlineDraft: () => string;
  previewText: () => string;
  updateDraft: (value: string) => void;
}

export function useStageMarkdownEditor(opts: StageMarkdownEditorOptions) {
  const mdEditorRef = ref<HTMLTextAreaElement | null>(null);
  const mdEditMode = ref<VaultMdEditMode>(loadVaultMdEditMode());
  const mdImageVault = createMarkdownImageVault();

  function setMdEditMode(mode: VaultMdEditMode) {
    mdEditMode.value = mode;
    try {
      localStorage.setItem(VAULT_MD_EDIT_MODE_KEY, mode);
    } catch {
      // 忽略本地存储写入异常
    }
  }

  function resolveVaultMarkdownImageSrc(src: string): string {
    const resolver = window.myvibe?.getVaultRelativeImageUrl;
    if (typeof resolver === "function") {
      return resolver(opts.assetId(), src, opts.fileMtimeMs());
    }
    return src;
  }

  const foldedMarkdownDraft = computed(() =>
    foldMarkdownInlineImages(opts.inlineDraft() || "", mdImageVault)
  );

  const mdEditorImages = computed(() =>
    extractMarkdownEditorImages(foldedMarkdownDraft.value, mdImageVault, resolveVaultMarkdownImageSrc)
  );

  const markdownHtml = computed(() =>
    renderMarkdown(opts.inlineDraft() || opts.previewText() || "", {
      resolveImageSrc: resolveVaultMarkdownImageSrc
    })
  );

  function onMdTextareaInput(e: Event) {
    const el = e.target as HTMLTextAreaElement;
    opts.updateDraft(unfoldMarkdownInlineImages(el.value, mdImageVault));
  }

  function locateImageInMdEditor(item: MarkdownEditorImageItem) {
    locateTextRangeInTextarea(mdEditorRef.value, foldedMarkdownDraft.value, item.startOffset, item.endOffset);
  }

  function removeImageFromMdEditor(item: MarkdownEditorImageItem) {
    const nextFolded = removeMarkdownImageRange(foldedMarkdownDraft.value, item.startOffset, item.endOffset);
    opts.updateDraft(unfoldMarkdownInlineImages(nextFolded, mdImageVault));
  }

  /** 切换文件时清空折叠占位符映射，避免跨文件串图 */
  function resetImageVault() {
    mdImageVault.tokenToDataUri.clear();
    mdImageVault.dataUriToToken.clear();
  }

  return {
    mdEditorRef,
    mdEditMode,
    setMdEditMode,
    foldedMarkdownDraft,
    mdEditorImages,
    markdownHtml,
    onMdTextareaInput,
    locateImageInMdEditor,
    removeImageFromMdEditor,
    resetImageVault
  };
}
