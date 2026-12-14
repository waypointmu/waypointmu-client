import type { EngineAPI } from './types';
import { MockEngine } from './mock';
import { WailsEngine, hasWails } from './wails';
import { host } from '../lib/host';

export * from './types';
export { MockEngine } from './mock';
export { WailsEngine, hasWails, openExternal } from './wails';

/**
 * The browser host (waypointmu-web) supplies its engine -> that; Wails runtime present ->
 * WailsEngine; otherwise (or ?mock=1) MockEngine. ?scenario=tf seeds a TinyFugue squatter.
 */
export function createEngine(search: string = window.location.search): EngineAPI {
  const forceMock = new URLSearchParams(search).get('mock') === '1';
  const h = host();
  if (!forceMock && h?.createEngine) return h.createEngine(MockEngine);
  if (!forceMock && hasWails()) return new WailsEngine();
  const scenario = new URLSearchParams(search).get('scenario') === 'tf' ? 'tf' : 'demo';
  return new MockEngine({ stream: true, streamIntervalMs: 1100, connectDelayMs: 500, scenario });
}
