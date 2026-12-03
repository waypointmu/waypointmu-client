import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, RefObject } from 'react';
import { SKIN_TONES, withSkinTone } from '../../lib/emoji';
import type { EmojiEntry, EmojiTable } from '../../lib/emoji';

const RECENT_KEY = 'wpmu-emoji-recent';
const TONE_KEY = 'wpmu-emoji-tone';
const RECENT_MAX = 24;
const COLS = 8;
export const RECENT = 'Recent';

/** The icon of each of gemoji's categories on its tab. */
const CATEGORY_ICON: Record<string, string> = {
  [RECENT]: '🕘',
  'Smileys & Emotion': '😀',
  'People & Body': '👋',
  'Animals & Nature': '🐱',
  'Food & Drink': '🍕',
  'Travel & Places': '🚀',
  Activities: '🎉',
  Objects: '💡',
  Symbols: '❤️',
  Flags: '🏁',
};

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) ?? 'null') as unknown;
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

/** The emoji picked last (as the table has them, without a skin tone), newest first. */
export function loadRecent(): string[] {
  const v = readJSON<unknown>(RECENT_KEY, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
}
function saveRecent(emoji: string): string[] {
  const next = [emoji, ...loadRecent().filter((e) => e !== emoji)].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage full or off: recents are a convenience */
  }
  return next;
}
/** The remembered skin tone (0 = none, 1..5). */
export function loadTone(): number {
  const t = Number(window.localStorage.getItem(TONE_KEY) ?? 0);
  return Number.isInteger(t) && t >= 0 && t <= 5 ? t : 0;
}

export interface EmojiPickerProps {
  /** null while the table is loading */
  table: EmojiTable | null;
  /** an emoji was chosen; keepOpen with Shift */
  onPick(emoji: string, keepOpen: boolean): void;
  onClose(): void;
  /** clicks here (the button that opened it) do not count as clicking outside */
  exclude?: RefObject<HTMLElement>;
}

/** The emoji picker (docs/design/18 A3): search, categories, recents, skin tone, a grid. */
export function EmojiPicker({ table, onPick, onClose, exclude }: EmojiPickerProps) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [tone, setTone] = useState<number>(loadTone);
  const categories = useMemo(() => [RECENT, ...(table?.categories() ?? [])], [table]);
  const [category, setCategory] = useState<string>(() => (loadRecent().length > 0 ? RECENT : ''));
  const [active, setActive] = useState(0);
  const [shown, setShown] = useState<EmojiEntry | null>(null);

  const cat = category || categories[1] || RECENT;
  const items: EmojiEntry[] = useMemo(() => {
    if (!table) return [];
    if (query.trim()) return table.search(query, 400).map((m) => m.entry);
    if (cat === RECENT) return recent.map((e) => table.entryOf(e)).filter((e): e is EmojiEntry => !!e);
    return table.inCategory(cat);
  }, [table, query, cat, recent]);

  useEffect(() => setActive(0), [query, cat]);
  useEffect(() => searchRef.current?.focus(), []);

  // a click anywhere else closes it
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || exclude?.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose, exclude]);

  const glyph = (e: EmojiEntry): string => (tone > 0 && e.skin ? withSkinTone(e.emoji, tone) : e.emoji);

  const pick = (e: EmojiEntry, keep: boolean): void => {
    setRecent(saveRecent(e.emoji));
    onPick(glyph(e), keep);
  };

  const focusCell = (i: number): void => {
    const n = Math.max(0, Math.min(items.length - 1, i));
    setActive(n);
    setShown(items[n] ?? null);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-idx="${n}"]`)?.focus();
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -COLS,
      ArrowDown: COLS,
    };
    if (e.key in moves) {
      e.preventDefault();
      if (e.key === 'ArrowUp' && active < COLS) {
        searchRef.current?.focus();
        return;
      }
      focusCell(active + moves[e.key]);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusCell(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusCell(items.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const it = items[active];
      if (it) pick(it, e.shiftKey);
    }
  };

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      focusCell(0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = items[0];
      if (it) pick(it, e.shiftKey);
    }
  };

  const tabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + categories.length) % categories.length;
    setQuery('');
    setCategory(categories[n]);
    document.getElementById(`${id}-tab-${n}`)?.focus();
  };

  const info = shown ?? items[active] ?? null;
  const gridLabel = query.trim() ? `Emoji matching ${query.trim()}` : cat;

  return (
    <div ref={rootRef} className="emoji-picker" role="dialog" aria-label="Emoji picker" onKeyDown={onRootKey}>
      <div className="ep-top">
        <input
          ref={searchRef}
          type="search"
          className="ep-search"
          aria-label="Search emoji"
          placeholder="Search: names, shortcodes, keywords"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          spellCheck={false}
          autoComplete="off"
        />
        <select
          className="ep-tone"
          aria-label="Skin tone"
          title="Skin tone"
          value={tone}
          onChange={(e) => {
            const t = Number(e.target.value);
            setTone(t);
            try {
              window.localStorage.setItem(TONE_KEY, String(t));
            } catch {
              /* not remembered */
            }
          }}
        >
          {SKIN_TONES.map((label, t) => (
            <option key={label} value={t}>
              {t > 0 ? withSkinTone('👋', t) : '👋'} {label}
            </option>
          ))}
        </select>
      </div>
      <div className="ep-tabs" role="tablist" aria-label="Emoji categories">
        {categories.map((c, i) => {
          const selected = !query.trim() && c === cat;
          return (
            <button
              key={c}
              id={`${id}-tab-${i}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${id}-grid`}
              tabIndex={selected || (!!query.trim() && i === 0) ? 0 : -1}
              className={selected ? 'on' : undefined}
              title={c}
              aria-label={c}
              onClick={() => {
                setQuery('');
                setCategory(c);
              }}
              onKeyDown={(e) => tabKey(e, i)}
            >
              {CATEGORY_ICON[c] ?? table?.inCategory(c)[0]?.emoji ?? '?'}
            </button>
          );
        })}
      </div>
      <div
        ref={gridRef}
        id={`${id}-grid`}
        className="ep-grid"
        role="group"
        aria-label={gridLabel}
        onKeyDown={onGridKey}
        onMouseLeave={() => setShown(null)}
      >
        {!table && <p className="hint">Loading emoji...</p>}
        {table && items.length === 0 && (
          <p className="hint">{query.trim() ? 'No emoji match.' : 'Nothing picked yet.'}</p>
        )}
        {items.map((e, i) => (
          <button
            key={`${e.index}`}
            type="button"
            data-idx={i}
            tabIndex={i === active ? 0 : -1}
            aria-label={`:${e.codes[0] ?? ''}: ${e.name}`}
            title={`:${e.codes[0] ?? ''}:`}
            onMouseEnter={() => setShown(e)}
            onFocus={() => {
              setActive(i);
              setShown(e);
            }}
            onClick={(ev: ReactMouseEvent<HTMLButtonElement>) => {
              if (ev.detail === 0) return; // the keyboard: handled in onGridKey
              pick(e, ev.shiftKey);
            }}
          >
            {glyph(e)}
          </button>
        ))}
      </div>
      <div className="ep-info" aria-live="polite">
        {info ? (
          <>
            <span className="ep-big">{glyph(info)}</span>
            <code>:{info.codes[0]}:</code>
            <span className="ep-name">{info.name}</span>
          </>
        ) : (
          <span className="hint">Shift+click keeps the picker open.</span>
        )}
      </div>
    </div>
  );
}
