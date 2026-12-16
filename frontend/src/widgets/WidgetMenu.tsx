// The one menu of a widget, whoever supplies it (a package or a game): style, text size, opacity,
// title bar, lock, pin, remove. What it changes is given to it, so the frame decides where each is
// kept and a source adds only what it alone has (styles, pins).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './widgets.css';

export interface MenuEntry {
  label: string;
  run: () => void;
  checked?: boolean;
  disabled?: boolean;
}

/** What only a widget's source can do for it. A member that is absent is not offered. */
export interface SourceActions {
  styles?: readonly { id: string; name: string }[];
  style?: string;
  setStyle?: (id: string) => void;
  pinned?: boolean;
  setPinned?: (on: boolean) => void;
  /** takes the widget away for good (until added again); without it, Remove closes it */
  remove?: () => void;
}

export interface Look {
  /** text size in pixels, 13 being the usual; absent: the usual */
  text?: number;
  /** of a floating widget; absent: opaque */
  opacity?: number;
  locked?: boolean;
  /** no title bar until it is pointed at */
  bare?: boolean;
}

export const USUAL_TEXT = 13;

/** The menu's groups for one widget. */
export function widgetMenu(o: {
  look: Look;
  setLook: (change: Look) => void;
  floating: boolean;
  source?: SourceActions;
  remove: () => void;
  place?: MenuEntry[];
  collapsed?: { on: boolean; toggle: () => void };
  more?: MenuEntry[];
}): [string, MenuEntry[]][] {
  const { look, setLook, source: s } = o;
  const size = look.text || USUAL_TEXT;
  const out: [string, MenuEntry[]][] = [];
  if ((s?.styles?.length ?? 0) > 1 && s?.setStyle) out.push(['Style', s.styles!.map((x) => ({ label: `Style: ${x.name}`, checked: x.id === s.style, run: () => s.setStyle!(x.id) }))]);
  if (o.place?.length) out.push(['Place', o.place]);
  const shape: MenuEntry[] = [];
  if (o.collapsed) shape.push({ label: 'Collapsed', checked: o.collapsed.on, run: o.collapsed.toggle });
  shape.push({ label: 'Title bar', checked: !look.bare, run: () => setLook({ bare: !look.bare }) });
  shape.push({ label: 'Locked', checked: !!look.locked, run: () => setLook({ locked: !look.locked }) });
  shape.push({ label: 'Larger text', run: () => setLook({ text: Math.min(32, size + 1) }) });
  shape.push({ label: 'Smaller text', run: () => setLook({ text: Math.max(8, size - 1) }) });
  shape.push({ label: 'Usual text size', run: () => setLook({ text: 0 }) });
  if (o.floating)
    for (const v of [1, 0.85, 0.7, 0.5]) shape.push({ label: `Opacity ${v * 100}%`, checked: (look.opacity || 1) === v, run: () => setLook({ opacity: v === 1 ? 0 : v }) });
  out.push(['Shape', shape]);
  const last: MenuEntry[] = [];
  if (s?.setPinned) last.push({ label: 'Keep at every place', checked: !!s.pinned, run: () => s.setPinned!(!s.pinned) });
  last.push({ label: 'Remove', run: s?.remove ?? o.remove });
  last.push(...(o.more ?? []));
  out.push(['Widget', last]);
  return out;
}

export function WidgetMenu({ name, groups, close, at }: { name: string; groups: [string, MenuEntry[]][]; close: () => void; at?: { x: number; y: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>(at ? { left: at.x, top: at.y } : {});
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !at) return;
    setPos({
      left: Math.max(6, Math.min(at.x, window.innerWidth - el.offsetWidth - 6)),
      top: Math.max(6, Math.min(at.y, window.innerHeight - el.offsetHeight - 6)),
    });
  }, [at?.x, at?.y]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const away = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [close]);
  const keys = (e: KeyboardEvent): void => {
    const all = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') all[(i + 1) % all.length]?.focus();
    else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const item = (m: MenuEntry): ReactNode => (
    <button
      key={m.label}
      type="button"
      role={m.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={m.checked}
      disabled={m.disabled}
      onClick={() => {
        close();
        m.run();
      }}
    >
      <span aria-hidden="true" className="ws-check">
        {m.checked ? '✓' : ''}
      </span>
      {m.label}
    </button>
  );
  const body = (
    <div className={`ws-menu ws-wmenu${at ? '' : ' ws-wmenu-here'}`} role="menu" aria-label={`${name} options`} ref={ref} style={pos} onKeyDown={keys}>
      {groups.map(([title, items]) => (
        <div key={title} role="group" aria-label={title}>
          {items.map(item)}
        </div>
      ))}
    </div>
  );
  // beside its button in a frame that clips nothing, else over everything at the given point
  return at ? createPortal(body, document.body) : body;
}
