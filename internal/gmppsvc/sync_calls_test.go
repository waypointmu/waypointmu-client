// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/api/apitest"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// multiHost holds several fake games at once, as a player with several worlds open: "front" is the one the
// player is looking at, and every call may name another.
type multiHost struct {
	mu    sync.Mutex
	games map[string]*apitest.MUSH
	front string
	order []string
}

func (h *multiHost) ref(id string) SessionRef {
	return SessionRef{ID: id, Name: strings.ToUpper(id[:1]) + id[1:], Host: id + ".example", Port: 4201, State: "connected"}
}
func (h *multiHost) Current() (SessionRef, error) { return h.Get(h.front) }
func (h *multiHost) Get(id string) (SessionRef, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.games[id]; !ok {
		return SessionRef{}, ErrNoSession
	}
	return h.ref(id), nil
}
func (h *multiHost) List() ([]SessionRef, string, error) {
	var out []SessionRef
	for _, id := range h.order {
		out = append(out, h.ref(id))
	}
	return out, h.front, nil
}
func (h *multiHost) Send(s, line string) error {
	return h.games[s].Send(context.Background(), []string{line})
}
func (h *multiHost) Capture(s string, req HostCapture, done func([]string, error)) {
	go func() {
		if len(req.Cmds) == 1 && strings.HasPrefix(req.Cmds[0], "think GMPPID:") {
			done([]string{"GMPPID:Wizard:#1:1:1:Fake 1.0"}, nil)
			return
		}
		lines, err := h.games[s].Capture(context.Background(), req.Cmds, api.CaptureOpts{TimeoutMs: int(req.Timeout / time.Millisecond)})
		var out []string
		for _, l := range lines {
			out = append(out, string(l))
		}
		done(out, err)
	}()
}

// syncGame is a game as the softcode tree describes it: #10 and #11 hold the original texts (a, b, z), and
// the objects the project creates (#20) exist when installed.
func syncGame(a, c string, installed bool) *apitest.MUSH {
	m := apitest.New()
	m.Next = 10
	o1 := m.Add("Old One", "THING", 1)
	o2 := m.Add("Old Two", "THING", 1)
	m.Set(o1, "A", a)
	m.Set(o1, "B", "orig b")
	if c != "" {
		m.Set(o1, "C", c)
	}
	m.Set(o2, "Z", "orig z")
	if installed {
		m.Next = 20
		m.Add("Made", "THING", 1)
	}
	m.Burst = 100000
	return m
}

var syncFiles = map[string]string{
	"gmpp-project.json": `{"roots":["main.mush"]}` + "\n",
	"main.mush": "#include \"created.minc\"\n" +
		"#include \"existing/existing.minc\"\n" +
		"#ifdef INSTALL\n&MADE NEWOBJ=made here\n#else\n" +
		"#ifdef WITH_EXISTING\n#include \"existing/ALL.mush\"\n#endif\n" +
		"#ifndef NO_CHANGES\n#include \"changes/ALL.mush\"\n#endif\n#endif\n",
	"created.minc":           "#define NEWOBJ #20\n",
	"existing/existing.minc": "#define OLDOBJ #10\n#define OTHER #11\n",
	"existing/ALL.mush":      "&A OLDOBJ=orig a\n&B OLDOBJ=orig b\n&Z #11=orig z\n",
	"changes/ALL.mush":       "&A OLDOBJ=new a\n&C OLDOBJ=new c\n",
}

// syncEnv is a live env whose project (in the folder "sync") has no tracked objects and whose host holds two
// games: "space" (in front, as installed from the original) and "dev" (a fresh game).
func syncEnv(t *testing.T) (*liveEnv, *multiHost) {
	t.Helper()
	le := newLiveEnv(t)
	for p, c := range syncFiles {
		full := filepath.Join(le.dir, "sync", p)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mh := &multiHost{games: map[string]*apitest.MUSH{"space": syncGame("orig a", "", true), "dev": syncGame("orig a", "", false)}, front: "space", order: []string{"space", "dev"}}
	le.svc.EnableLive(LiveOptions{Hub: NewHub(mh), CancelGrace: 300 * time.Millisecond, Emit: func(string, any) {}})
	return le, mh
}

func (le *liveEnv) sproj(extra map[string]any) map[string]any {
	m := map[string]any{"root": le.root, "dir": "sync"}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func strs(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

func TestSessionListBothGames(t *testing.T) {
	le, _ := syncEnv(t)
	d := asMap(t, le.ok("gmpp.session.list", nil))
	ss := d["sessions"].([]any)
	if len(ss) != 2 || d["current"] != "space" || asMap(t, ss[1])["host"] != "dev.example" {
		t.Fatalf("%v", d)
	}
}

// The whole of the Game tab with no tracked objects, call by call as the page makes them.
func TestFindObjectsThenCheckForChanges(t *testing.T) {
	le, mh := syncEnv(t)
	d := asMap(t, asMap(t, le.ok("gmpp.discover", le.sproj(nil)))["discovery"])
	objs := d["objects"].([]any)
	if len(objs) != 3 || d["new"].(float64) != 3 || d["tracked"].(float64) != 0 {
		t.Fatalf("%v", d)
	}
	var found []string
	for _, o := range objs {
		found = append(found, asMap(t, o)["object"].(string))
	}
	if strings.Join(found, " ") != "#10 #11 #20" {
		t.Fatalf("%v", found)
	}
	// nothing to check yet: the error the page turns into the guided step
	if c := le.code("gmpp.standing", le.sproj(map[string]any{"session": "space"})); c != "gmpp" {
		t.Fatalf("code %q", c)
	}
	a := asMap(t, le.ok("gmpp.add", le.sproj(map[string]any{"objects": []string{"#10", "#11"}})))
	if len(a["added"].([]any)) != 2 || len(a["objects"].([]any)) != 2 {
		t.Fatalf("%v", a)
	}
	// the project is built as the game is installed (the original texts, our changes over them)
	le.ok("gmpp.options.set", le.sproj(map[string]any{"patch": map[string]any{"addDefines": []string{"WITH_EXISTING"}}}))
	// check the chosen game, not the one in front: "dev" has our change in #10/A; "space" has the original
	for _, tc := range []struct{ session, a string }{{"space", "orig a"}, {"dev", "orig a"}} {
		mh.games[tc.session].Set(10, "A", tc.a)
	}
	mh.games["dev"].Set(10, "A", "devs own a")
	rep := asMap(t, le.ok("gmpp.standing", le.sproj(map[string]any{"session": "dev", "id": "s1"})))
	if rep["status"] != "done" {
		t.Fatalf("%v", rep)
	}
	var seen []string
	for _, ob := range asMap(t, rep["report"])["objects"].([]any) {
		for _, u := range asMap(t, ob)["units"].([]any) {
			um := asMap(t, u)
			if um["id"] == "#10/A" {
				if r, ok := um["remote"].(map[string]any); ok {
					seen = append(seen, r["text"].(string))
				}
				if um["standing"] != "conflict" {
					t.Errorf("the game changed what we changed: %v", um)
				}
			}
		}
	}
	if len(seen) != 1 || seen[0] != "devs own a" {
		t.Fatalf("the check read another game than the one chosen: %v\n%v", seen, rep["report"])
	}
	if n := mh.games["space"].Commands(); n != 0 {
		t.Errorf("the game in front was read (%d commands) for a check of another", n)
	}
	r := asMap(t, rep["report"])
	if r["role"] != "reference" || !strings.Contains(strings.Join(strs(r["notes"]), " "), "existing/") {
		t.Errorf("BASE should be the project's existing/ texts: %v %v", r["role"], r["notes"])
	}
	// the one the player is looking at has the original: our change still applies there
	rep = asMap(t, le.ok("gmpp.standing", le.sproj(map[string]any{"session": "space", "id": "s2"})))
	still := 0
	for _, ob := range asMap(t, rep["report"])["objects"].([]any) {
		for _, u := range asMap(t, ob)["units"].([]any) {
			if asMap(t, u)["standing"] == "still-applies" {
				still++
			}
		}
	}
	if still != 2 {
		t.Errorf("still-applies on space: %d\n%v", still, rep["report"])
	}
	if mh.games["space"].Commands() == 0 {
		t.Errorf("the check of space read nothing")
	}
}

func TestSuggestDefinesCall(t *testing.T) {
	le, mh := syncEnv(t)
	before := mh.games["space"].Snapshot()
	d := asMap(t, le.ok("gmpp.suggestDefines", le.sproj(map[string]any{"session": "space", "id": "sd1"})))
	if d["status"] != "done" {
		t.Fatalf("%v", d)
	}
	sg := asMap(t, d["suggestion"])
	if strings.Join(strs(sg["add"]), " ") != "NO_CHANGES WITH_EXISTING" || sg["role"] != "reference" || asMap(t, sg["created"])["exist"].(float64) != 1 {
		t.Fatalf("installed original game: %v", sg)
	}
	if mh.games["space"].Snapshot() != before || mh.games["space"].Effects != nil {
		t.Error("the probes changed the game")
	}
	// the other game is not installed: INSTALL, from the same project
	sg = asMap(t, asMap(t, le.ok("gmpp.suggestDefines", le.sproj(map[string]any{"session": "dev"})))["suggestion"])
	if !strings.Contains(strings.Join(strs(sg["add"]), " "), "INSTALL") || asMap(t, sg["created"])["exist"].(float64) != 0 {
		t.Fatalf("fresh game: %v", sg)
	}
	// putting it in force is gmpp.options.set, as the page does
	ch := asMap(t, le.ok("gmpp.options.set", le.sproj(map[string]any{"patch": map[string]any{"addDefines": []string{"WITH_EXISTING", "NO_CHANGES"}}})))
	if strings.Join(strs(ch["defines"]), " ") != "WITH_EXISTING NO_CHANGES" {
		t.Fatalf("%v", ch)
	}
	// a session that is not there
	if c := le.code("gmpp.suggestDefines", le.sproj(map[string]any{"session": "ghost"})); c != "no-session" {
		t.Fatal(c)
	}
	// a game profile keeps the defines that belong to it
	le.ok("gmpp.games.save", le.sproj(map[string]any{"game": map[string]any{"id": "space", "role": "reference", "defines": []string{"WITH_EXISTING", "NO_CHANGES"}}}))
	g := asMap(t, asMap(t, le.ok("gmpp.games.get", le.sproj(map[string]any{"id": "space"})))["game"])
	if strings.Join(strs(g["defines"]), " ") != "WITH_EXISTING NO_CHANGES" {
		t.Fatalf("%v", g)
	}
}

var _ = diskbridge.CodeGmpp
