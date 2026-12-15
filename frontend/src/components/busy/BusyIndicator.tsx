// The busy indicator: one line at the bottom of the output, updated in place (state/busy.ts). It is
// drawn over the output, not in it: nothing reaches the scrollback, and the output keeps its size (the
// game is not told of a new one). The drawn line is hidden from screen readers; BusyAnnouncer speaks
// each new label once.
import { useEffect, useState } from 'react';
import { BUSY_FRAME_MS, busyProgress, currentBusy, useBusy } from '../../state/busy';
import { useSettings } from '../../state/stores';
import './busy.css';

const BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const ASCII = ['|', '/', '-', '\\'];
const REDUCED = '(prefers-reduced-motion: reduce)';

const braille = new Map<string, boolean>();

/** Whether the font (or a fallback for it) draws braille: not blank and not the missing-glyph box. */
function hasBraille(font: string): boolean {
  let known = braille.get(font);
  if (known !== undefined) return known;
  known = true; // where it cannot be measured
  if (typeof CanvasRenderingContext2D !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.font = `20px ${font}`;
      const draw = (ch: string): string => {
        ctx.clearRect(0, 0, 32, 32);
        ctx.fillText(ch, 4, 24);
        return ctx.getImageData(0, 0, 32, 32).data.join();
      };
      const dots = draw('⠿');
      known = dots !== draw(' ') && dots !== draw('￿');
    }
  }
  braille.set(font, known);
  return known;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => !!window.matchMedia?.(REDUCED).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCED);
    if (!mq) return;
    const read = (): void => setReduced(mq.matches);
    read();
    mq.addEventListener?.('change', read);
    return () => mq.removeEventListener?.('change', read);
  }, []);
  return reduced;
}

export function BusyLine() {
  const task = useBusy((s) => currentBusy(s.tasks));
  const font = useSettings((s) => s.settings.fontFamily);
  const reduced = useReducedMotion();
  const spinning = !!task && !reduced;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!spinning) return;
    const t = setInterval(() => setTick((n) => n + 1), BUSY_FRAME_MS);
    return () => clearInterval(t);
  }, [spinning]);
  if (!task) return null;
  const frames = hasBraille(font) ? BRAILLE : ASCII;
  const progress = busyProgress(task);
  return (
    <div className="busyline" aria-hidden="true" data-testid="busy-line">
      {spinning && <span className="busyline-spin">{frames[tick % frames.length]}</span>}
      <span className="busyline-text">{progress ? `${task.label} ${progress}` : task.label}</span>
    </div>
  );
}

/** Always mounted, so that a screen reader hears the label when it appears or changes. */
export function BusyAnnouncer() {
  const label = useBusy((s) => currentBusy(s.tasks)?.label ?? '');
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="busy-announcer">
      {label}
    </div>
  );
}
