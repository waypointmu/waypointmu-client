// The brand-menu sections client-level extensions own (wpmu.ui.menu.section), read at start and
// replaced by every "menu-sections" event.
import { useEffect, useState } from 'react';
import type { MenuSection } from '../../api/types';
import { useUi } from '../../state/stores';

export function useMenuSections(): MenuSection[] {
  const engine = useUi((s) => s.engine);
  const [sections, setSections] = useState<MenuSection[]>([]);
  useEffect(() => {
    if (!engine) return undefined;
    let live = true;
    let heard = false;
    const off = engine.on('menu-sections', (s) => {
      heard = true;
      setSections(s ?? []);
    });
    void engine
      .menuSections?.()
      .then((s) => live && !heard && setSections(s))
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, [engine]);
  return sections;
}
