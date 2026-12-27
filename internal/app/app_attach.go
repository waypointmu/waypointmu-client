// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"path/filepath"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu-client/internal/attach"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
)

// Remote attach (internal/attach): the window is also a head of the engines it is paired with (a
// `wpmu --headless` here or elsewhere). Their sessions have ids "@<squatter>/<id>"; the methods in
// app.go hand those to the attach service, everything else to the local engine.

// startAttach makes the attach service and connects the paired squatters.
func (a *App) startAttach(cfg *config.Store) {
	a.mu.RLock()
	eng := a.eng
	a.mu.RUnlock()
	o := attach.Options{Config: cfg, Secrets: a.sec, Emit: a.emit, Version: version,
		OnDevtools: a.debugFromRemote, OnLinkDown: a.debugLinkDown, OnRelayWorldRenamed: a.relayWorldRenamed,
		OnBook: a.convertShortcuts, OnRecordSession: a.offerUnique, LinksPath: filepath.Join(cfg.Dir(), attach.LinksFileName),
		Spool: a.openRelaySpool(cfg), Data: a.dataLayer()}
	if eng != nil {
		o.Scripts = eng // attached worlds' packages and scripts run here (waypointmu 25 5.3)
	}
	s := attach.New(o)
	s.SetSavedWorlds(cfg.Worlds())
	a.mu.Lock()
	a.att = s
	a.mu.Unlock()
	if eng != nil {
		eng.SetAttachedShow(s.Show) // what those scripts write goes to the world's tab
		eng.SetAttachedShowGame(s.ShowGame) // /recall's lines, in the game's output style
		eng.SetPackageWorlds(a.packageWorlds)
		eng.SetWorldRecords(appWorlds{a}) // wpmu.worlds for the client's own extensions (app_worldext.go)
		// /package answers for an attached world go to that world's window
		eng.SetAttachedNote(func(world, text string) {
			if w := a.windowOf(world); attach.IsRemote(w) {
				_ = s.Note(w, text)
			}
		})
	}
	s.Start()
}

func (a *App) attachSvc() (*attach.Service, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.att == nil {
		return nil, errNotReady
	}
	return a.att, nil
}

// remote is the attach service when id is an attached engine's session, else nil.
func (a *App) remote(id string) *attach.Service {
	if !attach.IsRemote(id) {
		return nil
	}
	s, _ := a.attachSvc()
	return s
}

// remoteSessions are the attached engines' sessions (none before startup).
func (a *App) remoteSessions() []engine.SessionInfo {
	if s, err := a.attachSvc(); err == nil {
		return s.Sessions()
	}
	return nil
}

// remoteViews are the same with the link fields (localWorldId, relayWorldId, tabKey).
func (a *App) remoteViews() []attach.SessionView {
	if s, err := a.attachSvc(); err == nil {
		return s.SessionViews()
	}
	return nil
}

// ListSquatters lists the paired engines with their live state.
func (a *App) ListSquatters() ([]attach.Squatter, error) {
	s, err := a.attachSvc()
	if err != nil {
		return []attach.Squatter{}, nil
	}
	return s.List(), nil
}

// PairSquatter is step 1 of pairing: it reads the engine's certificate fingerprint for the person
// to compare with what wpmu printed; the code is not sent yet. replace is the id of a relay
// already paired that this pairs again (the World manager's relay group: a new code, address or
// name; it keeps its id), "" for a new relay.
func (a *App) PairSquatter(host string, port int, name, code, replace string) (attach.PairResult, error) {
	s, err := a.attachSvc()
	if err != nil {
		return attach.PairResult{}, err
	}
	return s.Pair(host, port, name, code, replace)
}

// ConfirmSquatter is step 2: trust the fingerprint and pair (accept), or forget the pairing.
func (a *App) ConfirmSquatter(id string, accept bool) error {
	s, err := a.attachSvc()
	if err != nil {
		return err
	}
	return s.Confirm(id, accept)
}

// RemoveSquatter forgets a paired engine on this device; its sessions keep running there.
func (a *App) RemoveSquatter(id string) error {
	s, err := a.attachSvc()
	if err != nil {
		return err
	}
	return s.Remove(id)
}

// ReconnectSquatter connects a paired engine now.
func (a *App) ReconnectSquatter(id string) error {
	s, err := a.attachSvc()
	if err != nil {
		return err
	}
	return s.Reconnect(id)
}

// NudgeSquatters retries lost links at once (the window was shown again, the network came back).
func (a *App) NudgeSquatters() (int, error) {
	s, err := a.attachSvc()
	if err != nil {
		return 0, nil
	}
	return s.Nudge(), nil
}

// Suspend detaches every attached engine's sessions (they keep running there) and minimises the
// window, as squatClient's /suspend did. It returns how many sessions were detached.
func (a *App) Suspend() (int, error) {
	s, err := a.attachSvc()
	if err != nil {
		return 0, err
	}
	n := s.Suspend()
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx != nil {
		wailsruntime.WindowMinimise(ctx)
	}
	return n, nil
}

// Resume re-attaches the sessions; what was missed is replayed and summarised ("While you were
// away").
func (a *App) Resume() error {
	s, err := a.attachSvc()
	if err != nil {
		return err
	}
	return s.Resume()
}

// localWM reports whether an attached tab's panels are the local engine's: the world's packages
// run on this computer (waypointmu 25 5.3) and made windows there.
func (a *App) localWM(id string) bool {
	e, err := a.engine()
	return err == nil && e.LocalWM(id)
}
