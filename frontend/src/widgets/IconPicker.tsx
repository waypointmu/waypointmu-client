// The Widget Manager's icon: a grid of common symbols, "Symbol..." for the Unicode blocks of symbols, and
// the typed character as the fallback. The chosen icon shows as it will in the list.
import { useState } from 'react';

const COMMON = ['♥', '✉', '⚔', '★', '✦', '☰', '⌘', '⚑', '♪', '⛨', '✪', '◈', '✎', '☺', '⚙', '⌂', '✚', '☠', '⚡', '☀', '☾', '♞', '⚓', '✈', '☎', '⏱', '⚖', '❖'];

/** The blocks of symbols the full picker lists, as code point ranges. */
const BLOCKS: readonly (readonly [string, number, number])[] = [
  ['Symbols', 0x2600, 0x26ff],
  ['Dingbats', 0x2700, 0x27bf],
  ['Arrows', 0x2190, 0x21ff],
  ['Shapes', 0x25a0, 0x25ff],
  ['Technical', 0x2300, 0x23ff],
  ['Math', 0x2200, 0x22ff],
  ['Boxes', 0x2500, 0x257f],
  ['Letters', 0x2460, 0x24ff],
];

function block(from: number, to: number): string[] {
  const out: string[] = [];
  for (let c = from; c <= to; c++) {
    const ch = String.fromCodePoint(c);
    if (/\p{L}|\p{N}|\p{S}|\p{P}/u.test(ch)) out.push(ch);
  }
  return out;
}

export function IconPicker({ value, onChange, disabled, fallback }: { value: string; onChange: (v: string) => void; disabled?: boolean; fallback: string }) {
  const [full, setFull] = useState(false);
  const [tab, setTab] = useState(0);
  const cell = (ch: string) => (
    <button key={ch} type="button" className="uw-sym" aria-pressed={ch === value} aria-label={`Icon ${ch}`} disabled={disabled} onClick={() => onChange(ch === value ? '' : ch)}>
      {ch}
    </button>
  );
  return (
    <div className="uw-iconpick">
      <div className="uw-iconpick-top">
        <span className="uw-icon uw-icon-preview" aria-label="Preview" role="img">
          {value || fallback}
        </span>
        <input id="uw-icon" type="text" value={value} maxLength={4} placeholder="Or type one character" disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="uw-symbol-more" aria-expanded={full} disabled={disabled} onClick={() => setFull((v) => !v)}>
          Symbol…
        </button>
      </div>
      <div className="uw-symgrid" role="group" aria-label="Common symbols">
        {COMMON.map(cell)}
      </div>
      {full && (
        <div className="uw-symfull">
          <div className="uw-symtabs" role="tablist">
            {BLOCKS.map(([name], i) => (
              <button key={name} type="button" role="tab" aria-selected={i === tab} onClick={() => setTab(i)}>
                {name}
              </button>
            ))}
          </div>
          <div className="uw-symgrid uw-symscroll" role="group" aria-label={BLOCKS[tab]![0]}>
            {block(BLOCKS[tab]![1], BLOCKS[tab]![2]).map(cell)}
          </div>
        </div>
      )}
    </div>
  );
}
