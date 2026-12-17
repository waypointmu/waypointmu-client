import { memo, useMemo } from 'react';
import type { Line } from '../../api/types';
import { applyHighlights, spansToRuns } from '../../lib/runs';
import type { HighlightRange, RenderOptions, RenderTheme } from '../../lib/runs';
import { formatClock } from '../../lib/humanize';
import { StyledRuns } from './StyledRuns';
import { ruleCuts } from '../../lib/widelines';

export interface LineRowProps {
  line: Line;
  theme: RenderTheme;
  opts: RenderOptions;
  timestamps: boolean;
  highlights?: readonly HighlightRange[];
  /** a layout block's scale on a phone (lib/widelines.ts) */
  zoom?: number;
  /** the width a rule is shortened to on a phone */
  ruleCols?: number;
}

function cutRuns<T extends { text: string }>(runs: readonly T[], cuts: readonly [number, number][]): T[] {
  const out: T[] = [];
  let pos = 0;
  for (const r of runs) {
    let text = '';
    let from = 0;
    for (const [a, b] of cuts) {
      const lo = Math.min(r.text.length, Math.max(0, a - pos));
      text += r.text.slice(from, Math.max(from, lo));
      from = Math.max(from, Math.min(r.text.length, Math.max(0, b - pos)));
    }
    text += r.text.slice(from);
    if (text) out.push({ ...r, text });
    pos += r.text.length;
  }
  return out;
}

export const LineRow = memo(function LineRow({ line, theme, opts, timestamps, highlights, zoom, ruleCols }: LineRowProps) {
  const runs = useMemo(() => spansToRuns(line.spans, theme, opts), [line.spans, theme, opts]);
  const shown = useMemo(() => (highlights ? applyHighlights(runs, highlights) : runs), [runs, highlights]);
  return (
    <>
      {timestamps && (
        <span className="ts" aria-hidden="true">
          {formatClock(line.ts)}
        </span>
      )}
      {ruleCols ? (
        // what is drawn is shortened; what is selected and copied is the line as it came
        <span className="text wl-rule">
          <span className="wl-view" aria-hidden="true">
            <StyledRuns runs={cutRuns(shown, ruleCuts(shown.map((r) => r.text).join(''), ruleCols))} />
          </span>
          <span className="wl-orig">
            <StyledRuns runs={shown} />
          </span>
        </span>
      ) : (
        <span className={zoom ? 'text wl-block' : 'text'} style={zoom ? { zoom } : undefined}>
          <StyledRuns runs={shown} />
        </span>
      )}
    </>
  );
});
