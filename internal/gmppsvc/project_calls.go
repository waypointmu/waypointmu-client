// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strconv"

	"github.com/waypointmu/gmpp/api"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// The project calls: what the editor asks of an open project beyond the first file calls of
// service.go (units and outline, references, dead code, rename and value plans, range formatting,
// reloads, the project's own tracked objects and config, the store's snapshots and base). None of
// them needs a game session. The JSON shapes are in contract.go.

func (r projRef) ref() projRef { return r }

type hasRef interface{ ref() projRef }

// pcall decodes A, opens the project of its root and folder as the caller and runs fn; the error
// is mapped to the bridge's codes (a stale plan is not-found).
func pcall[A hasRef](s *Service, fn func(c diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a A) (any, error)) func(diskbridge.Caller, json.RawMessage) (any, error) {
	return func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[A](p)
		if err != nil {
			return nil, err
		}
		b := s.viewOf(c)
		r := a.ref()
		pr, err := s.open(b, r.Root, r.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		out, err := fn(c, b, pr, a)
		return out, projErr(err)
	}
}

// projErr is liveErr with the project calls' own refinements.
func projErr(err error) error {
	if errors.Is(err, api.ErrNoPlan) || errors.Is(err, api.ErrReportNotLive) {
		return &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: err.Error()}
	}
	return liveErr(err)
}

// pjob is pcall for the long calls: they take the common job fields (id, timeoutMs), run on their
// own goroutine with progress events and can be cancelled (gmpp.cancel), as the live ones.
func pjob[A interface {
	hasRef
	live() liveReq
}](s *Service, method string, fn func(ctx context.Context, pg prog, pr *api.Project, a A) (any, error)) func(diskbridge.Caller, json.RawMessage) (any, error) {
	return func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[A](p)
		if err != nil {
			return nil, err
		}
		r := a.ref()
		pr, err := s.open(s.viewOf(c), r.Root, r.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		return s.runJob(c, method, a.live(), func(ctx context.Context, pg prog) (any, error) {
			out, err := fn(ctx, pg, pr, a)
			if err != nil && out == nil {
				return nil, projErr(err)
			}
			return out, err
		})
	}
}

func (r liveReq) live() liveReq { return r }

func (s *Service) registerProject(d *diskbridge.Dispatcher) {
	h := d.HandleCaller
	h("gmpp.info", pcall(s, func(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, _ projRef) (any, error) {
		return pr.Info(), nil
	}))
	h("gmpp.units", pcall(s, s.callUnits))
	h("gmpp.unit", pcall(s, s.callUnit))
	h("gmpp.outline", pcall(s, s.callOutline))
	h("gmpp.spans", pcall(s, s.callSpans))
	h("gmpp.folds", pcall(s, s.callFolds))
	h("gmpp.refs", pcall(s, s.callRefs))
	h("gmpp.reload", pcall(s, s.callReload))
	h("gmpp.reloadAll", pcall(s, func(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, _ projRef) (any, error) {
		return pr.ReloadAll()
	}))
	h("gmpp.format.range", s.callFormatRange)
	h("gmpp.plan.apply", pcall(s, s.callPlanApply))
	h("gmpp.add", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[objectsReq](p)
		if err != nil {
			return nil, err
		}
		return s.callAdd(c, a)
	})
	h("gmpp.remove", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[objectsReq](p)
		if err != nil {
			return nil, err
		}
		return s.callRemove(c, a)
	})
	h("gmpp.config.get", pcall(s, func(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, _ projRef) (any, error) {
		return map[string]any{"config": pr.Config()}, nil
	}))
	h("gmpp.config.set", s.callConfigSet)
	h("gmpp.store.snapshots", pcall(s, s.callSnapshots))
	h("gmpp.store.diff", pcall(s, s.callStoreDiff))
	h("gmpp.base.show", pcall(s, s.callBaseShow))
	h("gmpp.base.advance", pcall(s, s.callBaseAdvance))

	// the long ones
	h("gmpp.project.check", pjob(s, "gmpp.project.check", func(_ context.Context, pg prog, pr *api.Project, a checkReq) (any, error) {
		pg("check", 0, 1, "")
		ds, err := pr.Lint("", api.LintOptions{Confidence: a.Confidence, Kind: a.Kind})
		if err != nil {
			return nil, err
		}
		pg("check", 1, 1, "")
		return map[string]any{"count": len(ds), "diagnostics": ds}, nil
	}))
	h("gmpp.dead", pjob(s, "gmpp.dead", func(_ context.Context, pg prog, pr *api.Project, a deadReq) (any, error) {
		pg("dead", 0, 1, "")
		rep, err := pr.Dead(a.Mentioned)
		if err != nil {
			return nil, err
		}
		pg("dead", 1, 1, "")
		return rep, nil
	}))
	h("gmpp.rename.plan", pjob(s, "gmpp.rename.plan", func(_ context.Context, pg prog, pr *api.Project, a renameReq) (any, error) {
		if a.From == "" || a.To == "" {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "rename needs from and to"}
		}
		pg("plan", 0, 1, a.From)
		pl, err := pr.PlanRename(a.Object, a.From, a.To)
		if err != nil {
			return nil, err
		}
		pg("plan", 1, 1, a.From)
		return map[string]any{"plan": pl}, nil
	}))
	h("gmpp.values.plan", pjob(s, "gmpp.values.plan", func(_ context.Context, pg prog, pr *api.Project, a valuesReq) (any, error) {
		if len(a.Sets) == 0 {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "values.plan needs at least one set"}
		}
		pg("plan", 0, 1, "")
		pl, err := pr.PlanValues(a.Sets, api.ValuesOptions{DropComments: a.DropComments})
		if err != nil {
			return nil, err
		}
		pg("plan", 1, 1, "")
		return map[string]any{"plan": pl}, nil
	}))
	h("gmpp.format.plan", pjob(s, "gmpp.format.plan", func(_ context.Context, pg prog, pr *api.Project, a formatPlanReq) (any, error) {
		pg("plan", 0, 1, "")
		pl, err := pr.PlanFormat(a.Style)
		if err != nil {
			return nil, err
		}
		pg("plan", 1, 1, "")
		return map[string]any{"plan": pl}, nil
	}))
}

type checkReq struct {
	liveReq
	Confidence string `json:"confidence"`
	Kind       string `json:"kind"`
}

type deadReq struct {
	liveReq
	Mentioned bool `json:"mentioned"`
}

type renameReq struct {
	liveReq
	Object string `json:"object"`
	From   string `json:"from"`
	To     string `json:"to"`
}

type valuesReq struct {
	liveReq
	Sets         []api.ValueSet `json:"sets"`
	DropComments bool           `json:"dropComments"`
}

type formatPlanReq struct {
	liveReq
	Style string `json:"style"`
}

// ---- units, outline, spans, folds, references ------------------------------------------------------

func cleanFile(f string) (string, error) {
	if f == "" {
		return "", nil
	}
	return diskbridge.CleanPath(f)
}

type fileReq struct {
	projRef
	File string `json:"file"`
}

// gmpp.units {P, file?} -> {generation, units: UnitInfo[]}
func (s *Service) callUnits(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a fileReq) (any, error) {
	f, err := cleanFile(a.File)
	if err != nil {
		return nil, err
	}
	out := []api.UnitInfo{}
	for _, u := range pr.Units() {
		if f == "" || u.File == f {
			out = append(out, u)
		}
	}
	return map[string]any{"generation": pr.Generation(), "units": out}, nil
}

// gmpp.unit {P, unit | file+line} -> {unit, text, spans}
func (s *Service) callUnit(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Unit *int   `json:"unit"`
	File string `json:"file"`
	Line int    `json:"line"`
}) (any, error) {
	var u api.UnitInfo
	switch {
	case a.Unit != nil:
		found := false
		for _, x := range pr.Units() {
			if x.ID == *a.Unit {
				u, found = x, true
				break
			}
		}
		if !found {
			return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no unit " + strconv.Itoa(*a.Unit)}
		}
	case a.File != "" && a.Line > 0:
		f, err := cleanFile(a.File)
		if err != nil {
			return nil, err
		}
		x, ok := pr.UnitAt(f, a.Line)
		if !ok {
			return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no unit at " + f + ":" + strconv.Itoa(a.Line)}
		}
		u = x
	default:
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "name a unit, or a file and a line"}
	}
	txt, _ := pr.UnitText(u.ID)
	return map[string]any{"unit": u, "text": txt, "spans": nz2(pr.SourceSpans(u.ID))}, nil
}

func nz2[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

// OutlineItem is one entry of a file's outline: a compiled unit that starts in the file.
type OutlineItem struct {
	Unit       int    `json:"unit"`
	Kind       string `json:"kind"`
	Object     string `json:"object,omitempty"`
	Attr       string `json:"attr,omitempty"`
	Line       int    `json:"line"`
	EndLine    int    `json:"endLine,omitempty"`
	Overridden bool   `json:"overridden,omitempty"`
}

// OutlineFile is the outline of one file.
type OutlineFile struct {
	File  string        `json:"file"`
	Items []OutlineItem `json:"items"`
}

// gmpp.outline {P, file?} -> {generation, files: [{file, items: [OutlineItem]}]}: the units by the
// file they start in, in line order (the files by name); a light list for a tree view.
func (s *Service) callOutline(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a fileReq) (any, error) {
	f, err := cleanFile(a.File)
	if err != nil {
		return nil, err
	}
	by := map[string][]OutlineItem{}
	for _, u := range pr.Units() {
		if u.File == "" || (f != "" && u.File != f) {
			continue
		}
		by[u.File] = append(by[u.File], OutlineItem{Unit: u.ID, Kind: u.Kind, Object: u.Object, Attr: u.Attr, Line: u.Line, EndLine: u.EndLine, Overridden: u.Overridden})
	}
	names := make([]string, 0, len(by))
	for n := range by {
		names = append(names, n)
	}
	sort.Strings(names)
	files := make([]OutlineFile, 0, len(names))
	for _, n := range names {
		it := by[n]
		sort.SliceStable(it, func(i, j int) bool { return it[i].Line < it[j].Line })
		files = append(files, OutlineFile{File: n, Items: it})
	}
	return map[string]any{"generation": pr.Generation(), "files": files}, nil
}

// gmpp.spans {P, unit} -> {unit, spans: Span[]}
func (s *Service) callSpans(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Unit int `json:"unit"`
}) (any, error) {
	return map[string]any{"unit": a.Unit, "spans": nz2(pr.SourceSpans(a.Unit))}, nil
}

// gmpp.folds {P, file} -> {file, folds: FoldRange[]}
func (s *Service) callFolds(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a fileReq) (any, error) {
	f, err := cleanFile(a.File)
	if err != nil || f == "" {
		return nil, firstErr(err, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "folds needs a file"})
	}
	return map[string]any{"file": f, "folds": nz2(pr.Folds(f))}, nil
}

// gmpp.refs {P, name} -> {name, count, references}: name is ATTR or OBJECT/ATTR.
func (s *Service) callRefs(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Name string `json:"name"`
}) (any, error) {
	if a.Name == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "refs needs a name"}
	}
	rs, err := pr.Refs(a.Name)
	if err != nil {
		return nil, err
	}
	return map[string]any{"name": a.Name, "count": len(rs), "references": rs}, nil
}

// gmpp.reload {P, files[]} -> api.FileUpdate: re-read files from disk, dropping their unsaved text.
func (s *Service) callReload(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Files []string `json:"files"`
}) (any, error) {
	if len(a.Files) == 0 {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "reload needs files (reloadAll reads them all)"}
	}
	names := make([]string, len(a.Files))
	for i, f := range a.Files {
		n, err := diskbridge.CleanPath(f)
		if err != nil {
			return nil, err
		}
		names[i] = n
	}
	return pr.Reload(names...)
}

// ---- format range ----------------------------------------------------------------------------------------

// gmpp.format.range {text, from, to, cursors?[], options?: api.FormatOptions} -> api.FormatResult
// (pure): lays out only the lines that hold the bytes from..to of text (from == to: a cursor) and maps
// the cursors into the result (mapOk false when the two texts differ in more than whitespace).
func (s *Service) callFormatRange(_ diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		Text    string            `json:"text"`
		From    int               `json:"from"`
		To      int               `json:"to"`
		Cursors []int             `json:"cursors"`
		Options api.FormatOptions `json:"options"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := checkText(a.Text); err != nil {
		return nil, err
	}
	if a.From < 0 || a.To < a.From || a.To > len(a.Text) {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "from..to is not a range of the text"}
	}
	o := a.Options
	o.Range = &api.Range{From: a.From, To: a.To}
	o.Cursors = a.Cursors
	var r *api.FormatResult
	err = diskbridge.Guard("gmpp.format.range", func() (e error) {
		r, e = api.FormatText([]byte(a.Text), o)
		return e
	})
	if err != nil {
		return nil, projErr(err)
	}
	return r, nil
}

// ---- plans ----------------------------------------------------------------------------------------------------

// gmpp.plan.apply {P, planId, partial?} -> {result: api.ApplyResult}: writes a plan made by
// rename.plan, values.plan or format.plan (the handle holds the last 16, until the project changes).
func (s *Service) callPlanApply(c diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	PlanID  uint64 `json:"planId"`
	Partial bool   `json:"partial"`
}) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	res, err := pr.ApplyPlan(a.PlanID, a.Partial)
	if err != nil {
		return nil, err
	}
	return map[string]any{"result": res}, nil
}

// ---- tracked objects and config ----------------------------------------------------------------------------

type objectsReq struct {
	projRef
	Objects []string `json:"objects"`
}

func (s *Service) objectsCall(c diskbridge.Caller, rq objectsReq, fn func(b *diskbridge.Bridge, fsys FS, objs []string) (map[string]any, error)) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if len(rq.Objects) == 0 {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "name at least one object (#N)"}
	}
	if _, err := parseObjects(rq.Objects); err != nil {
		return nil, err
	}
	dir, err := diskbridge.CleanPath(rq.Dir)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	if _, err := b.RootInfo(rq.Root); err != nil {
		return nil, err
	}
	var out map[string]any
	err = diskbridge.Guard("gmpp objects", func() (e error) {
		out, e = fn(b, fsOf(b, rq.Root, dir), rq.Objects)
		return e
	})
	if err != nil {
		return nil, projErr(err)
	}
	// the project file changed: the open handle is stale, the next call opens it again (unsaved
	// text is the editor's; it sends it again with updateFile)
	s.closeAs(b, rq.Root, dir)
	if pr, err := s.open(b, rq.Root, dir); err == nil {
		out["objects"] = nz2(pr.Config().Objects)
	}
	return out, nil
}

// gmpp.add {root, dir, objects[]} -> {added[], alreadyTracked, objects[]}: adds dbrefs to the
// project's tracked list, atomically (a folder with no project file gets one that holds the list).
func (s *Service) callAdd(c diskbridge.Caller, a objectsReq) (any, error) {
	return s.objectsCall(c, a, func(_ *diskbridge.Bridge, fsys FS, objs []string) (map[string]any, error) {
		added, err := api.AddObjects(fsys, objs)
		if err != nil {
			return nil, err
		}
		return map[string]any{"added": added, "alreadyTracked": len(uniqueObjects(objs)) - len(added)}, nil
	})
}

// gmpp.remove {root, dir, objects[]} -> {removed[], notTracked[], objects[]}.
func (s *Service) callRemove(c diskbridge.Caller, a objectsReq) (any, error) {
	return s.objectsCall(c, a, func(_ *diskbridge.Bridge, fsys FS, objs []string) (map[string]any, error) {
		removed, not, err := api.RemoveObjects(fsys, objs)
		if err != nil {
			return nil, err
		}
		return map[string]any{"removed": removed, "notTracked": not}, nil
	})
}

func uniqueObjects(in []string) map[int64]bool {
	m := map[int64]bool{}
	objs, _ := parseObjects(in)
	for _, n := range objs {
		m[n] = true
	}
	return m
}

// gmpp.config.set: TODO(gmpp api SetConfig): the workbench api worker adds Project.SetConfig (a
// verified, atomic write of the project file); until it lands the call is "unsupported". The shape
// reserved: {P, config: api.Config} -> {config}.
func (s *Service) callConfigSet(c diskbridge.Caller, p json.RawMessage) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	return nil, &diskbridge.Error{Code: diskbridge.CodeUnsupported, Message: "changing the project file's settings is not available yet (gmpp api SetConfig); use gmpp.add and gmpp.remove for the tracked objects"}
}

// ---- the store: snapshots, diff, base -----------------------------------------------------------------------

func (s *Service) storeCall(b *diskbridge.Bridge, pr *api.Project, a projRef, write bool, fn func(st *api.Store) (any, error)) (any, error) {
	var out any
	err := s.withStore(b, a.Root, storePage(pr, mustClean(a.Dir)), write, false, func(st *api.Store) error {
		var e error
		out, e = fn(st)
		return e
	})
	return out, err
}

var errNoStore = &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "the project has no store"}

// gmpp.store.snapshots {P} -> {store: bool, snapshots: SnapshotInfo[], refs: Ref[]}; no store: store false and empty lists.
func (s *Service) callSnapshots(_ diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a projRef) (any, error) {
	out, err := s.storeCall(b, pr, a, false, func(st *api.Store) (any, error) {
		if st == nil {
			return nil, nil
		}
		sn, err := st.Snapshots()
		if err != nil {
			return nil, err
		}
		rf, err := st.Refs()
		if err != nil {
			return nil, err
		}
		return map[string]any{"store": true, "snapshots": nz2(sn), "refs": nz2(rf)}, nil
	})
	if err == nil && out == nil {
		out = map[string]any{"store": false, "snapshots": []api.SnapshotInfo{}, "refs": []api.Ref{}}
	}
	return out, err
}

// gmpp.store.diff {P, a, b, detail?} -> {diff: api.SnapshotDiff}: a and b are snapshot ids, prefixes,
// counters or ref names.
func (s *Service) callStoreDiff(_ diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	A      string `json:"a"`
	B      string `json:"b"`
	Detail bool   `json:"detail"`
}) (any, error) {
	if a.A == "" || a.B == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "diff needs a and b"}
	}
	out, err := s.storeCall(b, pr, a.projRef, false, func(st *api.Store) (any, error) {
		if st == nil {
			return nil, errNoStore
		}
		d, err := st.DiffSnapshots(a.A, a.B, a.Detail)
		if err != nil {
			return nil, err
		}
		return map[string]any{"diff": d}, nil
	})
	return out, err
}

func gameOf(pr *api.Project, g string) string {
	if g != "" {
		return g
	}
	if c := pr.Config().Game; c != "" {
		return c
	}
	return api.DefaultGame
}

// gmpp.base.show {P, game?, log?} -> {store, base: api.BaseInfo, log?: BaseMove[]}: the game's base
// snapshot (default game: the project file's, else "default"); no store: store false and no base.
func (s *Service) callBaseShow(_ diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Game string `json:"game"`
	Log  bool   `json:"log"`
}) (any, error) {
	game := gameOf(pr, a.Game)
	out, err := s.storeCall(b, pr, a.projRef, false, func(st *api.Store) (any, error) {
		if st == nil {
			return nil, nil
		}
		in, err := st.BaseShow(game)
		if err != nil {
			return nil, err
		}
		m := map[string]any{"store": true, "base": in}
		if a.Log {
			lg, err := st.BaseLog(game)
			if err != nil {
				return nil, err
			}
			m["log"] = nz2(lg)
		}
		return m, nil
	})
	if err == nil && out == nil {
		out = map[string]any{"store": false, "base": nil}
	}
	return out, err
}

// gmpp.base.advance {P, game?, to, allowShrink?, note?} -> {result: api.BaseAdvanceResult}: moves the
// base of the game to a snapshot; one that covers less than the base is refused (code gmpp, the
// message says what would be lost) unless allowShrink.
func (s *Service) callBaseAdvance(c diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Game        string `json:"game"`
	To          string `json:"to"`
	AllowShrink bool   `json:"allowShrink"`
	Note        string `json:"note"`
}) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if a.To == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "advance needs to (a snapshot)"}
	}
	game := gameOf(pr, a.Game)
	return s.storeCall(b, pr, a.projRef, true, func(st *api.Store) (any, error) {
		if st == nil {
			return nil, errNoStore
		}
		r, err := st.BaseAdvance(game, a.To, api.BaseAdvanceOptions{AllowShrink: a.AllowShrink, Note: a.Note})
		if err != nil {
			return nil, err
		}
		return map[string]any{"result": r}, nil
	})
}
