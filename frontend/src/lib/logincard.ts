// When to offer the phone's login card: only on a connect screen we are sure of.

export type LoginKind = 'mush' | 'diku';

const MUSH = /\bconnect\s+<?(name|character|player)>?\s+<?password>?/i;
const DIKU = /by what name do you wish to be known/i;
const FAILED = /either that player does not exist|different password|incorrect password|wrong password|bad password|invalid password/i;
/** A connect screen is over once this much has followed it: the player is in, however they got there. */
const TAIL = 40;

export interface LoginScreen {
  kind: LoginKind;
  /** which screen: a reconnect's screen is a new one */
  seq: number;
}

type L = { seq: number; kind: string; text: string };

/** The connect screen the game is waiting at, or null. `lines` is the end of the buffer, oldest first. */
export function loginScreen(lines: readonly L[]): LoginScreen | null {
  for (let i = lines.length - 1; i >= 0 && lines.length - i <= TAIL; i--) {
    const l = lines[i];
    // a line the player sent since the screen: they are doing it themselves
    if (l.kind === 'echo' && !l.text.startsWith('/')) return null;
    const kind: LoginKind | null = MUSH.test(l.text) ? 'mush' : DIKU.test(l.text) ? 'diku' : null;
    if (kind) return { kind, seq: l.seq };
  }
  return null;
}

export const loginFailed = (lines: readonly L[], after: number): boolean =>
  lines.some((l) => l.seq > after && FAILED.test(l.text));

/** The one line a MUSH or MUX takes. */
export function connectLine(name: string, password: string): string {
  const n = name.trim();
  return `connect ${/\s/.test(n) ? `"${n}"` : n} ${password}`;
}
