import { useEffect, useMemo, useRef, useState } from 'react';
import { filterQuick, loadRecent, pushRecent } from './quickItems';
import type { QuickItem } from './quickItems';

/**
 * The Quick access dialog (Cmd/Ctrl+K): an input and a grouped list. Arrow keys move, Enter runs,
 * Escape closes, a click runs. Presentational: the items and their handlers come from the header.
 */
export function QuickPalette({ items, onClose }: { items: QuickItem[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [recent] = useState(loadRecent);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const recentIds = q.trim() ? [] : recent;
  const shown = useMemo(() => filterQuick(items, q, recent), [items, q, recent]);

  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    list.current?.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' });
  }, [sel]);

  const run = (it?: QuickItem): void => {
    if (!it) return;
    pushRecent(it.id);
    onClose();
    it.run();
  };
  const heading = (i: number): string | null => {
    const it = shown[i];
    const rec = recentIds.includes(it.id);
    const cur = rec ? 'Recent' : it.group;
    if (i === 0) return cur;
    const p = shown[i - 1];
    const prev = recentIds.includes(p.id) ? 'Recent' : p.group;
    return prev === cur ? null : cur;
  };

  return (
    <div className="dh-qp-scrim" onMouseDown={onClose}>
      <div
        className="dh-qp"
        role="dialog"
        aria-label="Quick access"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <input
          ref={input}
          aria-label="Quick access search"
          value={q}
          placeholder="Quick access: a command or a world…"
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((v) => Math.min(v + 1, shown.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((v) => Math.max(v - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(shown[sel]);
            }
          }}
        />
        <ul ref={list} role="listbox" aria-label="Results">
          {shown.map((it, i) => {
            const h = heading(i);
            return (
              <li key={it.id} role="presentation">
                {h && <div className="dh-qp-h">{h}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === sel}
                  className={i === sel ? 'sel' : ''}
                  onMouseEnter={() => setSel(i)}
                  onClick={() => run(it)}
                >
                  <span>{it.label}</span>
                  {it.hint && <small>{it.hint}</small>}
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li className="dh-qp-none">No matches.</li>}
        </ul>
      </div>
    </div>
  );
}
