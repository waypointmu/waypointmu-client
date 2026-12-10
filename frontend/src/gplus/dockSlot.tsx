// Where the input line is drawn. A package screen puts the player's text in its own textport, but it
// never moves the input line (SPEC.3 3.2.13 rule 9): while a screen is shown the line goes to a slot
// across the bottom of the window, as without packages. The element is moved, not made again, so
// what is typed, the editor's state and the focus are kept.
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const DockSlot = createContext<HTMLElement | null>(null);

export function DockHome({ children }: { children: ReactNode }) {
  const slot = useContext(DockSlot);
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.style.display = 'contents';
    return el;
  });
  const home = useRef<HTMLDivElement | null>(null);
  const current = useRef(slot);
  current.current = slot;
  const put = useCallback(
    (to: HTMLElement | null) => {
      if (!to || host.parentNode === to) return;
      const had = host.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
      to.appendChild(host);
      had?.focus();
    },
    [host],
  );
  // attached before the children's effects run, so that they find the line in the document
  const anchor = useCallback(
    (el: HTMLDivElement | null) => {
      home.current = el;
      put(current.current ?? el);
    },
    [put],
  );
  useLayoutEffect(() => put(slot ?? home.current), [slot, put]);
  useLayoutEffect(() => () => host.remove(), [host]);
  return (
    <>
      <div ref={anchor} style={{ display: 'contents' }} />
      {createPortal(children, host)}
    </>
  );
}
