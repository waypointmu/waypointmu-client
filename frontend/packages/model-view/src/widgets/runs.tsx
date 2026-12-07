// Styled text: a string, a run {t, fg, bg, b, i, u, s, size, font, link} (ui/qss) or a list of runs.
import { useContext, type CSSProperties, type ReactNode } from 'react';
import { HostContext } from '../host';
import { runStyle, type Run } from '../qss';
import { isObj, safeColor, text } from '../values';

export function asRuns(v: unknown): Run[] {
  const one = (r: unknown): Run => {
    if (!isObj(r)) return { t: text(r) };
    return { ...(r as unknown as Run), t: text(r.t ?? r.s ?? r.text) };
  };
  return Array.isArray(v) ? v.map(one) : v === undefined || v === null ? [] : [one(v)];
}

const style = (r: Run): CSSProperties =>
  runStyle({
    ...r,
    fg: safeColor(r.fg),
    bg: safeColor(r.bg),
    font: r.font && /^[\w -]+$/.test(r.font) ? r.font : undefined,
  });

export function Runs({
  runs,
  session,
  onLink,
}: {
  runs: Run[];
  session: string;
  onLink: (link: string) => void;
}): ReactNode {
  const host = useContext(HostContext);
  return runs.map((r, i) =>
    r.link ? (
      <a
        key={i}
        href="#"
        className="mw-run-link"
        style={style(r)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const link = String(r.link);
          if (/^(https?|mailto):/i.test(link) && host.openLink) host.openLink(session, link);
          else if (!host.runLink?.(session, link)) onLink(link);
        }}
      >
        {r.t}
      </a>
    ) : (
      <span key={i} style={style(r)}>
        {r.t}
      </span>
    ),
  );
}
