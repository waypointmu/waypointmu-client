// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
	"errors"
	"path"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/waypointmu/gmpp/api"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// The workbench calls: the preprocessed output with its line map, defines, include tree, off lines,
// symbols, the dry run, the build options and the project file's settings. The JSON shapes are in
// contract.go (section "The workbench calls").
//
// The output of a build can be a megabyte (the space tree with -DWITH_EXISTING is 4,985 lines), so
// gmpp.output answers with a summary and keeps the whole api.Output on the host under its id; the
// page calls (output.lines, output.commands, output.locate, output.linesAt) read it from there.

const (
	// quietPeriod: a workbench job that ends within it emits no progress events (the cheap calls).
	quietPeriod = 50 * time.Millisecond
	// outputsPerProject is how many outputs the host keeps for one open project (the oldest goes first).
	outputsPerProject = 8
	// maxPage caps the lines or commands of one page.
	maxPage = 2000
	// maxCommandText caps the text of a command in output.commands.
	maxCommandText = 4096
)

// ---- the cache of outputs ----------------------------------------------------------------------------------------

type outEntry struct {
	caller string
	pkey   string // the project handle (caller, root id, folder)
	root   string // the root id (to drop on a revoke)
	id     string
	out    *api.Output
	starts []int32 // byte offset of each line of out.Text
	base   int     // lines before the first one of out.Text (a range output starts mid-way)
}

type wbState struct {
	mu    sync.Mutex
	byKey map[string]*outEntry // caller \x00 id
	order map[string][]string  // project handle -> keys, oldest first
	// hold is a test seam: called inside the output job before the build (nil: nothing).
	hold func(ctx context.Context)
}

func (w *wbState) put(e *outEntry) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.byKey == nil {
		w.byKey, w.order = map[string]*outEntry{}, map[string][]string{}
	}
	k := e.caller + "\x00" + e.id
	if old := w.byKey[k]; old != nil { // the same id again replaces it
		w.unlink(old.pkey, k)
	}
	w.byKey[k] = e
	w.order[e.pkey] = append(w.order[e.pkey], k)
	for len(w.order[e.pkey]) > outputsPerProject {
		delete(w.byKey, w.order[e.pkey][0])
		w.order[e.pkey] = w.order[e.pkey][1:]
	}
}

func (w *wbState) unlink(pkey, k string) {
	l := w.order[pkey]
	for i := range l {
		if l[i] == k {
			w.order[pkey] = append(l[:i:i], l[i+1:]...)
			return
		}
	}
}

func (w *wbState) get(caller, id string) *outEntry {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.byKey[caller+"\x00"+id]
}

func (w *wbState) dropProject(pkey string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, k := range w.order[pkey] {
		delete(w.byKey, k)
	}
	delete(w.order, pkey)
}

func (w *wbState) dropRoot(root string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for k, e := range w.byKey {
		if e.root == root {
			delete(w.byKey, k)
			w.unlink(e.pkey, k)
		}
	}
}

func (s *Service) outputOf(c diskbridge.Caller, id string) (*outEntry, error) {
	if id == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "the call needs the id of an output"}
	}
	if e := s.wb.get(c.ID, id); e != nil {
		return e, nil
	}
	return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no output " + jsonQuote(id) +
		": the host keeps the " + itoa(outputsPerProject) + " most recent outputs of a project and drops them when the project is closed; build it again with gmpp.output"}
}

func jsonQuote(s string) string { b, _ := json.Marshal(s); return string(b) }

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func lineStarts(text string) []int32 {
	n := strings.Count(text, "\n")
	st := make([]int32, 0, n+1)
	if text == "" {
		return st
	}
	st = append(st, 0)
	for i := 0; i < len(text); i++ {
		if text[i] == '\n' && i+1 < len(text) {
			st = append(st, int32(i+1))
		}
	}
	return st
}

// lineText is the text of the k-th (0-based) line without its newline.
func (e *outEntry) lineText(k int) string {
	a := int(e.starts[k])
	b := len(e.out.Text)
	if k+1 < len(e.starts) {
		b = int(e.starts[k+1])
	}
	return strings.TrimSuffix(e.out.Text[a:b], "\n")
}

// ---- requests ---------------------------------------------------------------------------------------------------

// The entry file of a build is "entry" in the JSON: "root" is already the root id of P.
type entryReq struct {
	projRef
	Entry string `json:"entry"`
}

type outputReq struct {
	liveReq
	Entry        string            `json:"entry"`
	Options      *api.BuildOptions `json:"options"`
	Markers      api.MarkerOptions `json:"markers"`
	Range        *api.CommandRange `json:"range"`
	Trailer      bool              `json:"trailer"`
	IncludeLines bool              `json:"includeLines"`
}

type checkOutReq struct {
	liveReq
	Entry       string            `json:"entry"`
	Options     *api.BuildOptions `json:"options"`
	Markers     api.MarkerOptions `json:"markers"`
	MaxLine     int               `json:"maxLine"`
	NeedAccount bool              `json:"needAccount"`
}

type dryrunReq struct {
	liveReq
	Entry   string            `json:"entry"`
	Options *api.BuildOptions `json:"options"`
	Markers api.MarkerOptions `json:"markers"`
	Pace    api.Pace          `json:"pace"`
	// RequireAccount refuses commands with no account (before the first marker and no defaultUser).
	RequireAccount bool `json:"requireAccount"`
	ChunkSize      int  `json:"chunkSize"`
}

type definesReq struct {
	liveReq
	Entry          string            `json:"entry"`
	Options        *api.BuildOptions `json:"options"`
	Guesses        bool              `json:"guesses"`
	IgnoredNames   []string          `json:"ignoredNames"`
	DefineNames    []string          `json:"defineNames"`
	DefinePatterns []string          `json:"definePatterns"`
}

type pageReq struct {
	ID    string `json:"id"`
	From  int    `json:"from"`
	Count int    `json:"count"`
}

func (p pageReq) count(def int) int {
	switch {
	case p.Count <= 0:
		return def
	case p.Count > maxPage:
		return maxPage
	}
	return p.Count
}

func cleanEntry(e string) (string, error) {
	if e == "" {
		return "", nil
	}
	return diskbridge.CleanPath(e)
}

// ---- registration -----------------------------------------------------------------------------------------------

func (s *Service) registerWorkbench(d *diskbridge.Dispatcher) {
	h := d.HandleCaller
	h("gmpp.output", s.callOutput)
	h("gmpp.output.lines", s.callOutputLines)
	h("gmpp.output.commands", s.callOutputCommands)
	h("gmpp.output.locate", s.callOutputLocate)
	h("gmpp.output.linesAt", s.callOutputLinesAt)
	h("gmpp.defines", s.callDefines)
	h("gmpp.includes", pcall(s, s.callIncludes))
	h("gmpp.offlines", pcall(s, s.callOffLines))
	h("gmpp.symbolAt", pcall(s, s.callSymbolAt))
	h("gmpp.definitionOf", pcall(s, s.callDefinitionOf))
	h("gmpp.usesOf", pcall(s, s.callUsesOf))
	h("gmpp.check", s.callCheck)
	h("gmpp.dryrun", s.callDryRun)
	h("gmpp.options.get", pcall(s, s.callOptionsGet))
	h("gmpp.options.set", pcall(s, s.callOptionsSet))
	h("gmpp.config.plan", pcall(s, s.callConfigPlan))
	h("gmpp.config.save", pcall(s, s.callConfigSave))
	h("gmpp.config.set", pcall(s, s.callConfigSet))
	h("gmpp.suggestRoots", s.callSuggestRoots)
	h("gmpp.extractMinc", s.callExtractMinc)
}

// wbJob opens the project and runs fn as a job that stays quiet for quietPeriod.
func (s *Service) wbJob(c diskbridge.Caller, method string, rq liveReq, fn func(ctx context.Context, pg prog, pr *api.Project, id string) (any, error)) (any, error) {
	pr, err := s.open(s.viewOf(c), rq.Root, rq.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	rq.ID = s.jobID(rq.ID)
	return s.runJobQ(c, method, rq, quietPeriod, func(ctx context.Context, pg prog) (any, error) {
		return fn(ctx, pg, pr, rq.ID) // runJob maps a failure with no result (liveErr), a cancel included
	})
}

// ---- gmpp.output --------------------------------------------------------------------------------------------------

type outputSummary struct {
	ID         string              `json:"id"`
	Root       string              `json:"root"` // the entry file that was built
	Generation uint64              `json:"generation"`
	Cached     bool                `json:"cached"`
	Took       time.Duration       `json:"took"` // nanoseconds, as gmpp
	TookMs     float64             `json:"tookMs"`
	Total      int                 `json:"total"` // bytes of the text
	LineCount  int                 `json:"lineCount"`
	CommandCnt int                 `json:"commandCount"` // commands of the whole output (a range lists fewer)
	Counts     api.OutputCounts    `json:"counts"`
	Fatal      bool                `json:"fatal"`
	Problems   []api.OutputProblem `json:"problems"`
	Stderr     string              `json:"stderr"`
	Markers    []api.OutputMarker  `json:"markers"`
	Chunks     []api.OutputChunk   `json:"chunks"`
	Defines    []string            `json:"defines"`
	Include    []string            `json:"include"`
	Own        bool                `json:"own"`
	Base       int                 `json:"firstLine"` // the number of the first line of the text (1 unless a range)
	Lines      []outLine           `json:"lines,omitempty"`
	More       bool                `json:"linesMore,omitempty"`
}

func nz1[T any](v []T) []T {
	if v == nil {
		return []T{}
	}
	return v
}

func (s *Service) callOutput(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[outputReq](p)
	if err != nil {
		return nil, err
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	d := mustClean(a.Dir)
	return s.wbJob(c, "gmpp.output", a.liveReq, func(ctx context.Context, pg prog, pr *api.Project, id string) (any, error) {
		pg("preprocess", 0, 1, entry)
		if h := s.wb.hold; h != nil {
			h(ctx)
		}
		out, err := pr.Output(api.OutputOptions{Root: entry, Build: a.Options, Trailer: a.Trailer, Markers: a.Markers, Range: a.Range})
		if err != nil {
			return nil, err
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		e := &outEntry{caller: c.ID, pkey: key(b.Who(), a.Root, d), root: a.Root, id: id, out: out, starts: lineStarts(out.Text)}
		if a.Range != nil && len(out.Commands) > 0 {
			e.base = out.Commands[0].Line - 1
		}
		s.wb.put(e)
		pg("preprocess", 1, 1, entry)
		sum := &outputSummary{ID: id, Root: out.Root, Generation: out.Generation, Cached: out.Cached, Took: out.Took,
			TookMs: float64(out.Took) / float64(time.Millisecond), Total: len(out.Text), LineCount: len(e.starts), CommandCnt: out.Total,
			Counts: out.Counts, Fatal: out.Fatal, Problems: nz1(out.Problems), Stderr: out.Stderr, Markers: nz1(out.Markers),
			Chunks: nz1(out.Chunks), Defines: nz1(out.Defines), Include: nz1(out.Include), Own: out.Own, Base: e.base + 1}
		if a.IncludeLines {
			sum.Lines = e.page(1+e.base, maxPage)
			sum.More = len(sum.Lines) < len(e.starts)
		}
		return sum, nil
	})
}

// ---- the page calls ----------------------------------------------------------------------------------------------

type outLine struct {
	N       int              `json:"n"`
	Text    string           `json:"text"`
	Line    int              `json:"line,omitempty"`   // the source line it came from (the first run)
	Origin  *api.SourceRange `json:"origin,omitempty"` // the first run of source lines
	User    string           `json:"user,omitempty"`
	Command int              `json:"command"`
}

// page lists count lines from the line numbered from (1-based, in the numbering of the whole output).
func (e *outEntry) page(from, count int) []outLine {
	k := from - 1 - e.base
	if k < 0 {
		k = 0
	}
	out := make([]outLine, 0, min(count, max(len(e.starts)-k, 0)))
	for ; k < len(e.starts) && len(out) < count; k++ {
		n := e.base + k + 1
		l := outLine{N: n, Text: e.lineText(k), Command: -1}
		if c, ok := e.out.LineAt(n); ok {
			l.Command, l.User = c.Index, c.User
			if len(c.Source) > 0 {
				o := c.Source[0]
				l.Origin, l.Line = &o, o.Line
			}
		}
		out = append(out, l)
	}
	return out
}

func (s *Service) callOutputLines(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[pageReq](p)
	if err != nil {
		return nil, err
	}
	e, err := s.outputOf(c, a.ID)
	if err != nil {
		return nil, err
	}
	if a.From <= 0 {
		a.From = 1 + e.base
	}
	ls := e.page(a.From, a.count(200))
	next := a.From + len(ls)
	return map[string]any{"id": a.ID, "lines": ls, "total": len(e.starts), "firstLine": e.base + 1, "next": next, "done": next > e.base+len(e.starts)}, nil
}

type cmdOut struct {
	Index      int               `json:"index"`
	Line       int               `json:"line"`
	EndLine    int               `json:"endLine"`
	Kind       string            `json:"kind"`
	Object     string            `json:"object,omitempty"`
	Attr       string            `json:"attr,omitempty"`
	Text       string            `json:"text"`
	Truncated  bool              `json:"truncated,omitempty"`
	Bytes      int               `json:"bytes"` // the whole command's length
	Source     []api.SourceRange `json:"source"`
	User       string            `json:"user,omitempty"`
	Marker     string            `json:"marker,omitempty"`
	Overridden bool              `json:"overridden,omitempty"`
	TooLong    bool              `json:"tooLong,omitempty"`
	Unit       int               `json:"unit"`
}

func capText(t string) (string, bool) {
	if len(t) <= maxCommandText {
		return t, false
	}
	n := maxCommandText
	for n > 0 && !utf8.RuneStart(t[n]) {
		n--
	}
	return t[:n], true
}

func (s *Service) callOutputCommands(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[pageReq](p)
	if err != nil {
		return nil, err
	}
	e, err := s.outputOf(c, a.ID)
	if err != nil {
		return nil, err
	}
	cmds := e.out.Commands
	i := sort.Search(len(cmds), func(i int) bool { return cmds[i].Index >= a.From })
	n := a.count(200)
	list := make([]cmdOut, 0, min(n, len(cmds)-i))
	for ; i < len(cmds) && len(list) < n; i++ {
		oc := &cmds[i]
		txt, tr := capText(oc.Text)
		list = append(list, cmdOut{Index: oc.Index, Line: oc.Line, EndLine: oc.EndLine, Kind: oc.Kind, Object: oc.Object, Attr: oc.Attr,
			Text: txt, Truncated: tr, Bytes: len(oc.Text), Source: nz1(oc.Source), User: oc.User, Marker: oc.Marker,
			Overridden: oc.Overridden, TooLong: oc.TooLong, Unit: oc.Unit})
	}
	next := -1
	if i < len(cmds) {
		next = cmds[i].Index
	}
	return map[string]any{"id": a.ID, "commands": list, "listed": len(cmds), "total": e.out.Total, "next": next}, nil
}

func (s *Service) callOutputLocate(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		ID   string `json:"id"`
		Line int    `json:"line"`
		Col  int    `json:"col"`
	}](p)
	if err != nil {
		return nil, err
	}
	e, err := s.outputOf(c, a.ID)
	if err != nil {
		return nil, err
	}
	if a.Line <= 0 {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "locate needs the output line (1-based)"}
	}
	if a.Col <= 0 {
		a.Col = 1
	}
	loc, ok := e.out.Locate(a.Line, a.Col)
	res := map[string]any{"id": a.ID, "line": a.Line, "found": ok, "command": loc.Command, "source": []api.SourceRange{}}
	if cm, has := e.out.LineAt(a.Line); has {
		res["source"] = nz1(cm.Source)
		res["user"] = cm.User
		res["includedFrom"] = cm.IncludedFrom
	}
	if ok {
		res["file"], res["srcLine"], res["srcCol"], res["exact"] = loc.File, loc.Line, loc.Col, loc.Exact
	}
	if cm, has := e.out.LineAt(a.Line); has && cm.Marker != "" {
		// a `\COBRALAUNCH_USER:` / `\GMPP:` line: it is found, at its own source position when the output
		// knows it (Output.Markers), else where the next command that has a source comes from
		res["marker"], res["markerKind"] = true, cm.Marker
		if !ok {
			file, line, col, own := markerOrigin(e.out, cm)
			if file != "" {
				res["found"], res["file"], res["srcLine"], res["srcCol"], res["exact"] = true, file, line, col, false
				res["markerOwn"] = own
			}
		} else {
			res["markerOwn"] = true
		}
	}
	return res, nil
}

func (s *Service) callOutputLinesAt(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		ID   string `json:"id"`
		File string `json:"file"`
		Line int    `json:"line"`
	}](p)
	if err != nil {
		return nil, err
	}
	e, err := s.outputOf(c, a.ID)
	if err != nil {
		return nil, err
	}
	f, err := diskbridge.CleanPath(a.File)
	if err != nil {
		return nil, err
	}
	pos := e.out.OutputLines(f, a.Line)
	lines := e.out.LinesAt(f, a.Line)
	if pos == nil {
		pos = []api.OutPos{}
	}
	return map[string]any{"id": a.ID, "file": f, "line": a.Line, "lines": lines, "positions": pos}, nil
}

// ---- defines, includes, off lines, symbols -----------------------------------------------------------------

func (s *Service) callDefines(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[definesReq](p)
	if err != nil {
		return nil, err
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	bridge := s.viewOf(c)
	return s.wbJob(c, "gmpp.defines", a.liveReq, func(_ context.Context, pg prog, pr *api.Project, _ string) (any, error) {
		pg("defines", 0, 1, "")
		do := api.DefinesOptions{Root: entry, NoHeuristic: !a.Guesses, IgnoredNames: a.IgnoredNames, DefineNames: a.DefineNames, DefinePatterns: a.DefinePatterns}
		var rep *api.DefinesReport
		var err error
		if hasBuildOptions(a.Options) {
			rep, err = whatIfDefines(bridge, pr, a.Root, a.Dir, entry, a.Options, do)
		} else if rep, err = pr.Defines(do); err != nil && entry != "" {
			rep, err = whatIfDefines(bridge, pr, a.Root, a.Dir, entry, nil, do) // an entry that is no root of the project
		}
		if err != nil {
			return nil, err
		}
		pg("defines", 1, 1, "")
		return rep, nil
	})
}

func whatIfDefines(b *diskbridge.Bridge, pr *api.Project, root, dir, entry string, o *api.BuildOptions, do api.DefinesOptions) (*api.DefinesReport, error) {
	w, err := whatIfProject(b, pr, root, dir, entry, o)
	if err != nil {
		return nil, err
	}
	do.Root = ""
	return w.Defines(do)
}

func (s *Service) callIncludes(_ diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Entry   string            `json:"entry"`
	Options *api.BuildOptions `json:"options"`
}) (any, error) {
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	if !hasBuildOptions(a.Options) {
		t, err := pr.IncludeTree(entry)
		if err == nil || entry == "" {
			return t, err
		}
	}
	w, err := whatIfProject(b, pr, a.Root, a.Dir, entry, a.Options)
	if err != nil {
		return nil, err
	}
	return w.IncludeTree("")
}

func (s *Service) callOffLines(_ diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	File    string            `json:"file"`
	Entry   string            `json:"entry"`
	Options *api.BuildOptions `json:"options"`
}) (any, error) {
	f, err := diskbridge.CleanPath(a.File)
	if err != nil || a.File == "" {
		return nil, firstErr(err, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "offlines needs a file"})
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	switch {
	case hasBuildOptions(a.Options):
	case entry == "":
		return map[string]any{"file": f, "ranges": nz1(pr.OffLines(f))}, nil
	default:
		if roots := pr.Config().Roots; len(roots) == 1 && path.Clean(roots[0]) == entry {
			return map[string]any{"file": f, "ranges": nz1(pr.OffLines(f))}, nil // the project's only root
		}
	}
	w, err := whatIfProject(b, pr, a.Root, a.Dir, entry, a.Options)
	if err != nil {
		return nil, err
	}
	return map[string]any{"file": f, "ranges": nz1(w.OffLines(f)), "whatIf": true}, nil
}

func (s *Service) callSymbolAt(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	File string `json:"file"`
	Line int    `json:"line"`
	Col  int    `json:"col"`
}) (any, error) {
	f, err := diskbridge.CleanPath(a.File)
	if err != nil || a.File == "" {
		return nil, firstErr(err, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "symbolAt needs a file, a line and a column"})
	}
	return pr.SymbolAt(f, a.Line, a.Col)
}

type nameReq struct {
	projRef
	Name  string `json:"name"`
	Entry string `json:"entry"`
}

func (s *Service) callDefinitionOf(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a nameReq) (any, error) {
	if a.Name == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "definitionOf needs a name"}
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	sites, ok := pr.DefinitionOf(a.Name, entry)
	return map[string]any{"name": a.Name, "found": ok, "sites": nz1(sites)}, nil
}

func (s *Service) callUsesOf(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a nameReq) (any, error) {
	if a.Name == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "usesOf needs a name"}
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	u := pr.UsesOf(a.Name, entry)
	return map[string]any{"name": a.Name, "count": len(u), "uses": nz1(u)}, nil
}

func (s *Service) callSuggestRoots(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[projRef](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	if _, err := b.RootInfo(a.Root); err != nil {
		return nil, err
	}
	d, err := diskbridge.CleanPath(a.Dir)
	if err != nil {
		return nil, err
	}
	r, err := api.SuggestRootsIn(fsOf(b, a.Root, d))
	if err != nil {
		return nil, projErr(err)
	}
	return map[string]any{"roots": nz1(r)}, nil
}

// ---- check and dry run -------------------------------------------------------------------------------------------

func (s *Service) callCheck(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[checkOutReq](p)
	if err != nil {
		return nil, err
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	return s.wbJob(c, "gmpp.check", a.liveReq, func(_ context.Context, pg prog, pr *api.Project, _ string) (any, error) {
		pg("check", 0, 1, entry)
		cs, err := pr.Check(api.CheckOptions{Root: entry, Build: a.Options, Markers: a.Markers, MaxLine: a.MaxLine, NeedAccount: a.NeedAccount})
		if err != nil {
			return nil, err
		}
		pg("check", 1, 1, entry)
		return cs, nil
	})
}

// gmpp.dryrun: the output of the same compile as gmpp.output (unsaved text counts), the accounts
// applied as the upload would, planned as an UploadSchedule and rendered by api.DryRun with the
// estimate of the pace.
func (s *Service) callDryRun(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[dryrunReq](p)
	if err != nil {
		return nil, err
	}
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	return s.wbJob(c, "gmpp.dryrun", a.liveReq, func(_ context.Context, pg prog, pr *api.Project, _ string) (any, error) {
		pg("dryrun", 0, 1, entry)
		out, err := pr.Output(api.OutputOptions{Root: entry, Build: a.Options, Markers: a.Markers})
		if err != nil {
			return nil, err
		}
		comp := &api.Compiled{Commands: strings.Split(strings.TrimSuffix(out.Text, "\n"), "\n"), Diagnostics: out.Stderr, Fatal: out.Fatal}
		if out.Text == "" {
			comp.Commands = []string{}
		}
		uo := api.UploadUserOptions{DefaultUser: a.Markers.DefaultUser, Aliases: a.Markers.Aliases, Pattern: a.Markers.Pattern,
			UserMap: a.Markers.UserMap, RequireAccount: a.RequireAccount}
		var probs []api.Problem
		if !comp.Fatal {
			if comp, probs, err = api.ApplyUploadUsers(comp, uo); err != nil {
				return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "markers: " + err.Error()}
			}
		}
		sched := api.UploadPlan(api.UploadInput{Compiled: comp, Pace: a.Pace, Options: api.UploadPlanOptions{ChunkSize: a.ChunkSize}})
		sched.Problems = append(sched.Problems, probs...)
		var users []api.UserMap
		seen := map[string]bool{}
		for _, ch := range out.Chunks {
			if ch.User == "" || seen[ch.User] {
				continue
			}
			seen[ch.User] = true
			g := ch.Game
			if g == "" {
				g = ch.User
			}
			users = append(users, api.UserMap{Script: ch.User, Game: g, Mapped: g != ch.User})
		}
		dr := api.DryRunOptions{Users: users, Pace: a.Pace, DefinesSummary: strings.Join(out.Defines, " ")}
		text := api.DryRun(sched, dr)
		est := api.EstimateUpload(sched, a.Pace)
		pg("dryrun", 1, 1, entry)
		return map[string]any{
			"text": text, "estimate": map[string]any{"ms": est.Milliseconds(), "seconds": est.Seconds()},
			"commands": sched.Commands, "problems": nz1(sched.Problems), "generation": out.Generation,
		}, nil
	})
}

// ---- options and the project file --------------------------------------------------------------------------------

func (s *Service) callOptionsGet(_ diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, _ projRef) (any, error) {
	cfg := pr.Config()
	presets := cfg.Presets
	if presets == nil {
		presets = map[string]api.Preset{}
	}
	ov := cfg.Overrides
	if ov == nil {
		ov = map[string]string{}
	}
	return map[string]any{"options": pr.Options(), "flags": cfg.Flags, "overrides": ov, "presets": presets, "activePreset": cfg.ActivePreset}, nil
}

func (s *Service) callOptionsSet(c diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Patch api.OptionsPatch `json:"patch"`
}) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	ch, err := pr.SetOptions(a.Patch)
	if err != nil {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: err.Error()}
	}
	return ch, nil
}

func (s *Service) callConfigPlan(c diskbridge.Caller, b *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Patch *api.OptionsPatch `json:"patch"`
}) (any, error) {
	if a.Patch != nil { // a patch changes the options held in memory, as options.set does
		if err := mustWrite(c); err != nil {
			return nil, err
		}
		if _, err := pr.SetOptions(*a.Patch); err != nil {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: err.Error()}
		}
	}
	return pr.PlanConfig()
}

// configErr maps the library's "changed since the plan" refusal to the conflict code.
func configErr(err error) error {
	if err == nil {
		return nil
	}
	if strings.Contains(err.Error(), "changed since the plan") {
		return &diskbridge.Error{Code: diskbridge.CodeConflict, Message: "the project file changed since the plan was made: plan again and look at the difference"}
	}
	return err
}

func (s *Service) callConfigSave(c diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Token string `json:"token"`
}) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if a.Token == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "config.save needs the token of a config.plan"}
	}
	pl, err := pr.PlanConfig()
	if err != nil {
		return nil, err
	}
	if pl.Token != a.Token { // the file is not what the plan the caller saw was made from
		return nil, configErr(errors.New("changed since the plan"))
	}
	if err := pr.SaveConfig(pl); err != nil {
		return nil, configErr(err)
	}
	return map[string]any{"saved": pl.Changed, "plan": pl}, nil
}

// gmpp.config.set {P, patch, token?}: SetOptions, PlanConfig and SaveConfig in one step. With a token
// (from an earlier config.plan) a file that changed since is a conflict and nothing is changed.
func (s *Service) callConfigSet(c diskbridge.Caller, _ *diskbridge.Bridge, pr *api.Project, a struct {
	projRef
	Patch api.OptionsPatch `json:"patch"`
	Token string           `json:"token"`
}) (any, error) {
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if a.Token != "" {
		pl, err := pr.PlanConfig()
		if err != nil {
			return nil, err
		}
		if pl.Token != a.Token {
			return nil, configErr(errors.New("changed since the plan"))
		}
	}
	ch, pl, err := pr.SetConfig(a.Patch)
	if err != nil {
		return nil, configErr(err)
	}
	return map[string]any{"change": ch, "plan": pl, "saved": pl != nil && pl.Changed}, nil
}

// ---- gmpp.extractMinc --------------------------------------------------------------------------------------------

func (s *Service) callExtractMinc(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Steps          []api.StepResult `json:"steps"`
		UploadResultID string           `json:"uploadResultId"`
		Path           string           `json:"path"`
		Overwrite      bool             `json:"overwrite"`
		Guard          string           `json:"guard"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if a.Path == "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "extractMinc needs the path of the file to write"}
	}
	cp, err := diskbridge.CleanPath(a.Path)
	if err != nil {
		return nil, err
	}
	steps := a.Steps
	switch {
	case a.UploadResultID != "" && len(a.Steps) > 0:
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "give steps or uploadResultId, not both"}
	case a.UploadResultID != "":
		r := s.resultOf(c, a.UploadResultID)
		if r == nil {
			return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no upload result " + jsonQuote(a.UploadResultID) + " (the host keeps the last " + itoa(maxResults) + " runs; send the steps)"}
		}
		steps = r.Steps
	case len(a.Steps) == 0:
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "extractMinc needs steps or uploadResultId"}
	}
	b := s.viewOf(c)
	fsys := fsOf(b, a.Root, mustClean(a.Dir))
	exists := false
	if _, rerr := fsys.ReadFile(cp); rerr == nil {
		exists = true
	} else if te := (*diskbridge.Error)(nil); !errors.As(rerr, &te) || te.Code != diskbridge.CodeNotFound {
		return nil, gerr(rerr)
	}
	mf, err := api.ExtractMinc(steps, api.ExtractOptions{Path: cp, Guard: a.Guard, Exists: exists && !a.Overwrite})
	if mf != nil && mf.Refused == "exists" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeExists, Path: cp, Message: cp + " exists and is not overwritten (send overwrite:true to replace it)"}
	}
	if err != nil {
		return nil, gerr(err)
	}
	if len(mf.Defines) == 0 {
		return map[string]any{"written": false, "path": cp, "names": []api.MincDefine{}, "reason": "the replies hold no `NAME | #dbref` lines (a step keeps at most maxReplies reply lines: plan with a larger maxReplies)"}, nil
	}
	data := []byte(mf.Text)
	if exists {
		err = MincFS{fsys}.WriteFile(cp, data)
	} else {
		err = fsys.WriteFile(cp, data, 0o644) // exclusive: a file that appeared meanwhile is "exists"
	}
	if err != nil {
		return nil, gerr(err)
	}
	return map[string]any{"written": true, "overwrote": exists, "path": cp, "bytes": len(data), "names": mf.Defines}, nil
}

// markerOrigin is the source position of a marker command: its own (Output.Markers, then the
// command's first source range), else the first source range of the next command that has one
// (own false).
func markerOrigin(o *api.Output, cm api.OutCommand) (file string, line, col int, own bool) {
	for _, m := range o.Markers {
		if m.Command == cm.Index && m.File != "" {
			return m.File, m.SrcLine, 1, true
		}
	}
	if len(cm.Source) > 0 {
		return cm.Source[0].File, cm.Source[0].Line, cm.Source[0].Col, true
	}
	for i := cm.Index + 1; i < len(o.Commands); i++ {
		if src := o.Commands[i].Source; len(src) > 0 {
			return src[0].File, src[0].Line, src[0].Col, false
		}
	}
	return "", 0, 0, false
}
