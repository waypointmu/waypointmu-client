// A tree, or one window of a world's layout, drawn on its own: no docking, no application stores
// (Studio previews, popped-out panels).
import type { CSSProperties, ReactNode } from 'react';
import { NodeView, type Activate } from './NodeView';
import { treeById, useModel } from './store';
import { themeProps } from './theme';
import type { TreeSnapshot, WMTheme } from './types';

/** A themed area for NodeViews. */
export function ModelRoot({
  theme,
  state,
  className,
  style,
  children,
}: {
  theme?: WMTheme;
  state?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const t = themeProps(theme, state);
  return (
    <div {...t} className={`mw-root${className ? ` ${className}` : ''}`} style={{ ...t.style, ...style }}>
      {children}
    </div>
  );
}

/** One tree snapshot, themed. */
export function TreeView({
  tree,
  activate,
  window,
  session,
  theme,
  state,
}: {
  tree: TreeSnapshot;
  activate: Activate;
  window?: string;
  session?: string;
  theme?: WMTheme;
  state?: string;
}) {
  return (
    <ModelRoot theme={theme} state={state}>
      {tree.root && (
        <NodeView
          node={tree.root}
          tree={tree.id}
          window={window ?? ''}
          session={session ?? tree.session}
          activate={activate}
        />
      )}
    </ModelRoot>
  );
}

/** One window of a world from the store that followModel fills, with its title. */
export function WindowView({
  session,
  window,
  activate,
  title = true,
}: {
  session: string;
  window: string;
  activate: Activate;
  title?: boolean;
}) {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const t = treeById(trees, layout?.trees?.[window] ?? '');
  if (!t?.root) return null;
  const name = layout?.titles?.[window] || t.surface.title || window;
  return (
    <section className="model-window" role="region" aria-label={name} data-window={window}>
      {title && <header className="mw-window-title">{name}</header>}
      <div className="mw-body">
        <TreeView
          tree={t}
          activate={activate}
          window={window}
          session={session}
          theme={layout?.theme}
          state={layout?.state}
        />
      </div>
    </section>
  );
}
