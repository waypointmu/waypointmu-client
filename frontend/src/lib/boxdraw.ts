// Box drawing in the output, drawn the way terminal emulators draw it: not with the font's glyphs, which are not as
// tall as a 1.4em line, but as strokes in the cell, on centre lines that every character shares, so arms meet exactly
// from cell to cell and from row to row. The character stays in the text (selection, copy, search) and is painted
// transparent; its shape is an SVG mask over currentColor. ASCII | is drawn as │, but only in a framed row: a line
// that starts and ends with a border character. Dashed lines and diagonals are left to the font.

/** Arms of U+2500..U+257F as up, right, down, left: 0 none, 1 light, 2 heavy, 3 double. '----' is left to the font. */
const ARMS = (
  '0101 0202 1010 2020 ---- ---- ---- ---- ---- ---- ---- ---- 0110 0210 0120 0220 ' +
  '0011 0012 0021 0022 1100 1200 2100 2200 1001 1002 2001 2002 1110 1210 2110 1120 ' +
  '2120 2210 1220 2220 1011 1012 2011 1021 2021 2012 1022 2022 0111 0112 0211 0212 ' +
  '0121 0122 0221 0222 1101 1102 1201 1202 2101 2102 2201 2202 1111 1112 1211 1212 ' +
  '2111 1121 2121 2112 2211 1122 1221 2212 1222 2122 2221 2222 ---- ---- ---- ---- ' +
  '0303 3030 0310 0130 0330 0013 0031 0033 1300 3100 3300 1003 3001 3003 1310 3130 ' +
  '3330 1013 3031 3033 0313 0131 0333 1303 3101 3303 1313 3131 3333 0110 0011 1001 ' +
  '1100 ---- ---- ---- 0001 1000 0100 0010 0002 2000 0200 0020 0201 1020 0102 2010'
).split(' ');

const FIRST = 0x2500;
const drawn = (code: number): boolean => code >= FIRST && code <= 0x257f && ARMS[code - FIRST] !== '----';
// plain rules look the same at any length, so a run of one is a single box; short enough that a long rule still wraps
const RULES = new Set([0x2500, 0x2501, 0x2550]);
const MAX_RULE = 8;

const DRAWN = /[─-┃┌-╋═-╰╴-╿]/;
const FRAMED = /^\s*[|─-╿].*[|─-╿]\s*$/;

export interface BoxPiece {
  text: string;
  /** hex code point of the shape to draw; absent for ordinary text */
  box?: string;
}

export const isFramedRow = (line: string): boolean => line.includes('|') && FRAMED.test(line);

// On a light top or bottom border, ├ and ┤ only bracket a title: nothing joins them from above or below, so they are
// drawn as short caps and do not stick out of the frame.
const BORDER_ROW = /^\s*[┌└╭╰]/;
export const isBorderRow = (line: string): boolean => BORDER_ROW.test(line);
const CAPPED = new Set([0x251c, 0x2524]);

/** Split text into plain pieces and drawn border characters. null: nothing to draw (nearly every line). */
export function boxPieces(text: string, framed: boolean, border = false): BoxPiece[] | null {
  if (!DRAWN.test(text) && !(framed && text.includes('|'))) return null;
  const out: BoxPiece[] = [];
  let from = 0;
  for (let i = 0; i < text.length; ) {
    const own = text.charCodeAt(i);
    const code = framed && own === 0x7c ? 0x2502 : own;
    if (!drawn(code)) {
      i++;
      continue;
    }
    if (i > from) out.push({ text: text.slice(from, i) });
    let end = i + 1;
    if (RULES.has(code)) while (end < text.length && end - i < MAX_RULE && text.charCodeAt(end) === code) end++;
    out.push({ text: text.slice(i, end), box: code.toString(16) + (border && CAPPED.has(code) ? '-cap' : '') });
    i = from = end;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

const BLEED = 1; // the mask reaches this far into the neighbouring cells, so fractional cell edges leave no seam

/** The SVG content for one character in a w x h cell (plus BLEED on each side). */
export function boxShape(code: number, w: number, h: number, light: number, off: number): string {
  const heavy = light * 2;
  const [u, r, d, l] = [...ARMS[code - FIRST]].map(Number);
  const cx = BLEED + w / 2;
  const cy = Math.floor(h / 2) + (light % 2 ? 0.5 : 0);
  const W = w + 2 * BLEED;
  const n = (v: number) => +v.toFixed(3);
  if (code >= 0x256d && code <= 0x2570) {
    const rad = Math.min(w / 2, h / 2);
    const sx = r ? 1 : -1;
    const sy = d ? 1 : -1;
    const path = `M${n(cx)} ${sy > 0 ? h : 0}V${n(cy + sy * rad)}Q${n(cx)} ${n(cy)} ${n(cx + sx * rad)} ${n(cy)}H${sx > 0 ? n(W) : 0}`;
    return `<path d="${path}" fill="none" stroke="black" stroke-width="${light}"/>`;
  }
  let out = '';
  // one arm, in its own frame: `dir` is the way it leaves the centre, a and b the perpendicular arms on the -/+ side
  const arm = (kind: number, vertical: boolean, dir: -1 | 1, a: number, b: number, opposite: number) => {
    if (!kind) return;
    const c = vertical ? cy : cx;
    const edge = dir < 0 ? 0 : vertical ? h : W;
    const line = (side: number, start: number, t: number) => {
      const lo = Math.min(start, edge);
      const len = Math.abs(edge - start);
      const x = (vertical ? cx : cy) + side - t / 2;
      out += vertical
        ? `<rect x="${n(x)}" y="${n(lo)}" width="${t}" height="${n(len)}"/>`
        : `<rect x="${n(lo)}" y="${n(x)}" width="${n(len)}" height="${t}"/>`;
    };
    const half = light / 2;
    if (kind === 3) {
      for (const side of [-1, 1]) {
        const [mine, other] = side < 0 ? [a, b] : [b, a];
        // a double arm on this line's side: stop at its near line (inner corner); on the other side: run to its far line
        const start = mine === 3 ? c + dir * (off - half) : other === 3 ? c - dir * (off + half) : c - dir * half;
        line(side * off, start, light);
      }
      return;
    }
    const t = kind === 2 ? heavy : light;
    let start: number;
    if (a === 3 && b === 3) start = opposite ? c : c + dir * (off - half);
    else if (a === 3 || b === 3) start = c - dir * (off + half);
    else start = c - (dir * Math.max(a ? (a === 2 ? heavy : light) : 0, b ? (b === 2 ? heavy : light) : 0)) / 2;
    line(0, start, t);
  };
  // a straight line is one rectangle: two halves would overlap, and their antialiased edges add up to a visible tick
  if (u && u === d && !l && !r) {
    for (const x of u === 3 ? [cx - off, cx + off] : [cx]) {
      const t = u === 2 ? heavy : light;
      out += `<rect x="${n(x - t / 2)}" y="0" width="${t}" height="${h}"/>`;
    }
    return out;
  }
  if (l && l === r && !u && !d) {
    for (const y of l === 3 ? [cy - off, cy + off] : [cy]) {
      const t = l === 2 ? heavy : light;
      out += `<rect x="0" y="${n(y - t / 2)}" width="${n(W)}" height="${t}"/>`;
    }
    return out;
  }
  arm(u, true, -1, l, r, d);
  arm(d, true, 1, l, r, u);
  arm(l, false, -1, u, d, r);
  arm(r, false, 1, u, d, l);
  return out;
}

/** Style rules that draw the border characters for this font and line height. Empty when the font cannot be measured. */
export function boxCss(fontFamily: string, fontSize: number, lineHeight: number): string {
  let w = 0;
  try {
    if (typeof CanvasRenderingContext2D === 'undefined') return '';
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return '';
    ctx.font = `${fontSize * 20}px ${fontFamily}`;
    w = ctx.measureText('M').width / 20;
  } catch {
    return '';
  }
  if (!(w > 0)) return '';
  const light = Math.max(1, Math.round(fontSize / 12));
  const off = Math.max(light, Math.round(fontSize / 10));
  const rules = [
    `.output .bx{display:inline-block;position:relative;height:${lineHeight}px;vertical-align:top;-webkit-text-fill-color:transparent}`,
    `.output .bx::after{content:'';position:absolute;top:0;bottom:0;left:-${BLEED}px;right:-${BLEED}px;background:currentColor;pointer-events:none;-webkit-mask-size:100% 100%;mask-size:100% 100%;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat}`,
  ];
  for (let k = 1; k <= MAX_RULE; k++) rules.push(`.output .bx[data-n="${k}"]{width:${(k * w).toFixed(4)}px}`);
  for (let code = FIRST; code <= 0x257f; code++) {
    if (!drawn(code)) continue;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w + 2 * BLEED} ${lineHeight}" preserveAspectRatio="none">${boxShape(code, w, lineHeight, light, off)}</svg>`;
    const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    rules.push(`.output .bx[data-b="${code.toString(16)}"]::after{-webkit-mask-image:${url};mask-image:${url}}`);
  }
  for (const code of CAPPED) {
    const mid = Math.floor(lineHeight / 2) + (light % 2 ? 0.5 : 0);
    const reach = Math.round(lineHeight * 0.3);
    const id = `cap${code}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w + 2 * BLEED} ${lineHeight}" preserveAspectRatio="none"><clipPath id="${id}"><rect x="0" y="${mid - reach}" width="${w + 2 * BLEED}" height="${2 * reach}"/></clipPath><g clip-path="url(#${id})">${boxShape(code, w, lineHeight, light, off)}</g></svg>`;
    const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    rules.push(`.output .bx[data-b="${code.toString(16)}-cap"]::after{-webkit-mask-image:${url};mask-image:${url}}`);
  }
  return rules.join('\n');
}
