// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/pkg/stdtest"
	"github.com/waypointmu/waypointmu/front/gui"
)

// registryApp is an App whose registry is the one in env (a fake, in a folder: no network).
func registryApp(t *testing.T, location, rootFile string) *App {
	t.Helper()
	t.Setenv("TFLIBDIR", "")
	t.Setenv("WPMU_REPOSITORY", location)
	t.Setenv("WPMU_REPOSITORY_ROOT", rootFile)
	dir := t.TempDir()
	cfg, err := config.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	a := &App{sec: secrets.NewMemory(), emitHook: func(string, any) {}}
	e, err := engine.New(engine.Options{Emit: gui.EmitFunc(func(string, any) {}), Version: "test", Home: t.TempDir(), DataDir: dir, NoRC: true})
	if err != nil {
		t.Fatal(err)
	}
	e.Start()
	t.Cleanup(e.Close)
	a.mu.Lock()
	a.eng, a.cfg = e, cfg
	a.mu.Unlock()
	return a
}

// RegistryPackages is the Package Manager's Browse list: the signed registry, each package once.
func TestRegistryPackagesBinding(t *testing.T) {
	r := stdtest.New(t)
	const targets = `"targets":[{"platform":"waypointmu-engine","versions":"*","sandbox":"enforced"}]`
	r.Add(`{"format":1,"id":"c/waypointmu/chatty","kind":"world","version":"1.0.0","title":"Chatty","scope":"world",`+targets+`,
		"attributes":{"waypointmu-client":{"widget":{"id":"chatty","name":"Chatty","region":"bottom"}}},
		"entries":[{"lang":"lua","file":"main.lua","priority":1}]}`, map[string]string{"main.lua": "-- x"})
	r.Add(`{"format":1,"id":"c/waypointmu/some-lib","kind":"library","version":"0.3.0","title":"Some library",`+targets+`,
		"provides":[{"id":"some","lang":"js","module":"some.js","version":"0.3.0"}]}`, map[string]string{"some.js": "export {}"})
	a := registryApp(t, r.Dir, r.RootFile)
	l, err := a.RegistryPackages()
	if err != nil {
		t.Fatal(err)
	}
	if len(l.Items) != 2 || l.Items[0].ID != "c/waypointmu/chatty" || !l.Items[0].Widget || l.Items[0].Kind != "package" ||
		l.Items[1].ID != "c/waypointmu/some-lib" || l.Items[1].Kind != "library" || l.Items[0].Installed {
		t.Fatalf("listing: %+v", l.Items)
	}
}

// A registry that cannot be reached is an error and an empty list, not a hang or a nil.
func TestRegistryPackagesBindingOffline(t *testing.T) {
	a := registryApp(t, filepath.Join(t.TempDir(), "gone"), "")
	if _, err := os.Stat(os.Getenv("WPMU_REPOSITORY")); err == nil {
		t.Fatal("the fake location exists")
	}
	l, err := a.RegistryPackages()
	if err == nil || l.Items == nil || len(l.Items) != 0 {
		t.Fatalf("offline: %+v %v", l, err)
	}
}

// A client that has not started (no engine) answers with an error, not a panic.
func TestRegistryPackagesBindingNotReady(t *testing.T) {
	a := &App{sec: secrets.NewMemory(), initErr: errNotReady}
	l, err := a.RegistryPackages()
	if err == nil || l.Items == nil {
		t.Fatalf("not ready: %+v %v", l, err)
	}
}

// RegistryItemDetail adds what only the archive tells (the permissions it asks for); an unknown id
// and a client that has not started are errors.
func TestRegistryItemDetailBinding(t *testing.T) {
	r := stdtest.New(t)
	const targets = `"targets":[{"platform":"waypointmu-engine","versions":"*","sandbox":"enforced"}]`
	r.Add(`{"format":1,"id":"c/waypointmu/chatty","kind":"world","version":"1.0.0","title":"Chatty","scope":"world",`+targets+`,
		"entries":[{"lang":"lua","file":"main.lua","priority":1}]}`, map[string]string{"main.lua": "-- x"})
	a := registryApp(t, r.Dir, r.RootFile)
	d, err := a.RegistryItemDetail("c/waypointmu/chatty")
	if err != nil || d.ID != "c/waypointmu/chatty" {
		t.Fatalf("detail: %+v %v", d, err)
	}
	if _, err := a.RegistryItemDetail("c/waypointmu/nope"); err == nil {
		t.Fatal("an unknown id answered")
	}
	if _, err := (&App{sec: secrets.NewMemory(), initErr: errNotReady}).RegistryItemDetail("x"); err == nil {
		t.Fatal("not ready answered")
	}
}
