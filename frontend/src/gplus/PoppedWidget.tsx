// The page of a widget's own window: the one widget, from the main window's stream.
import { StrictMode, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GpNodeView, drawingAspect } from '../../packages/model-view/src/gplus';
import { lockWindow } from './aspect';
import type { GplusView, GpEvent } from '../api/gplus';
import { useGplus } from './store';
import { RemoveButton } from './RemoveButton';
import '../../packages/model-view/src/model.css';
import '../../packages/model-view/src/gplus/gplus.css';
import './gplus.css';

export interface PoppedApp {
  GplusState(): Promise<GplusView>;
  GplusActivate(e: GpEvent): Promise<void>;
  GplusRemove(): Promise<void>;
  SetWindowTitle?(title: string): Promise<void>;
}

interface Runtime {
  EventsOn(event: string, cb: (...data: unknown[]) => void): () => void;
}

export function PoppedWidget({ app, session, widget, title }: { app: PoppedApp; session: string; widget: string; title: string }) {
  const screens = useGplus((s) => s.by[session]);
  const w = screens?.model.widgets?.find((x) => x.id === widget);
  const name = w?.name || title;
  const ref = useRef<HTMLElement>(null);
  const aspect = w?.content && !w.unavailable ? drawingAspect(w.content, screens?.frames ?? {}) : undefined;
  useEffect(() => (aspect && ref.current ? lockWindow(ref.current, aspect) : undefined), [aspect]);
  useEffect(() => {
    document.title = name;
    void app.SetWindowTitle?.(name)?.catch(() => undefined);
  }, [app, name]);
  return (
    <section ref={ref} className="gpf-popped" aria-label={name}>
      {w && (
        <header className="gpf-title">
          <span className="gpf-name">{name}</span>
          <RemoveButton w={w} remove={() => void app.GplusRemove().catch(() => undefined)} />
        </header>
      )}
      <div className={`gpf-content${w?.unavailable ? ' gp-unavailable' : ''}`} style={w?.textSize ? { fontSize: w.textSize } : undefined}>
        {w?.unavailable && <p className="gp-why">{w.unavailable}</p>}
        {w?.content ? (
          <GpNodeView node={w.content} frames={screens?.frames ?? {}} activate={(e) => void app.GplusActivate(e).catch(() => undefined)} />
        ) : (
          <p className="gp-why">{name}</p>
        )}
      </div>
    </section>
  );
}

export function startPoppedWidget(app: PoppedApp, info: { session: string; window: string; title: string }): void {
  const rt = (window as unknown as { runtime: Runtime }).runtime;
  const whole = (): void => void app.GplusState().then((v) => useGplus.getState().apply(v)).catch(() => undefined);
  rt.EventsOn('gplus.model', (...d: unknown[]) => {
    const v = d[0] as GplusView;
    if (v.session === info.session && !useGplus.getState().apply(v)) whole();
  });
  whole();
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <div className="app" style={{ height: '100vh' }}>
        <PoppedWidget app={app} session={info.session} widget={info.window.slice('gplus:'.length)} title={info.title} />
      </div>
    </StrictMode>,
  );
}
