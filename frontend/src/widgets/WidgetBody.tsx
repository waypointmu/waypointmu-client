// What is inside a widget's frame. One component for both sources: a package's tree and a game's
// GMCP+ node are both drawn by model-view's NodeView, with the same parts for the same style roles.
import type { ReactNode } from 'react';
import { NodeView, themeProps } from '../../packages/model-view/src';
import { GpNodeView, type GpViewProps, type GpWidget } from '../../packages/model-view/src/gplus';
import type { Node } from '../../packages/model-view/src/types';
import type { Layout } from '../model/types';
import { AppHost } from '../model/appHost';
import { useUi } from '../state/stores';
import { activate, useGplus } from '../gplus/store';
import { Viewscreen } from '../gplus/Viewscreen';

export type WidgetSource =
  | { from: 'package'; session: string; window: string; tree: string; root: Node; theme: Layout['theme']; state: Layout['state'] }
  | ({ from: 'server'; widget: GpWidget; textSize?: number } & Pick<GpViewProps, 'frames' | 'gameEvent' | 'activate' | 'surface'>);

export function WidgetBody({ source: s }: { source: WidgetSource }): ReactNode {
  if (s.from === 'package') {
    return (
      <div {...themeProps(s.theme, s.state)} className="mw-root">
        <AppHost>
          <NodeView node={s.root} tree={s.tree} window={s.window} session={s.session} activate={(sid, x) => void useUi.getState().engine?.activate(sid, x).catch(() => undefined)} />
        </AppHost>
      </div>
    );
  }
  const w = s.widget;
  return (
    <div className={`gpf-content${w.unavailable ? ' gp-unavailable' : ''}`} style={s.textSize ? { fontSize: s.textSize } : undefined}>
      {w.unavailable && (
        <p className="gp-why" role="status">
          {w.unavailable}
        </p>
      )}
      {w.content ? <GpNodeView node={w.content} frames={s.frames} gameEvent={s.gameEvent} activate={s.activate} surface={s.surface} /> : <p className="gp-why">{w.name}</p>}
    </div>
  );
}

/** A game's widget as the main window draws it, following the world's drawings and events. */
export function ServerWidgetBody({ session, widget, textSize }: { session: string; widget: GpWidget; textSize?: number }): ReactNode {
  const frames = useGplus((s) => s.by[session]?.frames);
  const gameEvent = useGplus((s) => s.gameEvent[session]);
  return <WidgetBody source={{ from: 'server', widget, textSize, frames: frames ?? {}, gameEvent, activate: (e) => activate(session, e), surface: (p) => <Viewscreen session={session} {...p} /> }} />;
}
