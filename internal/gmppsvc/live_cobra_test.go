// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"bytes"
	"context"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"
)

// The gated live test (GMPP_LIVE_COBRA=1, GMPP_LIVE_COBRA_DIR=<game folder>, default
// ~/mush/CobraMUSH-Fspace/game): the whole adapter (identity, limiter, gate, capture through the
// console host) against the local game, read-only except for its own throwaway object
// GMPPTEST-<random>, destroyed by its exact dbref.

func liveGameDir(t *testing.T) string {
	if os.Getenv("GMPP_LIVE_COBRA") != "1" {
		t.Skip("set GMPP_LIVE_COBRA=1 to run against the local CobraMUSH")
	}
	dir := os.Getenv("GMPP_LIVE_COBRA_DIR")
	if dir == "" {
		home, _ := os.UserHomeDir()
		dir = filepath.Join(home, "mush", "CobraMUSH-Fspace", "game")
	}
	if _, err := os.Stat(filepath.Join(dir, "cobralaunch")); err != nil {
		t.Skip("no cobralaunch in " + dir)
	}
	return dir
}

func TestLiveCobraFetchFiveTracked(t *testing.T) {
	dir := liveGameDir(t)
	ctx := context.Background()
	tr, _, err := NewConsoleTransport(ctx, dir, "")
	if err != nil {
		t.Fatal(err)
	}
	id, _ := tr.Identity(ctx)
	t.Logf("identity: %s %s examine=%v exempt=%v server=%s", id.Account, id.Dbref, id.CanExamine, tr.Pace().Exempt, id.Server)
	if id.Dbref != "#1" || !id.CanExamine || !tr.Pace().Exempt {
		t.Errorf("identity of Root: %+v pace %+v", id, tr.Pace())
	}
	// five tracked objects: the first five things of an lsearch (read only)
	lines, err := tr.Capture(ctx, []string{"think GMPPLS:[extract(lsearch(all,type,thing),1,5)]"}, api.CaptureOpts{TimeoutMs: 20000})
	if err != nil {
		t.Fatal(err)
	}
	var objs []int64
	for _, l := range lines {
		if i := bytes.Index(l, []byte("GMPPLS:")); i >= 0 {
			for _, f := range strings.Fields(string(l[i+7:])) {
				var n int64
				if _, e := fmt.Sscanf(f, "#%d", &n); e == nil {
					objs = append(objs, n)
				}
			}
		}
	}
	if len(objs) != 5 {
		t.Fatalf("lsearch gave %v from %q", objs, lines)
	}
	fr, err := api.Fetch(ctx, tr, objs, api.FetchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("fetched %d of %d, %d bytes, problems %d, captures %d", len(fr.Fetched), len(fr.Requested), len(fr.Dump), len(fr.Problems), fr.Captures)
	if len(fr.Fetched) != 5 {
		t.Errorf("fetched %v problems %+v", fr.Fetched, fr.Problems)
	}
	if n := dumpNotes(fr.Dump); len(n) > 0 {
		t.Logf("notes: %v", n)
	}
	// no marker of the capturer leaks into the dump (no double framing)
	if bytes.Contains(fr.Dump, []byte("SQUATCAP-")) {
		t.Error("a capture marker leaked into the dump")
	}
}

// TestLiveCobraByteExactRoundTrip stores printable UTF-8 on a throwaway object (through the
// console, so raw bytes reach the game) and reads it back through the adapter: the bytes survive.
func TestLiveCobraByteExactRoundTrip(t *testing.T) {
	dir := liveGameDir(t)
	ctx := context.Background()
	tr, _, err := NewConsoleTransport(ctx, dir, "")
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("GMPPTEST-%d", rand.New(rand.NewSource(time.Now().UnixNano())).Intn(1000000))
	lines, err := tr.Capture(ctx, []string{"think GMPPNEW:[create(" + name + ")]"}, api.CaptureOpts{TimeoutMs: 20000})
	if err != nil {
		t.Fatal(err)
	}
	db := ""
	for _, l := range lines {
		if i := bytes.Index(l, []byte("GMPPNEW:")); i >= 0 {
			db = strings.TrimSpace(string(l[i+8:]))
		}
	}
	if !strings.HasPrefix(db, "#") {
		t.Fatalf("no dbref in %q", lines)
	}
	defer func() { // by the exact dbref, nothing else
		if _, err := tr.Capture(ctx, []string{"@nuke " + db}, api.CaptureOpts{TimeoutMs: 20000}); err != nil {
			t.Errorf("nuke %s: %v", db, err)
		}
	}()
	want := "caf\u00e9 \u20ac \U0001F600 \u00fc end"
	if _, err := tr.Capture(ctx, []string{"&RT " + db + "=" + want}, api.CaptureOpts{TimeoutMs: 20000}); err != nil {
		t.Fatal(err)
	}
	lines, err = tr.Capture(ctx, []string{"think GMPPRT:[get(" + db + "/RT)]"}, api.CaptureOpts{TimeoutMs: 20000})
	if err != nil {
		t.Fatal(err)
	}
	got := ""
	for _, l := range lines {
		if i := bytes.Index(l, []byte("GMPPRT:")); i >= 0 {
			got = string(l[i+7:])
		}
	}
	if got != want {
		t.Errorf("round trip: got %q want %q", got, want)
	}
}
