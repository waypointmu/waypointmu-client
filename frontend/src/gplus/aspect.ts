// A widget that is only a drawing keeps the drawing's shape when its frame or window is resized,
// the title bar and padding added on, so that there are no empty bands beside the picture.

export interface Size {
  w: number;
  h: number;
}

/** The size around a drawing of this aspect (width / height) with `chrome` of other things around
 * it. The side that changed more since `from` leads; the other follows. */
export function keepAspect(aspect: number, chrome: Size, to: Size, from: Size, least: Size, most?: Size): Size {
  const byWidth = Math.abs(to.w - from.w) >= Math.abs(to.h - from.h);
  let w = byWidth ? to.w - chrome.w : (to.h - chrome.h) * aspect;
  w = Math.max(w, least.w - chrome.w, (least.h - chrome.h) * aspect);
  if (most) w = Math.min(w, most.w - chrome.w, (most.h - chrome.h) * aspect);
  w = Math.max(1, w);
  return { w: Math.round(w + chrome.w), h: Math.round(w / aspect + chrome.h) };
}

/** What of a box is not the drawing in it; undefined when there is no drawing to measure. */
export function chromeOf(box: Element, size: Size): Size | undefined {
  const r = box.querySelector('.gp-art.gp-in')?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? { w: Math.max(0, size.w - r.width), h: Math.max(0, size.h - r.height) } : undefined;
}

interface SizableRuntime {
  WindowSetSize?(w: number, h: number): void;
  WindowGetSize?(): Promise<Size>;
}

/** the smallest a widget's window can be (panelwin.go) */
const LEAST: Size = { w: 200, h: 120 };
/** how long the size must have been still: the correction waits until the player stops dragging */
const SETTLED_MS = 350;

/** Keeps a widget's own window the shape of its drawing. The window system has no aspect lock here,
 * so the size is put right once a resize has settled. Returns what stops it. */
export function lockWindow(root: Element, aspect: number): () => void {
  const rt = (window as unknown as { runtime?: SizableRuntime }).runtime;
  if (!rt?.WindowSetSize || !rt.WindowGetSize) return () => undefined;
  let from: Size = { w: window.innerWidth, h: window.innerHeight };
  let asked = '';
  let timer: ReturnType<typeof setTimeout>;
  const fix = async (): Promise<void> => {
    const inner = { w: window.innerWidth, h: window.innerHeight };
    const chrome = chromeOf(root, inner);
    if (!chrome) return;
    const outer = await rt.WindowGetSize!();
    const most = window.screen.availWidth > 0 ? { w: window.screen.availWidth, h: window.screen.availHeight - (outer.h - inner.h) } : undefined;
    const want = keepAspect(aspect, chrome, inner, from, LEAST, most);
    from = want;
    if (Math.abs(want.w - inner.w) < 2 && Math.abs(want.h - inner.h) < 2) {
      asked = '';
      return;
    }
    const next = `${inner.w}x${inner.h}>${want.w}x${want.h}`;
    // a window system that will not give a size (a maximised window) is not asked twice
    if (next === asked) return;
    asked = next;
    rt.WindowSetSize!(outer.w + want.w - inner.w, outer.h + want.h - inner.h);
  };
  const later = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void fix(), SETTLED_MS);
  };
  window.addEventListener('resize', later);
  // a covered window hears of no resize: look again when it is seen
  document.addEventListener('visibilitychange', later);
  later();
  return () => {
    clearTimeout(timer);
    window.removeEventListener('resize', later);
    document.removeEventListener('visibilitychange', later);
  };
}
