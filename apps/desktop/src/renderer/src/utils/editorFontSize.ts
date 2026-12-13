export const MIN_EDITOR_FONT_SIZE = 12;
export const MAX_EDITOR_FONT_SIZE = 22;
export const DEFAULT_EDITOR_FONT_SIZE = 14;

/** 将编辑器字号整数钳制在 [12, 22] 区间，非有限数值回落到安全默认值。 */
export function clampEditorFontSize(
  value: unknown,
  fallback = DEFAULT_EDITOR_FONT_SIZE
): number {
  const safeFallback =
    typeof fallback === "number" && Number.isFinite(fallback)
      ? Math.min(MAX_EDITOR_FONT_SIZE, Math.max(MIN_EDITOR_FONT_SIZE, Math.round(fallback)))
      : DEFAULT_EDITOR_FONT_SIZE;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return safeFallback;
  }
  return Math.min(MAX_EDITOR_FONT_SIZE, Math.max(MIN_EDITOR_FONT_SIZE, Math.round(value)));
}

/** 按指定步长增减编辑器字号并保持在允许范围内。 */
export function stepEditorFontSize(current: unknown, delta: number): number {
  const base = clampEditorFontSize(current);
  const step = Number.isFinite(delta) ? delta : 0;
  return clampEditorFontSize(base + step, base);
}
