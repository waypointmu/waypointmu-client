// SPDX-License-Identifier: GPL-3.0-or-later
// A "mud3d" node's 3D view (the engine's "scene" prop) in a running package's window: drawn by wp-mudart-render in
// WebGL, else the engine's own picture. The data is the engine's, from the same server as its pictures (mud3d.go).
import { useEffect, useRef, type CSSProperties } from 'react';
import type { ModelHost } from '../../packages/model-view/src';
import { Mud3deGL } from 'wp-mudart-render/mud3deGL';
import { mountNodeScene, type NodeSceneMount } from 'wp-mudart-render/nodeScene';
import type { NodeScene } from 'wp-mudart-render/nodeSceneData';

function Canvas({ scene }: { scene: NodeScene }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const mount = useRef<NodeSceneMount | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    mount.current = mountNodeScene(ref.current);
    return () => { mount.current?.dispose(); mount.current = null; };
  }, []);
  useEffect(() => { mount.current?.update(scene); }, [scene]);
  return <canvas ref={ref} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
}

/** The URL of the engine's picture of a node, at a given width: "mud3d/<picture>" with w set, whether or not the
 * picture already carries a query. */
export function pictureSrc(picture: string, width = 1280): string {
  const url = new URL(`mud3d/${picture}`, 'http://app/');
  url.searchParams.set('w', String(width));
  return url.pathname.slice(1) + url.search;
}

export const renderScene3d: NonNullable<ModelHost['renderWidget']> = ({ node }, base) => {
  const scene = node.props?.scene as NodeScene | undefined;
  if (node.widget !== 'mud3d' || !scene?.parts) return undefined;
  const style: CSSProperties = { position: 'relative', aspectRatio: 'auto', width: '100%', height: '100%', minHeight: 180, flex: 1, ...base.style };
  const picture = String(node.props?.picture ?? '');
  return (
    <div {...base} key={node.id} style={style} role="img" aria-label={base['aria-label'] ?? String(node.props?.alt ?? '3D view')}>
      {Mud3deGL.supported() ? <Canvas scene={scene} />
        : <img src={pictureSrc(picture)} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />}
    </div>
  );
};
