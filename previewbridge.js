// SPDX-License-Identifier: GPL-3.0-or-later
// The preview host's stand-in for the Wails bridge (previewhost.go): window.go.main.App and window.runtime over a
// websocket, so frontend/src/api/wails.ts runs unchanged in a frame. It also answers the host's control requests
// (click, type, read the screen).
(() => {
  const base = location.pathname.replace(/[^/]*$/, '');
  const pending = new Map();
  const listeners = new Map();
  const queue = [];
  let ws = null;
  let next = 1;
  const open = () => {
    ws = new WebSocket(`ws://${location.host}${base}__preview/ws`);
    ws.onopen = () => {
      for (const m of queue.splice(0)) ws.send(m);
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.event) {
        for (const cb of [...(listeners.get(m.event) || [])]) {
          try {
            cb(...m.data);
          } catch (err) {
            console.error(err);
          }
        }
      } else if (m.ask) {
        Promise.resolve()
          .then(() => control(m.request))
          .catch((err) => ({ error: String((err && err.message) || err) }))
          .then((result) => ws.send(JSON.stringify({ reply: m.ask, result })));
      } else if (pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if ('error' in m) p.reject(m.error);
        else p.resolve(m.result);
      }
    };
  };
  open();
  const call = (method, args) =>
    new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      const m = JSON.stringify({ id, method, args });
      if (ws.readyState === 1) ws.send(m);
      else queue.push(m);
    });
  const App = new Proxy(
    {},
    { get: (_, m) => (typeof m === 'string' && m !== 'then' ? (...args) => call(m, args) : undefined) },
  );
  window.go = { main: { App } };
  const on = (name, cb) => {
    let set = listeners.get(name);
    if (!set) listeners.set(name, (set = new Set()));
    set.add(cb);
    return () => set.delete(cb);
  };
  const nothing = () => Promise.resolve(undefined);
  window.runtime = {
    EventsOn: on,
    EventsOnMultiple: on,
    EventsOnce: (name, cb) => {
      const off = on(name, (...a) => {
        off();
        cb(...a);
      });
      return off;
    },
    EventsOff: (...names) => names.forEach((n) => listeners.delete(n)),
    EventsEmit: () => {},
    BrowserOpenURL: () => {},
    ClipboardSetText: () => Promise.resolve(false),
    ClipboardGetText: () => Promise.resolve(''),
    WindowSetTitle: () => {},
    WindowGetSize: () => Promise.resolve({ w: innerWidth, h: innerHeight }),
    WindowGetPosition: () => Promise.resolve({ x: 0, y: 0 }),
    WindowIsMaximised: () => Promise.resolve(false),
    WindowIsFullscreen: () => Promise.resolve(false),
    WindowIsMinimised: () => Promise.resolve(false),
    WindowSetSize: nothing,
    WindowSetMinSize: nothing,
    WindowSetMaxSize: nothing,
    Environment: () => Promise.resolve({ platform: 'preview', buildType: 'production', arch: '' }),
  };
  // no window frame here: no room is kept for the traffic lights
  const style = document.createElement('style');
  style.textContent = 'html.mac-titlebar { --titlebar-inset: 0px; }';
  document.addEventListener('DOMContentLoaded', () => {
    document.head.appendChild(style);
    const root = document.documentElement;
    const strip = () => root.classList.contains('mac-titlebar') && root.classList.remove('mac-titlebar');
    strip();
    new MutationObserver(strip).observe(root, { attributes: true, attributeFilter: ['class'] });
  });

  const setTheme = async (id) => {
    const s = await call('GetSettings', []);
    if (s.theme === id) return;
    await call('SaveSettings', [{ ...s, theme: id }]);
    location.reload();
  };
  // the page that frames the preview picks its theme
  window.addEventListener('message', (e) => {
    if (e.source === window.parent && e.data && typeof e.data.wpmuPreviewTheme === 'string')
      void setTheme(e.data.wpmuPreviewTheme);
  });

  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const label = (el) =>
    (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ')
      .trim();
  const clickable = 'button, a, summary, select, input, textarea, [role=button], [role=menuitem], [role=tab], [role=option]';
  const find = (r) => {
    if (r.selector) return [...document.querySelectorAll(r.selector)].find(visible);
    const want = String(r.text || '').trim().toLowerCase();
    const all = [...document.querySelectorAll(clickable)].filter(visible);
    return (
      all.find((el) => label(el).toLowerCase() === want) || all.find((el) => label(el).toLowerCase().includes(want))
    );
  };
  const screen = () => ({
    text: document.body.innerText.slice(0, 20000),
    controls: [...new Set([...document.querySelectorAll(clickable)].filter(visible).map(label).filter(Boolean))].slice(0, 200),
  });
  const control = async (r) => {
    const settle = () => new Promise((done) => setTimeout(done, 400));
    if (r.op === 'screen') return screen();
    if (r.op === 'input') {
      const h = await call('Hello', []);
      const s = (h.sessions || []).find((x) => x.id === h.foreground) || (h.sessions || [])[0];
      await call('InputTyped', [s ? s.id : '', String(r.text || '')]);
      return { ok: true };
    }
    if (r.op === 'theme') {
      setTimeout(() => void setTheme(r.theme));
      return { ok: true };
    }
    if (r.op === 'click' || r.op === 'menu') {
      const steps = r.op === 'menu' ? r.path || [] : [r];
      for (const step of steps) {
        const el = find(typeof step === 'string' ? { text: step } : step);
        if (!el) return { error: `nothing to click for ${JSON.stringify(step)}`, ...screen() };
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
          el.dispatchEvent(new (type[0] === 'p' ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true }));
        el.click();
        await settle();
      }
      return screen();
    }
    return { error: `unknown op ${r.op}` };
  };
})();
