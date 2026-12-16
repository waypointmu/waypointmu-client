// The Widget Manager's icon: one button showing the icon. Clicking it opens a popover picker shaped like
// the emoji picker (src/components/input/EmojiPicker.tsx): a search, tabs, a grid of symbols, and the
// typed character as the fallback. Escape and a click outside close it.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import '../components/input/emoji-speech.css'; // the .emoji-picker look the popover reuses

const COMMON = ['♥', '✉', '⚔', '★', '✦', '☰', '⌘', '⚑', '♪', '⛨', '✪', '◈', '✎', '☺', '⚙', '⌂', '✚', '☠', '⚡', '☀', '☾', '♞', '⚓', '✈', '☎', '⏱', '⚖', '❖'];

/** The Unicode blocks the picker lists, as code point ranges. */
const BLOCKS: readonly (readonly [string, number, number])[] = [
  ['Symbols', 0x2600, 0x26ff],
  ['Dingbats', 0x2700, 0x27bf],
  ['Arrows', 0x2190, 0x21ff],
  ['Shapes', 0x25a0, 0x25ff],
  ['Technical', 0x2300, 0x23ff],
  ['Letters', 0x2460, 0x24ff],
];
/** The Game tab: the chess pieces, the card suits and the dice, which sit inside the Symbols block. */
const GAME: readonly (readonly [number, number])[] = [
  [0x2654, 0x265f],
  [0x2660, 0x2667],
  [0x2680, 0x2685],
];

function block(from: number, to: number): string[] {
  const out: string[] = [];
  for (let c = from; c <= to; c++) {
    const ch = String.fromCodePoint(c);
    if (/\p{L}|\p{N}|\p{S}|\p{P}/u.test(ch)) out.push(ch);
  }
  return out;
}

interface Tab {
  name: string;
  chars: string[];
}
const TABS: readonly Tab[] = [
  { name: 'Common', chars: COMMON },
  { name: 'Game', chars: GAME.flatMap(([from, to]) => block(from, to)) },
  ...BLOCKS.map(([name, from, to]) => ({ name, chars: block(from, to) })),
];
const EVERY: readonly string[] = [...new Set(TABS.flatMap((t) => t.chars))];

const hexOf = (ch: string): string => (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');

/** A search: a code point (2665, U+2665) finds the symbols that start with it; a symbol finds itself. */
function search(query: string): string[] {
  const hex = query.replace(/^u\+/i, '').toLowerCase();
  if (/^[0-9a-f]{2,6}$/.test(hex)) return EVERY.filter((ch) => (ch.codePointAt(0) ?? 0).toString(16).startsWith(hex)).slice(0, 300);
  return EVERY.filter((ch) => ch === query);
}

const COLS = 8;

export interface IconPickerProps {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  /** shown when there is no icon: the first letter of the name */
  fallback: string;
  /** the id of the trigger button (its label points here) */
  id?: string;
}

export function IconPicker({ value, onChange, disabled, fallback, id: triggerId }: IconPickerProps) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const q = query.trim();
  const items = useMemo(() => (q ? search(q) : (TABS[tab]?.chars ?? [])), [q, tab]);
  const tabName = TABS[tab]?.name ?? '';

  const openIt = (): void => {
    setActive(0);
    setOpen(true);
  };
  const dismiss = (refocus: boolean): void => {
    setOpen(false);
    setQuery('');
    if (refocus) triggerRef.current?.focus();
  };
  const choose = (ch: string): void => {
    onChange(ch);
    dismiss(true);
  };

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  // a click anywhere else closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const focusCell = (i: number): void => {
    const n = Math.max(0, Math.min(items.length - 1, i));
    setActive(n);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-idx="${n}"]`)?.focus();
  };

  /** The grid's columns as laid out: the cells that share the first cell's row. */
  const cols = (): number => {
    const cells = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-idx]') ?? [])];
    const first = cells[0];
    if (!first) return COLS;
    const n = cells.findIndex((c) => c.offsetTop !== first.offsetTop);
    return n > 0 ? n : COLS;
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols(), ArrowDown: cols() };
    if (e.key in moves) {
      e.preventDefault();
      if (e.key === 'ArrowUp' && active < cols()) {
        searchRef.current?.focus();
        return;
      }
      focusCell(active + (moves[e.key] ?? 0));
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusCell(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusCell(items.length - 1);
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      focusCell(0);
    } else if (e.key === 'Enter' && items[0]) {
      e.preventDefault();
      choose(items[0]);
    }
  };

  const tabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + TABS.length) % TABS.length;
    setQuery('');
    setTab(n);
    setActive(0);
    document.getElementById(`${uid}-tab-${n}`)?.focus();
  };

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      dismiss(true);
    }
  };

  return (
    <div ref={wrapRef} className="uw-iconpick" onKeyDown={onRootKey}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="uw-icon-btn"
        title="Choose an icon"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${uid}-pop` : undefined}
        disabled={disabled}
        onClick={() => (open ? dismiss(true) : openIt())}
      >
        <span className="uw-icon-glyph" aria-hidden="true">
          {value || fallback}
        </span>
      </button>
      {open && (
        <div id={`${uid}-pop`} className="emoji-picker uw-iconpop" role="dialog" aria-label="Choose an icon">
          <div className="ep-top">
            <input
              ref={searchRef}
              type="search"
              className="ep-search"
              aria-label="Search symbols"
              placeholder="Search: a symbol, or its code point (2665)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <div className="ep-tabs" role="tablist" aria-label="Symbol categories">
            {TABS.map((t, i) => {
              const selected = !q && i === tab;
              return (
                <button
                  key={t.name}
                  id={`${uid}-tab-${i}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`${uid}-grid`}
                  tabIndex={selected || (!!q && i === 0) ? 0 : -1}
                  className={selected ? 'on' : undefined}
                  onClick={() => {
                    setQuery('');
                    setTab(i);
                    setActive(0);
                  }}
                  onKeyDown={(e) => tabKey(e, i)}
                >
                  {t.name}
                </button>
              );
            })}
          </div>
          <div
            id={`${uid}-grid`}
            ref={gridRef}
            className="ep-grid"
            role="group"
            aria-label={q ? `Symbols matching ${q}` : tabName}
            onKeyDown={onGridKey}
          >
            {items.length === 0 && <p className="hint">{q ? 'No symbol matches. Search by the symbol itself or its code point.' : 'Nothing here.'}</p>}
            {items.map((ch, i) => (
              <button
                key={ch}
                type="button"
                data-idx={i}
                tabIndex={i === active ? 0 : -1}
                aria-label={`${ch} U+${hexOf(ch)}`}
                aria-pressed={ch === value}
                title={`U+${hexOf(ch)}`}
                onFocus={() => setActive(i)}
                onClick={() => choose(ch)}
              >
                {ch}
              </button>
            ))}
          </div>
          <div className="ep-info ep-typed">
            <label htmlFor={`${uid}-typed`}>Or type one character</label>
            <input
              id={`${uid}-typed`}
              type="text"
              value={value}
              maxLength={4}
              placeholder="Or type one character"
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  dismiss(true);
                }
              }}
            />
            <button type="button" disabled={!value} onClick={() => onChange('')} title="Show the first letter of the name instead">
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
