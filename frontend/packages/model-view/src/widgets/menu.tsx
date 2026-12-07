// Menus: items {label, id, items, enabled, checked, separator} (ui/wm checkMenu), or strings; a
// workspace's menu bar uses {label, cmd, key, enabled, sep} with "&" marking the mnemonic.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isObj, list, text } from '../values';

/** "&File": the mnemonic letter underlined. */
export function mnemonic(label: string): ReactNode {
  const i = label.indexOf('&');
  if (i < 0 || i + 1 >= label.length) return label;
  return (
    <>
      {label.slice(0, i)}
      <u>{label[i + 1]}</u>
      {label.slice(i + 2)}
    </>
  );
}

export function MenuItems({ items, onPick }: { items: unknown[]; onPick: (id: string) => void }): ReactNode {
  const [open, setOpen] = useState<number | null>(null);
  return items.map((it, i) => {
    const m = isObj(it) ? it : { label: text(it), id: text(it) };
    if (m.separator || m.sep) return <div key={i} className="mw-menu-sep" role="separator" />;
    const label = text(m.label);
    const sub = list(m.items);
    const id = text(m.cmd ?? m.id ?? m.label);
    return (
      <div key={i} className="mw-menu-entry">
        <button
          type="button"
          role={m.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-checked={m.checked === undefined ? undefined : !!m.checked}
          aria-haspopup={sub.length ? 'menu' : undefined}
          aria-expanded={sub.length ? open === i : undefined}
          disabled={m.enabled === false}
          onClick={() => (sub.length ? setOpen(open === i ? null : i) : onPick(id))}
        >
          <span className="mw-menu-check">{m.checked ? '✓' : ''}</span>
          <span className="mw-menu-label">{mnemonic(label)}</span>
          <span className="mw-menu-key">{sub.length ? '▸' : text(m.key)}</span>
        </button>
        {sub.length > 0 && open === i && (
          <div className="mw-submenu" role="menu">
            <MenuItems items={sub} onPick={onPick} />
          </div>
        )}
      </div>
    );
  });
}

/** Arrow keys among a menu's buttons. */
export function menuKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const i = all.indexOf(document.activeElement as HTMLButtonElement);
  all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  e.preventDefault();
}

/** A right-click menu at the pointer. */
export function MenuPopup({
  items,
  at,
  onPick,
  onClose,
}: {
  items: unknown[];
  at: { x: number; y: number };
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const outside = (e: Event): void => {
      if (!ref.current?.contains(e.target as globalThis.Node)) close.current();
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, []);
  const style: CSSProperties = { left: at.x, top: at.y };
  return createPortal(
    <div
      ref={ref}
      className="mw-popup"
      role="menu"
      style={style}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        } else menuKeys(e);
      }}
    >
      <MenuItems
        items={items}
        onPick={(id) => {
          onClose();
          onPick(id);
        }}
      />
    </div>,
    document.body,
  );
}
