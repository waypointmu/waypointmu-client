// Widgets the player put in windows of their own (panelwin.go): opened for what the model says,
// closed when it goes; a window the player closes puts the widget back.
import type { EngineAPI } from '../api/types';
import { arrange, removeWidget, useGplus } from './store';

const PREFIX = 'gplus:';

export function followPopouts(engine: EngineAPI): () => void {
  const open = new Map<string, { session: string; widget: string }>();
  const closing = new Set<string>();
  const sync = (): void => {
    const want = new Map<string, { session: string; widget: string; name: string }>();
    for (const [session, s] of Object.entries(useGplus.getState().by)) {
      for (const w of s?.model.widgets ?? []) {
        if (w.window) want.set(`${session}\n${w.id}`, { session, widget: w.id, name: w.name });
      }
    }
    for (const [k, w] of want) {
      if (open.has(k) || closing.has(k)) continue;
      open.set(k, w);
      void engine.panelPopOut(w.session, PREFIX + w.widget, w.name).catch(() => {
        open.delete(k);
        void arrange(w.session, { op: 'options', id: w.widget, window: false });
      });
    }
    for (const [k, w] of open) {
      if (want.has(k)) continue;
      open.delete(k);
      closing.add(k);
      void engine
        .panelClose(w.session, PREFIX + w.widget)
        .catch(() => undefined)
        .finally(() =>
          setTimeout(() => {
            closing.delete(k);
            sync(); // an Undo may have asked for it again meanwhile
          }, 1000),
        );
    }
  };
  const off = useGplus.subscribe(sync);
  const docked = engine.on('panel-docked', (p) => {
    if (!p.window.startsWith(PREFIX)) return;
    const widget = p.window.slice(PREFIX.length);
    const k = `${p.session}\n${widget}`;
    // closed by the player: the widget comes back into the main window
    if (open.delete(k) && !closing.has(k)) void arrange(p.session, { op: 'options', id: widget, window: false });
  });
  // the × in a widget's own window: removed here, where Undo is offered
  const removed = engine.on('panel-remove', (p) => {
    if (p.window.startsWith(PREFIX)) void removeWidget(p.session, p.window.slice(PREFIX.length));
  });
  sync();
  return () => {
    off();
    docked();
    removed();
  };
}
