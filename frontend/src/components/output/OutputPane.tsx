import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { boxCss } from '../../lib/boxdraw';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CONSOLE_ID, getBuffer, useSessions, useSettings, useUi } from '../../state/stores';
import { useRenderOptions, useRenderTheme } from '../../state/hooks';
import { INITIAL_PAUSE, isAtBottom, pauseReducer } from '../../lib/pause';
import type { PauseEvent, PauseState } from '../../lib/pause';
import type { HighlightRange } from '../../lib/runs';
import { LineRow } from './LineRow';
import { registerOutput } from './handle';
import { measureCells } from '../../lib/measure';
import { blockAt, classify, MAX_COLS } from '../../lib/widelines';
import { useSearchHighlights } from '../search/search-state';
import { useControllerRef } from '../../state/controller-context';
import { WorldStartArt, WORLD_START_ART_HEIGHT } from '../brand/Brand';
import { BusyLine } from '../busy/BusyIndicator';
import { MudletOverlay, useMudletInsetStyle } from '../../mudlet/MudletLayer';

const OVERSCAN = 20;
const EMPTY_HIGHLIGHTS: readonly HighlightRange[] = [];

export function OutputPane({ sessionId }: { sessionId: string }) {
  const controller = useControllerRef();
  const version = useSessions((s) => s.versions[sessionId] ?? 0);
  const timestamps = useSettings((s) => s.settings.timestamps);
  const pauseEnabled = useSettings((s) => s.settings.pauseOnScroll);
  const fontSize = useSettings((s) => s.settings.fontSize);
  const theme = useRenderTheme();
  const opts = useRenderOptions();
  const highlights = useSearchHighlights(sessionId);
  const buffer = getBuffer(sessionId);
  const lines = buffer.lines;
  const parentRef = useRef<HTMLDivElement>(null);
  const [pause, setPause] = useState<PauseState>(INITIAL_PAUSE);
  const pauseRef = useRef<PauseState>(INITIAL_PAUSE);
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  const lastContent = useRef(0);
  // a phone: when a finger (or its momentum) last moved the text
  const finger = useRef({ down: false, at: 0 });
  const prevCount = useRef(lines.length);
  const prevDropped = useRef(buffer.droppedFront);
  const loadingOlder = useRef(false);
  const lineHeight = Math.round(fontSize * 1.4);
  const fontFamily = useSettings((s) => s.settings.fontFamily);
  // a webfont that arrives after the first measurement changes the cell size and the border glyphs
  const [fontEpoch, fontsChanged] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fonts?.load) return;
    let live = true;
    const loaded = () => live && fontsChanged();
    void fonts.load(`${fontSize}px ${fontFamily}`, 'M\u2502').then(loaded, () => undefined);
    fonts.addEventListener?.('loadingdone', loaded);
    return () => {
      live = false;
      fonts.removeEventListener?.('loadingdone', loaded);
    };
  }, [fontFamily, fontSize]);
  const borderCss = useMemo(
    () => boxCss(fontFamily, fontSize, lineHeight),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fontFamily, fontSize, lineHeight, fontEpoch],
  );

  const dispatch = useCallback(
    (e: PauseEvent) => {
      const next = pauseReducer(pauseRef.current, e);
      if (next === pauseRef.current) return;
      pauseRef.current = next;
      setPause(next);
      useSessions.getState().setPaused(sessionId, next);
    },
    [sessionId],
  );

  // New session shown: reset pause state.
  useEffect(() => {
    pauseRef.current = INITIAL_PAUSE;
    setPause(INITIAL_PAUSE);
    useSessions.getState().setPaused(sessionId, INITIAL_PAUSE);
    prevCount.current = getBuffer(sessionId).lines.length;
    prevDropped.current = getBuffer(sessionId).droppedFront;
  }, [sessionId]);

  // the Relay Beacon above a world's first line, like a banner: it scrolls away as the game's text arrives
  const firstSeq = useSessions((s) => s.sessions[sessionId]?.firstSeq);
  const startArt =
    sessionId !== CONSOLE_ID &&
    (buffer.exhausted || lines.length === 0 || (firstSeq !== undefined && lines[0].seq <= firstSeq));
  const virtualizer = useVirtualizer({
    count: lines.length,
    paddingStart: startArt ? WORLD_START_ART_HEIGHT : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => lineHeight,
    overscan: OVERSCAN,
    getItemKey: (i) => lines[i]?.seq ?? i,
  });

  const scrollToBottom = useCallback(() => {
    const el = parentRef.current;
    if (!el) return;
    if (lines.length) virtualizer.scrollToIndex(lines.length - 1, { align: 'end' });
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
    lastHeight.current = el.clientHeight;
  }, [lines.length, virtualizer]);

  // Follow output unless paused; count unread while paused.
  useLayoutEffect(() => {
    const added = lines.length - prevCount.current + (buffer.droppedFront - prevDropped.current);
    prevCount.current = lines.length;
    prevDropped.current = buffer.droppedFront;
    if (pauseRef.current.paused) {
      if (added > 0) dispatch({ type: 'lines', count: added });
    } else {
      scrollToBottom();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // Initial mount / session switch: start at the live end.
  useLayoutEffect(() => {
    scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const loadOlder = useCallback(async () => {
    if (!controller || loadingOlder.current || buffer.exhausted) return 0;
    loadingOlder.current = true;
    const oldFirst = buffer.first;
    try {
      const added = await controller.loadOlder(sessionId);
      if (added > 0) {
        const idx = getBuffer(sessionId).lines.findIndex((l) => l.seq >= oldFirst);
        if (idx > 0) requestAnimationFrame(() => virtualizer.scrollToIndex(idx, { align: 'start' }));
      }
      return added;
    } finally {
      loadingOlder.current = false;
    }
  }, [controller, buffer, sessionId, virtualizer]);

  const onScroll = useCallback(() => {
    const el = parentRef.current;
    if (!el) return;
    // a pane that changed height moved the text itself: that is not the player scrolling up
    const resized = el.clientHeight !== lastHeight.current;
    lastHeight.current = el.clientHeight;
    // on a phone rows also get shorter as they are scaled: the text moved, not the player
    const shrank = el.scrollHeight < lastContent.current && document.documentElement.dataset.wpmuForm === 'phone';
    lastContent.current = el.scrollHeight;
    let byItself = false;
    if (document.documentElement.dataset.wpmuForm === 'phone') {
      // the input growing and the keyboard arriving move the text too: only a finger pauses
      const now = Date.now();
      byItself = !finger.current.down && now - finger.current.at > 700;
      if (!byItself) finger.current.at = now;
      if (byItself && !pauseRef.current.paused) {
        requestAnimationFrame(() => {
          if (!pauseRef.current.paused && !finger.current.down) followRef.current();
        });
      }
    }
    const movedUp = !resized && !shrank && !byItself && el.scrollTop < lastTop.current - 1;
    lastTop.current = el.scrollTop;
    dispatch({ type: 'scroll', atBottom: isAtBottom(el, 6), movedUp, enabled: pauseEnabled });
    if (el.scrollTop < lineHeight * 30) void loadOlder();
  }, [dispatch, pauseEnabled, loadOlder, lineHeight]);

  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const down = (): void => void (finger.current = { down: true, at: Date.now() });
    const up = (): void => void (finger.current = { down: false, at: Date.now() });
    const events = [['touchstart', down], ['touchmove', down], ['touchend', up], ['touchcancel', up], ['wheel', up]] as const;
    events.forEach(([e, f]) => el.addEventListener(e, f, { passive: true }));
    return () => events.forEach(([e, f]) => el.removeEventListener(e, f));
  }, []);

  useEffect(() => {
    registerOutput({
      pageUp: () => parentRef.current?.scrollBy({ top: -(parentRef.current.clientHeight * 0.9) }),
      pageDown: () => parentRef.current?.scrollBy({ top: parentRef.current.clientHeight * 0.9 }),
      jumpLive: () => {
        dispatch({ type: 'jump' });
        scrollToBottom();
      },
      scrollToSeq: async (seq: number) => {
        for (
          let guard = 0;
          guard < 50 && getBuffer(sessionId).first > seq && !getBuffer(sessionId).exhausted;
          guard++
        ) {
          if ((await loadOlder()) === 0) break;
        }
        const idx = getBuffer(sessionId).lines.findIndex((l) => l.seq >= seq);
        if (idx >= 0) virtualizer.scrollToIndex(idx, { align: 'center' });
      },
    });
    return () => registerOutput(null);
  }, [dispatch, scrollToBottom, loadOlder, sessionId, virtualizer]);

  // a pane made lower (a game screen taking the room, a smaller window) stays at the live end
  const followRef = useRef(scrollToBottom);
  followRef.current = scrollToBottom;
  useEffect(() => {
    const el = parentRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!pauseRef.current.paused) followRef.current();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Tell the engine our size (NAWS), debounced.
  const engine = useUi((s) => s.engine);
  const mudlet = useSessions((s) => !!s.sessions[sessionId]?.mudlet);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = parentRef.current;
    if (!el || !engine || typeof ResizeObserver === 'undefined') return;
    let t: ReturnType<typeof setTimeout> | undefined;
    let sent = '';
    // a world in Mudlet mode: its scripts place their windows in px of the whole pane
    // (getMainWindowSize, calcFontSize). Only the focused window says its size (or one that never
    // did): two windows on one engine (the browser preview beside the app) that took turns would
    // resize every Geyser layout back and forth, each move resizing the other window's pane.
    const reportMudlet = (force: boolean): void => {
      const wrap = wrapRef.current;
      const c = measureCells(el.clientWidth, el.clientHeight, fontFamily, fontSize, lineHeight);
      if (!c || !mudlet || !wrap || wrap.clientWidth <= 0 || wrap.clientHeight <= 0) return;
      if (sent && !force && !document.hasFocus()) return;
      const key = `${wrap.clientWidth}x${wrap.clientHeight}x${el.clientWidth / c.cols}x${lineHeight}x${fontSize}`;
      if (key === sent && !force) return;
      sent = key;
      void engine
        .mudletMetrics(wrap.clientWidth, wrap.clientHeight, el.clientWidth / c.cols, lineHeight, fontSize)
        .catch(() => undefined);
    };
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        const cs = getComputedStyle(el);
        const inside = document.documentElement.dataset.wpmuForm === 'phone' ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
        const c = measureCells(el.clientWidth - inside, el.clientHeight, fontFamily, fontSize, lineHeight);
        // A phone never says it is narrower than 80: games lay their tables out for the width they are
        // told (a who list splits every player over two lines at 45), and wide blocks are scaled to fit here.
        const phone = document.documentElement.dataset.wpmuForm === 'phone';
        if (c) void engine.resize(sessionId, phone ? Math.max(80, c.cols) : c.cols, c.rows).catch(() => undefined);
        reportMudlet(false);
      }, 250);
    });
    const onFocus = (): void => reportMudlet(true);
    ro.observe(el);
    if (wrapRef.current) ro.observe(wrapRef.current);
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(t);
      ro.disconnect();
      window.removeEventListener('focus', onFocus);
    };
  }, [engine, sessionId, fontFamily, fontSize, lineHeight, mudlet, fontEpoch]);
  const insetStyle = useMudletInsetStyle(sessionId);

  // On a phone (the web client says so on <html>): how much fits across, for lines a wrap would ruin.
  const [fit, setFit] = useState<{ px: number; cw: number } | null>(null);
  const [unscaled, setUnscaled] = useState<ReadonlySet<number>>(() => new Set());
  useEffect(() => {
    const el = parentRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = (): void => {
      if (document.documentElement.dataset.wpmuForm !== 'phone') return setFit(null);
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      ctx.font = `${fontSize * 20}px ${fontFamily}`;
      const cw = ctx.measureText('M').width / 20;
      const pad = getComputedStyle(el);
      const px = el.clientWidth - (parseFloat(pad.paddingLeft) || 0) - (parseFloat(pad.paddingRight) || 0) - (timestamps ? 9 * cw : 0);
      if (cw > 0 && px > 0) setFit((f) => (f && f.px === px && f.cw === cw ? f : { px, cw }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [fontFamily, fontSize, timestamps, fontEpoch]);
  const textAt = (i: number): string | undefined => lines[i]?.spans.map((s) => s.s).join('');
  const wide = (i: number): { zoom?: number; ruleCols?: number; block?: number } => {
    if (!fit) return {};
    const cols = Math.floor(fit.px / fit.cw);
    const t = textAt(i) ?? '';
    const kind = classify(t);
    if (kind === 'prose' && t.length > 40) return {};
    const b = blockAt(i, textAt);
    if (b) {
      if (b.width <= cols || b.width > MAX_COLS) return {};
      const seq = lines[b.start].seq;
      return unscaled.has(seq) ? { block: seq } : { block: seq, zoom: Math.floor((fit.px / (b.width * fit.cw * 1.04)) * 1000) / 1000 };
    }
    return kind === 'rule' && t.trimEnd().length > cols ? { ruleCols: cols } : {};
  };
  // a tap on a scaled block shows it full size (wrapped), and a second tap fits it again
  const tapBlock = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>('[data-block]');
    if (!row || target.closest('a') || window.getSelection()?.toString()) return;
    const seq = Number(row.dataset.block);
    setUnscaled((old) => {
      const next = new Set(old);
      if (!next.delete(seq)) next.add(seq);
      return next;
    });
  };

  const items = virtualizer.getVirtualItems();
  const style = { height: `${virtualizer.getTotalSize()}px` };

  return (
    <div className="output-wrap" ref={wrapRef} style={insetStyle}>
      <div
        ref={parentRef}
        className="output"
        role="log"
        aria-label="Game output"
        aria-live="off"
        tabIndex={0}
        onScroll={onScroll}
        data-testid="output"
        style={{ lineHeight: `${lineHeight}px` }}
      >
        <div className="output-inner" style={style} onClick={fit ? tapBlock : undefined}>
          {startArt && <WorldStartArt />}
          {items.map((vi) => {
            const line = lines[vi.index];
            if (!line) return null;
            const w = wide(vi.index);
            return (
              <div
                key={vi.key}
                data-index={vi.index}
                data-seq={line.seq}
                data-block={w.block}
                ref={virtualizer.measureElement}
                className={`row k-${line.kind}${line.prompt ? ' prompt' : ''}`}
                style={{ transform: `translateY(${vi.start}px)` }}
              >
                <LineRow
                  line={line}
                  theme={theme}
                  opts={opts}
                  timestamps={timestamps}
                  highlights={highlights?.get(line.seq) ?? EMPTY_HIGHLIGHTS}
                  zoom={w.zoom}
                  ruleCols={w.ruleCols}
                />
              </div>
            );
          })}
        </div>
      </div>
      {borderCss && <style>{borderCss}</style>}
      <MudletOverlay session={sessionId} />
      <BusyLine />
      {pause.paused && (
        <button type="button" className="jump-live" onClick={() => getOutputJump(dispatch, scrollToBottom)}>
          {pause.unread > 0 ? `${pause.unread} new line${pause.unread === 1 ? '' : 's'}` : 'Paused'} &middot;
          jump to live (End)
        </button>
      )}
    </div>
  );
}

function getOutputJump(dispatch: (e: PauseEvent) => void, scrollToBottom: () => void): void {
  dispatch({ type: 'jump' });
  scrollToBottom();
}
