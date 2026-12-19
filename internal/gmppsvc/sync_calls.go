// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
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
