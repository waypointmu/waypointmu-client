// The world's output with the Developer Tools docked on its right: the focus ring's places, their
// focus marks and number badges, and the window events that move DevTools in and out of its own
// window or move the focus (wpmu.ui.focus from scripts).
import { useEffect, type ReactNode } from 'react';
import { dtApi } from './api';
import { DevToolsDock } from './DevTools';
import { useDevTools } from './store';
import { winnav } from './winnav';

export function DevToolsRow({ children }: { children: ReactNode }) {
  const { open, popped, focus, focusMode, hints } = useDevTools();
  useEffect(() => {
    const offs = [
      dtApi.on('devtools-popped', () => useDevTools.getState().setPopped(true)),
      dtApi.on('devtools-docked', () => useDevTools.getState().setPopped(false)),
      dtApi.on('winnav', (p) => {
        const { op, arg } = (p as { op?: string; arg?: string }) ?? {};
        if (op) winnav(op, arg ?? '');
      }),
    ];
    return () => offs.forEach((f) => f());
  }, []);
  const docked = open && !popped;
  const worldFocused = docked && focus === 'world';
  return (
    <div className="dt-row">
      <div
        className={`dt-main${worldFocused ? ' dt-focused-world' : ''}${worldFocused && focusMode ? ' dt-glow-world' : ''}`}
        onMouseDown={() => docked && focus !== 'world' && useDevTools.getState().setFocus('world')}
      >
        {hints && <span className="dt-badge">1</span>}
        {children}
      </div>
      <DevToolsDock />
    </div>
  );
}
