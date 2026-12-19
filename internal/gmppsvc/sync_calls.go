// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
	"errors"
	"sort"

	"github.com/waypointmu/gmpp/api"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// The calls of the project-to-game sync: finding the objects a project works on (read from its own files, no
// game) and finding which define set matches a connected game (read-only probes, one fetch).

func (s *Service) registerSync(d *diskbridge.Dispatcher) {
	d.HandleCaller("gmpp.discover", pcall(s, func(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, _ projRef) (any, error) {
		disc, err := pr.DiscoverObjects()
		if err != nil {
			return nil, err
		}
		return map[string]any{"discovery": disc}, nil
	}))
	live := func(name string, h func(c diskbridge.Caller, p json.RawMessage) (any, error)) {
		d.HandleCaller(name, func(c diskbridge.Caller, p json.RawMessage) (any, error) {
			if s.lv == nil || s.lv.o.Hub == nil {
				return nil, unsupported()
			}
			if c.Policy.Effective().Mode != diskbridge.ModeOS && !s.lv.o.AllowRoots {
				return nil, &diskbridge.Error{Code: diskbridge.CodePermission, Message: "this caller may not use the game connection"}
			}
			return h(c, p)
		})
	}
	live("gmpp.suggestDefines", s.callSuggestDefines)
	live("gmpp.match", s.callMatch)
	live("gmpp.recognise", s.callRecognise)
	live("gmpp.match.adopt", s.callMatchAdopt)
}

// gameIDOf is the game id a call works on: the call's, else the project file's, else the library default.
func gameIDOf(pr *api.Project, game string) string {
	if game != "" {
		return game
	}
	if g := pr.Config().Game; g != "" {
		return g
	}
	return api.DefaultGame
}

// profileMap is the dbref mapping the game's profile keeps (nil: none, or no store or profile).
func profileMap(st *api.Store, game string) (map[int64]int64, error) {
	if st == nil {
		return nil, nil
	}
	g, err := st.Game(game)
	if err != nil {
		if errors.Is(err, api.ErrNoGame) {
			return nil, nil
		}
		return nil, err
	}
	return g.DBRefMap()
}

// gmpp.match {P, session?, objects?[], names?{"#N":"name"}, extra?[], candidates?[], noLookup?, maxFetch?,
// existing?, id?, timeoutMs?} -> {match: api.MatchReport, fetch: FetchSummary}
//
// Proposes which object of the game is each object of the project, by similarity (a project with no baseline
// for the game, or a game whose dbrefs are not the project's). Reads, never writes; applies nothing. The
// caller confirms a mapping with gmpp.match.adopt.
func (s *Service) callMatch(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Objects    []string          `json:"objects"`
		Names      map[string]string `json:"names"`
		Extra      []string          `json:"extra"`
		Candidates []string          `json:"candidates"`
		NoLookup   bool              `json:"noLookup"`
		MaxFetch   int               `json:"maxFetch"`
		Existing   bool              `json:"existing"`
	}](p)
	if err != nil {
		return nil, err
	}
	o := api.MatchOptions{NoLookup: a.NoLookup, MaxFetch: a.MaxFetch, Existing: a.Existing}
	if len(a.Objects) > 0 {
		if o.Objects, err = parseObjects(a.Objects); err != nil {
			return nil, err
		}
	}
	if o.Extra, err = parseObjects(a.Extra); err != nil {
		return nil, err
	}
	if len(a.Names) > 0 {
		o.Names = map[int64]string{}
		for k, v := range a.Names {
			ids, err := parseObjects([]string{k})
			if err != nil {
				return nil, err
			}
			o.Names[ids[0]] = v
		}
	}
	if len(a.Candidates) > 0 {
		ids, err := parseObjects(a.Candidates)
		if err != nil {
			return nil, err
		}
		o.Candidates = api.StaticCandidates(ids)
	}
	pr, err := s.open(s.viewOf(c), a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	return s.runJob(c, "gmpp.match", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		o.FetchOptions = fetchOpts(pg, pr.Objects())
		pg("match", 0, 1, "")
		rep, err := pr.MatchGame(ctx, t, o)
		if rep == nil {
			return nil, err
		}
		pg("match", 1, 1, "")
		return map[string]any{"match": rep}, err
	})
}

// gmpp.match.adopt {P, session?, game?, map{"#A":"#B"}, source?:"game"|"existing", name?, role?, force?,
// id?, timeoutMs?} -> {adopted: api.AdoptResult, game: api.GameProfile}
//
// Records a confirmed mapping: the matched objects' texts (the game's, or the project's existing/) become the
// base of the game (games/<id>/base, coverage: objects) and the mapping goes into the game's profile.
// gmpp.sync and gmpp.standing then read the game through it; gmpp.upload.plan refuses a plan for a game whose
// mapping is not the identity.
func (s *Service) callMatchAdopt(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Game   string            `json:"game"`
		Map    map[string]string `json:"map"`
		Source string            `json:"source"`
		Name   string            `json:"name"`
		Role   string            `json:"role"`
		Force  bool              `json:"force"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if len(a.Map) == 0 {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "map: no object to adopt"}
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	game := gameIDOf(pr, a.Game)
	return s.runJob(c, "gmpp.match.adopt", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		var t api.Transport
		if a.Source != api.AdoptExisting {
			st, err := s.transport(ctx, a.liveReq, pg)
			if err != nil {
				return nil, err
			}
			t = st
		}
		var out map[string]any
		serr := s.withStore(b, a.Root, storePage(pr, a.Dir), true, true, func(st *api.Store) error {
			res, err := pr.AdoptBase(ctx, t, st, api.AdoptOptions{FetchOptions: fetchOpts(pg, nil), Game: game, Name: a.Name, Role: a.Role, Map: a.Map, Source: a.Source, Force: a.Force})
			if err != nil {
				return err
			}
			g, gerr := st.Game(game)
			if gerr != nil {
				return gerr
			}
			out = map[string]any{"adopted": res, "game": g}
			return nil
		})
		if serr != nil {
			return nil, serr
		}
		return out, nil
	})
}

// gmpp.suggestDefines {P, session?, objects?[], maxFlags?, id?, timeoutMs?}
//
//	-> {suggestion: api.DefineSuggestion, fetch: FetchSummary}
//
// Reads, never writes: it asks the game whether the objects the project creates exist and reads the tracked
// objects and the ones existing/ and changes/ name, then builds the project with every combination of its
// switches against what it read. The caller puts the answer in force with gmpp.options.set.
func (s *Service) callSuggestDefines(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Objects  []string `json:"objects"`
		MaxFlags int      `json:"maxFlags"`
	}](p)
	if err != nil {
		return nil, err
	}
	var objs []int64
	if len(a.Objects) > 0 {
		if objs, err = parseObjects(a.Objects); err != nil {
			return nil, err
		}
		sort.Slice(objs, func(i, j int) bool { return objs[i] < objs[j] })
	}
	pr, err := s.open(s.viewOf(c), a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	return s.runJob(c, "gmpp.suggestDefines", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		fo := fetchOpts(pg, pr.Objects())
		sg, err := pr.SuggestDefines(ctx, t, api.SuggestOptions{FetchOptions: fo, Objects: objs, MaxFlags: a.MaxFlags})
		if sg == nil {
			return nil, err
		}
		return map[string]any{"suggestion": sg}, err
	})
}

// gmpp.recognise {P, session?, maxObjects?=20, id?, timeoutMs?} -> {recognition: api.Recognition, fetch?: FetchSummary}
//
// Reads, never writes: a bounded sample of the objects existing/ names is read from the game and each attribute is
// compared with the text existing/ holds, to say whether the game is the database existing/ was taken from
// (class "original"), has changed since ("close") or is another game ("other"). A long call (job fields).
func (s *Service) callRecognise(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		MaxObjects int `json:"maxObjects"`
	}](p)
	if err != nil {
		return nil, err
	}
	pr, err := s.open(s.viewOf(c), a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	return s.runJob(c, "gmpp.recognise", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		rec, err := pr.Recognise(ctx, t, api.RecogniseOptions{FetchOptions: fetchOpts(pg, nil), MaxObjects: a.MaxObjects})
		if rec == nil {
			return nil, err
		}
		return map[string]any{"recognition": rec}, err
	})
}
