// A game's widgets where there is no room to dock them: below the text on a tablet held upright
// (a few at once), and on a phone as a row of names that opens one at a time over the text. There
// are no floating or separate windows here, and no docking: the player's placements are kept for a
// window with room.
import { useRef, useState, type TouchEvent } from 'react';
import type { GpModel, GpWidget } from '../../packages/model-view/src/gplus';
import { arrange, useGplus } from './store';
import { WidgetContent } from './WidgetBox';
import { widgetsAtOnce, type Shape } from './shape';

const SWIPE = 50;

/** A sideways swipe on an element: left is the next one, right the one before. */
function useSwipe(step: (by: number) => void) {
  const from = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: TouchEvent) => {
      from.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
    },
    onTouchEnd: (e: TouchEvent) => {
      const start = from.current;
      from.current = null;
      if (!start) return;
      const dx = e.changedTouches[0]!.clientX - start.x;
      const dy = e.changedTouches[0]!.clientY - start.y;
      if (Math.abs(dx) >= SWIPE && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    },
  };
}

export function CompactWidgets({ session, model, widgets, shape, hidden }: { session: string; model: GpModel; widgets: GpWidget[]; shape: Exclude<Shape, 'wide'>; hidden: boolean }) {
  const [open, setOpen] = useState('');
  const [first, setFirst] = useState('');
  const offer = model.notices?.[0];
  const at = (id: string): number => widgets.findIndex((w) => w.id === id);
  const size = widgetsAtOnce(shape, window.innerWidth);
  const start = Math.min(Math.max(0, at(first)), Math.max(0, widgets.length - size));
  const page = widgets.slice(start, start + size);
  const shown = widgets.find((w) => w.id === open);

  // the next widget (phone) or page (tablet), round at the ends
  const step = (by: number): void => {
    if (shape === 'phone') {
      if (shown) setOpen(widgets[(at(shown.id) + by + widgets.length) % widgets.length]!.id);
      return;
    }
    const pages = Math.ceil(widgets.length / size);
    const next = (Math.ceil(start / size) + by + pages) % pages;
    setFirst(widgets[next * size]!.id);
  };
  const swipe = useSwipe(step);

  const toggle = (
    <button type="button" className="gpc-hide" aria-pressed={hidden} onClick={() => useGplus.getState().toggleHidden(session)}>
      {hidden ? 'Widgets' : 'Hide'}
    </button>
  );
  if (hidden) {
    return (
      <div className="gpc">
        <div className="gpc-names">{toggle}</div>
      </div>
    );
  }

  const names = (pick: (w: GpWidget) => void, chosen: (w: GpWidget) => boolean) => (
    <div className="gpc-names" role="tablist" aria-label="Widgets">
      {widgets.map((w) => (
        <button key={w.id} type="button" role="tab" aria-selected={chosen(w)} onClick={() => pick(w)}>
          {w.name || w.id}
        </button>
      ))}
      {offer && (
        <button type="button" className="gpc-add" onClick={() => void arrange(session, { op: 'choose', id: offer.id })}>
          + {offer.name}
        </button>
      )}
      {toggle}
    </div>
  );
  const box = (w: GpWidget, header: boolean) => (
    <section key={w.id} className="gpc-widget" aria-label={w.name || w.id} data-widget={w.id}>
      {header && <h2>{w.name || w.id}</h2>}
      <WidgetContent session={session} w={w} />
    </section>
  );

  if (shape === 'phone') {
    return (
      <div className="gpc gpc-phone">
        {shown && (
          <div className="gpc-sheet" role="dialog" aria-label={shown.name || shown.id}>
            <header className="gpc-head" {...swipe}>
              <button type="button" aria-label="Previous widget" onClick={() => step(-1)}>&lsaquo;</button>
              <span>
                {shown.name || shown.id} <small>{at(shown.id) + 1}/{widgets.length}</small>
              </span>
              <button type="button" aria-label="Next widget" onClick={() => step(1)}>&rsaquo;</button>
              <button type="button" aria-label="Close widget" onClick={() => setOpen('')}>&times;</button>
            </header>
            {box(shown, false)}
          </div>
        )}
        {names((w) => setOpen(w.id === open ? '' : w.id), (w) => w.id === open)}
      </div>
    );
  }
  return (
    <div className="gpc gpc-tablet">
      {names((w) => setFirst(w.id), (w) => page.includes(w))}
      <div className={`gpc-grid gpc-of-${size}`} {...swipe}>
        {page.map((w) => box(w, true))}
      </div>
    </div>
  );
}
