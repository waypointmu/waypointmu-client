// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/itsnotyoutoday/waypointmu/lang/tf/boot"
)

// /addworld with no arguments opens the World manager on a new world, /listworlds -g on the list;
// with arguments both are TinyFugue's.
func TestWorldCommandsOpenTheWorldManager(t *testing.T) {
	e, r := newEngine(t)
	names := func() []string {
		var out []string
		for _, d := range r.named("dialog") {
			out = append(out, d.(map[string]any)["name"].(string))
		}
		return out
	}
	e.Exec("", "/addworld")
	eventually(t, r, "the add-world dialog", func() bool { return len(names()) == 1 })
	e.Exec("", "/listworlds -g")
	eventually(t, r, "the world manager", func() bool { return len(names()) == 2 })
	if n := names(); n[0] != DialogWorldsAdd || n[1] != DialogWorlds {
		t.Fatalf("dialogs %q", n)
	}
	e.Exec("", "/addworld -Ttiny mygame mud.example 4201")
	e.Exec("", "/listworlds")
	eventually(t, r, "TF's /listworlds", func() bool { return r.has("mud.example") })
	if n := names(); len(n) != 2 {
		t.Fatalf("TF's forms opened a dialog: %q", n)
	}
}

// tf-lib's stdlib.tf defines /addworld as a macro, which would win over the command: loading the
// library removes it (a player's own visible /addworld stays).
func TestStdlibAddworldIsAdopted(t *testing.T) {
	e, r := newEngine(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "stdlib.tf"), []byte("/def -i addworld = /echo stdlib addworld\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_ = e.Do(func() { e.loadStdlib(dir) })
	e.Exec("", "/addworld")
	eventually(t, r, "the add-world dialog", func() bool { return len(r.named("dialog")) == 1 })
	if r.has("stdlib addworld") {
		t.Fatal("stdlib's macro ran")
	}
	e.Exec("", "/def addworld = /echo mine")
	_ = e.Do(func() { e.adoptAddworld() })
	e.Exec("", "/addworld")
	eventually(t, r, "the player's macro", func() bool { return r.has("mine") })
}

// In the app cairn-tf's boot loads tf-lib with a plain /load, not loadStdlib: the worlds step that
// follows adopts stdlib's /addworld, so /addworld with no arguments still opens the World manager.
func TestStdlibAddworldAdoptedAtBootWorldsStep(t *testing.T) {
	e, r := newEngine(t)
	dir := t.TempDir()
	std := filepath.Join(dir, "stdlib.tf")
	if err := os.WriteFile(std, []byte("/def -i addworld = /echo stdlib addworld\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	e.Exec("", "/load "+std)
	_ = e.Do(func() { e.bootStep(boot.StepWorlds) })
	e.Exec("", "/addworld")
	eventually(t, r, "the add-world dialog", func() bool { return len(r.named("dialog")) == 1 })
	if r.has("stdlib addworld") {
		t.Fatal("stdlib's macro ran")
	}
}
