// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"strings"
	"testing"

	"github.com/waypointmu/gmpp/api/apitest"
)

// sameGame holds the project's two objects at the project's own numbers, as existing/ has them.
func sameGame(edit bool) *apitest.MUSH {
	m := apitest.New()
	m.Next = 10
	ship, crate := m.Add("Ship", "THING", 1), m.Add("Crate", "THING", 1)
	cmd := mShip
	if edit {
		cmd = "$+ship/status *:think nothing like the old one at all, a rewrite"
	}
	m.Set(ship, "CMD.STATUS", cmd)
	m.Set(ship, "DESCRIBE", mDesc)
	m.Set(ship, "FUEL", "100")
	m.Set(crate, "CMD.OPEN", mOpen)
	m.Set(crate, "AFTER", mAft)
	m.Set(crate, "WEIGHT", "40")
	m.Burst = 100000
	return m
}

func TestRecogniseCall(t *testing.T) {
	le, mh := matchEnv(t)
	mh.games["same"], mh.games["edited"] = sameGame(false), sameGame(true)
	for _, c := range []struct {
		session, class string
		identical      float64
	}{{"same", "original", 6}, {"edited", "close", 5}, {"shifted", "other", 0}} {
		before := mh.games[c.session].Snapshot()
		d := asMap(t, le.ok("gmpp.recognise", le.sproj(map[string]any{"session": c.session, "id": "r-" + c.session})))
		if d["status"] != "done" {
			t.Fatalf("%s: %v", c.session, d)
		}
		r := asMap(t, d["recognition"])
		if r["class"] != c.class || r["identical"].(float64) != c.identical || r["total"].(float64) != 6 {
			t.Errorf("%s: %v", c.session, r)
		}
		if len(r["objects"].([]any)) != 2 || !strings.Contains(r["summary"].(string), "existing/") {
			t.Errorf("%s: %v", c.session, r)
		}
		if mh.games[c.session].Snapshot() != before || mh.games[c.session].Effects != nil {
			t.Errorf("%s: recognising changed the game", c.session)
		}
	}
	if c := le.code("gmpp.recognise", le.sproj(map[string]any{"session": "ghost"})); c != "no-session" {
		t.Errorf("code %q", c)
	}
}
