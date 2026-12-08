// SVG from packages, drawn inline: what may stay of it, and how a moving layer is moved (compiled
// art, waypointmu ui/mudart). Nothing here ever writes markup: the SVG is parsed once as XML in a
// document that runs nothing, cut down to an allow-list, and imported as nodes; later changes are
// attribute and text writes.

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';

export const MAX_SVG = 2_000_000; // characters of one layer
const MAX_NODES = 20_000; // elements of one layer, counting what <use> repeats
const MAX_SMIL = 64;

const ELEMENTS = new Set(
  (
    'svg g defs symbol use switch path rect circle ellipse line polyline polygon text tspan textPath ' +
    'linearGradient radialGradient stop pattern clipPath mask marker filter image title desc style ' +
    'animate animateTransform animateMotion mpath set ' +
    'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting ' +
    'feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR ' +
    'feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight ' +
    'feSpecularLighting feSpotLight feTile feTurbulence'
  ).split(' '),
);
const SMIL = new Set(['animate', 'animateTransform', 'animateMotion', 'set']);
const PICTURE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/;

/** Whether a style or attribute value can fetch nothing and reaches nothing outside its layer. */
export function safeCss(v: string): boolean {
  if (!/[(@\\:]/.test(v)) return true;
  const s = v.replace(/\/\*[\s\S]*?\*\//g, ' ').toLowerCase();
  if (s.includes('\\')) return false; // escapes could spell any of what follows
  if (/@import|@font-face|:host|expression\s*\(|image-set|cross-fade|-moz-binding/.test(s)) return false;
  if (/(^|[^a-z-])(image|src|paint|element)\s*\(/.test(s)) return false;
  return (s.match(/url\s*\(/g)?.length ?? 0) === (s.match(/url\(\s*['"]?#/g)?.length ?? 0);
}

function safeAttr(el: string, name: string, value: string): boolean {
  if (name === 'href') {
    const v = value.trim();
    return v.startsWith('#') || ((el === 'image' || el === 'feImage') && PICTURE.test(v));
  }
  if (name === 'attributeName') return /^[A-Za-z-]+$/.test(value) && !/^on|^href$/i.test(value);
  return safeCss(value);
}

const PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_.-]{0,63})\}\}/g;

export type Values = Record<string, unknown>;

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const fill = (template: string, values: Values): string =>
  template.replace(PLACEHOLDER, (_, n: string) => str(values[n]));

/** The package's font families (lower case) -> the names they are registered under. */
export type Families = Map<string, string>;

const bare = (f: string): string => f.trim().replace(/^['"]|['"]$/g, '').toLowerCase();

function familyList(list: string, families: Families): string {
  return list
    .split(',')
    .map((f) => {
      const own = families.get(bare(f));
      return own ? `"${own}", ${f.trim()}` : f.trim();
    })
    .join(', ');
}

function familyCss(css: string, families: Families): string {
  if (!families.size) return css;
  return css
    .replace(/(font-family\s*:\s*)([^;}!]+)/gi, (_, k: string, v: string) => k + familyList(v, families))
    .replace(
      /(font\s*:\s*[^;}]*?(?:\d|%|px|pt|em|small|medium|large)(?:\s*\/\s*\S+)?\s+)([^;}!]+)/gi,
      (_, k: string, v: string) => k + familyList(v, families),
    );
}

const localName = (a: Attr): string => (a.namespaceURI === XLINK ? 'href' : a.localName);

function scrub(root: Element, values: Values, families: Families, dropped: Set<string>): void {
  let smil = 0;
  let seen = 0;
  const walk = (el: Element): void => {
    for (const child of Array.from(el.children)) {
      // a link keeps its drawing and loses its target
      if (child.namespaceURI === SVG && child.localName === 'a') {
        const g = el.ownerDocument.createElementNS(SVG, 'g');
        for (const a of Array.from(child.attributes)) {
          if (localName(a) !== 'href') g.setAttributeNS(a.namespaceURI, a.name, a.value);
        }
        g.append(...Array.from(child.childNodes));
        child.replaceWith(g);
        clean(g);
        continue;
      }
      clean(child);
    }
  };
  const clean = (el: Element): void => {
    const tag = el.localName;
    if (el.namespaceURI !== SVG || !ELEMENTS.has(tag) || ++seen > MAX_NODES || (SMIL.has(tag) && ++smil > MAX_SMIL)) {
      dropped.add(`<${tag}>`);
      el.remove();
      return;
    }
    for (const a of Array.from(el.attributes)) {
      if (a.namespaceURI === XMLNS || a.namespaceURI === XML) continue;
      const name = localName(a);
      if (/^on/i.test(name) || (a.namespaceURI !== null && a.namespaceURI !== XLINK)) {
        el.removeAttributeNode(a);
        dropped.add(name);
        continue;
      }
      const value = fill(a.value, values);
      if (!safeAttr(tag, name, value)) {
        // an animation of a reference is no animation at all
        if (name === 'attributeName') {
          el.remove();
          dropped.add(`<${tag} ${value}>`);
          return;
        }
        el.removeAttributeNode(a);
        dropped.add(name);
      } else if (name === 'font-family') a.value = familyList(a.value, families);
      else if (name === 'style') a.value = familyCss(a.value, families);
    }
    if (tag === 'feTurbulence' && Number(el.getAttribute('numOctaves')) > 8) el.setAttribute('numOctaves', '8');
    if (tag === 'style') {
      const css = el.textContent ?? '';
      if (el.children.length || !safeCss(fill(css, values))) {
        el.remove();
        dropped.add('<style>');
      } else el.textContent = familyCss(css, families);
      return;
    }
    walk(el);
  };
  walk(root);
}

/** <use> of <use> can repeat a drawing without end: with too much of it, none is drawn. */
function boundUse(root: Element, dropped: Set<string>): void {
  const uses = Array.from(root.getElementsByTagName('use'));
  if (!uses.length) return;
  const ids = new Map<string, Element>();
  for (const el of Array.from(root.getElementsByTagName('*'))) {
    const id = el.getAttribute('id');
    if (id && !ids.has(id)) ids.set(id, el);
  }
  const known = new Map<Element, number>();
  const cost = (el: Element, depth: number): number => {
    const had = known.get(el);
    if (had !== undefined) return had;
    if (depth > 32) return Infinity;
    known.set(el, Infinity); // met again below itself
    let n = 1;
    for (const c of Array.from(el.children)) n += cost(c, depth + 1);
    if (el.localName === 'use') {
      const href = el.getAttribute('href') ?? el.getAttributeNS(XLINK, 'href') ?? '';
      const to = ids.get(href.trim().slice(1));
      if (to) n += cost(to, depth + 1);
    }
    known.set(el, n);
    return n;
  };
  if (cost(root, 0) > MAX_NODES) {
    for (const u of uses) u.remove();
    dropped.add('<use> (too much repeated)');
  }
}

const reported = new Set<string>();

/** Says once what was not drawn. */
function report(what: string): void {
  if (reported.size < 50 && !reported.has(what)) {
    reported.add(what);
    console.warn(`art: not drawn: ${what}`);
  }
}

/** The safe tree of one layer's SVG document, owned by the page; null when it is not one. */
export function safeSvg(text: string, values: Values = {}, families: Families = new Map()): SVGSVGElement | null {
  if (text.length > MAX_SVG || /<!(DOCTYPE|ENTITY)/i.test(text)) {
    report('a layer that is too large or declares entities');
    return null;
  }
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== SVG || doc.getElementsByTagName('parsererror').length) {
    report('a layer that is not well formed SVG');
    return null;
  }
  const dropped = new Set<string>();
  for (const a of Array.from(root.attributes)) {
    if (a.namespaceURI !== XMLNS && a.name !== 'viewBox') root.removeAttributeNode(a);
  }
  scrub(root, values, families, dropped);
  boundUse(root, dropped);
  dropped.forEach(report);
  const out = document.importNode(root, true) as unknown as SVGSVGElement;
  out.setAttribute('width', '100%');
  out.setAttribute('height', '100%');
  out.setAttribute('preserveAspectRatio', 'none');
  return out;
}

// --- moving layers ----------------------------------------------------------

export interface Level {
  matrix?: number[];
  x: number;
  y: number;
  rotate: number;
  scale: number;
  scaleX?: number;
  scaleY?: number;
  skewX?: number;
  skewY?: number;
  origin: number[];
  opacity: number;
  visible: boolean;
}

export interface Track {
  id: string;
  run: string;
  at: number;
  slot: string;
  keys: [number, unknown][];
  repeat?: boolean;
  ease?: string;
}

/** Where a layer's <g data-mudart="pos"> is, when the engine leaves that to the window. */
export interface ArtPlace {
  transform?: string;
  opacity?: number;
}

export interface Anim {
  svg: string;
  values: Values;
  chain: Level[];
  tracks: Track[];
}

type Ease = (t: number) => number;

const bounce: Ease = (t) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};

// the "in" form of each family; "out" is its mirror and "inOut" the two halves (cairn's vocabulary)
const IN: Record<string, Ease> = {
  Quad: (t) => t * t,
  Cubic: (t) => t ** 3,
  Quart: (t) => t ** 4,
  Quint: (t) => t ** 5,
  Sine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  Expo: (t) => (t === 0 ? 0 : 2 ** (10 * t - 10)),
  Circ: (t) => 1 - Math.sqrt(1 - t * t),
  Back: (t) => 2.70158 * t ** 3 - 1.70158 * t * t,
  Elastic: (t) => (t === 0 || t === 1 ? t : -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3))),
  Bounce: (t) => 1 - bounce(1 - t),
};

function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const at = (s: number, a: number, b: number): number => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s * s * b + s ** 3;
  return (t) => {
    if (t <= 0 || t >= 1) return t <= 0 ? 0 : 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid, x1, x2) < t) lo = mid;
      else hi = mid;
    }
    return at((lo + hi) / 2, y1, y2);
  };
}

const NAMED: Record<string, Ease> = {
  linear: (t) => t,
  smooth: (t) => t * t * (3 - 2 * t),
  ease: bezier(0.25, 0.1, 0.25, 1),
  'ease-in': bezier(0.42, 0, 1, 1),
  'ease-out': bezier(0, 0, 0.58, 1),
  'ease-in-out': bezier(0.42, 0, 0.58, 1),
};

/** An easing by name; linear for none or an unknown one. */
export function easing(name = ''): Ease {
  const known = Object.hasOwn(NAMED, name) ? NAMED[name] : undefined;
  if (known) return known;
  const fam = /^(inOut|in|out)([A-Za-z]+)$/.exec(name);
  const f = fam && Object.hasOwn(IN, fam[2]!) ? IN[fam[2]!] : undefined;
  if (fam && f) {
    if (fam[1] === 'in') return f;
    if (fam[1] === 'out') return (t) => 1 - f(1 - t);
    return (t) => (t < 0.5 ? f(2 * t) / 2 : 1 - f(2 - 2 * t) / 2);
  }
  const steps = /^steps\((\d{1,3})\)$/.exec(name);
  if (steps && Number(steps[1]) > 0) {
    const n = Number(steps[1]);
    return (t) => Math.min(1, Math.floor(t * n) / n);
  }
  const c = /^cubic(?:-bezier)?\(([-\d. ]+),([-\d. ]+),([-\d. ]+),([-\d. ]+)\)$/.exec(name);
  if (c) return bezier(Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]));
  return (t) => t;
}

const COLOURS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  gray: '#808080',
  grey: '#808080',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  transparent: '#00000000',
};

/** [r, g, b, a] of a #hex, rgb() or common named colour; null for anything else. */
export function colour(v: unknown): number[] | null {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  if (Object.hasOwn(COLOURS, s)) s = COLOURS[s]!;
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex) {
    if (hex.length === 5 || hex.length === 7) return null;
    const full = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex;
    const c = [0, 2, 4, 6].map((i) => (i < full.length ? parseInt(full.slice(i, i + 2), 16) : 255));
    return [c[0]!, c[1]!, c[2]!, c[3]! / 255];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (!rgb) return null;
  const a = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : Number(rgb[4]);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), a];
}

const isNumber = (v: unknown): boolean =>
  (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v));

const round = (n: number): number => Math.round(n * 10000) / 10000;

function mix(a: unknown, b: unknown, f: number): unknown {
  if (isNumber(a) && isNumber(b)) return round(Number(a) + (Number(b) - Number(a)) * f);
  const x = colour(a);
  const y = colour(b);
  if (x && y) {
    const c = x.map((v, i) => v + (y[i]! - v) * f);
    const byte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));
    return `rgba(${byte(c[0]!)}, ${byte(c[1]!)}, ${byte(c[2]!)}, ${round(Math.max(0, Math.min(1, c[3]!)))})`;
  }
  return f >= 1 ? b : a; // what cannot be mixed steps
}

/** The value of keyframes at a time in milliseconds. */
export function sample(keys: [number, unknown][], t: number, ease: Ease): unknown {
  let from = keys[0]!;
  for (const to of keys) {
    if (to[0] > t) return from === to ? from[1] : mix(from[1], to[1], ease((t - from[0]) / (to[0] - from[0])));
    from = to;
  }
  return from[1];
}

const shows = (v: unknown): boolean => v !== false && v !== 'false' && v !== 0;
const num = (v: unknown, def: number): number => (isNumber(v) ? Number(v) : def);

function placing(chain: Level[]): { transform: string; opacity: number; visible: boolean } {
  const t: string[] = [];
  let opacity = 1;
  let visible = true;
  for (const l of chain) {
    visible &&= l.visible;
    opacity *= Math.max(0, Math.min(1, l.opacity));
    if (l.matrix) t.push(`matrix(${l.matrix.join(' ')})`);
    if (l.x || l.y) t.push(`translate(${l.x} ${l.y})`);
    const sx = l.scale * (l.scaleX ?? 1);
    const sy = l.scale * (l.scaleY ?? 1);
    const skewX = l.skewX ?? 0;
    const skewY = l.skewY ?? 0;
    if (l.rotate || sx !== 1 || sy !== 1 || skewX || skewY) {
      // about the origin, in the engine's order (ui/mudart placed): rotate, skew, scale
      const [ox = 0, oy = 0] = l.origin ?? [];
      const steps = [`translate(${ox} ${oy})`];
      if (l.rotate) steps.push(`rotate(${l.rotate})`);
      if (skewX) steps.push(`skewX(${skewX})`);
      if (skewY) steps.push(`skewY(${skewY})`);
      if (sx !== 1 || sy !== 1) steps.push(sx === sy ? `scale(${sx})` : `scale(${sx} ${sy})`);
      steps.push(`translate(${-ox} ${-oy})`);
      t.push(steps.join(' '));
    }
  }
  return { transform: t.join(' '), opacity, visible };
}

function set(el: Element, name: string, value: string | null, ns: string | null = null): void {
  if (value === null) {
    el.removeAttributeNS(ns, name);
  } else if (el.getAttributeNS(ns, name) !== value) {
    el.setAttributeNS(ns, ns === XLINK ? `xlink:${name}` : name, value);
  }
}

/** Moves and fades a built layer without building it again. */
export function placeSvg(svg: Element, place: ArtPlace): void {
  const pos = svg.querySelector('g[data-mudart="pos"]');
  if (!pos) return;
  const { transform, opacity = 1 } = place;
  set(pos, 'transform', typeof transform === 'string' && transform && safeCss(transform) ? transform : null);
  set(pos, 'opacity', opacity < 1 ? String(opacity) : null);
}

const placeholders = (template: string): string[] => Array.from(template.matchAll(PLACEHOLDER), (m) => m[1]!);

const ownSlots = (anim: Anim): string[] =>
  anim.tracks.filter((tr) => tr.at === anim.chain.length - 1).map((tr) => tr.slot);

/**
 * What a moving layer's tree is built from: with the same key it is only placed again (set), however
 * its parts have moved.
 */
export function movingKey(anim: Anim): string {
  const values = placeholders(anim.svg).map((n) => anim.values?.[n] ?? null);
  return JSON.stringify([anim.svg, values, ownSlots(anim).sort()]);
}

/**
 * Builds a moving layer and returns it with its step: draw(ms since each track started) -> whether
 * anything is still to come. set takes a later Anim of the same movingKey.
 */
export function movingSvg(
  anim: Anim,
  families: Families,
): { svg: SVGSVGElement; draw: (elapsed: (tr: Track) => number) => boolean; set: (next: Anim) => void } | null {
  let current = anim;
  const svg = safeSvg(anim.svg, anim.values, families);
  if (!svg) return null;
  const pos = svg.querySelector('g[data-mudart="pos"]');
  const animated = new Set(ownSlots(anim));
  const bound: ((values: Values) => void)[] = [];
  const used = new Set<string>();
  const first: Values = anim.values;
  for (const el of [svg, ...Array.from(svg.getElementsByTagName('*'))]) {
    for (const a of Array.from(el.attributes)) {
      const slots = placeholders(a.value);
      if (!slots.length) continue;
      const template = a.value;
      const name = localName(a);
      const ns = a.namespaceURI;
      const write = (values: Values): void => {
        const v = fill(template, values);
        set(el, name, !safeAttr(el.localName, name, v) ? null : name === 'font-family' ? familyList(v, families) : v, ns);
      };
      slots.forEach((s) => used.add(s));
      write(first);
      if (slots.some((s) => animated.has(s))) bound.push(write);
    }
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType !== 3) continue;
      const template = node.nodeValue ?? '';
      const slots = placeholders(template);
      if (!slots.length) continue;
      const write = (values: Values): void => {
        const v = fill(template, values);
        const safe = el.localName !== 'style' || safeCss(v) ? v : '';
        if (node.nodeValue !== safe) node.nodeValue = safe;
      };
      slots.forEach((s) => used.add(s));
      write(first);
      if (slots.some((s) => animated.has(s))) bound.push(write);
    }
  }
  const draw = (elapsed: (tr: Track) => number): boolean => {
    const values: Values = { ...current.values };
    const chain = current.chain.map((l) => ({ ...l }));
    let more = false;
    for (const tr of current.tracks) {
      const level = chain[tr.at];
      const end = tr.keys[tr.keys.length - 1]?.[0] ?? 0;
      if (!level) continue;
      let t = Math.max(0, elapsed(tr));
      if (tr.repeat && end > 0 && t !== Infinity) {
        t %= end;
        more = true;
      } else if (t < end) more = true;
      else t = end;
      const v = sample(tr.keys, t, easing(tr.ease));
      if (tr.at === chain.length - 1) values[tr.slot] = v;
      if (tr.slot === 'x') level.x = num(v, 0);
      else if (tr.slot === 'y') level.y = num(v, 0);
      else if (tr.slot === 'rotate') level.rotate = num(v, 0);
      else if (tr.slot === 'scale') level.scale = num(v, 1);
      else if (tr.slot === 'scaleX') level.scaleX = num(v, 1);
      else if (tr.slot === 'scaleY') level.scaleY = num(v, 1);
      else if (tr.slot === 'skewX') level.skewX = num(v, 0);
      else if (tr.slot === 'skewY') level.skewY = num(v, 0);
      else if (tr.slot === 'opacity') level.opacity = num(v, 1);
      else if (tr.slot === 'visible') level.visible = shows(v);
    }
    bound.forEach((write) => write(values));
    if (pos) {
      const p = placing(chain);
      set(pos, 'transform', p.transform || null);
      set(pos, 'opacity', p.opacity < 1 ? String(round(p.opacity)) : null);
      set(pos, 'display', p.visible ? null : 'none');
      // a colour with no placeholder of its own is inherited from the group
      for (const name of ['fill', 'stroke']) {
        if (animated.has(name) && !used.has(name)) {
          const v = str(values[name]);
          set(pos, name, safeCss(v) ? v : null);
        }
      }
    }
    return more;
  };
  return { svg, draw, set: (next) => void (current = next) };
}

// One frame loop for every moving layer; it runs only while one is moving.
const moving = new Set<(now: number) => boolean>();
let frame = 0;

function loop(now: number): void {
  for (const step of moving) if (!step(now)) moving.delete(step);
  frame = moving.size ? requestAnimationFrame(loop) : 0;
}

export function animate(step: (now: number) => boolean): () => void {
  moving.add(step);
  if (!frame) frame = requestAnimationFrame(loop);
  return () => {
    moving.delete(step);
    if (!moving.size && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

// --- fonts ------------------------------------------------------------------

const FONT = /^data:font\/(woff2|woff|otf|ttf);base64,[A-Za-z0-9+/=]+$/;
const loaded = new Set<string>();

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Registers a drawing's fonts under names of their own, so that none replaces one of the app's. */
export function loadFonts(fonts: unknown): Families {
  const out: Families = new Map();
  for (const f of Array.isArray(fonts) ? fonts.slice(0, 16) : []) {
    const { family, src } = (f ?? {}) as { family?: unknown; src?: unknown };
    if (typeof family !== 'string' || typeof src !== 'string' || !FONT.test(src)) continue;
    const name = `mudart-${hash(src)}-${family.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 64)}`;
    out.set(bare(family), name);
    if (loaded.has(name) || loaded.size >= 64 || typeof FontFace === 'undefined' || !document.fonts) continue;
    loaded.add(name);
    const face = new FontFace(name, `url(${src})`);
    document.fonts.add(face);
    face.load().catch(() => report(`the font ${family}`));
  }
  return out;
}
