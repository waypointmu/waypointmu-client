import { useEffect } from 'react';
import type { ClientTheme, EngineAPI } from '../api/types';
import { clientTheme, findTheme, useThemeVersion } from '../themes';
import { useSessions, useSettings, useUi } from './stores';

/** Keep the worlds' packages told which theme they are shown in: the All worlds theme, or their world's own. */
export function usePublishTheme(engine: EngineAPI): void {
  const all = useSettings((s) => s.settings.theme);
  const version = useThemeVersion((s) => s.version);
  const worlds = useUi((s) => s.worlds);
  // the tabs and their worlds, as one string: other session changes (unread, lines) don't republish
  const tabs = useSessions((s) =>
    JSON.stringify(Object.values(s.sessions).map((x) => [x.id, x.worldId ?? ''])),
  );
  useEffect(() => {
    const by: Record<string, ClientTheme> = {};
    for (const [id, worldId] of JSON.parse(tabs) as [string, string][]) {
      const own = worlds.find((w) => w.id === worldId)?.theme;
      if (own) by[id] = clientTheme(findTheme(own));
    }
    void engine.setClientThemes?.(clientTheme(findTheme(all)), by).catch(() => undefined);
  }, [engine, all, version, worlds, tabs]);
}
