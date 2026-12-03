// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/itsnotyoutoday/gtfparser"
	sharedhelp "github.com/itsnotyoutoday/waypointmu/help"
)

// frontendHelp is the window's help folder, from this package.
const frontendHelp = "../../frontend/src/help"

// The window's copy of the shared help topics (frontend/src/help/shared, made by `make help-sync`) is exactly the
// topics of the help module version in go.mod: the help is one source for both clients.
func TestSharedHelpCopyMatchesTheModule(t *testing.T) {
	want := map[string][]byte{}
	err := fs.WalkDir(sharedhelp.Files(), "topics", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(sharedhelp.Files(), p)
		want[p] = b
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(frontendHelp, "shared")
	got := map[string][]byte{}
	err = filepath.WalkDir(filepath.Join(dir, "topics"), func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		b, err := os.ReadFile(p)
		got[filepath.ToSlash(rel)] = b
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	for p, b := range want {
		if g, ok := got[p]; !ok {
			t.Errorf("%s is missing from the window's copy: run make help-sync", p)
		} else if string(g) != string(b) {
			t.Errorf("%s differs from the help module: run make help-sync", p)
		}
	}
	for p := range got {
		if _, ok := want[p]; !ok {
			t.Errorf("%s is not in the help module: run make help-sync", p)
		}
	}
	names, err := os.ReadFile(filepath.Join(dir, "tf-manual-topics.txt"))
	if err != nil || strings.Join(strings.Fields(string(names)), " ") == "" {
		t.Errorf("no copy of the TinyFugue manual's topic names: run make help-sync (%v)", err)
	}
}

// Every command the engine's interpreter accepts has a page in the window's help: `/help name` opens it.
func TestEveryCommandHasAHelpPage(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(frontendHelp, "generated", "topics.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Commands map[string]string `json:"commands"`
		Topics   []struct {
			ID   string `json:"id"`
			Body string `json:"body"`
		} `json:"topics"`
	}
	if err := json.Unmarshal(b, &file); err != nil {
		t.Fatal(err)
	}
	body := map[string]string{}
	for _, tp := range file.Topics {
		body[tp.ID] = tp.Body
	}
	e, _ := newEngine(t)
	var names []string
	if err := e.Do(func() { names = commandNames(t, e.in) }); err != nil {
		t.Fatal(err)
	}
	for _, n := range names {
		id, ok := file.Commands[strings.ToLower(n)]
		if !ok {
			t.Errorf("/%s has no help page", n)
			continue
		}
		if !strings.Contains(body[id], "/"+n) {
			t.Errorf("/%s: its page %s does not mention it", n, id)
		}
	}
}

// commandNames reads the interpreter's command table: every command a line starting with / can run,
// builtins and the ones this client and the engine registered.
func commandNames(t *testing.T, in *gtfparser.Interp) []string {
	t.Helper()
	v := reflect.ValueOf(in).Elem().FieldByName("cmds")
	if !v.IsValid() || v.Kind() != reflect.Map {
		t.Fatal("cannot read the interpreter's command table (gtfparser.Interp.cmds); update commandNames")
	}
	var out []string
	for _, k := range v.MapKeys() {
		out = append(out, k.String())
	}
	sort.Strings(out)
	if len(out) < 150 {
		t.Fatalf("only %d commands", len(out))
	}
	return out
}
