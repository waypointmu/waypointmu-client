import { useContext, useEffect, useReducer } from 'react';
import { HostContext } from '../host';

const PICTURE = /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i;

/** A prop naming a picture as a URL that can be shown: a data URL as it is, a package path through
 * the host. Asks again for a while when the host is still fetching it. */
export function useImage(session: string, src: unknown): string | undefined {
  const host = useContext(HostContext);
  const [tries, again] = useReducer((n: number) => n + 1, 0);
  const path = typeof src === 'string' ? src : '';
  const url = !path ? undefined : PICTURE.test(path) ? path : host.resolveImage?.(session, path);
  const waiting = !!path && !url && !PICTURE.test(path) && !!host.resolveImage && tries < 20;
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setTimeout(again, 100 + tries * 50);
    return () => clearTimeout(t);
  }, [waiting, tries]);
  return url?.replace(/["\\\n]/g, encodeURIComponent);
}
