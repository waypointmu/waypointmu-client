// Lines wider than a phone's screen. Games format for 70-80 columns; what matters is not whether a line is
// "art" but whether wrapping ruins it:
//   prose  words and single spaces: wrapped, at full size
//   rule   one character repeated, perhaps around a short label: its runs are shortened to the screen
//   layout columns, borders, box drawing, pictures: kept together with its neighbours and scaled to fit
// Display only: the text of a line is never changed, so copy and search see what the game sent.

export type LineKind = 'blank' | 'prose' | 'rule' | 'layout';

/** A block wider than this is left to wrap: scaled to a phone it could not be read. */
export const MAX_COLS = 100;
const SCAN = 80; // how far a block is followed from any of its lines
const GAP = 3; // how many plain lines in a row a block may contain

// three spaces between words; two count only twice over and not after the end of a sentence
const COLUMNS = /\S {3,}(?=\S)/;
const TWO = /[^\s.!?"')] {2}(?=\S)/g;
const RUN = /([=\-_*~#+.─━═])\1{4,}/g;
const CORNER = /^\s*[┌-┛╔-╝╭-╰+].*[┌-┛╔-╝╭-╰+]\s*$/;
const SIDES = /^\s*[|│┃║].*[|│┃║]\s*$/;

export function classify(line: string): LineKind {
  const t = line.trimEnd();
  if (!t.trim()) return 'blank';
  if (SIDES.test(t)) return 'layout';
  const runs = t.match(RUN);
  if (runs && !COLUMNS.test(t.trimStart())) {
    const len = runs.reduce((n, r) => n + r.length, 0);
    const label = t.trim().length - len;
    if (len >= 10 && (len >= t.trim().length * 0.6 || (label <= 48 && len >= t.trim().length * 0.4))) {
      // a frame's top or bottom (corners, or joints between its columns) belongs to the frame
      if (CORNER.test(t) && !/^\s*\++[^+]*\++\s*$/.test(t)) return 'layout';
      if ((t.match(/\+/g)?.length ?? 0) >= 3 && /^\s*\+[-=+]+\+\s*$/.test(t)) return 'layout';
      return 'rule';
    }
  }
  if ((t.match(/[─-▟]/g)?.length ?? 0) >= 3) return 'layout';
  if (COLUMNS.test(t.trimStart()) || (t.match(TWO)?.length ?? 0) >= 2) return 'layout';
  const ink = t.replace(/\s/g, '');
  const art = ink.match(/[\\/_|`'^<>()[\]{}=~]/g)?.length ?? 0;
  if (ink.length >= 3 && art / ink.length > 0.35) return 'layout';
  return 'prose';
}

/** A rule cut to `cols`: the [start, end) ranges of the line to leave out, taken from its runs in proportion. */
export function ruleCuts(line: string, cols: number): [number, number][] {
  const t = line.trimEnd();
  let over = t.length - cols;
  if (over <= 0) return [];
  const runs = [...t.matchAll(RUN)].map((m) => ({ at: m.index ?? 0, len: m[0].length }));
  const spare = runs.reduce((n, r) => n + r.len - 1, 0);
  if (!spare) return [];
  over = Math.min(over, spare);
  let left = over;
  return runs.map((r, i) => {
    const take = i === runs.length - 1 ? Math.min(left, r.len - 1) : Math.min(left, Math.round((over * (r.len - 1)) / spare));
    left -= take;
    return [r.at, r.at + take] as [number, number];
  });
}

export interface Block {
  /** index of the block's first line */
  start: number;
  /** its widest line, in characters */
  width: number;
}

/**
 * The layout block that line `i` belongs to, or null. Every line of a block gets the same answer, so one
 * scale holds its columns together. `text(j)` is the plain text of line j, or undefined outside the buffer.
 */
export function blockAt(i: number, text: (j: number) => string | undefined): Block | null {
  const kind = (j: number): LineKind | null => {
    const s = text(j);
    return s === undefined ? null : classify(s);
  };
  const framed = (j: number): boolean => {
    const s = text(j);
    return s !== undefined && (SIDES.test(s) || (CORNER.test(s) && classify(s) === 'layout'));
  };
  // a plain rule against a framed row, or between two rows of columns, is that table's own rule
  const member = (j: number): boolean => {
    const k = kind(j);
    return k === 'layout' || (k === 'rule' && (framed(j - 1) || framed(j + 1) || (kind(j - 1) === 'layout' && kind(j + 1) === 'layout')));
  };
  const short = (j: number): boolean => {
    const s = text(j);
    return s !== undefined && (s.trim() === '' || (s.trimEnd().length <= 40 && classify(s) !== 'rule'));
  };
  const reach = (from: number, dir: 1 | -1): number => {
    let edge = from;
    let gap = 0;
    for (let j = from + dir; Math.abs(j - from) <= SCAN; j += dir) {
      if (member(j)) {
        edge = j;
        gap = 0;
      } else if (short(j) && ++gap <= GAP) continue;
      else break;
    }
    return edge;
  };
  let inside = member(i);
  let seed = i;
  if (!inside && short(i)) {
    // a blank or short line with block lines on both sides
    for (let j = i - 1; j >= i - GAP && short(j + 1); j--)
      if (member(j)) {
        inside = reach(j, 1) > i;
        seed = j;
        break;
      }
  }
  if (!inside) return null;
  const start = reach(seed, -1);
  const end = reach(seed, 1);
  let width = 0;
  for (let j = start; j <= end; j++) width = Math.max(width, (text(j) ?? '').trimEnd().length);
  return { start, width };
}
