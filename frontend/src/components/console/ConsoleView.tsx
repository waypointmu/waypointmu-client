import { OutputPane } from '../output/OutputPane';
import { InputLine } from '../input/InputLine';
import { CONSOLE_ID, useUi } from '../../state/stores';
import { isWebApp } from '../../lib/host';

/**
 * The Console: the client's own screen, like a Home tab. It shows the start-up output (banner, library and startup.tf loading lines and their
 * errors), whatever scripts print with no world, and has a command line that runs TinyFugue commands with no world. It is the screen while no
 * world is open and always the first tab.
 */
export function ConsoleView() {
  return (
    <main className="console" aria-label="Home" data-testid="console">
      {/* The browser build has no Home sub-bar: Home's actions live in the single top bar. */}
      {!isWebApp() && (
        <div className="console-bar">
          <span className="console-title">Home</span>
          <span className="console-actions">
            <button type="button" className="primary" onClick={() => useUi.getState().openDialog('worlds')}>
              Worlds
            </button>
            <button type="button" onClick={() => useUi.getState().openDialog('quick')}>
              Quick connect
            </button>
          </span>
        </div>
      )}
      {/* the Home art (backdrop and hero) sits behind the output; brand.css hides it where it would cost contrast */}
      <div className="console-out brand-home">
        <OutputPane sessionId={CONSOLE_ID} />
      </div>
      {/* the same command window as a world's: History, Multi-line, the drag-resize handle (height saved) */}
      <InputLine sessionId={CONSOLE_ID} remoteEcho={false} />
    </main>
  );
}
