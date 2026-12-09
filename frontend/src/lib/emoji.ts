// Emoji shortcodes, the picker's data and typed emoticons (waypointmu docs/design/18 A2-A5). The table
// is the engine's (gemoji, EmojiTable()): one emoji per line, emoji \t category \t shortcodes \t tags \t
// "1" when it takes a skin tone \t description. It is fetched once per window and parsed once.
import type { Settings, SessionInfo, WorldConfig } from '../api/types';

export interface EmojiEntry {
  emoji: string;
  category: string;
  /** shortcodes without colons, the first is the main one */
  codes: string[];
  tags: string[];
  /** takes a Fitzpatrick skin-tone modifier */
  skin: boolean;
  /** the description ("grinning face") */
  name: string;
  /** position in the table (gemoji's order puts common emoji first) */
  index: number;
}

/** One completion: the emoji and the shortcode that matched. */
export interface EmojiMatch {
  entry: EmojiEntry;
  code: string;
}

const lower = (s: string): string => s.toLowerCase();
const strip = (code: string): string => lower(code.replace(/^:+|:+$/g, ''));

export class EmojiTable {
  readonly entries: EmojiEntry[];
  private byCode = new Map<string, EmojiEntry>();
  private byEmoji = new Map<string, EmojiEntry>();
  private cats: string[] = [];

  constructor(entries: EmojiEntry[]) {
    this.entries = entries;
    for (const e of entries) {
      for (const c of e.codes) if (!this.byCode.has(c)) this.byCode.set(c, e);
      if (!this.byEmoji.has(e.emoji)) this.byEmoji.set(e.emoji, e);
      if (e.category && !this.cats.includes(e.category)) this.cats.push(e.category);
    }
  }

  /** The emoji of a shortcode (with or without its colons), or undefined. */
  lookup(code: string): EmojiEntry | undefined {
    return this.byCode.get(strip(code));
  }

  /** The entry of an emoji (as the table has it, without a skin tone). */
  entryOf(emoji: string): EmojiEntry | undefined {
    return this.byEmoji.get(emoji);
  }

  /** Shortcodes starting with the prefix: an exact match first, then in table order, one entry per emoji. */
  complete(prefix: string, max = 8): EmojiMatch[] {
    const p = strip(prefix);
    if (!p) return [];
    const out: EmojiMatch[] = [];
    const exact = this.byCode.get(p);
    if (exact) out.push({ entry: exact, code: p });
    for (const e of this.entries) {
      if (out.length >= max) break;
      if (e === exact) continue;
      const code = e.codes.find((c) => c.startsWith(p));
      if (code) out.push({ entry: e, code });
    }
    return out.slice(0, max);
  }

  /**
   * Every word of the query must match a shortcode (or a part of one between underscores), a tag or a
   * word of the name, at its start. Shortcode matches rank above tags and names; ties keep table order.
   */
  search(query: string, max = 200): EmojiMatch[] {
    const words = lower(query).replace(/:/g, ' ').split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const scored: { m: EmojiMatch; score: number }[] = [];
    for (const e of this.entries) {
      let total = 0;
      let ok = true;
      let code = e.codes[0] ?? '';
      for (const w of words) {
        let best = 0;
        for (const c of e.codes) {
          let s = 0;
          if (c === w) s = 4;
          else if (c.startsWith(w)) s = 3;
          else if (c.split(/[_-]/).some((p) => p.startsWith(w))) s = 2;
          if (s > best) {
            best = s;
            if (words.length === 1) code = c;
          }
        }
        if (best === 0) {
          if (e.tags.some((t) => t.startsWith(w)) || e.name.split(/[\s:,-]+/).some((n) => n.startsWith(w)))
            best = 1;
        }
        if (best === 0) {
          ok = false;
          break;
        }
        total += best;
      }
      if (ok) scored.push({ m: { entry: e, code }, score: total });
    }
    scored.sort((a, b) => b.score - a.score || a.m.entry.index - b.m.entry.index);
    return scored.slice(0, max).map((s) => s.m);
  }

  /** The categories in table order. */
  categories(): string[] {
    return [...this.cats];
  }

  /** The emoji of one category, in table order. */
  inCategory(category: string): EmojiEntry[] {
    return this.entries.filter((e) => e.category === category);
  }

  /** The emoji with a skin tone (1..5) when it takes one; otherwise unchanged. */
  toned(e: EmojiEntry, tone: number): string {
    return e.skin ? withSkinTone(e.emoji, tone) : e.emoji;
  }
}

/** Parses the engine's TSV. Blank lines and lines without an emoji are skipped. */
export function parseEmojiTSV(tsv: string): EmojiTable {
  const list = (s: string | undefined): string[] =>
    (s ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  const entries: EmojiEntry[] = [];
  for (const line of tsv.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [emoji, category, codes, tags, skin, name] = line.split('\t');
    if (!emoji) continue;
    entries.push({
      emoji,
      category: category ?? '',
      codes: list(codes).map(lower),
      tags: list(tags).map(lower),
      skin: skin === '1',
      name: name ?? '',
      index: entries.length,
    });
  }
  return new EmojiTable(entries);
}

let cached: Promise<EmojiTable> | null = null;
let loadedTable: EmojiTable | null = null;

/** The table, fetched with `fetchTSV` the first time and then cached (a failed fetch is retried next time). */
export function loadEmojiTable(fetchTSV: () => Promise<string>): Promise<EmojiTable> {
  if (!cached) {
    cached = fetchTSV().then(
      (tsv) => (loadedTable = parseEmojiTSV(tsv)),
      (err: unknown) => {
        cached = null;
        throw err;
      },
    );
  }
  return cached;
}

/** The table if it has been loaded already. */
export function emojiTableNow(): EmojiTable | null {
  return loadedTable;
}

/** Tests: forget the cached table. */
export function resetEmojiCache(): void {
  cached = null;
  loadedTable = null;
}

/** Inserts the Fitzpatrick modifier (tone 1..5 = U+1F3FB..U+1F3FF) after the first code point, dropping a U+FE0F there. */
export function withSkinTone(emoji: string, tone: number): string {
  if (!Number.isInteger(tone) || tone < 1 || tone > 5 || !emoji) return emoji;
  const cp = emoji.codePointAt(0) ?? 0;
  const first = String.fromCodePoint(cp);
  let rest = emoji.slice(first.length);
  if (rest.startsWith('️')) rest = rest.slice(1);
  return first + String.fromCodePoint(0x1f3fa + tone) + rest;
}

/**
 * Whether an emoji belongs in a category grid: not a joined (U+200D) sequence and not a flag made of
 * regional indicators. Search still finds those.
 */
export function gridFriendly(emoji: string): boolean {
  if (emoji.includes('\u200d')) return false;
  for (const ch of emoji) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return false;
  }
  return true;
}

export const SKIN_TONES = ['Default', 'Light', 'Medium-light', 'Medium', 'Medium-dark', 'Dark'] as const;

// ---------------------------------------------------------------- shortcodes while typing

const CODE_CHAR = /[a-zA-Z0-9_+-]/;
/** What may stand before a ':' that starts a shortcode word. */
const WORD_START = new Set([' ', '\t', '\n', '(', '"', "'", '“', '‘']);

/** The ':word' that ends at the cursor: its colon's offset and the characters after it. */
function codeRun(text: string, cursor: number): { start: number; code: string } | null {
  let i = cursor;
  while (i > 0 && CODE_CHAR.test(text[i - 1])) i--;
  if (i === 0 || text[i - 1] !== ':') return null;
  const start = i - 1;
  if (start > 0 && !WORD_START.has(text[start - 1])) return null;
  return { start, code: text.slice(i, cursor) };
}

/**
 * The shortcode being typed for the popup: a ':' that starts a word, then at least two shortcode
 * characters up to the cursor. A ':' at offset 0 never counts (the pose exception).
 */
export function shortcodeWord(text: string, cursor: number): { start: number; code: string } | null {
  const r = codeRun(text, cursor);
  if (!r || r.start === 0 || r.code.length < 2) return null;
  return r;
}

/**
 * The shortcode a ':' typed at the cursor would close (`:tada` + ':'): its colon's offset and code.
 * Unlike the popup this works at the start of the line too (`:smile:` there converts).
 */
export function closingShortcode(text: string, cursor: number): { start: number; code: string } | null {
  const r = codeRun(text, cursor);
  if (!r || r.code.length < 1) return null;
  return r;
}

// ---------------------------------------------------------------- typed emoticons (emoji.Emoticons)

export const EMOTICONS: Readonly<Record<string, string>> = {
  ':)': '🙂',
  ':-)': '🙂',
  ':(': '🙁',
  ':-(': '🙁',
  ':D': '😄',
  ':-D': '😄',
  ';)': '😉',
  ';-)': '😉',
  ':P': '😛',
  ':-P': '😛',
  ':p': '😛',
  ':O': '😮',
  ':o': '😮',
  ':|': '😐',
  ':/': '😕',
  ":'(": '😢',
  ':*': '😘',
  '<3': '❤️',
  '</3': '💔',
};

const isBlank = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

/**
 * The emoticon that ends at `end`, when it stands alone (whitespace or the line's edge on both
 * sides), does not start the line, and the line is not a command or MUSH building code (it does not
 * start with '/', '&' or '@'). Lines are the input's lines.
 */
export function emoticonAt(
  text: string,
  end: number,
): { start: number; end: number; text: string; emoji: string } | null {
  if (end <= 0 || end > text.length) return null;
  if (end < text.length && !isBlank(text[end])) return null;
  let s = end;
  while (s > 0 && !isBlank(text[s - 1])) s--;
  const token = text.slice(s, end);
  const emoji = EMOTICONS[token];
  if (!emoji) return null;
  const lineStart = text.lastIndexOf('\n', s - 1) + 1;
  if (s === lineStart) return null; // the line's very start: ':' poses, ';' semiposes
  if (/^[ \t]*[/&@]/.test(text.slice(lineStart))) return null;
  return { start: s, end, text: token, emoji };
}

// ---------------------------------------------------------------- settings

export interface EmojiFlags {
  /** the setting (world override, else global), before the charset rule */
  setting: boolean;
  /** shortcodes, the popup and the picker work: the setting is on and the text is UTF-8 */
  emoji: boolean;
  /** typed emoticons */
  emojiType: boolean;
  /** the session's text is UTF-8 */
  utf8: boolean;
  charset: string;
}

const pick = (world: '' | 'on' | 'off' | undefined, global: boolean): boolean =>
  world === 'on' ? true : world === 'off' ? false : global;

/** The effective emoji settings of a session: the world's override, else the global setting, and only in UTF-8. */
export function emojiFlags(
  settings: Settings,
  world: WorldConfig | undefined,
  session: SessionInfo | undefined,
): EmojiFlags {
  const utf8 = session ? session.utf8 !== false : true;
  const charset = session?.charset || (utf8 ? 'UTF-8' : session?.encoding || 'not UTF-8');
  const setting = pick(world?.emoji, settings.emoji !== false);
  return {
    setting,
    emoji: utf8 && setting,
    emojiType: utf8 && pick(world?.emojiType, settings.emojiType === true),
    utf8,
    charset,
  };
}
