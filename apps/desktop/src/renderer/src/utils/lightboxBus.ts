import { reactive } from "vue";

/**
 * 全局图片灯箱总线：Markdown / Word 预览中的 <img> 点击后统一弹出，
 * 由根组件订阅 `useGlobalLightboxState()` 渲染，页面侧只需调用 `bindMarkdownImageLightbox`。
 */
export interface LightboxImageItem {
  src: string;
  title: string;
  sub?: string;
}

export interface GlobalLightboxState {
  visible: boolean;
  items: LightboxImageItem[];
  activeIndex: number;
}

const state = reactive<GlobalLightboxState>({
  visible: false,
  items: [],
  activeIndex: 0
});

export function useGlobalLightboxState(): GlobalLightboxState {
  return state;
}

export function openGlobalLightbox(items: LightboxImageItem[], startIndex = 0): void {
  const list = items.filter((item) => item && item.src);
  if (list.length === 0) return;
  state.items = list;
  state.activeIndex = Math.min(Math.max(0, Math.floor(startIndex)), list.length - 1);
  state.visible = true;
}

export function closeGlobalLightbox(): void {
  state.visible = false;
  state.items = [];
  state.activeIndex = 0;
}

export function setGlobalLightboxIndex(idx: number): void {
  if (state.items.length === 0) return;
  state.activeIndex = Math.min(Math.max(0, Math.floor(idx)), state.items.length - 1);
}

function fileNameFromSrc(src: string): string {
  if (src.startsWith("data:")) return "图片";
  try {
    const clean = src.split(/[?#]/)[0];
    const last = clean.split("/").pop() || "";
    return decodeURIComponent(last) || "图片";
  } catch {
    return "图片";
  }
}

/**
 * 挂在 `.md-body` / `.word-body` 容器的 click 上：命中其中的 <img> 时收集同容器全部图片并打开灯箱。
 * 返回是否已接管该点击（图片外层有链接时需阻止跳转）。
 */
export function bindMarkdownImageLightbox(e: MouseEvent): boolean {
  const target = e.target;
  if (!(target instanceof Element)) return false;
  const img = target.closest("img");
  if (!img) return false;
  const container = img.closest(".md-body, .word-body");
  if (!container) return false;

  const imgs = Array.from(container.querySelectorAll("img")).filter((el) => el.currentSrc || el.src);
  if (imgs.length === 0) return false;

  const total = imgs.length;
  const items: LightboxImageItem[] = imgs.map((el, i) => {
    const src = el.currentSrc || el.src;
    const sizeLabel = el.naturalWidth > 0 && el.naturalHeight > 0 ? `${el.naturalWidth} × ${el.naturalHeight}` : "";
    return {
      src,
      title: el.alt || el.title || fileNameFromSrc(src),
      sub: [total > 1 ? `${i + 1} / ${total}` : "", sizeLabel].filter(Boolean).join(" · ") || undefined
    };
  });

  e.preventDefault();
  openGlobalLightbox(items, Math.max(0, imgs.indexOf(img)));
  return true;
}
