// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api/apitest"
)

const (
	mShip = "$+ship/status *:think [setq(0,get(%0/FUEL))][iff(lt(%q0,10),LOW FUEL,fuel is fine)]"
	mDesc = "A grey freighter, scarred by many landings, its cargo ramp half open and a faint hum from the engines."
	mOpen = "$+open *:@pemit %#=You pry the lid off the crate.;@trigger me/AFTER=%#"
	mAft  = "think the lid clatters on the floor [name(%0)]"
)

var matchFiles = map[string]string{
	"gmpp-project.json":      `{"roots":["main.mush"]}` + "\n",
	"main.mush":              "#include \"existing/existing.minc\"\n#include \"existing/ALL.mush\"\n",
	"existing/existing.minc": "#define SHIP_OBJ #10\n#define CRATE_OBJ #11\n",
	"existing/ALL.mush": "&CMD.STATUS SHIP_OBJ=" + mShip + "\n&DESCRIBE SHIP_OBJ=" + mDesc + "\n&FUEL SHIP_OBJ=100\n" +
		"&CMD.OPEN CRATE_OBJ=" + mOpen + "\n&AFTER CRATE_OBJ=" + mAft + "\n&WEIGHT CRATE_OBJ=40\n",
}

// shiftedGame has the project's two objects at #110 and #111 (the ship's command edited), other things at
// the project's own dbrefs.
func shiftedGame() *apitest.MUSH {
	m := apitest.New()
	m.Next = 10
	for _, n := range []string{"Decoy A", "Decoy B"} {
		d := m.Add(n, "THING", 1)
		m.Set(d, "NOTE", "unrelated")
	}
	m.Next = 110
	ship, crate := m.Add("Ship", "THING", 1), m.Add("Crate", "THING", 1)
	m.Set(ship, "CMD.STATUS", strings.Replace(mShip, "LOW FUEL", "FUEL LOW", 1))
	m.Set(ship, "DESCRIBE", mDesc)
	m.Set(ship, "FUEL", "100")
	m.Set(crate, "CMD.OPEN", mOpen)
	m.Set(crate, "AFTER", mAft)
	m.Set(crate, "WEIGHT", "40")
	m.Burst = 100000
	return m
}

func matchEnv(t *testing.T) (*liveEnv, *multiHost) {
	t.Helper()
	le := newLiveEnv(t)
	for p, c := range matchFiles {
		full := filepath.Join(le.dir, "sync", p)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mh := &multiHost{games: map[string]*apitest.MUSH{"shifted": shiftedGame()}, front: "shifted", order: []string{"shifted"}}
	le.svc.EnableLive(LiveOptions{Hub: NewHub(mh), CancelGrace: 300 * time.Millisecond, Emit: func(string, any) {}})
	return le, mh
}

func TestMatchAdoptThenStandingThroughTheMapping(t *testing.T) {
	le, mh := matchEnv(t)
	before := mh.games["shifted"].Snapshot()
	d := asMap(t, le.ok("gmpp.match", le.sproj(map[string]any{"session": "shifted", "id": "m1"})))
	if d["status"] != "done" {
		t.Fatalf("%v", d)
	}
	rep := asMap(t, d["match"])
	got := map[string]string{}
	for _, o := range rep["objects"].([]any) {
		om := asMap(t, o)
		got[om["project"].(string)] = om["game"].(string)
		if om["status"] != "matched" || om["auto"] != true {
			t.Errorf("%v", om)
		}
	}
	if got["#10"] != "#110" || got["#11"] != "#111" || rep["identity"] != false {
		t.Fatalf("%v", rep)
	}
	if mh.games["shifted"].Snapshot() != before || mh.games["shifted"].Effects != nil {
		t.Error("matching changed the game")
	}
	// adopt what the person confirmed
	ad := asMap(t, le.ok("gmpp.match.adopt", le.sproj(map[string]any{"session": "shifted", "game": "g1", "map": got})))
	if ad["status"] != "done" {
		t.Fatalf("%v", ad)
	}
	res := asMap(t, ad["adopted"])
	if res["ref"] != "games/g1/base" || res["objects"].(float64) != 2 || res["identity"] != false {
		t.Fatalf("%v", res)
	}
	g := asMap(t, asMap(t, le.ok("gmpp.games.get", le.sproj(map[string]any{"id": "g1"})))["game"])
	if asMap(t, g["map"])["#10"] != "#110" {
		t.Fatalf("profile %v", g)
	}
	// the project tracks its own dbrefs and the check reads the game through the mapping
	le.ok("gmpp.add", le.sproj(map[string]any{"objects": []string{"#10", "#11"}}))
	st := asMap(t, le.ok("gmpp.standing", le.sproj(map[string]any{"session": "shifted", "game": "g1", "id": "s1"})))
	if st["status"] != "done" {
		t.Fatalf("%v", st)
	}
	r := asMap(t, st["report"])
	notes := strings.Join(strs(r["notes"]), " ")
	if !strings.Contains(notes, "mapping") || r["trackedInNewData"].(float64) != 2 {
		t.Fatalf("standing: %v", r)
	}
	// the upload to a game with another numbering is refused, with the reason
	pl := asMap(t, le.ok("gmpp.upload.plan", le.sproj(map[string]any{"game": "g1"})))
	sched := asMap(t, pl["schedule"])
	found := false
	for _, p := range sched["problems"].([]any) {
		if asMap(t, p)["kind"] == "mapped-dbrefs" {
			found = true
		}
	}
	if !found {
		t.Fatalf("plan: %v", sched)
	}
}

func TestMatchAdoptNeedsAMapAndWritePermission(t *testing.T) {
	le, _ := matchEnv(t)
	if c := le.code("gmpp.match.adopt", le.sproj(map[string]any{"session": "shifted", "game": "g1", "map": map[string]string{}})); c != "bad-request" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.match", le.sproj(map[string]any{"session": "ghost"})); c != "no-session" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.match", le.sproj(map[string]any{"session": "shifted", "objects": []string{"zz"}})); c != "bad-request" {
		t.Fatal(c)
	}
}
