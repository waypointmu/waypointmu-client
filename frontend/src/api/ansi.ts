import type { Color, Span } from './types';

type Style = Omit<Span, 's'>;

/**
 * Turn ANSI SGR text from the game into the client's styled spans (what the native terminal parser
 * produces). 0-15 stay theme colours, 16-255 xterm, 38;2/48;2 truecolor.
 */
export function ansiSpans(text: string): Span[] {
  const spans: Span[] = [];
  let st: Style = {};
  const add = (s: string): void => {
    if (s) spans.push({ s, ...st });
  };
  const sgr = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = sgr.exec(text))) {
    add(text.slice(last, m.index));
    st = apply(m[1], st);
    last = sgr.lastIndex;
  }
  add(text.slice(last));
  return spans.length ? spans : [{ s: text }];
}

function apply(raw: string, prev: Style): Style {
  const p = raw === '' ? [0] : raw.split(';').map((x) => (x === '' ? 0 : Number(x)));
  let st: Style = { ...prev };
  for (let i = 0; i < p.length; i++) {
    const n = p[i];
    switch (n) {
      case 0:
        st = {};
        break;
      case 1:
        st.b = true;
        break;
      case 2:
        st.dim = true;
        break;
      case 3:
        st.i = true;
        break;
      case 4:
        st.u = true;
        break;
      case 5:
        st.blink = true;
        break;
      case 7:
        st.rev = true;
        break;
      case 9:
        st.st = true;
        break;
      case 22:
        st.b = undefined;
        st.dim = undefined;
        break;
      case 23:
        st.i = undefined;
        break;
      case 24:
        st.u = undefined;
        break;
      case 25:
        st.blink = undefined;
        break;
      case 27:
        st.rev = undefined;
        break;
      case 29:
        st.st = undefined;
        break;
      case 39:
        st.fg = undefined;
        break;
      case 49:
        st.bg = undefined;
        break;
      default:
        if (n >= 30 && n <= 37) st.fg = n - 30;
        else if (n >= 90 && n <= 97) st.fg = n - 90 + 8;
        else if (n >= 40 && n <= 47) st.bg = n - 40;
        else if (n >= 100 && n <= 107) st.bg = n - 100 + 8;
        else if (n === 38 || n === 48) {
          const key: 'fg' | 'bg' = n === 38 ? 'fg' : 'bg';
          if (p[i + 1] === 5 && p[i + 2] !== undefined) {
            st[key] = p[i + 2] as Color;
            i += 2;
          } else if (p[i + 1] === 2 && p[i + 4] !== undefined) {
            const hex = `#${[p[i + 2], p[i + 3], p[i + 4]]
              .map((v) => (v ?? 0).toString(16).padStart(2, '0'))
              .join('')}`;
            st[key] = hex;
            i += 4;
          }
        }
        break;
    }
  }
  return st;
}
