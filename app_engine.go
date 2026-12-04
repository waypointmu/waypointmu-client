// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// The window's calls added in phase 2: history, reconnect, MXP links, CMCP screens, libraries,
// permissions. Each is a thin call on the engine.

// RecordHistory remembers one input (an editor block is one entry) in the world's history.
func (a *App) RecordHistory(id, text string) error {
	if a.remote(id) != nil {
		return nil // the engine that holds the session keeps its history
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.RecordHistory(id, text)
}

// History queries a session's world's history, newest first.
func (a *App) History(id, q string, o engine.HistoryOpts) (engine.HistoryPage, error) {
	if a.remote(id) != nil {
		return engine.HistoryPage{Entries: []engine.HistoryEntry{}}, nil
	}
	e, err := a.engine()
	if err != nil {
		return engine.HistoryPage{Entries: []engine.HistoryEntry{}}, err
	}
	return e.History(id, q, o)
}

// DeleteHistory removes one history entry.
func (a *App) DeleteHistory(id string, entry int) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.DeleteHistory(id, uint64(max(entry, 0)))
}

// ClearHistory removes a world's whole history.
func (a *App) ClearHistory(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.ClearHistory(id)
}

// Reconnect opens an ended session again as the world it was (login included). A relay's world is
// reconnected by the relay (ext.head session.reconnect); a relay too old for that is said so.
func (a *App) Reconnect(id string) (engine.SessionInfo, error) {
	if r := a.remote(id); r != nil {
		in, err := r.ReconnectWorld(id)
		if err == nil {
			if e, eerr := a.engine(); eerr == nil {
				_ = e.SetLastRelay(in.Via)
			}
		}
		return in, err
	}
	e, err := a.engine()
	if err != nil {
		return engine.SessionInfo{}, err
	}
	return e.Reconnect(id)
}

// SendLink is a click on an MXP or Pueblo link that sends text to the game.
func (a *App) SendLink(id, text string) error {
	if r := a.remote(id); r != nil {
		return r.SendLine(id, text)
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SendLink(id, text)
}

// CmcpShow shows a screen of the world's CMCP console ("" = the game's choice).
func (a *App) CmcpShow(id, screen string) error {
	if a.remote(id) != nil {
		return nil // the attached engine's console shows its own screens
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.CmcpShow(id, screen)
	return nil
}

// LibraryStatus lists the libraries that are not installed (asking the registry when one is).
func (a *App) LibraryStatus() (engine.LibStatus, error) {
	e, err := a.engine()
	if err != nil {
		return engine.LibStatus{}, err
	}
	return e.LibraryStatus(), nil
}

// FetchLibraries downloads and installs the missing libraries and uses them at once.
func (a *App) FetchLibraries() ([]string, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	done, err := e.FetchLibraries()
	return nonNil(done), err
}

// DeclineLibraries records "Not now" at the first-run library prompt.
func (a *App) DeclineLibraries() error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.DeclineLibraries()
}

// PendingPermissions lists the permission questions waiting for an answer.
func (a *App) PendingPermissions() ([]engine.PermQuestion, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.PendingPermissions()), nil
}

// AnswerPermission answers a permission question: "once", "always" or "deny".
func (a *App) AnswerPermission(id int, answer string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.AnswerPermission(id, answer)
}

// Grants lists the remembered permission grants.
func (a *App) Grants() ([]engine.GrantInfo, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.Grants()), nil
}

// RevokeGrant removes a remembered grant.
func (a *App) RevokeGrant(g engine.GrantInfo) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.RevokeGrant(g)
}

// TrustCertificate answers a refused TLS certificate (the tls-refused event): mode "pin" pins the certificate the
// dialog showed, "insecure" turns checking off for the world. A saved world (worldID) keeps the choice in its
// tlsVerify field. It returns the pinned fingerprint ("" if none); the window then connects again.
func (a *App) TrustCertificate(world, worldID, mode string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	fp, err := e.TrustCertificate(world, mode)
	if err != nil || worldID == "" {
		return fp, err
	}
	cfg, err := a.config()
	if err != nil {
		return fp, err
	}
	w, err := cfg.World(worldID)
	if err != nil {
		return fp, err
	}
	w.TLSVerify = mode
	if _, err := cfg.SaveWorld(w); err != nil {
		return fp, err
	}
	return fp, nil
}
