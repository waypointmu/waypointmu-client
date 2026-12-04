/** An error from a bound method (Wails rejects with a string) or the protocol, as text. */
export const errText = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : (JSON.stringify(e) ?? String(e));
