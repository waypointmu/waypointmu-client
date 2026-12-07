// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// extensions.go: the client extensions (Preferences > Extensions, /extensions): cmcp-0.2, wpmu-ui
// and any other extension in the library folders, each switched on or off in every world or per
// world, reloaded, or loaded from a development folder in place of the installed copy. The
// switches live in <data>/extensions.json (waypointmu pkg/mpkg), the file wpmu uses, so a switch
// set in either client holds in both.
//
// The client starts and stops the extensions itself: cmcp-0.2 is started per world when GMCP comes
// on (cmcp.go cmcpCanRun asks extEnabled); wpmu-ui is a library cmcp-0.2 and JavaScript packages
// import, so it runs wherever they do. Any other extension found is listed, but this client does
// not start it.

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/waypointmu/waypointmu/perm"
	"github.com/waypointmu/waypointmu/pkg"
	"github.com/waypointmu/waypointmu/pkg/mpkg"
)

// extensionIDs are the client extensions this client knows how to run.
var extensionIDs = []string{cmcpExtID, "wpmu-ui"}

var extensionAbout = map[string]string{
	cmcpExtID: "The CMCP 0.2 client: a game's CMCP screen (gauges, maps, panels) drawn above the text",
	"wpmu-ui": "The widget toolkit JavaScript and CMCP screens draw with",
}

// extensionPerms are the permissions this client gives a known extension, shown when its folder
// has no extension.json (a release installed from the registry carries only its code).
var extensionPerms = map[string][]string{
	cmcpExtID: {"gmcp:Cobra (per world)", "gmcp: the packages its game declares (automatic, per world, while CMCP runs)", "fetch: the game's packs and sounds"},
}

// notExtensions are libraries, not extensions.
var notExtensions = map[string]bool{"tf-lib": true, mudletLuaID: true}

// ExtView is one extension as Preferences > Extensions shows it (frontend contract: ExtView):
// mpkg.ExtInfo, the permissions its manifest declares, and whether this client starts it.
type ExtView struct {
	mpkg.ExtInfo
	Permissions []string `json:"permissions"`
	Starts      bool     `json:"starts"` // this client starts it (cmcp-0.2, wpmu-ui); false: listed only
	// Scopes are the scopes its manifest allows, the default first (mpkg.ExtManifest.Scopes; none
	// read: global).
	Scopes []string `json:"scopes,omitempty"`
	// Refused says why its manifest is refused (perm.CheckManifest); it is not started.
	Refused string `json:"refused,omitempty"`
}

// extSwitches reads the switches once; reloadExtSwitches picks up what wpmu changed.
func (e *Engine) extSwitches() *mpkg.ExtSwitches {
	if e.exts == nil {
		e.cmcpMigrate()
		e.exts = mpkg.LoadExtSwitches(e.data)
	}
	return e.exts
}

func (e *Engine) reloadExtSwitches() *mpkg.ExtSwitches {
	e.cmcpMigrate()
	e.exts = mpkg.LoadExtSwitches(e.data)
	return e.exts
}

// extEnabled reports whether extension id runs in world (its override, else the global switch).
func (e *Engine) extEnabled(world, id string) bool { return e.extSwitches().Enabled(world, id) }

// devLib is an extension's development folder when one is set and holds it.
func (e *Engine) devLib(id string) (string, bool) {
	d := e.extSwitches().Dev(id)
	if d == "" {
		return "", false
	}
	if fileExists(filepath.Join(d, id+".js")) {
		return d, true
	}
	return "", false
}

// ExtensionsCommand implements tf.Extensioner: /extensions in TinyFugue (on the loop).
func (e *Engine) ExtensionsCommand(world, args string) {
	mpkg.ExtensionsCommand(e.reloadExtSwitches(), extHost{e}, world, args, func(s string) { e.echoTo(e.sessions[world], "", s) })
}

// readExtManifest reads extension.json in dir or, for a waypointmu-libs checkout's <id>/files, its
// parent (mpkg.ReadExtManifest).
func readExtManifest(dir string) (mpkg.ExtManifest, bool) { return mpkg.ReadExtManifest(dir) }

// checkExtManifest is perm.CheckManifest for an extension (waypointmu 25 7.1, phase A): client-wide
// it may declare anything (its Client capabilities go to the client-level prompt); a jailed copy
// per world (its manifest's default scope is world) may not declare a cross-world capability nor
// process.
func checkExtManifest(m mpkg.ExtManifest) error {
	caps := make([]perm.Capability, 0, len(m.Permissions))
	for _, p := range m.Permissions {
		caps = append(caps, perm.Capability(strings.TrimSpace(p)))
	}
	kind := perm.Extension
	if sc := m.Scopes(); len(sc) > 0 && sc[0] == mpkg.ScopeWorld {
		kind = perm.WorldPkg
	}
	return perm.CheckManifest(kind, caps)
}

// extensionList is every extension id: the known ones, then any other in libs.lock, in a
// development folder or in $WPMU_SCRIPTLIBS whose folder holds <id>.js.
func (e *Engine) extensionList(lock pkg.LockFile) []string {
	seen := map[string]bool{}
	out := append([]string(nil), extensionIDs...)
	for _, id := range out {
		seen[id] = true
	}
	var more []string
	add := func(id, dir string) {
		if seen[id] || notExtensions[id] {
			return
		}
		if fileExists(filepath.Join(dir, id+".js")) || fileExists(filepath.Join(dir, "files", id+".js")) {
			seen[id] = true
			more = append(more, id)
		}
	}
	for id, le := range lock.Libs {
		add(id, le.Dir)
	}
	for id := range e.extSwitches().DevDir {
		if d := e.extSwitches().Dev(id); d != "" {
			add(id, d)
		}
	}
	if d := pkg.Override(e.data, "WPMU_SCRIPTLIBS"); d != "" {
		if ents, err := os.ReadDir(d); err == nil {
			for _, en := range ents {
				if en.IsDir() {
					add(en.Name(), filepath.Join(d, en.Name()))
				}
			}
		}
	}
	sort.Strings(more)
	return append(out, more...)
}

func sameDir(a, b string) bool {
	ra, _ := filepath.EvalSymlinks(a)
	rb, _ := filepath.EvalSymlinks(b)
	return ra != "" && ra == rb
}

// extensionViews lists the extensions for world ("" = no world). On the loop.
func (e *Engine) extensionViews(world string) []ExtView {
	sw := e.extSwitches()
	lock, _ := newLibs(e.data, "").Lock()
	var out []ExtView
	for _, id := range e.extensionList(lock) {
		v := ExtView{ExtInfo: mpkg.ExtInfo{ID: id, Description: extensionAbout[id], Global: sw.GlobalOn(id),
			Enabled: sw.Enabled(world, id), Grants: []string{}}, Permissions: []string{}}
		if world != "" {
			v.Override = sw.Override(world, id)
		}
		for _, k := range extensionIDs {
			v.Starts = v.Starts || k == id
		}
		if dev := sw.Dev(id); dev != "" {
			v.Dir, v.Source, v.Dev = dev, "development folder", true
		} else if d, ok := e.extDir(id, lock); ok {
			v.Dir, v.Source = d, "library folder"
			if o := pkg.Override(e.data, "WPMU_SCRIPTLIBS"); o != "" && strings.HasPrefix(d, o) {
				v.Source = "DEVELOPER folder, unchecked ($WPMU_SCRIPTLIBS)"
			}
			if le, ok := lock.Libs[id]; ok && sameDir(le.Dir, d) {
				v.Version, v.Signed, v.Signer, v.Source = le.Version, true, "library repository", "~/.wpmu/libs"
			}
		} else {
			v.Source = "not installed (Help > Libraries)"
		}
		if m, ok := readExtManifest(v.Dir); ok && v.Dir != "" {
			if v.Version == "" {
				v.Version = m.Version
			}
			if v.Description == "" {
				v.Description = strings.TrimSpace(m.Title + ": " + m.Summary)
				v.Description = strings.TrimPrefix(strings.TrimSuffix(v.Description, ":"), ": ")
			}
			v.Permissions = append(v.Permissions, m.Permissions...)
			v.Scopes = m.Scopes()
			if err := checkExtManifest(m); err != nil {
				v.Refused, v.Starts = err.Error(), false
			}
		} else if p, ok := extensionPerms[id]; ok {
			// an installed release carries no extension.json: what this client grants it
			v.Permissions = append(v.Permissions, p...)
		}
		if v.Dev && v.Version == "" {
			for _, le := range lock.Libs {
				if sameDir(le.Dir, v.Dir) {
					v.Version = le.Version // a development folder that is an installed release
				}
			}
		}
		e.extRuntime(world, &v)
		sort.Strings(v.Grants)
		out = append(out, v)
	}
	return out
}

// extDir finds an extension's installed folder: findLib for the known ones, else libs.lock or $WPMU_SCRIPTLIBS.
func (e *Engine) extDir(id string, lock pkg.LockFile) (string, bool) {
	if d, ok := findLib(e.data, id); ok {
		return d, true
	}
	if le, ok := lock.Libs[id]; ok && fileExists(filepath.Join(le.Dir, id+".js")) {
		return le.Dir, true
	}
	return "", false
}

// extRuntime fills in whether the extension runs in world, the grants it holds there and a note.
func (e *Engine) extRuntime(world string, v *ExtView) {
	sc := e.sc
	jsOff := e.jsDisabled(world)
	switch {
	case v.Refused != "":
		v.Note = "Not started: " + v.Refused + "."
	case !v.Starts:
		v.Note = "Listed only: this client does not start " + v.ID + "."
	case v.Dir == "":
		v.Note = v.ID + " is not installed."
	case world != "" && jsOff && v.Enabled:
		v.Note = "JavaScript is off in " + world + ", so no extension runs there."
	case v.ID == cmcpExtID && !v.Enabled && world != "":
		v.Note = "CMCP is off in " + world + ": no CMCP screen there."
	case v.ID == cmcpExtID && !v.Enabled:
		v.Note = "CMCP is off in every world without its own switch: no CMCP screen there."
	}
	if world == "" || sc == nil {
		return
	}
	switch v.ID {
	case cmcpExtID:
		v.Running = sc.cmcp[world] != nil
		if v.Running {
			for _, g := range sc.auto[world] {
				v.Grants = append(v.Grants, string(g)+" (automatic)")
			}
		}
	case "wpmu-ui":
		v.Running = v.Dir != "" && !jsOff && sc.rs != nil && (sc.cmcp[world] != nil || sc.console[world] != nil || len(sc.files[world]) > 0)
	}
	for _, g := range sc.pm.Remembered() {
		if g.Subject == v.ID && (g.World == world || g.World == "") {
			v.Grants = append(v.Grants, string(g.Cap))
		}
	}
}

type extHost struct{ e *Engine }

func (h extHost) Extensions(world string) []mpkg.ExtInfo {
	var out []mpkg.ExtInfo
	for _, v := range h.e.extensionViews(world) {
		out = append(out, v.ExtInfo)
	}
	return out
}

func (h extHost) ReloadExtension(world, id string) error {
	e := h.e
	switch id {
	case cmcpExtID, "wpmu-ui": // wpmu-ui is reloaded with what imports it
	default:
		return errUnknownExt(id)
	}
	for _, s := range append([]*session(nil), e.order...) {
		name := s.id()
		if world != "" && !strings.EqualFold(name, world) {
			continue
		}
		if e.sc != nil && (s.cmcpJS || e.sc.cmcp[name] != nil) {
			e.cmcpStop(name, "reload")
			e.cmcpResume(s)
		}
	}
	return nil
}

// ExtensionSwitched applies a switch made by /extensions, the Extensions page or /package (which
// wrote it through its own view of the switches, so this one is read again): cmcp-0.2 declares CMCP
// to a connected world with Core.Supports.Add (cmcpResume) or withdraws it (cmcpStop).
func (h extHost) ExtensionSwitched(world, id string, on bool) {
	e := h.e
	e.reloadExtSwitches()
	if id != cmcpExtID {
		return
	}
	for _, s := range append([]*session(nil), e.order...) {
		name := s.id()
		if world != "" && !strings.EqualFold(name, world) {
			continue
		}
		if !e.extEnabled(name, id) {
			e.cmcpStop(name, "extension off")
		} else {
			e.cmcpResume(s)
		}
	}
}

type errUnknownExt string

func (e errUnknownExt) Error() string {
	return "no extension " + string(e) + " this client starts (" + strings.Join(extensionIDs, ", ") + ")"
}

// ---- the window's Extensions page

// Extensions lists the extensions for world (a session name, "" = all worlds).
func (e *Engine) Extensions(world string) []ExtView {
	out := []ExtView{}
	_ = e.Do(func() {
		e.reloadExtSwitches()
		out = append(out, e.extensionViews(world)...)
	})
	return out
}

// SetExtension switches extension id in world ("" = every world): state "on", "off", or
// "default" (the world follows the global switch again).
func (e *Engine) SetExtension(world, id, state string) error {
	var err error
	_ = e.Do(func() {
		sw := e.reloadExtSwitches()
		switch state {
		case "on", "off":
			err = sw.Set(world, id, state == "on")
		case "default":
			if world == "" {
				err = errors.New("the global switch has no default")
				return
			}
			err = sw.Clear(world, id)
		default:
			err = errors.New("extension state " + state + ": want on, off or default")
		}
		if err == nil {
			extHost{e}.ExtensionSwitched(world, id, sw.Enabled(world, id))
			e.emitOnce("", "extensions", map[string]any{"id": id})
		}
	})
	return err
}

// ReloadExtension stops and starts an extension in world ("" = every world): a development
// folder's edits take effect.
func (e *Engine) ReloadExtension(world, id string) error {
	var err error
	_ = e.Do(func() {
		e.reloadExtSwitches()
		err = extHost{e}.ReloadExtension(world, id)
		if err == nil {
			e.echo("% " + id + " reloaded.")
			e.emitOnce("", "extensions", map[string]any{"id": id})
		}
	})
	return err
}

// SetExtensionDev loads an extension from dir in place of its installed copy ("" = the
// installed copy again), and reloads it where it runs.
func (e *Engine) SetExtensionDev(id, dir string) error {
	var err error
	_ = e.Do(func() {
		sw := e.reloadExtSwitches()
		if dir != "" && !fileExists(filepath.Join(dir, id+".js")) {
			if fileExists(filepath.Join(dir, "files", id+".js")) {
				dir = filepath.Join(dir, "files")
			} else {
				err = errors.New(dir + " does not hold " + id + ".js")
				return
			}
		}
		if err = sw.SetDev(id, dir); err != nil {
			return
		}
		if dir == "" {
			e.echo("% " + id + " loads from its installed copy again.")
		} else {
			e.echo("% " + id + " now loads from " + sw.Dev(id) + ": a DEVELOPMENT copy, unsigned and unchecked.")
		}
		_ = extHost{e}.ReloadExtension("", id)
		e.emitOnce("", "extensions", map[string]any{"id": id})
	})
	return err
}
