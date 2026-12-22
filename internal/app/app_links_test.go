// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/front/remote"
	"github.com/waypointmu/waypointmu/swp/proto"
	"github.com/waypointmu/waypointmu/swp/wire"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

// appBook is the fake relay's world book: records with ids, puts and deletes told to every window.
type appBook struct {
	host   *remote.WorldsHost
	mu     sync.Mutex
	worlds map[string]wire.RelayWorld
	rev    uint64
}

func (b *appBook) Worlds() wire.WorldsList {
	b.mu.Lock()
	defer b.mu.Unlock()
	l := wire.WorldsList{Rev: b.rev}
	for _, w := range b.worlds {
		l.Worlds = append(l.Worlds, w)
	}
	return l
}

func (b *appBook) EditWorld(e remote.WorldEdit) (remote.WorldEditResult, error) {
	b.mu.Lock()
	b.rev++
	var ch wire.WorldsChange
	switch e.Op {
	case wire.WorldsOpPut:
		w := e.World
		b.worlds[w.Name] = w
		ch = wire.WorldsChange{Op: e.Op, Name: w.Name, World: &w, Author: e.Author, Rev: b.rev}
	case wire.WorldsOpDelete:
		name := e.Name
		for n, w := range b.worlds {
			if e.ID != "" && w.ID == e.ID {
				name = n
			}
		}
		delete(b.worlds, name)
		ch = wire.WorldsChange{Op: e.Op, Name: name, Author: e.Author, Rev: b.rev}
	}
	b.mu.Unlock()
	b.host.Changed(ch)
	return remote.WorldEditResult{Change: ch}, nil
}

func holderMod(id string) relayMod {
	return func(_ *fakeRelay, c *wire.ServerConfig) { c.HolderID = id }
}

func bookMod(recs map[string]string) relayMod { // name -> record id
	return func(f *fakeRelay, _ *wire.ServerConfig) {
		b := &appBook{worlds: map[string]wire.RelayWorld{}, rev: 1}
		for n, id := range recs {
			b.worlds[n] = wire.RelayWorld{TFWorld: proto.TFWorld{Name: n, Host: n + ".example", Port: "4000", Rev: 1}, ID: id}
		}
		f.book = b
	}
}

type evRec struct {
	name string
	data any
}

type evlog struct {
	mu  sync.Mutex
	evs []evRec
}

func (l *evlog) add(name string, data any) {
	l.mu.Lock()
	l.evs = append(l.evs, evRec{name, data})
	l.mu.Unlock()
}

func (l *evlog) all(name string) []any {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []any
	for _, e := range l.evs {
		if e.name == name {
			out = append(out, e.data)
		}
	}
	return out
}

func capture(a *App) *evlog {
	l := &evlog{}
	a.mu.Lock()
	a.emitHook = l.add
	a.mu.Unlock()
	return l
}

func linkOf(t *testing.T, a *App, world string) (attach.LinkInfo, bool) {
	t.Helper()
	ls, err := a.RelayLinks()
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range ls {
		if l.LocalWorldID == world {
			return l, true
		}
	}
	return attach.LinkInfo{}, false
}

func saveVia(t *testing.T, a *App, w config.World) config.World {
	t.Helper()
	cfg, _ := a.config()
	saved, err := cfg.SaveWorld(w)
	if err != nil {
		t.Fatal(err)
	}
	return saved
}

// pairAgain pairs the app with the fake relay once more (a new code) and confirms it.
func pairAgain(t *testing.T, a *App, f *fakeRelay, name string) {
	t.Helper()
	code, _, err := f.as.NewPairingRole(0, "admin")
	if err != nil {
		t.Fatal(err)
	}
	pr, err := a.PairSquatter(f.host, f.port, name, code, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := a.ConfirmSquatter(pr.ID, true); err != nil {
		t.Fatal(err)
	}
}

func relayIDs(t *testing.T, a *App) []string {
	t.Helper()
	qs, _ := a.ListSquatters()
	var ids []string
	for _, q := range qs {
		ids = append(ids, q.ID)
	}
	return ids
}

// The relay's holder id is recorded; pairing the same relay again, or forgetting it and pairing it
// again, is the same relay entry (its sq id), and its links come back.
func TestHolderIDRelinkOnPairing(t *testing.T) {
	a, f, id := relayAppWith(t, func(string, any) {}, holderMod("holder-H"), func(f *fakeRelay, _ *wire.ServerConfig) { f.recID = "r-hub" })
	relay, _, _ := attach.Split(id)
	w := saveVia(t, a, config.World{Name: "Hub", Host: "hub.example", Port: 4000, Via: "direct"})
	if err := a.LinkWorld(w.ID, "holder-H", "r-hub"); err != nil {
		t.Fatal(err)
	}
	if l, ok := linkOf(t, a, w.ID); !ok || l.Holder != "holder-H" || l.Relay != relay || l.State != attach.LinkLinked {
		t.Fatalf("link %+v %v", l, ok)
	}
	cfg, _ := a.config()
	if got, _ := cfg.World(w.ID); got.Via != relay {
		t.Fatalf("linking routes the world through the relay: via %q", got.Via)
	}

	pairAgain(t, a, f, "again") // twice
	if ids := relayIDs(t, a); len(ids) != 1 || ids[0] != relay {
		t.Fatalf("relays %v, want only %q", ids, relay)
	}

	if err := a.RemoveSquatter(relay); err != nil {
		t.Fatal(err)
	}
	if l, _ := linkOf(t, a, w.ID); l.State != attach.LinkBroken || l.Reason != attach.BrokenForgotten {
		t.Fatalf("after forget %+v", l)
	}
	if _, err := cfg.World(w.ID); err != nil {
		t.Fatal("forgetting a relay deleted a world")
	}
	pairAgain(t, a, f, "Nexus")
	if ids := relayIDs(t, a); len(ids) != 1 || ids[0] != relay {
		t.Fatalf("re-paired as %v, want %q", ids, relay)
	}
	if l, _ := linkOf(t, a, w.ID); l.State != attach.LinkLinked || l.Relay != relay {
		t.Fatalf("after re-pair %+v", l)
	}
}

// A link is kept in client-links.json beside client.json, under the world's id.
func TestLinkIsPersisted(t *testing.T) {
	a, _, _ := relayAppWith(t, func(string, any) {}, holderMod("holder-H"))
	w := saveVia(t, a, config.World{Name: "Dune", Host: "dune.example", Port: 2000, Via: "direct"})
	if err := a.LinkWorld(w.ID, "holder-H", "r-dune"); err != nil {
		t.Fatal(err)
	}
	cfg, _ := a.config()
	b, err := os.ReadFile(filepath.Join(cfg.Dir(), attach.LinksFileName))
	if err != nil || !strings.Contains(string(b), w.ID) || !strings.Contains(string(b), "r-dune") || !strings.Contains(string(b), "holder-H") {
		t.Fatalf("file %s %v", b, err)
	}
	if err := a.UnlinkWorld(w.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok := linkOf(t, a, w.ID); ok {
		t.Fatal("unlinked, still linked")
	}
	if got, _ := cfg.World(w.ID); got.Name != "Dune" {
		t.Fatal("unlinking changed the world")
	}
}

// An old shortcut (Via plus a relay world's name) gets its link at the next attach; a name the
// relay's book does not have stays as a broken link, never a deleted world.
func TestShortcutConvertsLazily(t *testing.T) {
	a, f, id := relayAppWith(t, func(string, any) {}, holderMod("holder-H"), bookMod(map[string]string{"hub": "r-hub", "dune": "r-dune"}))
	relay, _, _ := attach.Split(id)
	s1 := saveVia(t, a, config.World{Name: "my hub", Host: "hub.example", Port: 4000, Via: relay, RelayWorld: "HUB"})
	s2 := saveVia(t, a, config.World{Name: "lost", Host: "lost.example", Port: 4000, Via: relay, RelayWorld: "Missing"})
	// the next time the relay's book is read (here: it changes)
	if _, err := a.PutRelayWorld(relay, wire.WorldsPutReq{World: wire.RelayWorld{TFWorld: proto.TFWorld{Name: "extra", Host: "x.example", Port: "23"}, ID: "r-extra"}}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the shortcut is linked", func() bool {
		l, ok := linkOf(t, a, s1.ID)
		return ok && l.State == attach.LinkLinked && l.RecordID == "r-hub"
	})
	waitUntil(t, "the unresolved one is a broken link", func() bool { l, ok := linkOf(t, a, s2.ID); return ok && l.State == attach.LinkBroken })
	if l, _ := linkOf(t, a, s2.ID); l.Reason != attach.BrokenNotFound {
		t.Fatalf("%+v", l)
	}
	cfg, _ := a.config()
	for _, w := range []config.World{s1, s2} {
		got, err := cfg.World(w.ID)
		if err != nil || got.RelayWorld != w.RelayWorld {
			t.Fatalf("shortcut %q changed: %+v %v", w.Name, got, err)
		}
	}
	_ = f
}

// A record deleted on the relay: the link is broken and kept, the local world stays.
func TestBrokenLinkWhenTheRecordIsDeleted(t *testing.T) {
	a, _, id := relayAppWith(t, func(string, any) {}, holderMod("holder-H"), bookMod(map[string]string{"dune": "r-dune"}))
	relay, _, _ := attach.Split(id)
	w := saveVia(t, a, config.World{Name: "Dune", Host: "dune.example", Port: 2000, Via: "direct"})
	waitUntil(t, "book", func() bool { b, _ := a.RelayWorlds(relay); return len(b.Worlds) == 1 })
	if err := a.LinkWorld(w.ID, "holder-H", "r-dune"); err != nil {
		t.Fatal(err)
	}
	if err := a.DeleteRelayWorld(relay, wire.WorldsDeleteReq{ID: "r-dune", Name: "dune"}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "broken", func() bool { l, _ := linkOf(t, a, w.ID); return l.State == attach.LinkBroken })
	l, _ := linkOf(t, a, w.ID)
	if l.Reason != attach.BrokenDeleted || l.RecordID != "r-dune" {
		t.Fatalf("%+v", l)
	}
	cfg, _ := a.config()
	if _, err := cfg.World(w.ID); err != nil {
		t.Fatal("the local world was deleted")
	}
}

// Saving a relay tab as a world links it to the relay's record; the window gets the relay's record
// id and the local world as two fields (worldId stays empty), and the session-local-world event.
func TestSessionViewCarriesLocalWorldID(t *testing.T) {
	a, _, id := relayAppWith(t, func(string, any) {}, holderMod("holder-H"), func(f *fakeRelay, _ *wire.ServerConfig) { f.recID = "r-hub" })
	ev := capture(a)
	if err := a.SetSessionWorld(id, ""); err != nil {
		t.Fatal(err)
	}
	ws, _ := a.ListWorlds()
	if len(ws) != 1 {
		t.Fatalf("worlds %+v", ws)
	}
	ss, _ := a.ListSessions()
	var v attach.SessionView
	for _, s := range ss {
		if s.ID == id {
			v = s
		}
	}
	if v.LocalWorldID != ws[0].ID || v.RelayWorldID != "r-hub" || v.WorldID != "" || v.TabKey == "" {
		t.Fatalf("view %+v", v)
	}
	if l, ok := linkOf(t, a, ws[0].ID); !ok || l.RecordID != "r-hub" || l.State != attach.LinkLinked {
		t.Fatalf("link %+v %v", l, ok)
	}
	got := ev.all("session-local-world")
	if len(got) == 0 {
		t.Fatal("no session-local-world event")
	}
	m := got[len(got)-1].(map[string]any)
	if m["session"] != id || m["localWorldId"] != ws[0].ID || m["recordId"] != "r-hub" || m["holder"] != "holder-H" || m["tabKey"] != v.TabKey {
		t.Fatalf("event %+v", m)
	}
}

// A linked world connects by the relay's record id (never fresh); a second open attaches to the
// live session; another connection is made only when asked for.
func TestLinkedWorldConnectsByRefID(t *testing.T) {
	a, f, id := relayAppWith(t, func(string, any) {}, holderMod("holder-H"), func(f *fakeRelay, _ *wire.ServerConfig) { f.recID = "r-hub" })
	relay, _, _ := attach.Split(id)
	w := saveVia(t, a, config.World{Name: "Dune", Host: "dune.example", Port: 2000, Via: relay})
	if err := a.LinkWorld(w.ID, "holder-H", "r-dune"); err != nil {
		t.Fatal(err)
	}
	in, err := a.Connect(ConnectTarget{WorldID: w.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, c := f.got(); len(c) != 1 || c[0].RefID != "r-dune" || c[0].Fresh {
		t.Fatalf("connects %+v", c)
	}
	if a.RelaySessionWorlds()[in.ID] != w.ID {
		t.Fatalf("not tied: %v", a.RelaySessionWorlds())
	}
	again, err := a.Connect(ConnectTarget{WorldID: w.ID})
	if err != nil || again.ID != in.ID {
		t.Fatalf("second open: %+v %v, want the live %q", again, err, in.ID)
	}
	if _, c := f.got(); len(c) != 1 {
		t.Fatalf("a second connection was made on a plain open: %+v", c)
	}
	other, err := a.ConnectAnother(w.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, c := f.got()
	if len(c) != 2 || !c[1].Fresh || c[1].RefID != "r-dune" || other.ID == in.ID {
		t.Fatalf("another: %+v %+v", c, other)
	}
}

// An unlinked world keeps connecting by host, port and name; the reply's record is offered as a
// link (relay-link-offer), never applied. Exactly one local world matching a record by address is
// offered it too.
func TestUnlinkedConnectOffersALink(t *testing.T) {
	a, f, id := relayAppWith(t, func(string, any) {}, holderMod("holder-H"))
	relay, _, _ := attach.Split(id)
	ev := capture(a)
	w := saveVia(t, a, config.World{Name: "Else", Host: "else.example", Port: 23, Via: relay})
	in, err := a.Connect(ConnectTarget{WorldID: w.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, c := f.got(); len(c) != 1 || c[0].RefID != "" || c[0].Host != "else.example" || c[0].Name != "Else" {
		t.Fatalf("connects %+v", c)
	}
	waitUntil(t, "the offer", func() bool { return len(ev.all("relay-link-offer")) >= 1 })
	o := ev.all("relay-link-offer")[0].(map[string]any)
	if o["localWorldId"] != w.ID || o["holder"] != "holder-H" || o["recordId"] != "r-temp-s2" || o["temp"] != true || o["session"] != in.ID {
		t.Fatalf("offer %+v", o)
	}
	if _, ok := linkOf(t, a, w.ID); ok {
		t.Fatal("the offer was applied")
	}
	// accepting it
	if err := a.LinkWorld(w.ID, o["holder"].(string), o["recordId"].(string)); err != nil {
		t.Fatal(err)
	}
	if l, _ := linkOf(t, a, w.ID); l.State != attach.LinkLinked || l.RecordID != "r-temp-s2" {
		t.Fatalf("link %+v", l)
	}

	// a quick connect to the address of exactly one local world is offered to that world
	z := saveVia(t, a, config.World{Name: "Zed", Host: "zed.example", Port: 7, Via: "direct"})
	if _, err := a.Connect(ConnectTarget{Via: relay, Name: "q", Host: "zed.example", Port: 7}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the unique match offer", func() bool {
		for _, d := range ev.all("relay-link-offer") {
			if d.(map[string]any)["localWorldId"] == z.ID {
				return true
			}
		}
		return false
	})
	if _, ok := linkOf(t, a, z.ID); ok {
		t.Fatal("the match was applied")
	}
}
