// SPDX-License-Identifier: GPL-3.0-or-later

package attach

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/itsnotyoutoday/waypointmu/front/remote"
	"github.com/itsnotyoutoday/waypointmu/head"
	"github.com/itsnotyoutoday/waypointmu/pkg/mpkg"

	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// hostTarget is the engine's world runtime: it records what runs.
type hostTarget struct {
	mu     sync.Mutex
	loaded map[string]bool
}

func (h *hostTarget) Mudlet() bool { return true }
func (h *hostTarget) LoadMudlet(r mpkg.Record, _ *mpkg.Archive, _ bool) error {
	h.mu.Lock()
	h.loaded[r.Name] = true
	h.mu.Unlock()
	return nil
}
func (h *hostTarget) LoadWPK(mpkg.Record, []byte) error { return nil }
func (h *hostTarget) Unload(r mpkg.Record, _ bool) {
	h.mu.Lock()
	delete(h.loaded, r.Name)
	h.mu.Unlock()
}
func (h *hostTarget) Owned(owner string) map[string]int {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.loaded[strings.TrimPrefix(owner, "pkg:")] {
		return map[string]int{"windows": 3}
	}
	return nil
}
func (h *hostTarget) runs(name string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.loaded[name]
}

func mpackage(t *testing.T, name string) []byte {
	t.Helper()
	xml := `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE MudletPackage>
<MudletPackage version="1.001"><ScriptPackage><Script isActive="yes" isFolder="no"><name>s</name><script>x = 1</script><eventHandlerList/></Script></ScriptPackage></MudletPackage>`
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for n, c := range map[string]string{"config.lua": "mpackage = '" + name + "'\nversion = '1.2'", name + ".xml": xml} {
		w, _ := zw.Create(n)
		_, _ = w.Write([]byte(c))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// localPkgs is this computer's package manager (engine.Engine's role in the window).
type localPkgs struct{ m *mpkg.Manager }

func (l localPkgs) PackageList(world string) []engine.PkgInfo {
	var out []engine.PkgInfo
	for _, r := range l.m.List(world) {
		out = append(out, engine.PkgInfo{Name: r.Name, Title: r.Title(), Kind: r.Kind, Version: r.Version, Origin: r.Origin,
			Source: r.Source, Path: r.Path, Enabled: r.Enabled})
	}
	return out
}
func (l localPkgs) PackageForget(world, name string) (string, error) {
	var msg string
	var err error
	l.m.Uninstall(world, name, func(m string, e error) { msg, err = m, e })
	return msg, err
}

type yes struct{}

func (yes) Confirm(_ mpkg.Consent, f func(bool)) { f(true) }

// pairedRig is an engine that serves packages for its session "live" (world "Live") and a
// service paired with it as operator.
func pairedRig(t *testing.T) (*rig, *hostTarget, *Service, *window, string) {
	t.Helper()
	r := newRig(t)
	r.e.addSession("live")
	tgt := &hostTarget{loaded: map[string]bool{}}
	dir := t.TempDir()
	var m *mpkg.Manager
	if err := r.e.loop.Do(t.Context(), func() {
		m = mpkg.NewManager(mpkg.Options{DataDir: dir, Loop: r.e.loop, Target: func(string) mpkg.Target { return tgt }})
	}); err != nil {
		t.Fatal(err)
	}
	r.e.srv.Pkg = &remote.PkgHost{
		Manager: func() *mpkg.Manager { return m },
		World: func(s string) (string, bool) {
			return "Live", s == "live"
		},
		Session: func(string) string { return "live" },
		Hub:     func() *head.Hub { return r.e.hub },
		TempDir: func() string { return t.TempDir() },
	}
	cfg := &memConfig{}
	w := &window{}
	s := newService(t, cfg, w)
	pr, err := s.Pair(r.host, r.port, "Nexus", r.code(t), "wpmu")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Confirm(pr.ID, true); err != nil {
		t.Fatal(err)
	}
	id := Join(cfg.Squatters()[0].ID, "live")
	eventually(t, "attached", func() bool { _, ok := w.session(id); return ok })
	return r, tgt, s, w, id
}

// answer says yes to the engine's questions shown in the window until stop.
func answer(s *Service, w *window, stop chan struct{}) {
	for {
		select {
		case <-stop:
			return
		case <-time.After(5 * time.Millisecond):
		}
		for _, q := range s.PendingConsents() {
			_ = s.AnswerConsent(q.ID, true)
		}
	}
}

// The window's package operations for an attached world go to its engine: a dropped file installs
// there after the engine's question, shown in the window, is answered; the list, actions and
// "where" are the engine's; /package typed in the world answers in it.
func TestAttachedWorldPackagesAreTheEngines(t *testing.T) {
	_, tgt, s, w, id := pairedRig(t)
	wh := s.WhereFor(id)
	if !wh.Remote || wh.Host != "Nexus" || !wh.Supported || !wh.CanChange || !strings.Contains(wh.Text, "installs on Nexus") {
		t.Fatalf("where %+v", wh)
	}
	stop := make(chan struct{})
	defer close(stop)
	go answer(s, w, stop)
	msg, err := s.PackageInstallData(id, "GUIFlex.mpackage", mpackage(t, "GUIFlex"))
	if err != nil || !strings.Contains(msg, "Installed the Mudlet package GUIFlex") {
		t.Fatalf("install: %q %v", msg, err)
	}
	if !tgt.runs("GUIFlex") {
		t.Fatal("not running in the engine's world")
	}
	var asked engine.PkgConsent
	for _, d := range w.all("package.consent") {
		asked = d.(engine.PkgConsent)
	}
	if asked.ID < ConsentBase || asked.Host != "Nexus" || asked.HostWorld != "Live" || asked.World != id || asked.Warn == "" {
		t.Fatalf("question %+v", asked)
	}
	eventually(t, "packages event for the window's world", func() bool {
		for _, d := range w.all("packages") {
			if d.(map[string]any)["world"] == id {
				return true
			}
		}
		return false
	})
	l, err := s.PackageList(id)
	if err != nil || len(l) != 1 || l[0].Name != "GUIFlex" || l[0].Running["windows"] != 3 {
		t.Fatalf("list %+v %v", l, err)
	}
	if msg, err := s.PackageAction(id, "disable", "GUIFlex"); err != nil || tgt.runs("GUIFlex") {
		t.Fatalf("disable %q %v", msg, err)
	}
	if err := s.PackageCommand(id, "/package list"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "/package list answered in the world", func() bool {
		return strings.Contains(w.text(id), "GUIFlex") && strings.Contains(w.text(id), "on Nexus")
	})
	if _, err := s.PackageAction(id, "uninstall", "GUIFlex"); err != nil {
		t.Fatal(err)
	}
	if left := s.PackageLeft(id, "GUIFlex"); len(left) != 0 {
		t.Fatalf("left %v", left)
	}
}

// A package installed on this computer for an attached world (it never ran) is found, moved to
// the engine and its local copy removed.
func TestMisplacedPackageMovesToTheEngine(t *testing.T) {
	_, tgt, s, w, id := pairedRig(t)
	data := t.TempDir()
	local := localPkgs{mpkg.NewManager(mpkg.Options{DataDir: data, Asker: yes{}})}
	src := filepath.Join(t.TempDir(), "GUIFlex.mpackage")
	if err := os.WriteFile(src, mpackage(t, "GUIFlex"), 0o644); err != nil {
		t.Fatal(err)
	}
	var ierr error
	local.m.Install(mpkg.Request{World: id, Arg: src}, func(_ string, err error) { ierr = err })
	if ierr != nil {
		t.Fatal(ierr)
	}
	if ws := s.MisplacedWorlds(data); len(ws) != 1 || ws[0] != id {
		t.Fatalf("misplaced worlds %v (want %s)", ws, id)
	}
	if mp := s.Misplaced(local, id); len(mp) != 1 || mp[0].Name != "GUIFlex" {
		t.Fatalf("misplaced %+v", mp)
	}
	stop := make(chan struct{})
	defer close(stop)
	go answer(s, w, stop)
	msg, err := s.MoveToHost(local, id, "GUIFlex")
	if err != nil || !strings.Contains(msg, "copy on this computer was removed") {
		t.Fatalf("move %q %v", msg, err)
	}
	if !tgt.runs("GUIFlex") {
		t.Fatal("not running on the engine after the move")
	}
	if mp := s.Misplaced(local, id); len(mp) != 0 {
		t.Fatalf("still on this computer: %+v", mp)
	}
	if ws := s.MisplacedWorlds(data); len(ws) != 0 {
		t.Fatalf("misplaced worlds after the move %v", ws)
	}
	// a local world is never "misplaced"
	if mp := s.Misplaced(local, "Local World"); len(mp) != 0 {
		t.Fatalf("%+v", mp)
	}
}
