import { useUi } from '../state/stores';
import { useHelp } from './store';

/**
 * `/help` is a UI feature: it is recognised here, before text reaches the engine.
 * Returns the argument text ("" for a bare `/help`) or null when the line is not a help command.
 */
export function parseHelpCommand(line: string): string | null {
  const m = /^\s*\/help(?:\s+([\s\S]*?))?\s*$/i.exec(line);
  return m ? (m[1] ?? '').trim() : null;
}

interface HelpBindings {
  go?: { main?: { App?: { OpenHelpWindow?: (q: string) => Promise<void> }; HelpApp?: { Insert?: (t: string) => Promise<void> } } };
}
const bindings = (): HelpBindings => window as unknown as HelpBindings;

/** Open the help browser; `query` is what followed `/help` (empty opens the home page). In the app it is a
 * window of its own (movable, kept beside the game); without one (browser preview, tests) a dialog. */
export function openHelp(query = ''): void {
  const own = bindings().go?.main?.App?.OpenHelpWindow;
  if (own) {
    own(query).catch(() => {
      useHelp.getState().request(query);
      useUi.getState().openDialog('help');
    });
    return;
  }
  useHelp.getState().request(query);
  useUi.getState().openDialog('help');
}

export const INSERT_EVENT = 'squat:input-insert';
export interface InsertDetail {
  text: string;
  handled: boolean;
}

/** Ask the current session's input line to insert text at its cursor (never sends). False if none accepted it. */
export function insertIntoInput(text: string): boolean {
  // in the help window, an example goes to the main window's input line (never run)
  const remote = bindings().go?.main?.HelpApp?.Insert;
  if (remote) {
    void remote(text).catch(() => undefined);
    return true;
  }
  const detail: InsertDetail = { text, handled: false };
  window.dispatchEvent(new CustomEvent<InsertDetail>(INSERT_EVENT, { detail }));
  return detail.handled;
}
