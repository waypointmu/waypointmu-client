/** Sizing rules of the resizable command window (pure). */
export const MAX_FRACTION = 0.7; // of the window height
export const INPUT_PAD = 10; // vertical padding + border of the text area, px

/** Pixel height of one text line for a font size. */
export const lineHeightPx = (fontSize: number): number => Math.round(fontSize * 1.4);

/** Smallest and largest height of the text area: one line .. ~70% of the window. */
export function heightBounds(windowH: number, fontSize: number): { min: number; max: number } {
  const min = lineHeightPx(fontSize) + INPUT_PAD;
  return { min, max: Math.max(min, Math.floor(windowH * MAX_FRACTION)) };
}

/** The automatic input line is this many lines high, and grows with what is typed to MAX_LINES. */
export const MIN_LINES = 3;
export const MAX_LINES = 8;

type Heights = { inputHeight: number; editorHeight: number; inputHeights?: Record<string, number> };

/** The height the player gave a world's input line (or editor); 0 for automatic. */
export function storedHeight(s: Heights, world: string, editor: boolean): number {
  const own = s.inputHeights?.[editor ? `${world}\neditor` : world];
  return own ?? (editor ? s.editorHeight : s.inputHeight);
}

/** The settings with a world's height set; the last one set is also what a new world starts with. */
export function withHeight<T extends Heights>(s: T, world: string, editor: boolean, px: number): T {
  const key = editor ? `${world}\neditor` : world;
  return { ...s, [editor ? 'editorHeight' : 'inputHeight']: px, inputHeights: { ...s.inputHeights, [key]: px } };
}

/** About how high a world's input area is, for what must leave room for it. */
export function inputPixels(s: Heights & { fontSize: number }, world: string): number {
  const set = storedHeight(s, world, false);
  return (set || MIN_LINES * lineHeightPx(s.fontSize) + INPUT_PAD) + 12;
}

/** Clamp a requested height into the bounds; non-finite input gives the minimum. */
export function clampInputHeight(px: number, windowH: number, fontSize: number): number {
  const { min, max } = heightBounds(windowH, fontSize);
  if (!Number.isFinite(px)) return min;
  return Math.min(max, Math.max(min, Math.round(px)));
}
