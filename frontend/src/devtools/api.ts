// The DevTools methods: on App in the main window (devtools.go), on DevToolsApp in the popped-out
// window (devtoolswin.go), with the same names, so the panel runs unchanged in both.
import type { Msg, Result, Snapshot } from './types';

interface DevToolsBinding {
  DevToolsAttach(): Promise<Snapshot>;
  DevToolsDetach(): Promise<void>;
  DevToolsEval(lang: string, session: string, code: string): Promise<Result>;
  DevToolsClear(panel: string): Promise<void>;
  DevToolsSetRecording(on: boolean): Promise<void>;
  DevToolsWorlds(): Promise<string[] | null>;
  DevToolsExport(session: string): Promise<string>;
  DevToolsPopOut(): Promise<void>;
  DevToolsDock?: () => Promise<void>;
}

interface Win {
  go?: { main?: { App?: DevToolsBinding; DevToolsApp?: DevToolsBinding } };
  runtime?: { EventsOn(name: string, cb: (...d: unknown[]) => void): () => void };
}
const w = (): Win => window as unknown as Win;

/** True in the popped-out window's own process. */
export const isPoppedWindow = (): boolean => !!w().go?.main?.DevToolsApp;

function binding(): DevToolsBinding | null {
  return w().go?.main?.DevToolsApp ?? w().go?.main?.App ?? null;
}

const missing = (): Promise<never> => Promise.reject(new Error('Developer Tools need the WaypointMU engine'));

export const dtApi = {
  attach: (): Promise<Snapshot> => binding()?.DevToolsAttach() ?? missing(),
  detach: (): Promise<void> => binding()?.DevToolsDetach() ?? Promise.resolve(),
  eval: (lang: string, session: string, code: string): Promise<Result> =>
    binding()?.DevToolsEval(lang, session, code) ?? missing(),
  clear: (panel: string): Promise<void> => binding()?.DevToolsClear(panel) ?? Promise.resolve(),
  setRecording: (on: boolean): Promise<void> => binding()?.DevToolsSetRecording(on) ?? Promise.resolve(),
  worlds: (): Promise<string[]> =>
    (binding()?.DevToolsWorlds() ?? Promise.resolve(null)).then((v) => v ?? []),
  export: (session: string): Promise<string> => binding()?.DevToolsExport(session) ?? missing(),
  popOut: (): Promise<void> => binding()?.DevToolsPopOut() ?? missing(),
  dock: (): Promise<void> => binding()?.DevToolsDock?.() ?? Promise.resolve(),
  /** Subscribes to an event of this window's process. */
  on(name: string, cb: (payload: unknown) => void): () => void {
    const rt = w().runtime;
    if (!rt) return () => undefined;
    const off: unknown = rt.EventsOn(name, (...d: unknown[]) => cb(d[0]));
    return typeof off === 'function' ? (off as () => void) : () => undefined;
  },
  onMessages(cb: (batch: Msg[]) => void): () => void {
    return dtApi.on('devtools', (p) => cb((p as Msg[] | null) ?? []));
  },
};
