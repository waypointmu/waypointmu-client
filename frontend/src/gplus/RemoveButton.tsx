// The × the client draws on every placed widget (never a package). A locked widget's is disabled:
// it says how to unlock instead of removing.
import type { GpWidget } from '../../packages/model-view/src/gplus';
import { useUi } from '../state/stores';

export function RemoveButton({ w, remove }: { w: GpWidget; remove: () => void }) {
  const why = `${w.name} is locked: unlock it in its ⋯ menu to remove it`;
  return (
    <button
      type="button"
      className="gpf-x"
      aria-label={`Remove ${w.name}`}
      aria-disabled={w.locked || undefined}
      title={
        w.locked
          ? why
          : w.pinned
            ? `Remove ${w.name} and unpin it from every place (add it back from Layout)`
            : `Remove ${w.name} (add it back from Layout)`
      }
      onClick={(e) => {
        if (w.locked) {
          useUi.getState().toast('info', why);
          return;
        }
        // by keyboard the button goes with the widget: the focus goes on to Undo
        if (e.detail === 0) {
          setTimeout(() => document.querySelector<HTMLElement>('.gpf-undo button')?.focus(), 150);
        }
        remove();
      }}
    >
      ×
    </button>
  );
}
