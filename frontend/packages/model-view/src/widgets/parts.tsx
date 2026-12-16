// The parts of a declared widget (a cairn layout: vbox, label, gauge, list) with style roles. A
// layout names roles ("card danger", "health low", "badge", "members"); how they look is here and
// in parts.css, so every widget that uses them looks the same. The terminal's counterpart is
// waypointmu front/tui/parts.go.
import { useLayoutEffect, useRef, type ComponentType } from 'react';
import type { WidgetProps } from '../NodeView';
import type { Node } from '../types';
import { clamp, isObj, list, num, text } from '../values';

export const PART_ROLES = new Set([
  'widget', 'card', 'section', 'identity', 'meters', 'danger', 'title', 'dim', 'strong', 'badge', 'avatar',
  'members', 'health', 'mana', 'moves', 'xp', 'foe', 'percent', 'low',
  'chat', 'tabs', 'tab', 'on', 'muted', 'actions', 'quiet', 'say', 'messages',
  'mapper', 'tools', 'where', 'map',
  'hue0', 'hue1', 'hue2', 'hue3', 'hue4', 'hue5',
]);

/** A numbered hue: a channel or a speaker. parts.css draws each in a theme colour. */
const hue = (v: unknown): string => `mw-r-hue${Math.abs(Math.trunc(num(v, 0))) % 6}`;

/** A log with the role "messages": rows {time, tag, tagHue, before, who, whoHue, text}. */
function Messages({ p, base }: WidgetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const rows = list(p.rows).filter(isObj);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <div
      {...base}
      ref={ref}
      role="log"
      className={`${base.className} mw-part-messages`}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
      }}
    >
      {rows.map((m, i) => (
        <div key={i} className="mw-part-message">
          <time className="mw-part-time">{text(m.time)}</time>
          <span className="mw-part-said">
            {text(m.tag) && <span className={`mw-part-tag ${hue(m.tagHue)}`}>{text(m.tag)}</span>}
            {text(m.before)}
            {text(m.who) && <span className={`mw-part-who ${hue(m.whoHue)}`}>{text(m.who)}</span>}
            {text(m.text)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The words of a node's role prop that are style roles; none means the prop is an ARIA role. */
export function partRoles(role: unknown): string[] {
  const words = text(role).split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => PART_ROLES.has(w)) ? words : [];
}

const ICONS: Record<string, string> = {
  health: 'M0 17C-28 -2 -19 -25 0 -8C19 -25 28 -2 0 17Z',
  mana: 'M0 -20C12 -4 16 3 16 9A16 16 0 0 1 -16 9C-16 3 -12 -4 0 -20Z',
  moves: 'M5 -21L-15 4H-2L-5 21L15 -5H2Z',
};
const METERS = ['health', 'mana', 'moves', 'xp', 'foe'];

const commas = (n: number): string => Math.round(n).toLocaleString('en-US');

function MeterPart({ p, base }: WidgetProps) {
  const roles = partRoles(p.role);
  const kind = METERS.find((m) => roles.includes(m)) ?? 'xp';
  const value = num(p.value, 0);
  const max = num(p.max, 0);
  const frac = max > 0 ? clamp(value / max, 0, 1) : 0;
  const label = text(p.text);
  const shown = roles.includes('percent')
    ? `${Math.round(frac * 100)}%`
    : max > 0
      ? `${commas(value)} / ${commas(max)}`
      : commas(value);
  const track = max > 0 && (
    <span className="mw-part-track">
      <span className="mw-part-fill" style={{ width: `${frac * 100}%` }} />
    </span>
  );
  return (
    <div
      {...base}
      role="meter"
      className={`${base.className} mw-part-meter`}
      aria-label={label || kind}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuetext={shown}
    >
      {ICONS[kind] && (
        <span className="mw-part-icon" aria-hidden="true">
          <svg viewBox="-22 -22 44 44">
            <path d={ICONS[kind]} />
          </svg>
        </span>
      )}
      {label ? (
        <span className="mw-part-lines">
          <span className="mw-part-head">
            <span className="mw-part-label">{label}</span>
            <span className="mw-part-value">{shown}</span>
          </span>
          {track}
        </span>
      ) : (
        <span className="mw-part-lines mw-part-inline">
          {track}
          <span className="mw-part-value">{shown}</span>
        </span>
      )}
    </div>
  );
}

function Members({ p, base }: WidgetProps) {
  return (
    <ul {...base} role="list" className={`${base.className} mw-part-members`}>
      {list(p.rows)
        .filter(isObj)
        .map((m, i) => {
          const name = text(m.name);
          const max = num(m.max, 0);
          const max2 = num(m.max2, 0);
          return (
            <li key={name || i} className={m.away === true ? 'mw-away' : undefined}>
              <span className="mw-part-face" aria-hidden="true">
                {name.slice(0, 1).toUpperCase()}
              </span>
              <span className="mw-part-lines">
                <span className="mw-part-head">
                  <span className="mw-part-name">{name}</span>
                  <span className="mw-part-detail">{text(m.detail).replace(/\s+·\s+/g, ' · ')}</span>
                </span>
                {max > 0 && (
                  <span className="mw-part-row">
                    <span className="mw-part-track">
                      <span className="mw-part-fill" style={{ width: `${clamp(num(m.value, 0) / max, 0, 1) * 100}%` }} />
                    </span>
                    <span className="mw-part-num">
                      {commas(num(m.value, 0))}/{commas(max)}
                    </span>
                  </span>
                )}
                {max2 > 0 && (
                  <span className="mw-part-row">
                    <span className="mw-part-track mw-second">
                      <span className="mw-part-fill" style={{ width: `${clamp(num(m.value2, 0) / max2, 0, 1) * 100}%` }} />
                    </span>
                    <span className="mw-part-num" aria-hidden="true" />
                  </span>
                )}
              </span>
            </li>
          );
        })}
    </ul>
  );
}

/** The component that draws a node as a part, or undefined for the catalogue's own. */
export function partWidget(node: Node): ComponentType<WidgetProps> | undefined {
  const roles = partRoles(node.props?.role);
  if (roles.length === 0) return undefined;
  if (node.widget === 'gauge' && METERS.some((m) => roles.includes(m))) return MeterPart;
  if (node.widget === 'list' && roles.includes('members')) return Members;
  if (node.widget === 'log' && roles.includes('messages')) return Messages;
  return undefined;
}
