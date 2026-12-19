// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func readFile(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// The baseline calls over two open games: the project's own existing/ is taken as it is, a baseline of
// each game is read through its connection, and binding swaps existing/ without touching changes/.
func TestBaselineCreateSwapRestore(t *testing.T) {
	le, mh := syncEnv(t)
	sync := filepath.Join(le.dir, "sync")
	ownALL := readFile(t, filepath.Join(sync, "existing/ALL.mush"))
	own := readFile(t, filepath.Join(sync, "changes/ALL.mush"))

	// no store yet: a bind says so and changes nothing
	b := asMap(t, asMap(t, le.ok("gmpp.baseline.bind", le.sproj(map[string]any{"game": "space"})))["bind"])
	if b["outcome"] != "none" {
		t.Fatalf("%v", b)
	}
	st := asMap(t, le.ok("gmpp.baseline.status", le.sproj(map[string]any{"game": "space"})))
	if asMap(t, st["status"])["labeled"] != false || st["store"] != false {
		t.Fatalf("%v", st)
	}

	// Create baseline of "space" through its connection
	r := asMap(t, le.ok("gmpp.baseline.create", le.sproj(map[string]any{"session": "space", "game": "space", "objects": []string{"#10", "#11"}, "id": "c1"})))
	if r["status"] != "done" {
		t.Fatalf("%v", r)
	}
	cr := asMap(t, r["created"])
	bind := asMap(t, cr["bind"])
	if cr["outcome"] != "created" || cr["fetched"].(float64) != 2 || bind["shown"] != "space" || bind["previous"] != "default" || bind["savedPrevious"] != true {
		t.Fatalf("%v", cr)
	}
	spaceFiles := readFile(t, filepath.Join(sync, "existing/ALL.mush"))
	if spaceFiles == ownALL || !strings.Contains(spaceFiles, "#include") {
		t.Fatalf("existing/ALL.mush was not swapped:\n%s", spaceFiles)
	}
	if readFile(t, filepath.Join(sync, "changes/ALL.mush")) != own {
		t.Fatal("changes/ was touched")
	}
	if n := mh.games["dev"].Commands(); n != 0 {
		t.Errorf("the other game was read (%d commands)", n)
	}
	s := asMap(t, asMap(t, le.ok("gmpp.baseline.status", le.sproj(map[string]any{"game": "space"})))["status"])
	if s["labeled"] != true || s["game"] != "space" {
		t.Fatalf("%v", s)
	}

	// a second game: another connection, its own baseline
	mh.games["dev"].Set(10, "A", "devs own a")
	r = asMap(t, le.ok("gmpp.baseline.create", le.sproj(map[string]any{"session": "dev", "game": "dev", "objects": []string{"#10", "#11"}, "id": "c2"})))
	if asMap(t, asMap(t, r["created"])["bind"])["shown"] != "dev" {
		t.Fatalf("%v", r)
	}
	devText := readFile(t, filepath.Join(sync, "existing/objects/old-one.mush"))
	if !strings.Contains(devText, "devs own a") {
		t.Fatalf("dev's baseline is not in existing/")
	}
	// back to space, and to the project's own game: byte for byte
	b = asMap(t, asMap(t, le.ok("gmpp.baseline.bind", le.sproj(map[string]any{"game": "space"})))["bind"])
	if b["outcome"] != "switched" || strings.Contains(readFile(t, filepath.Join(sync, "existing/objects/old-one.mush")), "devs own a") {
		t.Fatalf("%v", b)
	}
	le.ok("gmpp.baseline.bind", le.sproj(map[string]any{"game": "default"}))
	if readFile(t, filepath.Join(sync, "existing/ALL.mush")) != ownALL {
		t.Fatal("the project's own existing/ did not come back")
	}

	// a hand edit is flagged, asks before it is lost, and can be restored
	le.ok("gmpp.baseline.bind", le.sproj(map[string]any{"game": "space"}))
	f := filepath.Join(sync, "existing/objects/old-one.mush")
	good := readFile(t, f)
	if err := os.WriteFile(f, []byte(strings.Replace(good, "orig a", "MINE", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	s = asMap(t, asMap(t, le.ok("gmpp.baseline.status", le.sproj(nil)))["status"])
	if len(s["edited"].([]any)) != 1 {
		t.Fatalf("%v", s)
	}
	b = asMap(t, asMap(t, le.ok("gmpp.baseline.bind", le.sproj(map[string]any{"game": "dev"})))["bind"])
	if b["outcome"] != "needs-choice" || b["shown"] != "space" {
		t.Fatalf("%v", b)
	}
	rs := asMap(t, le.ok("gmpp.baseline.restore", le.sproj(nil)))
	if len(rs["restored"].([]any)) != 1 || readFile(t, f) != good {
		t.Fatalf("%v", rs)
	}
	// compare: the baseline of dev moved once (nothing earlier) - no diff
	if d := asMap(t, le.ok("gmpp.baseline.compare", le.sproj(map[string]any{"game": "dev"}))); d["diff"] != nil {
		t.Fatalf("%v", d)
	}
}

// A game recognised as the one existing/ came from adopts the folder as it is: no file changes.
func TestBaselineAdoptExistingKeepsTheFiles(t *testing.T) {
	le, _ := syncEnv(t)
	sync := filepath.Join(le.dir, "sync")
	ownALL := readFile(t, filepath.Join(sync, "existing/ALL.mush"))
	le.ok("gmpp.baseline.bind", le.sproj(map[string]any{"game": "default"}))
	r := asMap(t, asMap(t, le.ok("gmpp.baseline.adoptExisting", le.sproj(map[string]any{"game": "localhost-4201", "name": "localhost:4201", "role": "reference"})))["adopted"])
	if r["game"] != "localhost-4201" || r["ref"] != "games/localhost-4201/base" {
		t.Fatalf("%v", r)
	}
	if readFile(t, filepath.Join(sync, "existing/ALL.mush")) != ownALL {
		t.Fatal("existing/ was rewritten")
	}
	st := asMap(t, le.ok("gmpp.baseline.status", le.sproj(map[string]any{"game": "localhost-4201"})))
	if asMap(t, st["status"])["game"] != "localhost-4201" || asMap(t, st["game"])["hasBaseline"] != true {
		t.Fatalf("%v", st)
	}
	if c := le.code("gmpp.baseline.adoptExisting", le.sproj(map[string]any{})); c != "bad-request" {
		t.Errorf("code %q", c)
	}
}
