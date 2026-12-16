// The corner "Layout" button: the view of this place, the widgets offered here, pins and styles.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GpModel, GpPresentation } from '../../packages/model-view/src/gplus';
import type { GplusWidgetInfo } from '../api/gplus';
import { useUi } from '../state/stores';
import { arrange } from './store';

const VIEWS: [GpPresentation, string][] = [
  ['immersive', 'Immersive screen'],
  ['widgets', 'Widgets'],
  ['text', 'Text only'],
];

/** `embedded`: a section of the header's Layout menu, which closes itself. */
export function Panel({ session, model, close, embedded }: { session: string; model: GpModel; close: () => void; embedded?: boolean }) {
  const engine = useUi((s) => s.engine);
  const ref = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<GplusWidgetInfo[]>([]);
  const [kind, setKind] = useState(false);
  const read = useCallback(() => {
    void engine
      ?.gplusCatalogue(session)
      .then(setList)
      .catch(() => setList([]));
  }, [engine, session]);
  useEffect(read, [read, model.rev]);
  useEffect(() => {
    if (embedded) return () => void arrange(session, { op: 'editKind', on: false });
    ref.current?.querySelector<HTMLElement>('input,button')?.focus();
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest('.gpf-layout-button')) close();
    };
    document.addEventListener('pointerdown', away, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      void arrange(session, { op: 'editKind', on: false });
    };
  }, [close, session, embedded]);

  const groups = new Map<string, GplusWidgetInfo[]>();
  for (const w of list) groups.set(w.group ?? '', [...(groups.get(w.group ?? '') ?? []), w]);
  const op = (o: Parameters<typeof arrange>[1]): void => void arrange(session, o).then(read);
  const where = model.place.label || model.place.id || model.place.kind || 'here';

  return (
    <div
      className={embedded ? 'gpf-panel gpf-panel-embedded' : 'gpf-panel'}
      role={embedded ? 'group' : 'dialog'}
      aria-label={embedded ? 'Game widgets and views' : 'Layout'}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
    >
      <fieldset>
        <legend>View of {where}</legend>
        {VIEWS.map(([v, label]) => (
          <label key={v}>
            <input
              type="radio"
              name={`gp-view-${session}`}
              checked={model.presentation === v}
              disabled={!model.available?.includes(v)}
              onChange={() => op({ op: 'view', value: v })}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {model.place.kind && model.place.id && (
        <label className="gpf-kind">
          <input
            type="checkbox"
            checked={kind}
            onChange={(e) => {
              setKind(e.target.checked);
              op({ op: 'editKind', on: e.target.checked });
            }}
          />
          Apply changes to every {model.place.kind}
        </label>
      )}
      <div className="gpf-widgets">
        {list.length === 0 && <p className="gp-why">No widgets are offered here.</p>}
        {[...groups].map(([group, ws]) => (
          <fieldset key={group}>
            <legend>{group || 'Widgets'}</legend>
            {ws.map((w) => (
              <div key={w.id} className="gpf-row">
                <label>
                  <input type="checkbox" checked={w.chosen} onChange={(e) => op({ op: e.target.checked ? 'choose' : 'remove', id: w.id })} />
                  {w.name}
                </label>
                {(w.styles?.length ?? 0) > 1 && (
                  <select aria-label={`Style of ${w.name}`} value={w.style} onChange={(e) => op({ op: 'style', id: w.id, value: e.target.value })}>
                    {w.styles!.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" aria-pressed={!!w.pinned} aria-label={`Keep ${w.name} at every place`} onClick={() => op({ op: 'pin', id: w.id, on: !w.pinned })}>
                  Pin
                </button>
              </div>
            ))}
          </fieldset>
        ))}
      </div>
      <div className="gpf-actions">
        <button type="button" onClick={() => op({ op: 'reset' })}>
          Reset this place
        </button>
        <button
          type="button"
          onClick={() => {
            close();
            useUi.getState().openDialog('gplus');
          }}
        >
          Layout Settings...
        </button>
      </div>
    </div>
  );
}

export function LayoutButton({ session, model }: { session: string; model: GpModel }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const offers = model.notices?.length ?? 0;
  return (
    <span className="gpf-layout">
      <button type="button" className="gpf-layout-button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Layout
        {offers > 0 && <span className="gpf-dot" role="img" aria-label={`${offers} new ${offers === 1 ? 'widget' : 'widgets'}`} />}
      </button>
      {open && <Panel session={session} model={model} close={close} />}
    </span>
  );
}
