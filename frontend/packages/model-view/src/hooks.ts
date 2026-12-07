import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/** A control's own value, which follows the prop whenever the engine sends a new one. */
export function useSynced<T>(prop: T): [T, (v: T) => void] {
  const key = JSON.stringify(prop ?? null);
  const [state, setState] = useState({ key, value: prop });
  const value = state.key === key ? state.value : prop;
  const set = useCallback((v: T) => setState({ key, value: v }), [key]);
  return [value, set];
}

/** run, ms after the last call; flush runs it now. Pending work runs when the widget goes away. */
export function useDebounced(ms: number): {
  call: (run: () => void) => void;
  flush: () => void;
  cancel: () => void;
} {
  const ref = useRef<{ timer?: ReturnType<typeof setTimeout>; run?: () => void }>({});
  const api = useRef({
    call(run: () => void) {
      clearTimeout(ref.current.timer);
      ref.current.run = run;
      ref.current.timer = setTimeout(() => api.current.flush(), ms);
    },
    flush() {
      clearTimeout(ref.current.timer);
      const run = ref.current.run;
      ref.current.run = undefined;
      run?.();
    },
    cancel() {
      clearTimeout(ref.current.timer);
      ref.current.run = undefined;
    },
  });
  useEffect(() => {
    const a = api.current;
    return () => a.flush();
  }, []);
  return api.current;
}

/** The fields of the dialog a control is in: what its "done" carries. */
export interface DialogValues {
  set(node: string, key: 'value' | 'index', value: unknown): void;
}
export const DialogContext = createContext<DialogValues | null>(null);

export function useDialogValue(node: string, key: 'value' | 'index', value: unknown): void {
  const dialog = useContext(DialogContext);
  useEffect(() => {
    if (value !== undefined) dialog?.set(node, key, value);
  }, [dialog, node, key, value]);
}
