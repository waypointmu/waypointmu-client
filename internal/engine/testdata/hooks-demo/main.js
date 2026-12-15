// A test fixture only: a global extension using the layout, world and quick hooks.
export async function start() {
  // a linked folder is asked, as any extension that is not shipped in the client
  if (!(await wpmu.perm.request("ui:worlds", "world fields and events")) || !(await wpmu.perm.request("ui:layout", "layouts"))) return;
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
