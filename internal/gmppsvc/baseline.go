// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/baseline"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// The baseline calls: existing/ as the working view of ONE game's baseline (see gmpp's docs/baseline.md).
// The store holds a baseline per game; binding the project to a game swaps the folder to it.
// changes/ is never touched. The JSON shapes are in contract.go.

func (s *Service) registerBaseline(d *diskbridge.Dispatcher) {
	d.HandleCaller("gmpp.baseline.status", s.callBaselineStatus)
	d.HandleCaller("gmpp.baseline.bind", s.callBaselineBind)
	d.HandleCaller("gmpp.baseline.restore", s.callBaselineRestore)
	d.HandleCaller("gmpp.baseline.compare", s.callBaselineCompare)
	d.HandleCaller("gmpp.baseline.adoptExisting", s.callBaselineAdoptExisting)
	d.HandleCaller("gmpp.baseline.create", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		if s.lv == nil || s.lv.o.Hub == nil {
			return nil, unsupported()
		}
		if c.Policy.Effective().Mode != diskbridge.ModeOS && !s.lv.o.AllowRoots {
			return nil, &diskbridge.Error{Code: diskbridge.CodePermission, Message: "this caller may not use the game connection"}
		}
		return s.callBaselineCreate(c, p)
	})
}

// BaselineGame is what the store holds for one game.
type BaselineGame struct {
	ID          string `json:"id"`
	HasBaseline bool   `json:"hasBaseline"`
	Snapshot    string `json:"snapshot,omitempty"`
	Objects     int    `json:"objects"`
	Created     string `json:"created,omitempty"`
	Moves       int    `json:"moves"`
}

// gmpp.baseline.status {P, game?} -> {status: api.BaselineStatus, game?: BaselineGame, store: bool}
func (s *Service) callBaselineStatus(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Game string `json:"game"`
	}](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	dir := mustClean(a.Dir)
	st, err := api.ReadBaselineStatus(fsOf(b, a.Root, dir), "")
	if err != nil {
		return nil, gerr(err)
	}
	out := map[string]any{"status": st, "store": false}
	if a.Game == "" {
		return out, nil
	}
	serr := s.withStore(b, a.Root, storePage(pr, dir), false, false, func(store *api.Store) error {
		if store == nil {
			return nil
		}
		out["store"] = true
		g := BaselineGame{ID: a.Game}
		if info, err := store.BaseShow(a.Game); err == nil && info.Set {
			g.HasBaseline, g.Snapshot, g.Objects = true, info.ID, info.Objects
		}
		if ar, ok, _ := baseline.GetArchive(store.Raw(), a.Game); ok {
			g.Created = ar.Created
			g.HasBaseline = g.HasBaseline || len(ar.Verbatim) > 0
		}
		if log, err := store.BaseLog(a.Game); err == nil {
			g.Moves = len(log)
		}
		out["game"] = g
		return nil
	})
	if serr != nil {
		return nil, gerr(serr)
	}
	return out, nil
}

// gmpp.baseline.bind {P, game?, edited?:""|"keep"|"discard"} -> {bind: api.BindBaselineResult}
//
// Puts the folder's game back in its archive and writes the bound game's baseline into existing/ (see
// api.BindBaseline). game "" (no game is bound): nothing changes, the answer says which game the folder
// still shows. With hand edits in the folder of the game being left and no answer, nothing changes and the
// outcome is "needs-choice".
func (s *Service) callBaselineBind(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Game   string `json:"game"`
		Edited string `json:"edited"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	dir := mustClean(a.Dir)
	var res *api.BindBaselineResult
	serr := s.withStore(b, a.Root, storePage(pr, dir), true, false, func(st *api.Store) error {
		if st == nil {
			res = &api.BindBaselineResult{Outcome: api.BaselineNone, Game: a.Game, Notes: []string{"the project has no store yet: make one with Create baseline"}}
			return nil
		}
		var e error
		res, e = api.BindBaseline(api.BindBaselineOptions{FS: fsOf(b, a.Root, dir), Store: st, Game: a.Game, Edited: a.Edited, Now: s.now()})
		return e
	})
	if serr != nil {
		return nil, gerr(serr)
	}
	if len(res.Written)+len(res.Removed) > 0 {
		s.closeAs(b, a.Root, dir) // the files under existing/ changed: the next open reads them
	}
	return map[string]any{"bind": res}, nil
}

// gmpp.baseline.create {P, session?, game, objects?[], edited?, id?, timeoutMs?}
//
//	-> {created: api.CreateBaselineResult, fetch?: FetchSummary}
//
// Reads the project's tracked and discovered objects (or objects) from the game, read-only, makes them the
// game's baseline (a new snapshot; a refresh keeps the earlier one and says what changed) and writes
// existing/ (one file per object). Hand edits of the game being left need an answer first (edited).
func (s *Service) callBaselineCreate(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Game    string   `json:"game"`
		Objects []string `json:"objects"`
		Edited  string   `json:"edited"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if a.Game == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "game: which game is this the baseline of?"}
	}
	var objs []int64
	if len(a.Objects) > 0 {
		if objs, err = parseObjects(a.Objects); err != nil {
			return nil, err
		}
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	dir := mustClean(a.Dir)
	return s.runJob(c, "gmpp.baseline.create", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		var res *api.CreateBaselineResult
		serr := s.withStore(b, a.Root, storePage(pr, dir), true, true, func(st *api.Store) error {
			var e error
			res, e = api.CreateBaseline(ctx, t, api.CreateBaselineOptions{FS: fsOf(b, a.Root, dir), Store: st, Project: pr, Game: a.Game, Objects: objs, Edited: a.Edited,
				Fetch: fetchOpts(pg, objs), Now: s.now()})
			return e
		})
		if res == nil {
			return nil, serr
		}
		if res.Bind != nil && len(res.Bind.Written)+len(res.Bind.Removed) > 0 {
			s.closeAs(b, a.Root, dir)
		}
		return map[string]any{"created": res}, serr
	})
}

// gmpp.baseline.restore {P, files?[]} -> {restored: string[]}: puts hand-edited or missing files of existing/
// back as the baseline writes them (the named files, or every edited or missing one).
func (s *Service) callBaselineRestore(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Files []string `json:"files"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	dir := mustClean(a.Dir)
	var done []string
	serr := s.withStore(b, a.Root, storePage(pr, dir), false, false, func(st *api.Store) error {
		if st == nil {
			return errors.New("the project has no store: there is no baseline to restore from")
		}
		var e error
		done, e = api.RestoreBaseline(fsOf(b, a.Root, dir), st, "", a.Files...)
		return e
	})
	if serr != nil {
		return nil, gerr(serr)
	}
	if len(done) > 0 {
		s.closeAs(b, a.Root, dir)
	}
	if done == nil {
		done = []string{}
	}
	return map[string]any{"restored": done}, nil
}

// gmpp.baseline.compare {P, game} -> {diff: api.SnapshotDiff | null}: what the last move of the game's
// baseline changed (the earlier snapshot against the current one), by object and attribute.
func (s *Service) callBaselineCompare(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Game string `json:"game"`
	}](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	var d *api.SnapshotDiff
	serr := s.withStore(b, a.Root, storePage(pr, mustClean(a.Dir)), false, false, func(st *api.Store) error {
		if st == nil {
			return nil
		}
		var e error
		d, e = st.CompareBaseline(a.Game)
		return e
	})
	if serr != nil {
		return nil, gerr(serr)
	}
	return map[string]any{"diff": d}, nil
}

// now is the clock of the baselines made (the host's own when it has one).
func (s *Service) now() func() time.Time {
	if s.lv != nil {
		return s.lv.o.Now
	}
	return nil
}

// gmpp.baseline.adoptExisting {P, game, name?, role?} -> {adopted: api.AdoptFolderResult}
//
// The files of existing/ exactly as they are become the baseline of the game (see api.AdoptFolder): used when
// gmpp.recognise says the game is the database existing/ was taken from. Nothing is read from the game and no
// file of the project is rewritten; the folder is labelled as the game's.
func (s *Service) callBaselineAdoptExisting(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Game string `json:"game"`
		Name string `json:"name"`
		Role string `json:"role"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if a.Game == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "game: which game is existing/ the baseline of?"}
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	dir := mustClean(a.Dir)
	var res *api.AdoptFolderResult
	serr := s.withStore(b, a.Root, storePage(pr, dir), true, true, func(st *api.Store) error {
		var e error
		res, e = api.AdoptFolder(api.AdoptFolderOptions{FS: fsOf(b, a.Root, dir), Store: st, Game: a.Game, Name: a.Name, Role: a.Role, Now: s.now()})
		return e
	})
	if serr != nil {
		return nil, gerr(serr)
	}
	s.closeAs(b, a.Root, dir) // the folder got its label: the next open reads it
	return map[string]any{"adopted": res}, nil
}
