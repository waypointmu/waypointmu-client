import { useEffect, useReducer, useRef, useState, type RefObject } from 'react';
import { modeOf, onModeChange, prefixesOf, PRESETS, savePrefixes, setMode, type SpeechMode } from '../../lib/speechmode';

const NAMES: Record<string, string> = { cmd: 'Cmd', say: 'Say', pose: 'Pose' };
const HINTS: Record<string, string> = { cmd: 'Type a command', say: 'Say something…', pose: 'Pose something…' };

interface Props {
  input: RefObject<HTMLTextAreaElement>;
  text: string;
  disabled: boolean;
  session: string;
  world: string;
  onHistory: () => void;
}

/**
 * The phone's input row: the mode chip on the left, Expand and Send on the right (the web client marks the
 * page `data-wpmu-form="phone"`; anywhere else this draws nothing). Expand is the same textarea made full
 * height, so the draft stays.
 */
export function PhoneKeys({ input, text, disabled, session, world, onHistory }: Props) {
  const [phone, setPhone] = useState(() => document.documentElement.dataset.wpmuForm === 'phone');
  const [full, setFull] = useState(false);
  const [menu, setMenu] = useState<'' | 'modes' | 'games'>('');
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const self = useRef<HTMLSpanElement>(null);
  useEffect(() => onModeChange(redraw), []);
  useEffect(() => {
    const root = document.documentElement;
    const read = (): void => setPhone(root.dataset.wpmuForm === 'phone');
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ['data-wpmu-form'] });
    return () => mo.disconnect();
  }, []);
  const mode = modeOf(session);
  useEffect(() => {
    const el = input.current;
    if (!phone || !el) return;
    if (!el.placeholder || el.dataset.hint === el.placeholder) el.placeholder = el.dataset.hint = HINTS[mode] ?? `${mode}…`;
  });
  useEffect(() => {
    self.current?.closest('.inputdock')?.classList.toggle('phone-full', phone && full);
  }, [phone, full]);
  if (!phone) return null;
  // a press on these must not take the focus from the input, or iOS puts the keyboard away
  const keep = (e: React.SyntheticEvent): void => e.preventDefault();
  const pick = (m: SpeechMode): void => {
    setMode(session, m);
    setMenu('');
  };
  const now = prefixesOf(world);
  const own = Object.keys(now).filter((k) => k !== 'say' && k !== 'pose');
  const add = (): void => {
    setMenu('');
    const label = window.prompt('Name of the quick command (for example OOC)')?.trim();
    if (!label || ['cmd', 'say', 'pose'].includes(label)) return;
    const prefix = window.prompt(`What ${label} puts before your text (for example +ooc )`);
    if (!prefix) return;
    savePrefixes(world, { ...now, [label]: prefix });
    setMode(session, label);
  };
  const drop = (label: string): void => {
    const next = { ...now };
    delete next[label];
    savePrefixes(world, next);
    pick(label === mode ? 'cmd' : mode);
  };
  return (
    <span className="phonekeys" ref={self} onPointerDown={keep} onMouseDown={keep}>
      <span className="phone-mode-wrap">
        <button type="button" className="phone-mode" aria-haspopup="menu" aria-expanded={!!menu} onClick={() => setMenu(menu ? '' : 'modes')}>
          {NAMES[mode] ?? mode}
          <span aria-hidden="true"> ▾</span>
        </button>
        {menu === 'modes' && (
          <span className="phone-menu" role="menu">
            {(Object.keys(NAMES) as SpeechMode[]).map((m) => (
              <button key={m} type="button" role="menuitemradio" aria-checked={m === mode} onClick={() => pick(m)}>
                {NAMES[m]}
              </button>
            ))}
            {own.map((label) => (
              <span className="phone-own" key={label}>
                <button type="button" role="menuitemradio" aria-checked={label === mode} onClick={() => pick(label)}>
                  {label}
                  <small>{now[label]}</small>
                </button>
                <button type="button" role="menuitem" aria-label={`Delete ${label}`} onClick={() => drop(label)}>
                  ✕
                </button>
              </span>
            ))}
            <button type="button" role="menuitem" onClick={add}>
              + Add
            </button>
            <hr />
            <button type="button" role="menuitem" onClick={() => { setMenu(''); onHistory(); }}>
              History
            </button>
            <button type="button" role="menuitem" onClick={() => setMenu('games')}>
              Kind of game…
            </button>
          </span>
        )}
        {menu === 'games' && (
          <span className="phone-menu" role="menu">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                role="menuitemradio"
                aria-checked={p.prefixes.say === now.say && p.prefixes.pose === now.pose}
                onClick={() => {
                  savePrefixes(world, { ...now, ...p.prefixes });
                  setMenu('');
                }}
              >
                {p.name}
                <small>
                  {p.prefixes.say} {p.prefixes.pose}
                </small>
              </button>
            ))}
          </span>
        )}
      </span>
      <button type="button" className="phone-expand" aria-label={full ? 'Collapse the input' : 'Expand the input'} aria-pressed={full} onClick={() => setFull(!full)}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={full ? 'M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7' : 'M15 3h6v6M21 3l-7 7M9 21H3v-6M3 21l7-7'} />
        </svg>
      </button>
      <button
        type="button"
        className="phone-send"
        aria-label="Send"
        disabled={disabled}
        onClick={() => {
          input.current?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
          if (text) setFull(false);
        }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20V5M6 11l6-6 6 6" />
        </svg>
      </button>
    </span>
  );
}
