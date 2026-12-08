// Widgets the player put in windows of their own (panelwin.go): opened for what the model says,
// closed when it goes; a window the player closes puts the widget back. While the player hides the
// widgets or the screen, their windows are off the screen too, and none is opened.
import type { EngineAPI } from '../api/types';
import { arrange, isHidden, removeWidget, useGplus } from './store';

const PREFIX = 'gplus:';

export function followPopouts(engine: EngineAPI): () => void {
  const open = new Map<string, { session: string; widget: string; ready?: boolean; hidden?: boolean }>();
  const closing = new Set<string>();
  const hide = (k: string): void => {
    const w = open.get(k);
    if (!w?.ready) return;
    const hidden = isHidden(useGplus.getState(), w.session);
    if (hidden === !!w.hidden) return;
    w.hidden = hidden;
    void engine.panelHide(w.session, PREFIX + w.widget, hidden).catch(() => undefined);
  };
  const sync = (): void => {
    const want = new Map<string, { session: string; widget: string; name: string }>();
    for (const [session, s] of Object.entries(useGplus.getState().by)) {
      for (const w of s?.model.widgets ?? []) {
        if (w.window) want.set(`${session}\n${w.id}`, { session, widget: w.id, name: w.name });
      }
    }
    for (const [k, w] of want) {
      hide(k);
      if (open.has(k) || closing.has(k) || isHidden(useGplus.getState(), w.session)) continue;
      const entry = { session: w.session, widget: w.widget, ready: false };
      open.set(k, entry);
      void engine
        .panelPopOut(w.session, PREFIX + w.widget, w.name)
        .then(() => {
          entry.ready = true;
          hide(k); // hidden while it was opening
        })
        .catch(() => {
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
