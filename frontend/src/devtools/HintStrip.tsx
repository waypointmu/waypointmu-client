// The hint strip above the input line (waypointmu docs/design/19-window-management.md §8.4): the
// keys for what the player is doing, muted, keys as small key caps. A labelled region that never
// chatters (aria-live off); View > Show Hints turns it off.
import { useDevTools, focusRing } from './store';
import { chooseHint, hintSpans, useHints } from './hints';
import { useModel } from '../model/store';
import { useSessions } from '../state/stores';
import './hints.css';

export function HintStrip() {
  const { focus, hints: numbers, menu, arrange, arrangeWin } = useDevTools();
  const { mode, off, prefix } = useHints();
  // re-render when the world's panels change (the ring counts them)
  useModel((s) => s.layouts);
  useSessions((s) => s.fg);
  const ring = focusRing();
  const active: string[] = [];
  if (focus === 'world') active.push('world');
  else if (focus === 'devtools') active.push('panel:client/devtools');
  else active.push('panel:' + focus);
  if (prefix) active.push('prefix:^X');
  if (numbers) active.push('numbers');
  if (menu) active.push('menu');
  if (arrange !== null || arrangeWin) active.push('winmode');
  const text = chooseHint(active, ring.length, mode, off);
  if (!text) return null;
  return (
    <div className="hint-strip" role="region" aria-label="Window keys" aria-live="off">
      {ring.length > 1 && (
        <span className="hint-focus">
          ▶ {focus === 'world' ? 'World' : focus === 'devtools' ? 'DevTools' : focus.replace(/^win:/, '')}{' '}
          │{' '}
        </span>
      )}
      {hintSpans(text).map((s, i) =>
        s.key ? (
          <kbd key={i} className="hint-key">
            {s.text}
          </kbd>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </div>
  );
}
