/**
 * 全局克制单行微提示浮层（基于 `[data-tip]` 属性事件委托）：
 * - 160ms 轻量悬停即在控件下方（近底边自动翻转上方）渲染黑底单行微胶囊
 * - 点击/滚动/按键/移出即刻销毁，不抢焦点、不遮挡原生 `<select>` 下拉框
 */
export function mountGlobalMicroTip(): () => void {
  if (typeof document === "undefined") return () => {};

  const bubble = document.createElement("div");
  bubble.className = "micro-tip-bubble";
  bubble.setAttribute("role", "tooltip");
  bubble.hidden = true;
  document.body.appendChild(bubble);

  let currentAnchor: HTMLElement | null = null;
  let showTimer: number | undefined;

  const hideNow = () => {
    if (showTimer) {
      window.clearTimeout(showTimer);
      showTimer = undefined;
    }
    currentAnchor = null;
    bubble.hidden = true;
    bubble.classList.remove("is-visible");
  };

  const positionAndShow = (anchor: HTMLElement, tipText: string) => {
    bubble.textContent = tipText;
    bubble.hidden = false;
    bubble.style.left = "0px";
    bubble.style.top = "0px";

    const anchorRect = anchor.getBoundingClientRect();
    const bRect = bubble.getBoundingClientRect();
    const rawLeft = anchorRect.left + anchorRect.width / 2 - bRect.width / 2;
    const clampedLeft = Math.max(8, Math.min(rawLeft, window.innerWidth - bRect.width - 8));
    const preferBelow = anchorRect.bottom + bRect.height + 10 <= window.innerHeight;
    const top = preferBelow
      ? anchorRect.bottom + 6
      : Math.max(8, anchorRect.top - bRect.height - 6);

    bubble.style.left = `${Math.round(clampedLeft)}px`;
    bubble.style.top = `${Math.round(top)}px`;
    bubble.classList.add("is-visible");
  };

  const onMouseOver = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest?.("[data-tip]") as HTMLElement | null;
    if (!anchor) {
      if (currentAnchor) hideNow();
      return;
    }
    const tipText = (anchor.getAttribute("data-tip") || "").trim();
    if (!tipText) {
      hideNow();
      return;
    }
    if (anchor === currentAnchor) return;
    hideNow();
    currentAnchor = anchor;
    showTimer = window.setTimeout(() => {
      if (currentAnchor === anchor && document.contains(anchor)) {
        positionAndShow(anchor, tipText);
      }
    }, 160);
  };

  const onMouseOut = (e: MouseEvent) => {
    if (!currentAnchor) return;
    const related = e.relatedTarget as Node | null;
    if (!related || !currentAnchor.contains(related)) {
      hideNow();
    }
  };

  document.addEventListener("mouseover", onMouseOver, true);
  document.addEventListener("mouseout", onMouseOut, true);
  document.addEventListener("mousedown", hideNow, true);
  document.addEventListener("wheel", hideNow, { passive: true, capture: true });
  document.addEventListener("keydown", hideNow, true);
  window.addEventListener("blur", hideNow);

  return () => {
    hideNow();
    document.removeEventListener("mouseover", onMouseOver, true);
    document.removeEventListener("mouseout", onMouseOut, true);
    document.removeEventListener("mousedown", hideNow, true);
    document.removeEventListener("wheel", hideNow, true);
    document.removeEventListener("keydown", hideNow, true);
    window.removeEventListener("blur", hideNow);
    bubble.remove();
  };
}
