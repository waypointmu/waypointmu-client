import { useLayoutEffect, useRef } from 'react';
import type { SessionInfo } from '../../api/types';
import { HintStrip } from '../../devtools/HintStrip';
import { GfxPane, useGfxPortStore } from '../../gfx/GfxHost';
import { canType } from '../../lib/tfcontrol';
import { useUi } from '../../state/stores';
import { InputLine } from '../input/InputLine';
import { OutputPane } from '../output/OutputPane';
import { SearchBar } from '../search/SearchBar';
import { EndedBanner } from '../tabs/EndedBanner';
import { EndedNote } from '../tabs/EndedNote';
import { ScreensBanner } from '../tabs/ScreensBanner';

/** The game's output, with its search bar and a scene's text port. */
function Output({ session }: { session: SessionInfo }) {
  const searchOpen = useUi((s) => s.searchOpen);
  const store = useGfxPortStore(session.id);
  const out = useRef<HTMLDivElement>(null);
  const ended = session.state === 'ended';
  // a scene's text port: the text follows the (animated) rectangle by direct style writes, every frame
  useLayoutEffect(() => {
    const el = out.current;
    if (!store || !el) return;
    const apply = (r: { x: number; y: number; w: number; h: number } | null): void => {
      el.classList.toggle('ported', !!r);
      el.style.left = r ? `${r.x}px` : '';
      el.style.top = r ? `${r.y}px` : '';
      el.style.width = r ? `${r.w}px` : '';
      el.style.height = r ? `${r.h}px` : '';
    };
    apply(store.rect);
    const off = store.subscribe(apply);
    return () => {
      off();
      apply(null);
    }; // another session's text port must never leave its inset on this pane
  }, [store]);
  return (
    <div className="lay-mush">
      {searchOpen && <SearchBar sessionId={session.id} />}
      {/* these keys must differ from the output's below: React never removes a sibling whose key repeats */}
      {ended && <EndedBanner key={`strip:${session.id}`} session={session} />}
      {ended && <EndedNote key={`note:${session.id}`} session={session} />}
      <ScreensBanner sessionId={session.id} />
      <GfxPane sessionId={session.id} />
      <div className={ended ? 'lay-output ended' : 'lay-output'} ref={out} key={session.id}>
        <OutputPane key={session.id} sessionId={session.id} />
      </div>
    </div>
  );
}

/** A world between the tab bar and the status bar: its output, then its input line. */
export function SessionView({ session }: { session: SessionInfo }) {
  return (
    <main className="workspace lay-app" aria-label={`Session ${session.name ?? ''}`}>
      <Output session={session} />
      {/* an ended world keeps its command window, as in TinyFugue: /connect (or anything) runs right here */}
      <HintStrip />
      <InputLine
        sessionId={session.id}
        remoteEcho={session.remoteEcho}
        disabled={!canType(session)}
        disabledReason={
          canType(session)
            ? undefined
            : 'TinyFugue has the keyboard. Use the control in the status bar to type from here.'
        }
      />
    </main>
  );
}
