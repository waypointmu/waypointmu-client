// One widget (or a tab group of them) as the player has it: title bar, menu, drag, resize. Only the
// player's own gestures arrange; the engine keeps them.
import { useCallback, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointer } from 'react';
import { WidgetMenu, widgetMenu, type MenuEntry } from '../widgets/WidgetMenu';
import { GpNodeView, drawingAspect, type GpWidget, type GpZone } from '../../packages/model-view/src/gplus';
import { chromeOf, keepAspect } from './aspect';
import { activate, arrange, removeWidget, useGplus } from './store';
import { RemoveButton } from './RemoveButton';
import { Viewscreen } from './Viewscreen';
import { GRID, snap } from './geometry';

const ZONES: [GpZone, string][] = [
  ['left', 'Dock left'],
  ['right', 'Dock right'],
  ['top', 'Dock top'],
  ['bottom', 'Dock bottom'],
  ['float', 'Float'],
];

export interface DragStart {
  (widget: GpWidget, e: ReactPointer): void;
}

function Menu({ session, w, others, close }: { session: string; w: GpWidget; others: GpWidget[]; close: () => void }) {
  const op = (o: Parameters<typeof arrange>[1]) => () => void arrange(session, o);
  const options = (o: Omit<Parameters<typeof arrange>[1], 'op' | 'id'>) => op({ op: 'options', id: w.id, ...o });
  const place: MenuEntry[] = [
    ...ZONES.map(([z, label]) => ({ label, checked: w.zone === z && !w.window, disabled: w.locked, run: op({ op: 'move', id: w.id, zone: z, x: w.x || 3 * GRID, y: w.y || 6 * GRID }) })),
    { label: 'In its own window', checked: !!w.window, run: options({ window: !w.window }) },
    ...others.map((o) => ({
      label: `Tab with ${o.name}`,
      disabled: w.locked,
      run: () => {
        const tab = o.tab || o.id;
        void arrange(session, { op: 'options', id: o.id, tab })
          .then(() => arrange(session, { op: 'move', id: w.id, zone: o.zone, x: o.x, y: o.y }))
          .then(() => arrange(session, { op: 'options', id: w.id, tab }));
      },
    })),
    ...(w.tab ? [{ label: 'Leave the tabs', run: options({ tab: '' }) }] : []),
  ];
  const groups = widgetMenu({
    look: { text: w.textSize, opacity: w.opacity, locked: w.locked, bare: !w.titlebar },
    setLook: (c) =>
      void arrange(session, {
        op: 'options',
        id: w.id,
        ...('text' in c ? { textSize: c.text } : {}),
        ...('opacity' in c ? { opacity: c.opacity } : {}),
        ...('locked' in c ? { locked: c.locked } : {}),
        ...('bare' in c ? { titlebar: !c.bare } : {}),
      }),
    floating: w.zone === 'float',
    place,
    collapsed: { on: !!w.collapsed, toggle: options({ collapsed: !w.collapsed }) },
    source: {
      styles: w.styles ?? undefined,
      style: w.style,
      setStyle: (id) => void arrange(session, { op: 'style', id: w.id, value: id }),
      pinned: !!w.pinned,
      setPinned: (on) => void arrange(session, { op: 'pin', id: w.id, on }),
    },
    remove: () => void removeWidget(session, w.id),
  });
  return <WidgetMenu name={w.name} groups={groups} close={close} />;
}

export function WidgetContent({ session, w }: { session: string; w: GpWidget }) {
  const frames = useGplus((s) => s.by[session]?.frames);
  const gameEvent = useGplus((s) => s.gameEvent[session]);
  return (
    <div className={`gpf-content${w.unavailable ? ' gp-unavailable' : ''}`} style={w.textSize ? { fontSize: w.textSize } : undefined}>
      {w.unavailable && (
        <p className="gp-why" role="status">
          {w.unavailable}
        </p>
      )}
      {w.content ? (
        <GpNodeView node={w.content} frames={frames ?? {}} gameEvent={gameEvent} activate={(e) => activate(session, e)} surface={(p) => <Viewscreen session={session} {...p} />} />
      ) : (
        <p className="gp-why">{w.name}</p>
      )}
    </div>
  );
}

export function WidgetBox({
  session,
  group,
  others,
  drag,
  style,
  room,
}: {
  session: string;
  group: GpWidget[];
  /** the shown widgets it may be tabbed with */
  others: GpWidget[];
  drag: DragStart;
  style?: CSSProperties;
  /** the height a floating widget has to be in */
  room?: number;
}) {
  const [active, setActive] = useState('');
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const [sizing, setSizing] = useState<{ w: number; h: number } | null>(null);
  const ref = useRef<HTMLElement>(null);
  const w = group.find((x) => x.id === active) ?? group[0]!;
  const float = w.zone === 'float';
  const frames = useGplus((s) => s.by[session]?.frames);
  // floating and only a drawing: the frame has the drawing's shape, so its height follows its width
  const aspect =
    float && group.length === 1 && !w.collapsed && !w.unavailable && w.content ? drawingAspect(w.content, frames ?? {}) : undefined;
  // no wider than lets it be wholly in view (34 and 14: about the title bar and the padding)
  const widest = aspect && room ? Math.max(10 * GRID, Math.round((room * 0.9 - 34) * aspect + 14)) : undefined;

  // docked left or right a widget has the dock's width; top or bottom the dock's height
  const own: CSSProperties = {
    ...style,
    ...(float ? { width: w.w || 264, height: w.collapsed ? undefined : w.h || undefined, opacity: w.opacity || undefined } : {}),
    ...(!float && !w.collapsed && (w.zone === 'left' || w.zone === 'right') && w.h ? { flex: `0 1 ${w.h}px` } : {}),
    ...(!float && (w.zone === 'top' || w.zone === 'bottom') && w.w ? { flex: `0 1 ${w.w}px` } : {}),
    ...(sizing ? { width: sizing.w, height: sizing.h, flex: '0 0 auto' } : {}),
    ...(aspect ? { height: undefined, maxWidth: widest } : {}),
  };

  const resize = (e: ReactPointer<HTMLElement>): void => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = { x: e.clientX, y: e.clientY };
    const dirX = w.zone === 'right' ? -1 : 1;
    const dirY = w.zone === 'bottom' ? -1 : 1;
    let last = { w: box.width, h: box.height };
    const chrome = aspect && ref.current ? chromeOf(ref.current, last) : undefined;
    const move = (m: PointerEvent): void => {
      last = {
        w: Math.max(10 * GRID, snap(box.width + dirX * (m.clientX - from.x))),
        h: Math.max(5 * GRID, snap(box.height + dirY * (m.clientY - from.y))),
      };
      if (aspect && chrome) {
        last = keepAspect(aspect, chrome, last, { w: box.width, h: box.height }, { w: 10 * GRID, h: 5 * GRID });
      }
      setSizing(last);
    };
    const up = (): void => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      void arrange(session, { op: 'resize', id: w.id, w: last.w, h: last.h }).finally(() => setSizing(null));
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };

  // Alt+arrows move a floating widget a grid step; Alt+Shift+arrows size it
  const keys = (e: KeyboardEvent): void => {
    if (!e.altKey || !e.key.startsWith('Arrow') || w.locked) return;
    const dx = e.key === 'ArrowLeft' ? -GRID : e.key === 'ArrowRight' ? GRID : 0;
    const dy = e.key === 'ArrowUp' ? -GRID : e.key === 'ArrowDown' ? GRID : 0;
    const box = ref.current?.getBoundingClientRect();
    if (e.shiftKey) {
      let size = { w: snap((w.w || box?.width || 264) + dx), h: snap((w.h || box?.height || 176) + dy) };
      const chrome = aspect && box && ref.current ? chromeOf(ref.current, { w: box.width, h: box.height }) : undefined;
      if (aspect && chrome && box) {
        const to = { w: box.width + dx, h: box.height + dy };
        size = keepAspect(aspect, chrome, to, { w: box.width, h: box.height }, { w: 10 * GRID, h: 5 * GRID });
      }
      void arrange(session, { op: 'resize', id: w.id, w: size.w, h: size.h });
    } else if (float) {
      void arrange(session, { op: 'move', id: w.id, zone: 'float', x: snap((w.x ?? 0) + dx), y: snap((w.y ?? 0) + dy) });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const tools = (
    <span className="gpf-tools">
      <button
        type="button"
        aria-label={w.collapsed ? `Open ${w.name}` : `Collapse ${w.name}`}
        aria-expanded={!w.collapsed}
        onClick={() => void arrange(session, { op: 'options', id: w.id, collapsed: !w.collapsed })}
      >
        {w.collapsed ? '▸' : '▾'}
      </button>
      <button type="button" aria-label={`${w.name} options`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
        ⋯
      </button>
      {group.length === 1 && <RemoveButton w={w} remove={() => void removeWidget(session, w.id)} />}
    </span>
  );

  return (
    <section
      ref={ref}
      className={`gpf-widget${float ? ' gpf-floating' : ''}${w.collapsed ? ' gpf-collapsed' : ''}${w.titlebar ? '' : ' gpf-bare'}${w.locked ? ' gpf-locked' : ''}`}
      style={own}
      aria-label={w.name}
      data-widget={w.id}
      data-zone={w.zone}
      onKeyDown={keys}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu(true);
      }}
    >
      <header className="gpf-title" onPointerDown={(e) => !w.locked && drag(w, e)}>
        {group.length > 1 ? (
          <span className="gpf-tabs" role="tablist">
            {group.map((x) => (
              <span key={x.id} className="gpf-tab" role="presentation">
                <button type="button" role="tab" aria-selected={x.id === w.id} onClick={() => setActive(x.id)}>
                  {x.name}
                </button>
                <RemoveButton w={x} remove={() => void removeWidget(session, x.id)} />
              </span>
            ))}
          </span>
        ) : (
          <span className="gpf-name" tabIndex={0}>
            {w.name}
          </span>
        )}
        {w.pinned && (
          <span className="gpf-pin" role="img" aria-label="Kept at every place" title="Kept at every place">
            ●
          </span>
        )}
        {tools}
      </header>
      {menu && <Menu session={session} w={w} others={others.filter((o) => o.id !== w.id && (!w.tab || o.tab !== w.tab))} close={closeMenu} />}
      {!w.collapsed && <WidgetContent session={session} w={w} />}
      {!w.collapsed && !w.locked && <span className="gpf-grip" aria-hidden="true" onPointerDown={resize} />}
    </section>
  );
}
