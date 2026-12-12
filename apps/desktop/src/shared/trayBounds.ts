/**
 * 托盘快捷小窗定位纯函数（零 Electron 运行时依赖，供主进程与单元测试共用）：
 * - 按工作区与托盘锚点推断任务栏方位（上 / 下 / 左 / 右）
 * - 计算 372×500 快捷面板贴靠坐标与工作区防溢出夹取
 */

export interface TrayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TrayPoint {
  x: number;
  y: number;
}

export interface TraySize {
  width: number;
  height: number;
}

export type TrayTaskbarEdge = "bottom" | "top" | "left" | "right";

export const TRAY_POPOVER_SIZE: TraySize = { width: 372, height: 500 };
export const TRAY_POPOVER_GAP = 8;

export function isUsableRect(rect: TrayRect | null | undefined): rect is TrayRect {
  return Boolean(
    rect &&
      Number.isFinite(rect.x) &&
      Number.isFinite(rect.y) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0
  );
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/** 推断任务栏所在边：优先看托盘锚点落在工作区哪一侧之外，否则取离锚点最近的工作区边缘 */
export function detectTaskbarEdge(anchor: TrayPoint, workArea: TrayRect): TrayTaskbarEdge {
  const left = workArea.x;
  const top = workArea.y;
  const right = workArea.x + workArea.width;
  const bottom = workArea.y + workArea.height;

  if (anchor.y >= bottom) return "bottom";
  if (anchor.y <= top) return "top";
  if (anchor.x <= left) return "left";
  if (anchor.x >= right) return "right";

  // 任务栏自动隐藏时托盘锚点位于工作区内部：按最近边推断
  const distances: Array<[TrayTaskbarEdge, number]> = [
    ["bottom", bottom - anchor.y],
    ["top", anchor.y - top],
    ["left", anchor.x - left],
    ["right", right - anchor.x]
  ];
  distances.sort((a, b) => a[1] - b[1]);
  return distances[0][0];
}

/**
 * 计算托盘小窗的贴靠位置（纯函数）：
 * - 以托盘图标中心为锚点（托盘矩形无效时回退为鼠标位置）
 * - 底部/顶部任务栏：水平居中于图标，垂直方向与任务栏保持 8px 间距
 * - 左侧/右侧任务栏：垂直居中于图标，水平方向与任务栏保持 8px 间距
 * - 最终严格夹取在工作区内（空间足够时四周再留 8px 呼吸边距）
 */
export function computeTrayPopoverBounds(
  trayBounds: TrayRect | null | undefined,
  cursorPoint: TrayPoint,
  workArea: TrayRect,
  windowSize: TraySize = TRAY_POPOVER_SIZE
): TrayRect & { edge: TrayTaskbarEdge } {
  const gap = TRAY_POPOVER_GAP;
  const width = Math.round(Math.min(windowSize.width, workArea.width));
  const height = Math.round(Math.min(windowSize.height, workArea.height));

  const hasTray = isUsableRect(trayBounds);
  const anchorRect: TrayRect = hasTray
    ? trayBounds
    : { x: cursorPoint.x, y: cursorPoint.y, width: 0, height: 0 };
  const anchor: TrayPoint = {
    x: anchorRect.x + anchorRect.width / 2,
    y: anchorRect.y + anchorRect.height / 2
  };

  const waLeft = workArea.x;
  const waTop = workArea.y;
  const waRight = workArea.x + workArea.width;
  const waBottom = workArea.y + workArea.height;
  const edge = detectTaskbarEdge(anchor, workArea);

  let x: number;
  let y: number;
  switch (edge) {
    case "top":
      x = anchor.x - width / 2;
      y = Math.max(anchorRect.y + anchorRect.height, waTop) + gap;
      break;
    case "left":
      x = Math.max(anchorRect.x + anchorRect.width, waLeft) + gap;
      y = anchor.y - height / 2;
      break;
    case "right":
      x = Math.min(anchorRect.x, waRight) - width - gap;
      y = anchor.y - height / 2;
      break;
    case "bottom":
    default:
      x = anchor.x - width / 2;
      y = Math.min(anchorRect.y, waBottom) - height - gap;
      break;
  }

  // 空间富余时保留 8px 边距，否则退化为贴边夹取
  const marginX = workArea.width - width >= gap * 2 ? gap : 0;
  const marginY = workArea.height - height >= gap * 2 ? gap : 0;
  x = clamp(x, waLeft + marginX, waRight - width - marginX);
  y = clamp(y, waTop + marginY, waBottom - height - marginY);

  return { x: Math.round(x), y: Math.round(y), width, height, edge };
}
