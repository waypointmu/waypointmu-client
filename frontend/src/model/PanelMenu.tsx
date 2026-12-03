// The panel menu (^X m, waypointmu docs/design/19 §7.2) on a world's panel: a menu bar over the
// panel, Midnight Commander style. Panel, Arrange, Layout and View; letters are hotkeys (the
// underlined one), arrows move, Enter runs, Esc closes. The same items as the Window menu.
import { useEffect, useRef, useState } from 'react';
import { useDevTools } from '../devtools/store';
import { toggleHints } from '../devtools/hints';
import { placePanel, popOutPanel, showNumbers, winnav } from '../devtools/winnav';
import { useModel } from './store';

interface Item {
  label: string;
  key: string;
  run: () => void;
}

interface Menu {
  label: string;
  key: string;
  items: Item[];
}

/** The menus for one panel (exported for the tests). */
export function panelMenus(session: string, window: string, title: string): Menu[] {
  const panels = useModel.getState().panels[session] ?? [];
  const hidden = panels.filter((p) => p.hiddenByUser && p.window !== window);
  const pending = panels.filter((p) => p.state === 'pending');
  const flagged = panels.filter((p) => !!p.attention);
  const name = (p: { title: string; window: string }): string => p.title || p.window;
  const place = (op: string, arg = '') => () => void placePanel(window, op, arg);
  return [
    {
      label: 'Panel',
      key: 'P',
      items: [
        { label: 'Next', key: 'N', run: () => void winnav('next') },
        { label: 'Previous', key: 'v', run: () => void winnav('prev') },
        { label: 'Back to World', key: 'W', run: () => void winnav('world') },
        { label: 'Hide', key: 'H', run: () => void winnav('hide') },
        { label: 'Pop Out', key: 'O', run: () => popOutPanel(session, window, title) },
      ],
    },
    {
      label: 'Arrange',
      key: 'A',
      items: [
        { label: 'Window Mode', key: 'W', run: () => void winnav('mode') },
        { label: 'Dock Left', key: 'L', run: place('dock', 'left') },
        { label: 'Dock Right', key: 'R', run: place('dock', 'right') },
        { label: 'Dock Top', key: 'T', run: place('dock', 'top') },
        { label: 'Dock Bottom', key: 'B', run: place('dock', 'bottom') },
        { label: 'Float', key: 'F', run: place('float') },
        { label: 'Untab', key: 'U', run: place('untab') },
      ],
    },
    {
      label: 'Layout',
      key: 'L',
      items: [{ label: 'Reset This Panel', key: 'R', run: place('reset') }],
    },
    {
      label: 'View',
      key: 'V',
      items: [
        { label: 'Focus Mode', key: 'F', run: () => void winnav('focus') },
        { label: 'Window Hints', key: 'H', run: toggleHints },
        { label: 'Panel Numbers', key: 'N', run: showNumbers },
        ...hidden.map((p) => ({ label: `Show ${name(p)}`, key: '', run: () => void placePanel(p.window, 'show') })),
        ...pending.map((p) => ({ label: `Show pending ${name(p)}`, key: '', run: () => void placePanel(p.window, 'show') })),
        ...flagged.map((p) => ({ label: `Go to ${name(p)} (${p.attention})`, key: '', run: () => void winnav('goto', p.window) })),
      ],
    },
  ];
}

const underline = (label: string, key: string) => {
  const i = key ? label.indexOf(key) : -1;
  if (i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <u>{label[i]}</u>
      {label.slice(i + 1)}
    </>
  );
};

export function PanelMenu({ session, window, title }: { session: string; window: string; title: string }) {
  const menus = panelMenus(session, window, title);
  const [open, setOpen] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>('.pm-drop button')?.focus();
  }, [open]);
  const close = (): void => useDevTools.getState().setMenu(false);
  const run = (it: Item): void => {
    close();
    it.run();
  };
  const onKey = (e: React.KeyboardEvent): void => {
    const btns = [...(root.current?.querySelectorAll<HTMLButtonElement>('.pm-drop button') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      setOpen((open + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
      btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const it = menus[open].items.find((x) => x.key && x.key.toLowerCase() === e.key.toLowerCase());
      if (it) run(it);
      else {
        const m = menus.findIndex((x) => x.key.toLowerCase() === e.key.toLowerCase());
        if (m >= 0) setOpen(m);
        else return;
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="pm-bar" role="menubar" aria-label={`${title} menu`} ref={root} onKeyDown={onKey}>
      {menus.map((m, mi) => (
        <div key={m.label} className="pm-menu">
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === mi}
            className={open === mi ? 'pm-top on' : 'pm-top'}
            onClick={() => setOpen(mi)}
          >
            {underline(m.label, m.key)}
          </button>
          {open === mi && (
            <div className="pm-drop" role="menu" aria-label={m.label}>
              {m.items.map((it) => (
                <button key={it.label} type="button" role="menuitem" onClick={() => run(it)}>
                  {underline(it.label, it.key)}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
