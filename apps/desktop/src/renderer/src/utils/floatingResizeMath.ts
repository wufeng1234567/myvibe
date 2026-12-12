/**
 * 悬浮题面抽屉纯数学尺寸计算工具：
 * - 统一处理右侧边 / 底边 / 右下角三向拖拽尺寸边界钳位，避免拖拽时超出编辑器舞台区域
 * - 保留纯水平拖拽时的底边自适应（bottom: 12px）行为
 */

export type FloatingResizeAxis = "e" | "s" | "se";

export interface FloatingRectBounds {
  stageWidth: number;
  stageHeight: number;
  topOffset: number;
  leftOffset: number;
  margin?: number;
  minWidth?: number;
  minHeight?: number;
  maxWidthCap?: number;
  maxHeightCap?: number;
}

export interface FloatingResizeDragStart {
  axis: FloatingResizeAxis;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  bounds: FloatingRectBounds;
}

export interface FloatingResizeResult {
  width: number;
  height: number | null;
}

/** 将目标尺寸收敛到 [min, max]，非有限值回退到 fallback */
export function clampFloatingSize(value: number, min: number, max: number, fallback: number): number {
  const hi = Math.max(min, max);
  const safeFallback = Math.min(hi, Math.max(min, Math.round(Number.isFinite(fallback) ? fallback : min)));
  if (!Number.isFinite(value)) return safeFallback;
  return Math.min(hi, Math.max(min, Math.round(value)));
}

/** 基于当前舞台可用宽高与抽屉定位偏移计算有效的最小/最大宽高限制 */
export function computeFloatingMaxSize(bounds: FloatingRectBounds): {
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
} {
  const margin = Number.isFinite(bounds.margin) ? Math.max(0, bounds.margin!) : 12;
  const baseMinW = Number.isFinite(bounds.minWidth) ? Math.max(80, bounds.minWidth!) : 300;
  const baseMinH = Number.isFinite(bounds.minHeight) ? Math.max(80, bounds.minHeight!) : 220;
  const capW = Number.isFinite(bounds.maxWidthCap) ? Math.max(baseMinW, bounds.maxWidthCap!) : 1600;
  const capH = Number.isFinite(bounds.maxHeightCap) ? Math.max(baseMinH, bounds.maxHeightCap!) : 1600;

  const availW = bounds.stageWidth > 0
    ? Math.max(80, Math.floor(bounds.stageWidth - Math.max(0, bounds.leftOffset) - margin))
    : capW;
  const availH = bounds.stageHeight > 0
    ? Math.max(80, Math.floor(bounds.stageHeight - Math.max(0, bounds.topOffset) - margin))
    : capH;

  const maxWidth = Math.min(capW, availW);
  const maxHeight = Math.min(capH, availH);

  // 窄屏/矮窗下主动收缩下限，保证 max >= min 且抽屉不会被推离可视舞台
  return {
    minWidth: Math.min(baseMinW, maxWidth),
    maxWidth,
    minHeight: Math.min(baseMinH, maxHeight),
    maxHeight
  };
}

/** 根据拖拽起点与当前指针坐标计算下一帧目标宽高 */
export function computeNextFloatingSize(
  drag: FloatingResizeDragStart,
  clientX: number,
  clientY: number,
  preserveAutoHeight: boolean
): FloatingResizeResult {
  const limits = computeFloatingMaxSize(drag.bounds);
  const dx = Number.isFinite(clientX) ? clientX - drag.startX : 0;
  const dy = Number.isFinite(clientY) ? clientY - drag.startY : 0;

  const updateW = drag.axis === "e" || drag.axis === "se";
  const updateH = drag.axis === "s" || drag.axis === "se";

  const width = updateW
    ? clampFloatingSize(drag.startWidth + dx, limits.minWidth, limits.maxWidth, drag.startWidth)
    : clampFloatingSize(drag.startWidth, limits.minWidth, limits.maxWidth, drag.startWidth);

  let height: number | null;
  if (updateH) {
    height = clampFloatingSize(drag.startHeight + dy, limits.minHeight, limits.maxHeight, drag.startHeight);
  } else if (preserveAutoHeight) {
    height = null;
  } else {
    height = clampFloatingSize(drag.startHeight, limits.minHeight, limits.maxHeight, drag.startHeight);
  }

  return { width, height };
}
