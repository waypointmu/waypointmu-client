// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"encoding/json"
	"errors"
	"path"
	"strings"
	"sync"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/project"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// Service keeps the open gmpp projects (one per root and folder) and registers the "gmpp.*" methods.
type Service struct {
	b        *diskbridge.Bridge
	mu       sync.Mutex
	pr       map[string]*opening
	wb       wbState    // the outputs the workbench calls keep (workbench.go)
	lc       lintCache  // the project-wide lint findings by handle and generation (lintOf)
	cacheDir string     // the derived-data cache's folder (cache.go); "" = none
	lv       *liveState // jobs, plans, store locks and the live options (live.go); the game calls need lv.o.Hub (EnableLive)
}

type opening struct {
	ready chan struct{} // closed when p or err is set
	p     *api.Project
	err   error
}

// New makes a Service over the bridge. A project is dropped when its root's grant is removed.
func New(b *diskbridge.Bridge) *Service {
	s := &Service{b: b, pr: map[string]*opening{}, lv: newLiveState(LiveOptions{})}
	b.OnRootRemoved(s.dropRoot)
	return s
}

// key names a project by caller, root and folder: two callers never share a handle, because each
// reads the files under its own policy.
func key(who, root, dir string) string { return who + "\x00" + root + "\x00" + dir }

func (s *Service) dropRoot(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k := range s.pr {
		if parts := strings.Split(k, "\x00"); len(parts) == 3 && parts[1] == id {
			delete(s.pr, k)
		}
	}
	s.wb.dropRoot(id)
}

func fsOf(b *diskbridge.Bridge, root, dir string) FS { return FS{B: b, Root: root, Dir: dir} }

// Open opens (or returns the open) project in dir of a granted root. The first call loads the
// whole project; a second call for the same folder waits for the first and shares its handle.
func (s *Service) Open(root, dir string) (*api.Project, error) { return s.open(s.b, root, dir) }

// open is Open as the caller of view b (its policy applies to every file the library touches).
func (s *Service) open(b *diskbridge.Bridge, root, dir string) (*api.Project, error) {
	d, err := diskbridge.CleanPath(dir)
	if err != nil {
		return nil, err
	}
	if _, err := b.RootInfo(root); err != nil {
		return nil, err
	}
	k := key(b.Who(), root, d)
	s.mu.Lock()
	o := s.pr[k]
	if o == nil {
		o = &opening{ready: make(chan struct{})}
		s.pr[k] = o
		s.mu.Unlock()
		o.err = diskbridge.Guard("gmpp open", func() (e error) {
			o.p, e = api.Open(api.OpenOptions{FS: fsOf(b, root, d)})
			return e
		})
		if o.err != nil {
			s.mu.Lock()
			if s.pr[k] == o {
				delete(s.pr, k) // a failed open is tried again next time
			}
			s.mu.Unlock()
		}
		close(o.ready)
	} else {
		s.mu.Unlock()
		<-o.ready
	}
	return o.p, o.err
}

// Close drops an open project.
func (s *Service) Close(root, dir string) { s.closeAs(s.b, root, dir) }

func (s *Service) closeAs(b *diskbridge.Bridge, root, dir string) {
	d, err := diskbridge.CleanPath(dir)
	if err != nil {
		return
	}
	s.mu.Lock()
	if o := s.pr[key(b.Who(), root, d)]; o != nil && o.p != nil {
		s.lc.mu.Lock()
		delete(s.lc.by, o.p)
		s.lc.mu.Unlock()
	}
	delete(s.pr, key(b.Who(), root, d))
	s.mu.Unlock()
	s.wb.dropProject(key(b.Who(), root, d))
}

// maxText is the largest text a pure text call takes (the bridge's file cap).
const maxText = diskbridge.DefaultMaxBytes

func gerr(err error) error {
	if err == nil {
		return nil
	}
	var te *diskbridge.Error
	if errors.As(err, &te) {
		return te
	}
	return &diskbridge.Error{Code: diskbridge.CodeGmpp, Message: err.Error()}
}

type projRef struct {
	Root string `json:"root"`
	Dir  string `json:"dir"`
}

type textReq[O any] struct {
	Text    string `json:"text"`
	Options O      `json:"options"`
}

func checkText(t string) error {
	if len(t) > maxText {
		return &diskbridge.Error{Code: diskbridge.CodeTooLarge, Message: "the text is over the size limit"}
	}
	return nil
}

// Register puts the "gmpp.*" methods on d (the table is in the package comment of diskbridge and
// docs: every result is the gmpp api type, JSON-encoded as the library tags it).
//
// Methods:
//
//	gmpp.detect      {name, head}                  -> api.Detection           pure
//	gmpp.detectFile  {root, path}                  -> {detection, project}    reads the file
//	gmpp.projectFor  {root, path}                  -> api.ProjectRef          walks up for gmpp-project.json
//	gmpp.open        {root, dir}                   -> api.Info                loads the project (once)
//	gmpp.close       {root, dir}                   -> {}
//	gmpp.files       {root, dir}                   -> string[]
//	gmpp.updateFile  {root, dir, name, text}       -> api.FileUpdate          diagnostics of the file; nothing is written
//	gmpp.lint        {root, dir, file, confidence?, kind?} -> api.Diagnostic[]
//	gmpp.expand      {text, options?}              -> api.TextResult          pure
//	gmpp.collapse    {text, options?{noNormalize}} -> api.TextResult          pure
//	gmpp.canonical   {text, options?}              -> api.CanonicalResult     pure
//	gmpp.format      {text, options?}              -> api.FormatResult        pure
//	gmpp.*           live methods (fetch, sync, standing, upload.*, games.*, init, cancel, session.current): see live.go and contract.go
//	gmpp.*           project calls (units, outline, refs, plans, add/remove, config, store, base ...): see project_calls.go and contract.go
func (s *Service) Register(d *diskbridge.Dispatcher) {
	d.HandleCaller("gmpp.detect", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct{ Name, Head string }](p)
		if err != nil {
			return nil, err
		}
		return api.Detect(a.Name, []byte(a.Head[:min(len(a.Head), 4096)])), nil
	})
	d.HandleCaller("gmpp.detectFile", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct{ Root, Path string }](p)
		if err != nil {
			return nil, err
		}
		cp, err := diskbridge.CleanPath(a.Path)
		if err != nil {
			return nil, err
		}
		det, ref, err := api.DetectFile(fsOf(s.b.View(c.ID, c.Policy), a.Root, ""), cp)
		if err != nil {
			return nil, gerr(err)
		}
		return map[string]any{"detection": det, "project": projectForReplyOf(ref)}, nil
	})
	d.HandleCaller("gmpp.projectFor", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct{ Root, Path string }](p)
		if err != nil {
			return nil, err
		}
		cp, err := diskbridge.CleanPath(a.Path)
		if err != nil {
			return nil, err
		}
		ref, err := api.ProjectFor(fsOf(s.b.View(c.ID, c.Policy), a.Root, ""), cp)
		if err != nil {
			return nil, gerr(err)
		}
		return projectForReplyOf(ref), nil
	})
	d.HandleCaller("gmpp.open", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[projRef](p)
		if err != nil {
			return nil, err
		}
		pr, err := s.open(s.b.View(c.ID, c.Policy), a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		return pr.Info(), nil
	})
	d.HandleCaller("gmpp.close", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[projRef](p)
		if err != nil {
			return nil, err
		}
		s.closeAs(s.b.View(c.ID, c.Policy), a.Root, a.Dir)
		return nil, nil
	})
	d.HandleCaller("gmpp.files", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[projRef](p)
		if err != nil {
			return nil, err
		}
		pr, err := s.open(s.b.View(c.ID, c.Policy), a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		return pr.Files(), nil
	})
	d.HandleCaller("gmpp.updateFile", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct {
			projRef
			Name string `json:"name"`
			Text string `json:"text"`
		}](p)
		if err != nil {
			return nil, err
		}
		if err := checkText(a.Text); err != nil {
			return nil, err
		}
		name, err := diskbridge.CleanPath(a.Name) // no "..", no absolute name: it is a name in the project
		if err != nil {
			return nil, err
		}
		a.Name = name
		pr, err := s.open(s.b.View(c.ID, c.Policy), a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		u, err := pr.UpdateFile(a.Name, a.Text)
		return u, gerr(err)
	})
	d.HandleCaller("gmpp.lint", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct {
			projRef
			File       string `json:"file"`
			Confidence string `json:"confidence"`
			Kind       string `json:"kind"`
		}](p)
		if err != nil {
			return nil, err
		}
		if a.File != "" {
			if a.File, err = diskbridge.CleanPath(a.File); err != nil {
				return nil, err
			}
		}
		pr, err := s.open(s.b.View(c.ID, c.Policy), a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		out, err := s.lintOf(pr, a.File, api.LintOptions{Confidence: a.Confidence, Kind: a.Kind})
		return out, gerr(err)
	})
	d.HandleCaller("gmpp.expand", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[api.ExpandOptions]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		return api.Expand([]byte(a.Text), a.Options), nil
	})
	d.HandleCaller("gmpp.collapse", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[struct {
			NoNormalize bool `json:"noNormalize"`
		}]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		return api.Collapse([]byte(a.Text), a.Options.NoNormalize), nil
	})
	d.HandleCaller("gmpp.canonical", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[api.CanonicalOptions]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		return api.Canonical([]byte(a.Text), a.Options), nil
	})
	d.HandleCaller("gmpp.format", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[api.FormatOptions]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		r, err := api.FormatText([]byte(a.Text), a.Options)
		return r, gerr(err)
	})
	s.registerLive(d)
	s.registerProject(d)
	s.registerWorkbench(d)
	s.registerSync(d)
	s.registerBaseline(d)
	s.registerCache(d)
	s.registerHighlight(d)
}

// projectForReply is api.ProjectRef with what the workbench asks about the project file: hasProjectFile
// (a gmpp-project.json owns the path), configPath (as gmpp names it: relative to the granted root, ""
// when none) and configRel (relative to the project folder, "" when none; it is the file's name).
type projectForReply struct {
	*api.ProjectRef
	HasProjectFile bool   `json:"hasProjectFile"`
	ConfigRel      string `json:"configRel,omitempty"`
}

func projectForReplyOf(r *api.ProjectRef) projectForReply {
	out := projectForReply{ProjectRef: r, HasProjectFile: r.Found}
	if r.Found {
		out.ConfigRel = project.ConfigName
	}
	return out
}

func firstErr(a, b error) error {
	if a != nil {
		return a
	}
	return b
}

// lintCache keeps, per open project handle, the findings of the last whole-project lint with the
// generation they were made at and the options: a lint right after an updateFile of the same
// generation, of any file, costs nothing. updateFile and lint are both cheap and idempotent (the model
// is already current when updateFile replies; lint only reads it), so the UI may call either as often
// as it likes: a second identical lint is answered from here.
type lintCache struct {
	mu   sync.Mutex
	by   map[*api.Project]*lintEntry
	runs int // the lints that were really made (a test reads it)
}

type lintEntry struct {
	gen   uint64
	conf  string
	kind  string
	diags []api.Diagnostic
}

const maxLintCache = 32

func (s *Service) lintOf(pr *api.Project, file string, o api.LintOptions) ([]api.Diagnostic, error) {
	lc := &s.lc
	gen := pr.Generation()
	lc.mu.Lock()
	e := lc.by[pr]
	if e != nil && e.gen == gen && e.conf == o.Confidence && e.kind == o.Kind {
		d := e.diags
		lc.mu.Unlock()
		return lintFile(d, file), nil
	}
	lc.mu.Unlock()
	all, err := pr.Lint("", o)
	if err != nil {
		return nil, err
	}
	lc.mu.Lock()
	lc.runs++
	if lc.by == nil || len(lc.by) >= maxLintCache {
		lc.by = map[*api.Project]*lintEntry{}
	}
	// the generation may have moved while linting: key the findings to the one read before (a newer
	// generation simply misses next time)
	lc.by[pr] = &lintEntry{gen: gen, conf: o.Confidence, kind: o.Kind, diags: all}
	lc.mu.Unlock()
	return lintFile(all, file), nil
}

func lintFile(all []api.Diagnostic, file string) []api.Diagnostic {
	if file == "" {
		return all
	}
	file = path.Clean(file)
	out := []api.Diagnostic{}
	for _, d := range all {
		if d.File == file {
			out = append(out, d)
		}
	}
	return out
}
