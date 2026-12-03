// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/itsnotyoutoday/waypointmu/ui"
)

// TestLiveCmcpOps plays CMCP 0.2 against a real game with the engine's CMCP core and the cmcp-0.2
// presentation: WPMU_LIVE=127.0.0.1:4101:alice:test and WPMU_SCRIPTLIBS naming a folder with
// cmcp-0.2 (wpmu's testdata/libs, or ~/.wpmu/libs). It boards the Resolute and mans ops (the
// operations screen is mounted in the window manager), then gives the damage-team order through
// wpmu.cmcp.cmd and waits for the game's reply.
func TestLiveCmcpOps(t *testing.T) {
	spec := os.Getenv("WPMU_LIVE")
	if spec == "" || os.Getenv("WPMU_SCRIPTLIBS") == "" {
		t.Skip("WPMU_LIVE and WPMU_SCRIPTLIBS not set")
	}
	f := strings.Split(spec, ":")
	if len(f) < 4 {
		t.Fatalf("WPMU_LIVE=%q: want host:port:character:password", spec)
	}
	port, _ := strconv.Atoi(f[1])
	e, r := newEngine(t)
	if _, err := e.Connect(WorldSpec{Name: "live", Host: f[0], Port: port, DevHTTP: true, Character: f[2], Password: f[3]}); err != nil {
		t.Fatal(err)
	}
	wait := func(what string, d time.Duration, cond func() bool) {
		t.Helper()
		deadline := time.Now().Add(d)
		for !cond() {
			if time.Now().After(deadline) {
				t.Fatalf("timed out: %s\noutput:\n%s", what, r.dump())
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	state := func() (st string, active string) {
		_ = e.Do(func() {
			if e.sc != nil && e.sc.cm["live"] != nil {
				v := e.sc.cm["live"].View()
				st, active = v.State, v.Active+" "+v.Layout
			}
		})
		return
	}
	wait("CMCP ready", 15*time.Second, func() bool { s, _ := state(); return s == "ready" })
	for _, cmd := range []string{"unman", "board resolute", "man ops"} {
		e.Head().SendLine("live", cmd)
		time.Sleep(1500 * time.Millisecond)
	}
	wait("the operations console is the active context", 10*time.Second, func() bool { _, a := state(); return strings.Contains(a, "operations") })
	// the presentation mounted the console's screen: a tree of cmcp.* widgets in the "cmcp" screen
	wait("the operations screen mounted", 10*time.Second, func() bool {
		n := 0
		_ = e.Do(func() {
			for _, tr := range e.sc.trees.Snapshot("live").Trees {
				var walk func(x *ui.Node)
				walk = func(x *ui.Node) {
					if strings.HasPrefix(x.Widget, "cmcp.") {
						n++
					}
					for _, c := range x.Children {
						walk(c)
					}
				}
				walk(tr.Root)
			}
		})
		return n > 5
	})
	e.Head().SendLine("live", `/js wpmu.cmcp.cmd("dmg.assign", {team: 3, system: "Port_Nacelle"}).then(r => wpmu.log.info("dmg reply " + JSON.stringify(r)), e => wpmu.log.info("dmg refused " + e))`)
	wait("the reply to the damage-team order", 10*time.Second, func() bool { return r.has(`"cmd":"dmg.assign","id":1,"ok":true`) })
	e.Head().SendLine("live", "unman")
	time.Sleep(800 * time.Millisecond)
	t.Logf("transcript:\n%s", r.dump())
}
