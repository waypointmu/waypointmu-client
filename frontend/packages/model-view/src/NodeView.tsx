// One node of a widget tree (waypointmu ui, docs/design/04 and 13) and, below it, its children.
// Every kind in the engine's catalogue is drawn; every drawn element carries data-node.
import { Fragment, useContext, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { Activation, Node } from './types';
import { HostContext, type BaseProps } from './host';
import { childStyle, effLayout, shown, type Dir } from './layout';
import { drawnStyle, nodeStyle } from './theme';
import { isObj, list, text } from './values';
import { WIDGETS, unknownWidget } from './widgets';
import { MenuPopup } from './widgets/menu';
import { partRoles, partWidget } from './widgets/parts';

export type Activate = (session: string, a: Activation) => void;

export interface NodeProps {
  node: Node;
  tree: string;
  window: string;
  session: string;
  activate: Activate;
  /** how the parent lays this node out (default: a column) */
  parentDir?: Dir;
  /** the vars of the ancestors, for templates */
  vars?: Record<string, unknown>;
}

/** What a widget is drawn with. */
export interface WidgetProps {
  node: Node;
  p: Record<string, unknown>;
  base: BaseProps;
  session: string;
  vars: Record<string, unknown>;
  /** sends an event of this node back to the engine */
  fire: (event: string, value?: unknown) => void;
  /** whether the engine listens for an event (the frequent ones are sent only then) */
  listens: (event: string) => boolean;
  /** this node's children, or one of them, laid out as dir */
  children: (dir: Dir, nodes?: Node[]) => ReactNode[];
}

/** The node's props with the variants for a GUI head applied (ui/wm applyVariants). */
function withVariants(node: Node): Node {
  const vs = node.props?.variants;
  if (!isObj(vs) || !isObj(vs.gui)) return node;
  const { visible, ...over } = vs.gui;
  const layout =
    visible === false && node.widget !== 'textport' ? { ...node.layout, hidden: true } : node.layout;
  return { ...node, layout, props: { ...node.props, ...over } };
}

export function NodeView(props: NodeProps): ReactNode {
  const { tree, window, session, activate, parentDir = 'col', vars: outer } = props;
  const host = useContext(HostContext);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const node = withVariants(props.node);
  const p = node.props ?? {};
  const layout = effLayout(node.layout);
  // the textport is always drawn
  if (node.widget !== 'textport' && (!shown(layout) || p.show_if === false || p.visible === false))
    return null;

  const vars = isObj(p.vars) ? { ...outer, ...p.vars } : (outer ?? {});
  const fire = (event: string, value?: unknown): void =>
    activate(session, { tree, node: node.id, event, window, ...(value === undefined ? {} : { value }) });
  const resolve = (path: string): string | undefined => host.resolveImage?.(session, path);
  const items = list(p.menu);
  const a11y = isObj(p.a11y) ? p.a11y : {};
  const live = text(p.live) || text(a11y.announce);
  const roles = partRoles(p.role);
  const base: BaseProps = {
    'data-node': node.id,
    className: `mw-w mw-w-${node.widget.replace(/\./g, '-')}${p.tone ? ` mw-tone-${String(p.tone)}` : ''}${
      p.enabled === false ? ' mw-disabled' : ''
    }${roles.map((r) => ` mw-r-${r}`).join('')}`,
    style: {
      ...childStyle(node, parentDir),
      ...nodeStyle(node, resolve),
      ...drawnStyle(p.drawn),
    } as CSSProperties,
    title: typeof p.tip === 'string' ? p.tip : undefined,
    'aria-label': typeof p.label === 'string' && p.label ? p.label : undefined,
    'aria-live': live === 'polite' || live === 'assertive' || live === 'off' ? live : undefined,
    role: (roles.length ? '' : text(p.role)) || text(a11y.role) || (roles.length && p.label ? 'group' : undefined),
    onContextMenu:
      items.length > 0 || node.on?.menu
        ? (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (items.length === 0) fire('menu');
            else setMenuAt({ x: e.clientX, y: e.clientY });
          }
        : undefined,
  };

  const children = (dir: Dir, nodes = node.children ?? []): ReactNode[] =>
    nodes.map((c) => (
      <NodeView
        key={c.id}
        node={c}
        tree={tree}
        window={window}
        session={session}
        activate={activate}
        parentDir={dir}
        vars={vars}
      />
    ));

  const custom = host.renderWidget?.({ ...props, node }, base);
  const draw = partWidget(node) ?? WIDGETS[node.widget] ?? unknownWidget;
  const Widget = draw;
  return (
    <Fragment>
      {custom !== undefined ? (
        custom
      ) : (
        <Widget
          node={node}
          p={p}
          base={base}
          session={session}
          vars={vars}
          fire={fire}
          listens={(e) => !!node.on?.[e]}
          children={children}
        />
      )}
      {menuAt && (
        <MenuPopup
          items={items}
          at={menuAt}
          onClose={() => setMenuAt(null)}
          onPick={(id) => fire('menu', id)}
        />
      )}
    </Fragment>
  );
}
