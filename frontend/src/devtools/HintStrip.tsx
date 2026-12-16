// The hint strip above the input line (waypointmu docs/design/19-window-management.md §8.4): the
// keys for what the player is doing, muted, keys as small key caps. A labelled region that never
// chatters (aria-live off); View > Show Hints turns it off. An attention notice comes first
// (◆ Map wants to show · ^X a, §3.4); while a divider is dragged it shows the size instead.
import { useDevTools, focusRing } from './store';
import { chooseHint, hintSpans, useHints } from './hints';
import { useModel } from '../model/store';
import { oldestFlag } from '../model/dock';
import { useSessions } from '../state/stores';
import './hints.css';

/** The attention notice for a world's panels, or "" (exported for the tests). */
export function attentionNotice(session: string): string {
  const ps = useModel.getState().panels[session] ?? [];
  const p = oldestFlag(ps);
  if (!p) return '';
  const name = p.title || p.window;
  if (p.state === 'pending') return `◆ ${p.owner.replace(/^pkg:/, '')}: ${name} wants to show · {^X a}`;
  if (p.attention === 'request' || p.attention === 'urgent')
    return `◆ ${p.attentionText || name + ' wants attention'} · {^X a}`;
  const n = ps.filter((x) => x.attention === 'activity').length;
  return `● ${name}${p.count && p.count > 1 ? ' ' + p.count : ''}${n > 1 ? ` (+${n - 1})` : ''} · {^X a}`;
}

export function HintStrip() {
  const { focus, hints: numbers, menu, arrange, arrangeWin } = useDevTools();
  const { mode, off, prefix, drag } = useHints();
  // re-render when the world's panels change (the ring counts them)
  useModel((s) => s.layouts);
  useModel((s) => s.panels);
  const fg = useSessions((s) => s.fg);
  const ring = focusRing();
  const active: string[] = [];
  // the world's resting hint (the ^X keys) is for people who asked for it: in "auto" the strip appears
  // only once ^X is typed or a window mode is on
  if (focus === 'world') {
    if (mode === 'on') active.push('world');
  }
  else if (focus === 'devtools') active.push('panel:client/devtools');
  else active.push('panel:' + focus);
  if (prefix) active.push('prefix:^X');
  if (numbers) active.push('numbers');
  if (menu) active.push('menu');
  if (arrange !== null || arrangeWin) active.push('winmode');
  const notice = mode !== 'off' && fg && !off.windows ? attentionNotice(fg) : '';
  const hint = drag || chooseHint(active, ring.length, mode, off);
  const text = [notice, hint].filter(Boolean).join(' │ ');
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
