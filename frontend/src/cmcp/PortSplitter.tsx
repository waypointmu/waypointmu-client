import { useEffect, useRef, useState } from 'react';
import { ResizeHandle } from '../components/input/ResizeHandle';
import type { PortStore } from '../gfx/GfxHost';
import { useSettings, useUi } from '../state/stores';
import { getActiveCmcp, usePortSplit } from './pane';

/**
 * The boundary between a CMCP screen and the game text under it (the console's stacked layout): dragging it sets the text's height,
 * remembered in settings.screenTextHeight; a double-click goes back to the size choice (Settings > Console text size: compact /
 * balanced / large). It sits on the top edge of the text port and follows it, also while the port glides (LOG, a new screen).
 */
export function PortSplitter({ sessionId, store }: { sessionId: string; store: PortStore }) {
  const on = usePortSplit((s) => !!s.by[sessionId]);
  const [rect, setRect] = useState(store.rect);
  const live = useRef(rect);
  useEffect(() => {
    const f = (r: typeof store.rect): void => {
      live.current = r;
      setRect(r);
    };
    f(store.rect);
    return store.subscribe(f);
  }, [store]);
  const fontSize = useSettings((s) => s.settings.fontSize);
  if (!on || !rect) return null;
  const lh = Math.round(fontSize * 1.4);
  const set = (px: number, commit: boolean): void => {
    const c = getActiveCmcp();
    if (c) c.dragging = !commit;
    const next = { ...useSettings.getState().settings, screenTextHeight: px };
    useSettings.getState().set(next);
    if (commit) {
      const engine = useUi.getState().engine;
      void engine?.saveSettings(next).catch((e: unknown) => useUi.getState().toast('error', String(e)));
    }
  };
  return (
    <div className="cmcp-port-split" style={{ left: rect.x, top: rect.y - 4, width: rect.w }}>
      <ResizeHandle
        value={Math.round(rect.h)}
        measure={() => live.current?.h ?? rect.h}
        min={lh * 4}
        max={Math.max(lh * 4, window.innerHeight)}
        lineHeight={lh}
        onChange={set}
        onReset={() => set(0, true)}
      />
    </div>
  );
}
