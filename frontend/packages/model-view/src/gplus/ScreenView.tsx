// A GMCP+ screen, or one widget's content, drawn with the renderer. The application says where the
// player's own text goes (textport) and takes what the player does (activate); nothing else leaves.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { HostContext, ModelHostProvider, type ModelHost } from '../host';
import { NodeView } from '../NodeView';
import { CanvasView } from '../CanvasView';
import type { Node } from '../types';
import { paint } from '../theme';
import { loadFonts, type Families } from '../artsvg';
import { canvasProps, convert, drawingNode, newIndex, toEvent, type ConvertContext, type Index } from './convert';
import { applyEffects, hears, holdState, oneShot, run, targets, triggers } from './animate';
import type { GpEvent, GpFrame, GpNode, GpScreen } from './types';
import { OPTIONAL_WIDGETS } from './widgets';

export interface GpViewProps {
  frames: Record<string, GpFrame | undefined>;
  activate: (e: GpEvent) => void;
  /** the textport's element, so that the application can put the player's text there */
  textport?: (el: HTMLElement | null) => void;
  /** the last game event of a type a transition waits for: {type, n} with a new n each time */
  gameEvent?: { name: string; n: number };
  reducedMotion?: boolean;
  /** pixels per layout unit; default: from the width, 1200 units wide */
  scale?: number;
  /** what a package's script drew for a viewscreen, if the application has it; else `fallback` */
  surface?: (p: GpSurfaceProps) => ReactNode;
}

export interface GpSurfaceProps {
  /** the packages whose script may have drawn it, the screen's own first */
  hosts: string[];
  label: string;
  /** a ship was chosen: its id in the script's drawing (absent when the screen does not listen) */
  pick?: (id: string) => void;
  /** the client's own viewscreen, for when no script draws one */
  fallback: ReactNode;
}

const TextportContext = createContext<GpViewProps['textport']>(undefined);
const SurfaceContext = createContext<GpViewProps['surface']>(undefined);

function useReduced(given?: boolean): boolean {
  return given ?? (typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** The renderer with GMCP+'s textport and optional widgets. */
function Provide({ ix, activate, natural, children }: { ix: Index; activate: GpViewProps['activate']; natural?: boolean; children: ReactNode }) {
  const outer = useContext(HostContext);
  const textport = useContext(TextportContext);
  const surface = useContext(SurfaceContext);
  const host = useMemo<ModelHost>(
    () => ({
      renderWidget(props, base) {
        const { node } = props;
        if (node.widget === 'textport') {
          return (
            <div {...base} ref={textport} className={`${base.className} gp-textport`} data-gp-textport="">
              {textport ? null : <span className="mw-placeholder">(game text)</span>}
            </div>
          );
        }
        if (node.widget === 'slot') {
          const slot = ix.nodes.get(node.id)?.slot;
          return (
            <div {...base} className={`${base.className} gp-slot`}>
              {slot && <SlotContext.Consumer>{(draw) => draw(slot)}</SlotContext.Consumer>}
            </div>
          );
        }
        // a drawing given a share of the space keeps its shape inside it, never outgrowing it
        const box = node.props?.viewBox as number[] | undefined;
        const aspect = box?.[2] && box[3] ? box[2] / box[3] : 0;
        // a wide one (a heading) with a height of its own keeps that height
        const high = aspect >= 2 && !node.layout?.weight ? node.layout?.h : undefined;
        // in a widget every drawing is fitted to the width and the height of its box, with whatever is
        // anchored on it (a room with a live screen), so that it stays where the art puts it
        const onArt = !!node.children?.every((c) => c.layout?.anchor);
        if (node.widget === 'canvas' && (!node.children?.length || onArt) && aspect > 0 && (natural || high || node.layout?.weight)) {
          const fire = (event: string, value?: unknown): void =>
            props.activate(props.session, { tree: props.tree, node: node.id, event, value });
          return (
            <div
              className={`gp-art ${high ? 'gp-high' : natural ? `gp-in${aspect >= 2 ? ' gp-strip' : ''}` : 'gp-fit'}`}
              style={{ ...base.style, ...(high ? { height: high, flex: '0 0 auto' } : {}), '--gp-aspect': aspect } as CSSProperties}
            >
              <CanvasView node={node} kids={(node.children ?? []).map((c) => <NodeView {...props} key={c.id} node={c} parentDir="col" />)} fire={fire} />
            </div>
          );
        }
        const Optional = OPTIONAL_WIDGETS[node.widget];
        if (Optional) {
          const fire = (event: string, value?: unknown): void => {
            const ev = toEvent(node.id, event, value, ix);
            if (ev) activate(ev);
          };
          const own = <Optional node={node} base={base} fire={fire} />;
          const hosts = node.widget === 'gp.viewscreen' ? node.props?.hosts : undefined;
          if (!surface || !Array.isArray(hosts)) return own;
          const events = ix.nodes.get(node.id)?.events ?? [];
          const drawn = surface({
            hosts: hosts.map(String),
            label: String(node.props?.label || 'Viewscreen'),
            // as the client's own viewscreen raises it, so `{$event.value.cid}` reads the ship's id
            pick: events.includes('select') ? (id) => fire('select', { id, cid: id }) : undefined,
            fallback: own,
          });
          return (
            <div {...base} className={`${base.className} gp-host`}>
              {drawn}
            </div>
          );
        }
        return outer.renderWidget?.(props, base);
      },
    }),
    [outer, textport, surface, ix, activate, natural],
  );
  return <ModelHostProvider host={host}>{children}</ModelHostProvider>;
}

const SlotContext = createContext<(s: GpScreen) => ReactNode>(() => null);

/** The values a node shows, to tell when it changed. */
const shown = (n: GpNode): string => JSON.stringify([n.props?.value, n.props?.text, n.props?.rows]);

function allNodes(nodes: GpNode[] | null | undefined, out: GpNode[] = []): GpNode[] {
  for (const n of nodes ?? []) {
    out.push(n);
    allNodes(n.children, out);
  }
  return out;
}

function useAnimations(ref: React.RefObject<HTMLDivElement>, screen: GpScreen, props: GpViewProps, reduced: boolean): void {
  const seen = useRef(new WeakSet<Element>());
  const values = useRef(new Map<string, string>());
  const prefix = `${screen.region}/`;

  const fire = (wants: (on: string | undefined) => boolean, only?: string): void => {
    const root = ref.current;
    if (!root) return;
    const all = screen.transitions ?? [];
    for (const t of all) {
      if (!wants(t.on) || (only !== undefined && t.ref !== only)) continue;
      for (const el of targets(root, prefix, t.ref)) run(el, t, all, reduced);
    }
    for (const e of screen.effects ?? []) {
      if (!e.on || !wants(e.on) || (only !== undefined && e.ref !== only)) continue;
      if (!reduced) for (const el of targets(root, prefix, e.ref)) oneShot(el, e.effect, e.period ?? 1000, e.for ?? 0);
    }
  };

  // after every model: effects that hold, "show" for what is new, "change" for what changed
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    applyEffects(root, prefix, screen.effects);
    const all = screen.transitions ?? [];
    for (const t of all) {
      if (!triggers(t.on).includes('show')) continue;
      for (const el of targets(root, prefix, t.ref)) {
        if (seen.current.has(el)) continue;
        seen.current.add(el);
        run(el, t, all, reduced);
      }
    }
    for (const n of allNodes(screen.nodes)) {
      if (!n.local) continue;
      const now = shown(n);
      const before = values.current.get(n.local);
      values.current.set(n.local, now);
      if (before !== undefined && before !== now) fire((on) => triggers(on).includes('change'), n.local);
    }
    const offs: (() => void)[] = [];
    for (const d of screen.states ?? []) for (const el of targets(root, prefix, d.ref)) offs.push(holdState(el, d, reduced));
    return () => offs.forEach((f) => f());
  });

  const n = props.gameEvent?.n;
  const name = props.gameEvent?.name;
  useEffect(() => {
    if (name) fire((on) => hears(on, name));
    // only a new event starts them
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
}

function anchored(nodes: GpNode[], boxes: Record<string, number[]>, at: GpNode[], flow: GpNode[]): void {
  for (const n of nodes) {
    if (n.anchor && boxes[n.anchor]) at.push(n);
    // (a drawing's children are anchored to its own layers, not the screen's)
    else if (n.widget !== 'drawing' && n.children?.some((c) => allNodes([c]).some((x) => x.anchor && boxes[x.anchor]))) anchored(n.children, boxes, at, flow);
    else flow.push(n);
  }
}

/** The screen's palette: only the tokens the renderer knows, only values it accepts. */
function tokenStyle(tokens: Record<string, string> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(tokens ?? {})) {
    if (k.startsWith('color.') ? paint(v) : k === 'font.body' || k === 'font.mono') out[k] = v;
  }
  return out;
}

export function GpScreenView(props: GpViewProps & { screen: GpScreen }): ReactNode {
  const { screen, frames, activate, textport } = props;
  const reduced = useReduced(props.reducedMotion);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = (): void => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  useAnimations(ref, screen, props, reduced);
  // the frame art's box, so that the frame can fill it
  const [artEl, setArtEl] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState(0);
  useLayoutEffect(() => {
    if (!artEl) return undefined;
    const measure = (): void => setBox(artEl.clientHeight > 0 ? artEl.clientWidth / artEl.clientHeight : 0);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);
    o.observe(artEl);
    return () => o.disconnect();
  }, [artEl]);

  const scale = props.scale ?? (width > 0 ? Math.max(0.5, Math.min(1.5, width / 1200)) : 1);
  const ctx: ConvertContext = { frames, scale };
  const ix = newIndex();
  const nodes = screen.nodes ?? [];
  const frame = screen.art ? frames[screen.art.target] : undefined;
  const id = `gp:${screen.region}`;
  let root: Node;
  let art: Node | undefined;
  if (screen.art && frame) {
    const at: GpNode[] = [];
    const flow: GpNode[] = [];
    anchored(nodes, frame.boxes ?? {}, at, flow);
    art = drawingNode(screen.art, `${id}/art`, screen.title ?? screen.view, ctx, ix);
    art.props = { ...art.props, ...canvasProps(frame, screen.title ?? screen.view), hits: art.props?.hits ?? frame.hits };
    art.children = at.map((n) => convert(n, ctx, ix, 'col'));
    root = { id, widget: 'col', children: flow.map((n) => convert(n, ctx, ix, 'col')) };
  } else {
    root = { id, widget: 'col', children: nodes.map((n) => convert(n, ctx, ix, 'col')) };
  }
  const fired = (_s: string, a: { node: string; event: string; value?: unknown }): void => {
    const ev = toEvent(a.node, a.event, a.value, ix);
    if (ev) activate(ev);
  };
  const aspect = frame && frame.viewBox[2] && frame.viewBox[3] ? frame.viewBox[2] / frame.viewBox[3] : 1;
  const node = (n: Node): ReactNode => <NodeView node={n} tree={id} window="" session="" activate={fired} />;

  // the palette goes on the screen's own element, which the renderer's variables read
  const style = nodeVars(tokenStyle(screen.tokens), useScreenFonts(screen, frames));
  const body = (
    <Provide ix={ix} activate={activate}>
      <div
        ref={ref}
        className={`mw-root gp-screen-root${art ? ' gp-has-art' : ''}${screen.unavailable ? ' gp-unavailable' : ''}`}
        data-gp-screen={screen.region}
        data-gp-package={screen.package}
        style={style}
        role="group"
        aria-label={screen.title || screen.view}
      >
        {screen.unavailable && (
          <p className="gp-why" role="status">
            {screen.unavailable}
          </p>
        )}
        {art && (
          <div ref={setArtEl} className={fills(box, aspect) ? 'gp-art gp-fill' : 'gp-art'} style={{ '--gp-aspect': aspect } as CSSProperties}>
            {node(art)}
          </div>
        )}
        {(root.children?.length ?? 0) > 0 && <div className="gp-flow">{node(root)}</div>}
      </div>
    </Provide>
  );
  return (
    <SurfaceContext.Provider value={props.surface}>
      <TextportContext.Provider value={textport}>
        <SlotContext.Provider value={(s) => <GpScreenView {...props} screen={s} />}>{body}</SlotContext.Provider>
      </TextportContext.Provider>
    </SurfaceContext.Provider>
  );
}

/** Whether a screen's frame art is drawn to the whole of its box: when the box's shape is near
 * enough the art's that its layers can be stretched without being seen to be. Further off, the art
 * keeps its shape, with margins. The drawings placed on the frame keep their own shapes. */
export function fills(box: number, art: number): boolean {
  const off = box / art;
  return off > 0.7 && off < 1.6;
}

/** Registers the screen's packaged typefaces, as a drawing's are, and says what they are called. */
function useScreenFonts(screen: GpScreen, frames: Record<string, GpFrame | undefined>): Families {
  // at most one for font.body and one for font.mono
  const [a, b] = (screen.fonts ?? []).map((f) => frames[`font:${f.package}/${f.file}`]);
  return useMemo(() => loadFonts([...(a?.fonts ?? []), ...(b?.fonts ?? [])]), [a, b]);
}

const VARS: Record<string, string> = {
  'color.bg': '--mw-background',
  'color.panel': '--mw-panel',
  'color.text': '--mw-text',
  'color.dim': '--mw-dim',
  'color.accent': '--mw-accent',
  'color.accent2': '--mw-secondary',
  'color.ok': '--mw-ok',
  'color.warn': '--mw-warn',
  'color.alert': '--mw-alert',
  'color.border': '--mw-border',
};

function nodeVars(tokens: Record<string, unknown>, own: Families): CSSProperties {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tokens)) {
    const c = paint(v);
    if (VARS[k] && c) out[VARS[k]] = c;
    if ((k === 'font.body' || k === 'font.mono') && typeof v === 'string' && /^[\w -]+$/.test(v)) {
      const packaged = own.get(v.trim().toLowerCase());
      const list = `${packaged ? `"${packaged}", ` : ''}"${v}", ${k === 'font.mono' ? 'monospace' : 'system-ui, sans-serif'}`;
      if (k === 'font.mono') out['--mw-font-mono'] = list;
      else out.fontFamily = out['--mw-font-text'] = out['--mw-font-display'] = list;
    }
  }
  if (out['--mw-text']) out.color = out['--mw-text'];
  return out as CSSProperties;
}

/** One node on its own: a widget's content, a fixed node of a widget set. */
export function GpNodeView(props: GpViewProps & { node: GpNode }): ReactNode {
  const { node, frames, activate } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = (): void => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const ix = newIndex();
  // a widget is read at its own size: units are pixels, shrunk in a narrow box
  const scale = props.scale ?? (width > 0 && width < 280 ? 0.85 : 1);
  const drawn = convert(node, { frames, scale, natural: true }, ix);
  const fired = (_s: string, a: { node: string; event: string; value?: unknown }): void => {
    const ev = toEvent(a.node, a.event, a.value, ix);
    if (ev) activate(ev);
  };
  return (
    <SurfaceContext.Provider value={props.surface}>
      <TextportContext.Provider value={props.textport}>
        <SlotContext.Provider value={(s) => <GpScreenView {...props} screen={s} />}>
          <Provide ix={ix} activate={activate} natural>
            <div ref={ref} className="mw-root gp-node-root">
              <NodeView node={drawn} tree="gp" window="" session="" activate={fired} />
            </div>
          </Provide>
        </SlotContext.Provider>
      </TextportContext.Provider>
    </SurfaceContext.Provider>
  );
}
