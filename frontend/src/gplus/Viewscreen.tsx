// The window a package's script drew for its viewscreen (waypointmu ui/wm: a hosted window), shown
// inside the widget. The engine places it nowhere else, so the dock never draws it.
import { HostedSurface, type GpSurfaceProps } from '../../packages/model-view/src/gplus';
import { treeById, useModel } from '../model/store';
import { AppHost } from '../model/appHost';
import { useUi } from '../state/stores';

export function Viewscreen({ session, hosts, label, pick, fallback }: GpSurfaceProps & { session: string }) {
  const layout = useModel((s) => s.layouts[session]);
  const hosted = (layout?.arrange?.windows ?? []).filter((p) => p.reason === 'hosted');
  const window = hosts.map((h) => hosted.find((p) => layout?.owners?.[p.window] === `pkg:${h}`)?.window).find(Boolean);
  const tree = useModel((s) => (window ? treeById(s.trees, layout?.trees?.[window] ?? '') : undefined));
  if (!window || !tree) return <>{fallback}</>;
  return (
    <AppHost>
      <HostedSurface
        tree={tree}
        window={window}
        session={session}
        label={label}
        pick={pick}
        activate={(sid, a) => void useUi.getState().engine?.activate(sid, a).catch(() => undefined)}
      />
    </AppHost>
  );
}
