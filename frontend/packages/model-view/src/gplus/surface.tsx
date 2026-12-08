// A viewscreen drawn by a package's script: the tree of its hosted window (cairn.mud3d, or any
// content) fitted into the widget. Between two updates from the game the ships glide to their new
// places and turn to their new headings; the time taken is the time between the last two updates.
import { useRef, type CSSProperties, type MouseEvent } from 'react';
import { NodeView, type Activate } from '../NodeView';
import { GlideContext } from '../widgets/mud3d';
import type { Node, TreeSnapshot } from '../types';

const SHORTEST = 120;
const LONGEST = 2000;
const TOGETHER = 60;

const reducedMotion = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** What the game's updates change: where the ships are and which way they point. */
const placed = (n: Node): string =>
  JSON.stringify([n.props?.boxes, n.props?.viewBox, n.props?.heading]) + (n.children ?? []).map(placed).join('');

function useGlide(root: Node): number {
  const last = useRef({ key: '', at: 0, ms: 0 });
  const key = placed(root);
  const l = last.current;
  if (key !== l.key) {
    const at = Date.now();
    // patches that come together are one update; the first drawing appears where it is
    const together = l.at && at - l.at < TOGETHER;
    last.current = together
      ? { ...l, key }
      : { key, at, ms: l.at ? Math.max(SHORTEST, Math.min(LONGEST, at - l.at)) : 0 };
  }
  return reducedMotion() ? 0 : last.current.ms;
}

export function HostedSurface({
  tree,
  window,
  session,
  activate,
  label,
  pick,
}: {
  tree: TreeSnapshot;
  window: string;
  session: string;
  activate: Activate;
  label: string;
  pick?: (id: string) => void;
}) {
  // a script's window holding one drawing: the drawing is what is fitted
  const root: Node = tree.root ?? { id: '', widget: 'stack' };
  const only = root.children?.length === 1 ? root.children[0]! : undefined;
  const node = only?.widget === 'canvas' ? only : root;
  const box = node.props?.viewBox as number[] | undefined;
  const aspect = box?.[2] && box[3] ? box[2] / box[3] : 16 / 9;
  const ms = useGlide(node);
  const click = (e: MouseEvent<HTMLDivElement>): void => {
    const ship = (e.target as Element).closest('.mw-w-mud3d')?.getAttribute('data-node');
    if (ship) pick?.(ship);
  };
  return (
    <div
      className={`gp-surface${pick ? ' gp-picks' : ''}`}
      role="group"
      aria-label={label}
      onClick={click}
      style={{ '--gp-aspect': aspect, '--gp-glide': `${ms}ms` } as CSSProperties}
    >
      <GlideContext.Provider value={ms}>
        <NodeView node={node} tree={tree.id} window={window} session={session} activate={activate} />
      </GlideContext.Provider>
    </div>
  );
}
