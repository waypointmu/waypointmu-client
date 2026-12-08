// One ship (experimental): a 3D model the engine draws as a bitmap (waypointmu ui/mud3d). The
// node's "picture" names the view; this widget fetches it at the size it is shown, keeps the old
// picture until the new one is decoded, and fills whatever box it is given. Moving it fetches
// nothing; so does making it smaller.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import type { WidgetProps } from '../NodeView';
import { HostContext } from '../host';
import { num, text } from '../values';

/** The widths the engine draws (ui/mud3d Widths). */
const WIDTHS = [48, 64, 96, 128, 160, 224, 320, 448, 640, 896, 1280];

/** The drawn width for a ship shown `px` device pixels wide; a few percent of stretch is not seen. */
export const bucket = (px: number): number => WIDTHS.find((w) => w >= px * 0.94) ?? 1280;

const PICTURE = /^[0-9a-f]{32}\?az=\d{1,3}&el=-?\d{1,2}&lod=[0-3](&p=[\w.-]+)?(&d=[\w.,-]+)?$/;

const azOf = (name: string): number => Number(/\?az=(\d+)/.exec(name)?.[1] ?? NaN);
const butAz = (name: string): string => name.replace(/\?az=\d+/, '');

/** The heading a ship turning from `from` to `to` will want next, when that can be guessed. */
export function nextHeading(from: string, to: string): number | undefined {
  if (!from || butAz(from) !== butAz(to)) return undefined;
  const d = ((((azOf(to) - azOf(from)) % 360) + 540) % 360) - 180;
  return d !== 0 && Math.abs(d) <= 30 ? (azOf(to) + d + 360) % 360 : undefined;
}

/** Inside a viewscreen: how long a ship takes to reach a new heading, in milliseconds. 0: at once. */
export const GlideContext = createContext(0);

/** The picture to show on the way to `target`: a turn goes the short way round, through the headings
 * between, each drawn by the engine (the widget asks for one at a time, so a slow one is skipped). */
function useTurning(target: string, ms: number): string {
  const [shown, setShown] = useState(target);
  const now = useRef(target);
  useEffect(() => {
    const from = now.current;
    const set = (p: string): void => {
      now.current = p;
      setShown(p);
    };
    const d = ((((azOf(target) - azOf(from)) % 360) + 540) % 360) - 180;
    if (!ms || butAz(from) !== butAz(target) || !d) {
      set(target);
      return undefined;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      const f = Math.min(1, (Date.now() - start) / ms);
      set(target.replace(/\?az=\d+/, `?az=${(Math.round(azOf(from) + d * f) + 360) % 360}`));
      if (f === 1) clearInterval(timer);
    }, 66);
    return () => clearInterval(timer);
  }, [target, ms]);
  return ms ? shown : target;
}

interface Shot {
  /** what is wanted: the picture and the width, without hints */
  id: string;
  url: string;
  draft?: boolean;
}

export function Mud3d({ p, base, session }: WidgetProps) {
  const host = useContext(HostContext);
  const named = text(p.picture);
  const picture = useTurning(PICTURE.test(named) ? named : '', useContext(GlideContext));
  const asked = num(p.pixels, 320);
  const root = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = (): void => {
      // the 4:3 picture fitted into the box
      const w = Math.min(el.clientWidth, (el.clientHeight * 4) / 3);
      if (w > 0) setMeasured(w * (window.devicePixelRatio || 1));
    };
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  // the width grows when the ship does, and shrinks only along with a new picture
  const size = useRef({ picture: '', width: 0 });
  const fits = bucket(measured || asked * (window.devicePixelRatio || 1));
  if (size.current.picture !== picture || fits > size.current.width) size.current = { picture, width: fits };
  const width = size.current.width;

  const [shown, setShown] = useState<Shot | null>(null);
  const [loading, setLoading] = useState<Shot | null>(null);
  const [failed, setFailed] = useState('');
  const last = useRef('');
  const wanted = picture ? `${picture}&w=${width}` : '';

  // One picture is fetched at a time: a ship that never stops turning is still drawn, and what it
  // passed on the way is never asked for.
  useLayoutEffect(() => {
    if (!wanted) {
      setShown(null);
      setLoading(null);
      last.current = '';
      return;
    }
    if (loading || failed === wanted || (shown && !shown.draft && shown.id === wanted)) return;
    const url = host.modelPicture?.(session, wanted);
    if (!url) return;
    if (!shown) {
      // nothing to show yet: a quick rough look first
      setLoading({ id: wanted, url: `${url}&draft=1`, draft: true });
      return;
    }
    const next = nextHeading(last.current, picture);
    last.current = picture;
    setLoading({ id: wanted, url: next === undefined ? url : `${url}&next=${next}` });
  }, [wanted, picture, loading, shown, failed, host, session]);

  const done = (shot: Shot) => (e: SyntheticEvent<HTMLImageElement>) => {
    const swap = (): void => {
      setShown(shot);
      setLoading((l) => (l?.url === shot.url ? null : l));
    };
    const img = e.currentTarget;
    // shown only once decoded, so the old picture never gives way to nothing
    if (img.decode) void img.decode().then(swap, swap);
    else swap();
  };
  const fail = (shot: Shot) => (): void => {
    setFailed(shot.id);
    setLoading(null);
    setShown(null);
  };

  const alt = text(p.alt);
  const own: CSSProperties =
    base.style.width === undefined && base.style.height === undefined ? { width: `min(${asked}px, 100%)` } : {};
  const img = (shot: Shot, visible: boolean) => (
    <img
      key={shot.url}
      src={shot.url}
      alt=""
      draggable={false}
      style={visible ? undefined : { visibility: 'hidden' }}
      onLoad={visible ? undefined : done(shot)}
      onError={fail(shot)}
    />
  );
  return (
    <div {...base} ref={root} role="img" aria-label={base['aria-label'] ?? alt} style={{ ...own, ...base.style }}>
      {shown ? img(shown, true) : <span className="mw-mud3d-alt">{alt}</span>}
      {loading && loading.url !== shown?.url ? img(loading, false) : null}
    </div>
  );
}
