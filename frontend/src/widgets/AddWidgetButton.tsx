// The header's + button, left of the Layout button: "Add to <world>", a switch per widget, what
// this game suggests, and the way to the Widget Manager.
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSessions, useUi } from '../state/stores';
import type { UserWidget } from '../api/types';
import { switchWidget, titleOf, useUserWidgets } from './userWidgets';
import './widgets.css';
import './userWidgets.css';

const PlusIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" focusable="false">
    <path d="M12 5.5v13M5.5 12h13" />
  </svg>
);

function Menu({ world, name, at }: { world: string; name: string; at: { top: number; right: number } }) {
  const list = useUserWidgets((s) => s.by[world]?.widgets);
  const close = (): void => useUserWidgets.getState().setMenu(false);
  const all = list ?? [];
  const suggested = all.filter((w) => w.suggested);
  const rest = all.filter((w) => !w.suggested);
  const row = (w: UserWidget) => (
    <button
      key={w.id}
      type="button"
      role="menuitemcheckbox"
      aria-checked={w.enabled}
      disabled={!!w.missing && !w.enabled}
      title={w.missing || (w.script ?? w.package)}
      onClick={() => void switchWidget(world, w.id, !w.enabled, false)}
    >
      <span className="uw-icon" aria-hidden="true">
        {w.icon || titleOf(w).slice(0, 1).toUpperCase()}
      </span>
      <span className="uw-name">
        {titleOf(w)}
        {w.missing && <small>{w.missing}</small>}
      </span>
      <span className={`uw-switch${w.enabled ? ' on' : ''}`} aria-hidden="true" />
    </button>
  );
  return (
    <div className="ws-menu uw-menu" role="menu" aria-label={`Add to ${name}`} style={at}>
      <div className="ws-menu-head">Add to {name}</div>
      {list && rest.length === 0 && suggested.length === 0 && <p className="ws-menu-empty">No widgets yet. Define one in the Widget Manager.</p>}
      {rest.map(row)}
      {suggested.length > 0 && (
        <>
          {rest.length > 0 && <hr />}
          <div className="ws-menu-head">Suggested for this game</div>
          {suggested.map((w) => (
            <div key={w.id} className="uw-suggest">
              <span className="uw-icon" aria-hidden="true">
                {w.icon || titleOf(w).slice(0, 1).toUpperCase()}
              </span>
              <span className="uw-name">
                {titleOf(w)}
                <small>This game sends {(w.suggest ?? []).join(', ')}</small>
              </span>
              <button type="button" className="uw-add" aria-label={`Add ${titleOf(w)}`} onClick={() => void switchWidget(world, w.id, true, false)}>
                Add
              </button>
            </div>
          ))}
        </>
      )}
      <hr />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          useUi.getState().openDialog('widget-manager');
        }}
      >
        Widget Manager...
      </button>
    </div>
  );
}

export function AddWidgetButton({ iconClass = 'dh-icon' }: { iconClass?: string }) {
  const fg = useSessions((s) => (s.fg && s.sessions[s.fg] && !s.fg.startsWith('@') ? s.fg : ''));
  const name = useSessions((s) => s.sessions[fg]?.name || fg);
  const consoleOpen = useUi((s) => s.consoleOpen);
  const engine = useUi((s) => s.engine);
  const open = useUserWidgets((s) => s.menu);
  const suggested = useUserWidgets((s) => !!s.by[fg]?.widgets.some((w) => w.suggested));
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    if (fg) void useUserWidgets.getState().load(fg);
    const shut = (): void => useUserWidgets.getState().setMenu(false);
    const away = (e: PointerEvent): void => {
      if (!wrap.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.uw-menu')) shut();
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      shut();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open, fg]);
  if (!engine?.userWidgets) return null;
  const usable = !!fg && !consoleOpen;
  const r = wrap.current?.getBoundingClientRect();
  return (
    <span className="ws-tool uw-tool" ref={wrap}>
      <button
        type="button"
        className={iconClass}
        aria-label="Add a widget"
        aria-haspopup="menu"
        aria-expanded={open}
        title={usable ? (suggested ? 'Add a widget (this game suggests one)' : 'Add a widget') : 'Add a widget (open a world first)'}
        disabled={!usable}
        onClick={() => useUserWidgets.getState().setMenu(!open)}
      >
        <PlusIcon />
        {usable && suggested && <span className="uw-dot" aria-hidden="true" />}
      </button>
      {open &&
        usable &&
        createPortal(<Menu world={fg} name={name} at={{ top: (r?.bottom ?? 44) + 6, right: Math.max(8, window.innerWidth - (r?.right ?? window.innerWidth - 8)) }} />, document.body)}
    </span>
  );
}
