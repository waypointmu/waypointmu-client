// Pictures of a world's Mudlet home (label images, url() in stylesheets), fetched once through
// App.MudletFile as data URLs and kept for the life of the window.
import { useEffect, useReducer } from 'react';
import { useUi } from '../state/stores';

type Entry = { url?: string; failed?: boolean; wait?: Promise<void> };

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();

const key = (session: string, path: string): string => `${session}\u0000${path}`;

/** The data URL of a picture, if it has been fetched; starts the fetch when it has not. */
export function mudletImage(session: string, path: string): string | undefined {
  if (!path) return undefined;
  if (/^data:image\//i.test(path)) return path;
  const k = key(session, path);
  const e = cache.get(k);
  if (e) return e.url;
  const engine = useUi.getState().engine;
  if (!engine) return undefined;
  const ent: Entry = {};
  ent.wait = engine
    .mudletFile(session, path)
    .then((u) => {
      ent.url = u;
    })
    .catch(() => {
      ent.failed = true;
    })
    .finally(() => listeners.forEach((f) => f()));
  cache.set(k, ent);
  return undefined;
}

/** Re-renders the caller when a picture arrives. */
export function useMudletImages(): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);
}

/** Forget every picture (tests). */
export function clearMudletImages(): void {
  cache.clear();
}
