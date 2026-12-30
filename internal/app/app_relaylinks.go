// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"

	"github.com/waypointmu/waypointmu/app/attach"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/swp/proto"
	"github.com/waypointmu/waypointmu/swp/wire"
)

// app_relaylinks.go: a relay tab's link to a local world record (plan section 3, docs/design/35 section 5).
//
// The relay sends its own record id of a session's world (SessionInfo.WorldID, feature "ids"); the
// window never reads that as a local world id (22 consumers do: reconnect first). The attach
// service maps it to the local world through the persisted link (internal/attach links.go) and
// tells the window beside it, as a second field: SessionView.localWorldId, and the event
// "session-local-world" {session, localWorldId, holder, recordId, tabKey}. A relay that sends no
// record ids keeps the old in-memory tie of a tab to the world it was opened as, for the tab's life.
//
// A link is made by the person (LinkWorld, Save as world, SetSessionWorld) or offered
// ("relay-link-offer"), never applied by a match; old shortcuts (Via plus RelayWorld, a name) get
// their link filled at the next attach (convertShortcuts); a record that is gone breaks its link,
// kept, and forgetting a relay breaks all of its links, kept.

// RelaySessionWorlds maps the open relay tabs to the local world each is saved as (localWorldId).
func (a *App) RelaySessionWorlds() map[string]string {
	if at, err := a.attachSvc(); err == nil {
		return at.SessionWorlds()
	}
	return map[string]string{}
}

// linkRelaySession ties a relay tab to the local world it is opened as (persist: also stores the
// link to the session's relay record), and tells the window.
func (a *App) linkRelaySession(session, worldID string, persist bool) {
	at, err := a.attachSvc()
	if err != nil {
		return
	}
	if err := at.TieSession(session, worldID, persist); err != nil {
		slog.Warn("relay link", "session", session, "err", err)
		return
	}
	a.emitSessionWorld(at, session)
}

func (a *App) emitSessionWorld(at *attach.Service, session string) {
	v, ok := at.SessionView(session)
	if !ok {
		return
	}
	a.emit("session-local-world", map[string]any{"session": session, "localWorldId": v.LocalWorldID, "holder": v.Holder,
		"recordId": v.RelayWorldID, "tabKey": v.TabKey})
}

// RelayLinks lists every link of a local world to a relay record with its state: linked, broken
// (the relay was forgotten, the record deleted there) or broken-offline (the relay cannot be
// reached now). Nothing is deleted by any of these.
func (a *App) RelayLinks() ([]attach.LinkInfo, error) {
	at, err := a.attachSvc()
	if err != nil {
		return []attach.LinkInfo{}, nil
	}
	if cfg, err := a.config(); err == nil {
		at.PruneLinks(func(id string) bool { _, err := cfg.World(id); return err == nil })
	}
	return at.Links(), nil
}

// LinkWorld links a local world to a relay record (holder is the relay's holder id or its id on
// this device): the world then connects through that relay by the record's id. Another local world
// linked to the same record is refused.
func (a *App) LinkWorld(localWorldID, holder, recordID string) error {
	svc, err := a.service()
	if err != nil {
		return err
	}
	at, err := a.attachSvc()
	if err != nil {
		return err
	}
	w, err := svc.Config().World(localWorldID)
	if err != nil {
		return err
	}
	sq := at.RelayOfHolder(holder)
	if sq == "" {
		return fmt.Errorf("no relay paired on this device is known as %q", holder)
	}
	if err := at.SetLink(w.ID, sq, recordID); err != nil {
		return err
	}
	if w.Via != sq {
		w.Via, w.RelayWorld = sq, ""
		if _, err := svc.SaveWorld(w); err != nil {
			return err
		}
		a.emit("worlds", nil)
	}
	for id, wid := range at.SessionWorlds() {
		if wid == w.ID {
			a.emitSessionWorld(at, id)
		}
	}
	return nil
}

// UnlinkWorld clears a local world's link: no data moves, the world keeps its route.
func (a *App) UnlinkWorld(localWorldID string) error {
	at, err := a.attachSvc()
	if err != nil {
		return err
	}
	var open []string
	for id, wid := range at.SessionWorlds() {
		if wid == localWorldID {
			open = append(open, id)
		}
	}
	at.ClearLink(localWorldID)
	for _, id := range open {
		a.emitSessionWorld(at, id)
	}
	return nil
}

// offerLink tells the window a session of a relay record could be linked to the local world w:
// the relay's reply carried the record (id, name, temp). Nothing is linked.
func (a *App) offerLink(at *attach.Service, session string, w config.World) {
	v, ok := at.SessionView(session)
	if !ok || v.RelayWorldID == "" {
		return
	}
	relay, _, _ := attach.Split(session)
	if l, has := at.LinkOf(w.ID); has && l.Broken == "" {
		return
	}
	key := w.ID + "|" + relay + "|" + v.RelayWorldID
	if _, dup := a.offered.LoadOrStore(key, true); dup {
		return
	}
	_, raw, _ := at.SessionRaw(session)
	a.emit("relay-link-offer", map[string]any{"localWorldId": w.ID, "holder": at.HolderID(relay), "recordId": v.RelayWorldID,
		"name": raw.Name, "temp": v.Temp, "session": session})
}

// offerUnique is Options.OnRecordSession: a session of a relay record nobody is linked to is
// offered to the one local world that matches it by address and login, when exactly one does.
func (a *App) offerUnique(session string) {
	at, err := a.attachSvc()
	cfg, cerr := a.config()
	if err != nil || cerr != nil {
		return
	}
	v, ok := at.SessionView(session)
	if !ok || v.RelayWorldID == "" || v.LocalWorldID != "" {
		return
	}
	_, raw, _ := at.SessionRaw(session)
	var hit []config.World
	for _, w := range cfg.Worlds() {
		if w.Port == raw.Port && strings.EqualFold(w.Host, raw.Host) && w.Host != "" {
			hit = append(hit, w)
		}
	}
	if len(hit) == 1 { // login: the relay's record has none we can see, so the address decides when it is alone
		a.offerLink(at, session, hit[0])
	}
}

// convertShortcuts fills the link of an old shortcut (Via plus RelayWorld, a name) once its relay's
// book is read: the record the name resolves to. A name the book does not have stays as a broken
// link, kept and tried again at the next attach. The name itself is kept, as the shortcut still
// works for a relay that sends no record ids.
func (a *App) convertShortcuts(relay string, book attach.RelayBook) {
	cfg, err := a.config()
	at, aerr := a.attachSvc()
	// a relay that sends no record ids keeps its shortcuts working by name
	if err != nil || aerr != nil || book.Error != "" || !book.IDs {
		return
	}
	for _, w := range cfg.Worlds() {
		if w.Via != relay || w.RelayWorld == "" {
			continue
		}
		if l, has := at.LinkOf(w.ID); has && l.RecordID != "" {
			continue
		}
		found := false
		for _, r := range book.Worlds {
			if r.ID != "" && strings.EqualFold(r.Name, w.RelayWorld) {
				found = at.SetLink(w.ID, relay, r.ID) == nil
				break
			}
		}
		if !found {
			at.MarkUnresolved(w.ID, relay, w.RelayWorld)
		}
	}
}

// setRelaySessionWorld is SetSessionWorld for a relay tab. worldID "" saves the session as a new
// local world first (its name, host, port and tls as the relay reports them, Via that relay, no
// RelayWorld); a world the window saved already is tied as it is, its route made the relay's.
func (a *App) setRelaySessionWorld(id, worldID string) error {
	at, err := a.attachSvc()
	if err != nil {
		return err
	}
	relay, raw, ok := at.SessionRaw(id)
	if !ok {
		return fmt.Errorf("no session %s", id)
	}
	cfg, err := a.config()
	if err != nil {
		return err
	}
	var w config.World
	if worldID == "" {
		w = config.World{Name: relaySavedName(raw), Host: raw.Host, Port: raw.Port, TLS: raw.TLS, Via: relay}
	} else {
		if w, err = cfg.World(worldID); err != nil {
			return err
		}
		if w.Via == relay && w.RelayWorld == "" {
			a.linkRelaySession(id, w.ID, true)
			return nil
		}
		w.Via, w.RelayWorld = relay, ""
	}
	svc, err := a.service() // saves it and defines it for /connect and /listworlds
	if err != nil {
		return err
	}
	saved, err := svc.SaveWorld(w)
	if err != nil {
		return err
	}
	a.emit("worlds", nil)
	a.linkRelaySession(id, saved.ID, true)
	return nil
}

// relaySavedName is the name a relay session is saved under: its own, else host:port.
func relaySavedName(s proto.SessionInfo) string {
	n := strings.TrimSpace(s.Name)
	if n == "" || (strings.HasPrefix(n, "(unnamed") && strings.HasSuffix(n, ")")) {
		n = s.Host
		if s.Port > 0 {
			n += ":" + strconv.Itoa(s.Port)
		}
	}
	return n
}

// renameRelaySession renames a relay tab's world: the local record when one is linked, else the
// world in the relay's book (an admin device only: the role error says so).
func (a *App) renameRelaySession(id, newName string) error {
	newName = strings.TrimSpace(newName)
	if newName == "" {
		return errors.New("give the world a name")
	}
	if wid := a.RelaySessionWorlds()[id]; wid != "" {
		cfg, err := a.config()
		if err != nil {
			return err
		}
		if w, err := cfg.World(wid); err == nil {
			svc, err := a.service()
			if err != nil {
				return err
			}
			w.Name = newName
			_, err = svc.SaveWorld(w)
			return err
		}
		// the linked world was deleted meanwhile: fall through to the relay's own
	}
	at, err := a.attachSvc()
	if err != nil {
		return err
	}
	relay, rec, rev, ok := at.RelayWorldOf(id)
	if !ok {
		return errors.New("this connection is not a world on the relay: use Save as world first")
	}
	_, err = at.RenameRelayWorld(relay, wire.WorldsRenameReq{Name: rec.Name, NewName: newName, BaseRev: rev, Save: true})
	return err
}

// heldSession is the live session of the saved world w that relay already holds: the one linked to
// it (by the tie of this run, or by the record its link names), else one of the same address and
// name. It is how auto-reconnect and start-up autoconnect attach to what is there instead of
// making another connection.
func (a *App) heldSession(at *attach.Service, relay string, w config.World) (engine.SessionInfo, bool) {
	if sid := at.SessionOfWorld(w.ID, relay); sid != "" {
		for _, in := range at.Sessions() {
			if in.ID == sid {
				return in, true
			}
		}
	}
	if r, rec, ok := at.FollowLink(w.ID); ok && r == relay {
		if in, held := at.HeldByRecord(relay, rec); held {
			return in, true
		}
	}
	return at.FindHeld(relay, proto.World{Name: w.Name, Host: w.Host, Port: w.Port, TLS: w.TLS}, "")
}

// openSavedOnRelay opens a saved world on the relay via, as the World manager does and as a typed
// /world or /connect of that world does (appRelays.Open): a shortcut to the relay's own world opens
// that (its session when the relay holds it); otherwise the session the relay already holds of this
// world is attached, a new one only when none is live; the session is linked to the saved world.
func (a *App) openSavedOnRelay(at *attach.Service, via string, w config.World) (engine.SessionInfo, error) {
	return a.connectViaRelay(at, via, w, false)
}
