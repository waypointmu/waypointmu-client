// The header's Layout button (a dotted grid, between search and settings) and its menu: the snap
// region editor, Snap or Free, Lock layout, the closed widgets, Reset layout.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSessions, useUi } from '../state/stores';
import { useWidgets } from './store';
import { useOfferedWidgets } from './sources';
import { defaultArrangement, edgeName, edgeOn, EDGES, place, reopen, setEdge } from './tree';
import { useGplus } from '../gplus/store';
import { Panel as GamePanel } from '../gplus/LayoutPanel';
import './widgets.css';

const GridIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <rect x="3.5" y="3.5" width="17" height="17" rx="3" strokeDasharray="1.4 2.9" />
    <path d="M12 6.5v11M15 12h2.5" strokeDasharray="1.6 2.9" />
  </svg>
);

function Menu({ session, close, at }: { session: string; close: () => void; at: { top: number; right: number } }) {
  const offered = useOfferedWidgets(session);
  const a = useWidgets((s) => s.by[session]) ?? defaultArrangement();
  const [sub, setSub] = useState(false);
  const [game, setGame] = useState(false);
  const model = useGplus((s) => s.by[session]?.model);
  const change = useWidgets.getState().change;
  const closed = offered.filter((w) => a.closed.includes(w.id));
  const ids = offered.map((w) => w.id);
  const item = (label: string, run: () => void, role: 'menuitem' | 'menuitemcheckbox' | 'menuitemradio' = 'menuitem', checked?: boolean): ReactNode => (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      onClick={() => {
        close();
        run();
      }}
    >
      <span className="ws-check" aria-hidden="true">
        {checked ? (role === 'menuitemradio' ? '●' : '✓') : ''}
      </span>
      {label}
    </button>
  );
  return (
    <div className="ws-menu" role="menu" aria-label="Layout" style={at}>
      {item('Edit snap regions', () => useWidgets.getState().startEdit(session))}
      <div className="ws-menu-head">Snap regions</div>
      {EDGES.map((e) => (
        <span key={e} style={{ display: 'contents' }}>
          {item(edgeName(e), () => change(session, (x) => ({ ...x, root: setEdge(place(x, ids).root, e, !edgeOn(x.root, e)) })), 'menuitemcheckbox', edgeOn(a.root, e))}
        </span>
      ))}
      <hr />
      {item('Snap', () => change(session, (x) => ({ ...x, mode: 'snap' })), 'menuitemradio', a.mode === 'snap')}
      {item('Free', () => change(session, (x) => ({ ...x, mode: 'free' })), 'menuitemradio', a.mode === 'free')}
      <hr />
      {item('Lock layout', () => change(session, (x) => ({ ...x, locked: !x.locked })), 'menuitemcheckbox', a.locked)}
      <hr />
      <div className="ws-menu-head">Input bar</div>
      {item('With game text', () => change(session, (x) => ({ ...x, input: 'text' })), 'menuitemradio', a.input === 'text')}
      {item('Full width', () => change(session, (x) => ({ ...x, input: 'full' })), 'menuitemradio', a.input === 'full')}
      <hr />
      <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub} disabled={closed.length === 0} title={closed.length === 0 ? 'No widgets are closed' : undefined} onClick={() => setSub((v) => !v)}>
        <span className="ws-check" aria-hidden="true" />
        Show widget
        <span className="ws-more" aria-hidden="true">
          {sub ? '▾' : '▸'}
        </span>
      </button>
      {sub && (
        <div className="ws-sub" role="menu" aria-label="Show widget">
          {closed.map((w) => (
            <button
              key={w.id}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                change(session, (x) => reopen(place(x, ids), w.id));
              }}
            >
              <span className="ws-check" aria-hidden="true" />
              {w.title}
            </button>
          ))}
        </div>
      )}
      {item('Reset layout', () => change(session, (x) => ({ ...defaultArrangement(), ...(x.migrated ? { migrated: x.migrated } : {}) })))}
      {model && (
        <>
          <hr />
          <button type="button" role="menuitem" aria-expanded={game} onClick={() => setGame((v) => !v)}>
            <span className="ws-check" aria-hidden="true" />
            Game widgets and views
            {(model.notices?.length ?? 0) > 0 && <span className="gpf-dot" role="img" aria-label="New widgets" />}
            <span className="ws-more" aria-hidden="true">
              {game ? '▾' : '▸'}
            </span>
          </button>
          {game && <GamePanel session={session} model={model} close={close} embedded />}
        </>
      )}
    </div>
  );
}

/** iconClass: the header's own class for an icon button (the browser build's differs). */
export function LayoutToolButton({ iconClass = 'dh-icon' }: { iconClass?: string }) {
  const fg = useSessions((s) => (s.fg && s.sessions[s.fg] ? s.fg : ''));
  const consoleOpen = useUi((s) => s.consoleOpen);
  const open = useWidgets((s) => s.menu);
  const locked = useWidgets((s) => !!s.by[fg]?.locked);
  const editing = useWidgets((s) => !!s.edit);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const shut = (): void => useWidgets.getState().setMenu(false);
    const away = (e: PointerEvent): void => {
      if (!wrap.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.ws-menu')) shut();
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
  }, [open]);
  const usable = !!fg && !consoleOpen;
  return (
    <span className="ws-tool" ref={wrap}>
      <button
        type="button"
        className={`${iconClass}${usable && !locked ? ' ws-unlocked' : ''}`}
        aria-label="Layout"
        aria-haspopup="menu"
        aria-expanded={open}
        title={usable ? (locked ? 'Layout (locked)' : 'Layout') : 'Layout (open a world first)'}
        disabled={!usable || editing}
        onClick={() => useWidgets.getState().setMenu(!open)}
      >
        <GridIcon />
      </button>
      {open &&
        usable &&
        createPortal(
          <Menu
            session={fg}
            close={() => useWidgets.getState().setMenu(false)}
            at={{ top: (wrap.current?.getBoundingClientRect().bottom ?? 44) + 6, right: Math.max(8, window.innerWidth - (wrap.current?.getBoundingClientRect().right ?? window.innerWidth - 8)) }}
          />,
          document.body,
        )}
    </span>
  );
}
