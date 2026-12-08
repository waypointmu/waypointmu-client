/**
 * Is what the input line holds the player's own? A few commands raise what code may do (/package
 * install, yes, grant, developer on; /remote; loosening /set). Scripts, games, links, completions and
 * key bindings can write the input line, so such a line counts only when every character of it came
 * from the player: typed, pasted, deleted from, or recalled from the commands they entered before.
 *
 * The rule fails closed: `mine` is the text the player's own actions produced, and the line is theirs
 * only while it still reads exactly that. Whatever else writes the line need not be known here.
 */
const RECALL = new Set(['^P', '^N', '^[[A', '^[[B', '^[OA', '^[OB', '^[p', '^[n', '^[<', '^[>']);
const DELETE = new Set(['^?', '^H', '^D', '^[[3~', '^U', '^K', '^W', '^[d', '^[^?', '^[^H']);

/** Commands the player entered, so that recalling one is still theirs. */
const entered = new Set<string>();

export const wasEntered = (text: string): boolean => entered.has(text);
export const clearEntered = (): void => entered.clear();

/** Is b a with one stretch taken out? */
const cut = (a: string, b: string): boolean => {
  const n = a.length - b.length;
  if (n <= 0) return false;
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  return a.slice(i + n) === b.slice(i);
};

export class LineProvenance {
  private mine: string | null = '';
  private draft = '';

  /** The line reads `text`: is all of it the player's? */
  isMine(text: string): boolean {
    return text === '' || text === this.mine;
  }

  /** Something that is not the player wrote the line, or moved its cursor. */
  taint(): void {
    this.mine = null;
  }

  /** The player's own typing, pasting or editing turned `before` into `after`. */
  edit(before: string, after: string): void {
    this.mine = this.isMine(before) || after === '' ? after : null;
  }

  /** The player's history key turned `before` into `after`. */
  recall(before: string, after: string): void {
    if (this.isMine(before) && !entered.has(before)) this.draft = before;
    this.mine = after === '' || entered.has(after) || after === this.draft ? after : null;
  }

  /** A key a script bound (TF /bind notation) turned `before` into `after`. */
  bound(seq: string, wasMine: boolean, before: string, after: string): void {
    if (before === after) return;
    if (wasMine && RECALL.has(seq) && entered.has(after)) this.mine = after;
    else if (after === '' || (wasMine && DELETE.has(seq) && cut(before, after))) this.mine = after;
    else this.mine = null;
  }

  /** The line was sent. */
  submitted(text: string, byPlayer: boolean): void {
    if (byPlayer && text.startsWith('/')) entered.add(text);
    this.mine = '';
    this.draft = '';
  }
}
