// The Worlds screen on a phone or a tablet in the browser: cards, a sheet for one world's settings,
// a menu on a long press. The wide window keeps WorldManager's own two columns.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';
import './worlds-compact.css';

/** phone: one screen at a time; portrait: the same, roomier; split: the list beside the settings. */
export type WorldsMode = 'phone' | 'portrait' | 'split';

/** True inside the Advanced card: its sections are plain headings, not cards of their own. */
export const PlainSections = createContext(false);
/** True while the Worlds screen is the phone/tablet one. */
export const CompactCtx = createContext(false);

/** The window's orientation, steady while an on-screen keyboard takes height (the tallest seen at a width counts). */
export function useLandscape(on: boolean): boolean {
  const read = (): { w: number; h: number } => ({ w: window.innerWidth, h: window.innerHeight });
  const [size, setSize] = useState(read);
  const tall = useRef(size);
  useEffect(() => {
    if (!on) return undefined;
    const f = (): void => {
      const n = read();
      tall.current = n.w === tall.current.w ? { w: n.w, h: Math.max(n.h, tall.current.h) } : n;
      setSize(tall.current);
    };
    f();
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, [on]);
  return on && size.w > size.h;
}

/** True while the main pointer is a finger: a tablet held across counts as wide by its size, but gets the touch layout. */
export function useCoarse(on: boolean): boolean {
  const q = (): boolean => on && !!window.matchMedia?.('(pointer: coarse)').matches;
  const [coarse, setCoarse] = useState(q);
  useEffect(() => {
    if (!on || !window.matchMedia) return undefined;
    const m = window.matchMedia('(pointer: coarse)');
    const f = (): void => setCoarse(m.matches);
    f();
    m.addEventListener?.('change', f);
    return () => m.removeEventListener?.('change', f);
  }, [on]);
  return coarse;
}

/** Keeps --wm-vh at the height the keyboard leaves, while `on`: the sheet and its bottom bar fit above it. */
export function useVisibleHeight(on: boolean): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return undefined;
    const root = document.documentElement;
    const f = (): void => {
      root.style.setProperty('--wm-vh', `${Math.round(vv.height)}px`);
      root.style.setProperty('--wm-top', `${Math.round(vv.offsetTop)}px`);
    };
    f();
    vv.addEventListener('resize', f);
    vv.addEventListener('scroll', f);
    return () => {
      vv.removeEventListener('resize', f);
      vv.removeEventListener('scroll', f);
      root.style.removeProperty('--wm-vh');
      root.style.removeProperty('--wm-top');
    };
  }, [on]);
}

/** A card of the sheet: a titled part of the settings that opens and closes. */
export function Card({
  title,
  children,
  open = false,
  hint,
}: {
  title: string;
  children: ReactNode;
  open?: boolean;
  hint?: string;
}) {
  const [on, setOn] = useState(open);
  const id = useRef(`wmc-${title.replace(/\W/g, '')}`).current;
  return (
    <section className={`wm-card${on ? ' open' : ''}`} aria-label={title}>
      <h3>
        <button type="button" aria-expanded={on} aria-controls={id} onClick={() => setOn(!on)}>
          <span>{title}</span>
          <span aria-hidden="true" className="wm-chev" />
        </button>
      </h3>
      <div id={id} hidden={!on} className="wm-card-body">
        {hint && <p className="hint">{hint}</p>}
        <PlainSections.Provider value={true}>{children}</PlainSections.Provider>
      </div>
    </section>
  );
}

export function usePlain(): boolean {
  return useContext(PlainSections);
}

/** One world in the list. */
export interface CardItem {
  key: string;
  name: string;
  sub: string;
  kind?: string;
  live?: boolean;
  unread?: number;
  selected?: boolean;
  note?: string;
  connectLabel?: string;
}

export interface CardActions {
  open(): void;
  connect(): void;
  menu(at: { x: number; y: number }): void;
}

const HOLD_MS = 500;

/** A world as a card: its body opens its settings, Connect connects, a long press or right click opens the menu. */
export function WorldCard({ item, act }: { item: CardItem; act: CardActions }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const start = useRef({ x: 0, y: 0 });
  const stop = (): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const down = (e: PointerEvent<HTMLElement>): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    held.current = false;
    start.current = { x: e.clientX, y: e.clientY };
    stop();
    timer.current = setTimeout(() => {
      held.current = true;
      act.menu(start.current);
    }, HOLD_MS);
  };
  const move = (e: PointerEvent<HTMLElement>): void => {
    if (Math.abs(e.clientX - start.current.x) + Math.abs(e.clientY - start.current.y) > 10) stop();
  };
  const click = (): void => {
    if (held.current) {
      held.current = false;
      return;
    }
    act.open();
  };
  const context = (e: MouseEvent): void => {
    e.preventDefault();
    stop();
    act.menu({ x: e.clientX, y: e.clientY });
  };
  return (
    <li className={`wm-wcard${item.selected ? ' sel' : ''}`} onContextMenu={context}>
      <button
        type="button"
        className="wm-wbody"
        title={item.note}
        onClick={click}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
        onPointerLeave={stop}
      >
        <span className="wm-wname">
          {item.live && <span className="wm-live" role="img" aria-label="connected" title="Connected" />}
          {item.name}
          {!!item.unread && (
            <span className="wm-unread" aria-label={`${item.unread} unread`}>
              {item.unread > 99 ? '99+' : item.unread}
            </span>
          )}
        </span>
        <span className="wm-wsub">{item.sub}</span>
        {item.kind && <span className="wm-kind">{item.kind}</span>}
      </button>
      <button
        type="button"
        className="wm-wconnect primary"
        aria-label={`${item.connectLabel ?? 'Connect'} ${item.name}`}
        onClick={act.connect}
      >
        {item.connectLabel ?? 'Connect'}
      </button>
    </li>
  );
}

/** A group heading that folds its worlds away. */
export function GroupHead({
  name,
  count,
  open,
  onToggle,
}: {
  name: string;
  count: number;
  open: boolean;
  onToggle(): void;
}) {
  return (
    <h3 className="wm-ghead">
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <span aria-hidden="true" className="wm-chev" />
        <span>{name}</span>
        <span className="wm-count">{count}</span>
      </button>
    </h3>
  );
}

/** The actions on one world, as a sheet from the bottom edge (or at the pointer on a wide screen). */
export function WorldMenu({
  title,
  items,
  onClose,
}: {
  title: string;
  items: { label: string; danger?: boolean; run(): void }[];
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [onClose]);
  return (
    <div className="wm-menu-back" onClick={onClose}>
      <div
        ref={ref}
        className="wm-menu"
        role="menu"
        aria-label={`${title} actions`}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="wm-menu-title">{title}</p>
        {items.map((i) => (
          <button
            key={i.label}
            type="button"
            role="menuitem"
            className={i.danger ? 'danger' : ''}
            onClick={() => {
              onClose();
              i.run();
            }}
          >
            {i.label}
          </button>
        ))}
        <button type="button" role="menuitem" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
