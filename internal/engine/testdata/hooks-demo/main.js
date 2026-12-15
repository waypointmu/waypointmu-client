// A test fixture only: a global extension using the layout, world and quick hooks.
export async function start() {
  // a linked folder is asked, as any extension that is not shipped in the client
  if (!(await wpmu.perm.request("ui:worlds", "world fields and events")) || !(await wpmu.perm.request("ui:layout", "layouts"))) return;
  // Quick access and the menus: one item per saved layout, added and removed as layouts come and go
  if (await wpmu.perm.request("ui:client", "menu items and Quick access entries")) {
    const items = new Map();
    const sync = (world) => {
      const names = wpmu.ui.layouts.list({ world });
      for (const n of names) if (!items.has(n)) items.set(n, wpmu.ui.menu.add({ path: "Layouts/Apply " + n, tooltip: "apply " + n, onClick: () => wpmu.events.raise("demo.clicked", n) }).id);
      for (const [n, id] of items) if (!names.includes(n)) { wpmu.ui.menu.remove(id); items.delete(n); }
    };
    wpmu.events.on("layout.changed", (e) => sync(e.world));
  }
  wpmu.worlds.fields.register({ id: "layout", label: "Use layout", type: "select", help: "Applied when the world connects",
    options: () => ["", ...wpmu.ui.layouts.list({ world: wpmu.worlds.list()[0].name })] });
  wpmu.events.on("world.opened", (e) => {
    if (!wpmu.ui.layouts.list({ world: e.name }).includes("auto")) wpmu.ui.layouts.save("auto", { world: e.name });
  });
  wpmu.events.on("world.connected", (e) => {
    const want = wpmu.worlds.getField(e.name, "layout");
    if (want) wpmu.ui.layouts.load(want, { world: e.name });
    wpmu.events.raise("demo.connected", e.name, want);
  });
}
