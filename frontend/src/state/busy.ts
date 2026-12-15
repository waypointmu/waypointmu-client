// The busy indicator's state: what the client is waiting for, drawn as one line over the output
// (components/busy). The engine reports it with 'busy' events (api/types.ts); the page reports what it
// knows of itself (a session that is connecting). A task shows only once it has lasted BUSY_DELAY_MS,
// so quick work never flashes a line.
import { create } from 'zustand';
import type { BusyEvent, BusyInfo, SessionInfo } from '../api/types';
import { useSessions } from './stores';

export const BUSY_DELAY_MS = 500;
export const BUSY_FRAME_MS = 100;

export interface BusyTask extends BusyInfo {
  id: string;
  /** it has lasted long enough to be shown */
  due: boolean;
}

export const useBusy = create<{ tasks: BusyTask[] }>(() => ({ tasks: [] }));

const timers = new Map<string, ReturnType<typeof setTimeout>>();

function patchTask(id: string, patch: Partial<BusyTask>): void {
  useBusy.setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
}

/** Change a running task; an unknown id and an empty label change nothing. */
export function updateBusy(id: string, patch: Partial<BusyInfo>): void {
  const next: Partial<BusyTask> = {};
  if (patch.label) next.label = patch.label;
  if (patch.n !== undefined) next.n = patch.n;
  if (patch.count !== undefined) next.count = patch.count;
  patchTask(id, next);
}

/** Start a task. The same id again updates it and keeps its start time. */
export function beginBusy(id: string, info: BusyInfo): void {
  if (useBusy.getState().tasks.some((t) => t.id === id)) return updateBusy(id, info);
  const { label, n, count } = info;
  useBusy.setState((s) => ({ tasks: [...s.tasks, { id, label, n, count, due: false }] }));
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      patchTask(id, { due: true });
    }, BUSY_DELAY_MS),
  );
}

export function endBusy(id: string): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  useBusy.setState((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
}

export function applyBusy(e: BusyEvent): void {
  if (e.phase === 'begin') beginBusy(e.id, e);
  else if (e.phase === 'update') updateBusy(e.id, e);
  else endBusy(e.id);
}

export function resetBusy(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  useBusy.setState({ tasks: [] });
}

/** The one line shows the newest task that is due. */
export function currentBusy(tasks: BusyTask[]): BusyTask | undefined {
  for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i].due) return tasks[i];
  return undefined;
}

/** "3 of 12", or nothing while either number is unknown. */
export function busyProgress(t: BusyInfo): string {
  return t.n && t.count ? `${t.n} of ${t.count}` : '';
}

/** Report every session that is connecting (first connect and reconnect alike) as busy. */
export function followConnecting(): () => void {
  const mine = new Set<string>();
  let seen: Record<string, SessionInfo> | undefined;
  const sync = (sessions: Record<string, SessionInfo>): void => {
    if (sessions === seen) return;
    seen = sessions;
    const now = new Set<string>();
    for (const s of Object.values(sessions)) {
      if (s.state !== 'connecting') continue;
      const id = `connect:${s.id}`;
      now.add(id);
      beginBusy(id, { label: `Connecting to ${s.name}…` });
    }
    for (const id of mine) if (!now.has(id)) endBusy(id);
    mine.clear();
    now.forEach((id) => mine.add(id));
  };
  sync(useSessions.getState().sessions);
  const off = useSessions.subscribe((s) => sync(s.sessions));
  return () => {
    off();
    mine.forEach(endBusy);
    mine.clear();
  };
}
