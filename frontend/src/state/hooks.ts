import { useMemo } from 'react';
import { findTheme, useThemeVersion } from '../themes';
import type { Theme } from '../themes';
import type { RenderOptions, RenderTheme } from '../lib/runs';
import { useSessions, useSettings, useUi } from './stores';

export function useTheme(): Theme {
  const all = useSettings((s) => s.settings.theme);
  // the world in front may have a theme of its own (Preferences > This world)
  const worldId = useSessions((s) => (s.fg ? s.sessions[s.fg]?.worldId : undefined));
  const own = useUi((s) => s.worlds.find((w) => w.id === worldId)?.theme);
  const id = own || all;
  const version = useThemeVersion((s) => s.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => findTheme(id), [id, version]);
}

export function useRenderTheme(): RenderTheme {
  const t = useTheme();
  return useMemo(() => ({ fg: t.fg, bg: t.bg, ansi: t.ansi }), [t]);
}

export function useRenderOptions(): RenderOptions {
  const boldAsBright = useSettings((s) => s.settings.boldAsBright);
  const minContrast = useSettings((s) => s.settings.minContrast);
  const linkify = useSettings((s) => s.settings.linkify);
  return useMemo(() => ({ boldAsBright, minContrast, linkify }), [boldAsBright, minContrast, linkify]);
}
