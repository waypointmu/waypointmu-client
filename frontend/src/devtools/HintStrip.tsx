// The notice strip above the input line (waypointmu docs/design/19-window-management.md §3.4): a
// panel asking for attention (◆ Map wants to show) and, while a divider is dragged, the size. It
// never shows keyboard hints: the ^X keys belong to wpmu, not to the desktop or web client.
import { useHints } from './hints';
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
  if (p.state === 'pending') return `◆ ${p.owner.replace(/^pkg:/, '')}: ${name} wants to show`;
  if (p.attention === 'request' || p.attention === 'urgent')
    return `◆ ${p.attentionText || name + ' wants attention'}`;
  const n = ps.filter((x) => x.attention === 'activity').length;
  return `● ${name}${p.count && p.count > 1 ? ' ' + p.count : ''}${n > 1 ? ` (+${n - 1})` : ''}`;
}

export function HintStrip() {
  const drag = useHints((s) => s.drag);
  // re-render when the world's panels change (the notice reads them)
  useModel((s) => s.panels);
  const fg = useSessions((s) => s.fg);
  const notice = fg ? attentionNotice(fg) : '';
  const text = [notice, drag].filter(Boolean).join(' │ ');
  if (!text) return null;
  return (
    <div className="hint-strip" role="region" aria-label="Window notices" aria-live="off">
      <span>{text}</span>
    </div>
  );
}
