// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"encoding/json"
	"errors"
	"sync"

	"github.com/waypointmu/gmpp/api"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// Service keeps the open gmpp projects (one per root and folder) and registers the "gmpp.*" methods.
type Service struct {
	b  *diskbridge.Bridge
	mu sync.Mutex
	pr map[string]*opening
}

type opening struct {
	ready chan struct{} // closed when p or err is set
	p     *api.Project
	err   error
}

// New makes a Service over the bridge. A project is dropped when its root's grant is removed.
func New(b *diskbridge.Bridge) *Service {
	s := &Service{b: b, pr: map[string]*opening{}}
	b.OnRootRemoved(s.dropRoot)
	return s
}

func key(root, dir string) string { return root + "\x00" + dir }

func (s *Service) dropRoot(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k := range s.pr {
		if len(k) > len(id) && k[:len(id)] == id && k[len(id)] == 0 {
			delete(s.pr, k)
		}
	}
}

func (s *Service) fs(root, dir string) FS { return FS{B: s.b, Root: root, Dir: dir} }

// Open opens (or returns the open) project in dir of a granted root. The first call loads the
// whole project; a second call for the same folder waits for the first and shares its handle.
func (s *Service) Open(root, dir string) (*api.Project, error) {
	d, err := diskbridge.CleanPath(dir)
	if err != nil {
		return nil, err
	}
	if _, err := s.b.Grants().Get(root); err != nil {
		return nil, err
	}
	k := key(root, d)
	s.mu.Lock()
	o := s.pr[k]
	if o == nil {
		o = &opening{ready: make(chan struct{})}
		s.pr[k] = o
		s.mu.Unlock()
		o.err = diskbridge.Guard("gmpp open", func() (e error) {
			o.p, e = api.Open(api.OpenOptions{FS: s.fs(root, d)})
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
func (s *Service) Close(root, dir string) {
	d, err := diskbridge.CleanPath(dir)
	if err != nil {
		return
	}
	s.mu.Lock()
	delete(s.pr, key(root, d))
	s.mu.Unlock()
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
//	gmpp.sync        (stub)                        -> unsupported
func (s *Service) Register(d *diskbridge.Dispatcher) {
	d.Handle("gmpp.detect", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct{ Name, Head string }](p)
		if err != nil {
			return nil, err
		}
		return api.Detect(a.Name, []byte(a.Head[:min(len(a.Head), 4096)])), nil
	})
	d.Handle("gmpp.detectFile", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct{ Root, Path string }](p)
		if err != nil {
			return nil, err
		}
		cp, err := diskbridge.CleanPath(a.Path)
		if err != nil {
			return nil, err
		}
		det, ref, err := api.DetectFile(s.fs(a.Root, ""), cp)
		if err != nil {
			return nil, gerr(err)
		}
		return map[string]any{"detection": det, "project": ref}, nil
	})
	d.Handle("gmpp.projectFor", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[struct{ Root, Path string }](p)
		if err != nil {
			return nil, err
		}
		cp, err := diskbridge.CleanPath(a.Path)
		if err != nil {
			return nil, err
		}
		ref, err := api.ProjectFor(s.fs(a.Root, ""), cp)
		return ref, gerr(err)
	})
	d.Handle("gmpp.open", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[projRef](p)
		if err != nil {
			return nil, err
		}
		pr, err := s.Open(a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		return pr.Info(), nil
	})
	d.Handle("gmpp.close", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[projRef](p)
		if err != nil {
			return nil, err
		}
		s.Close(a.Root, a.Dir)
		return nil, nil
	})
	d.Handle("gmpp.files", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[projRef](p)
		if err != nil {
			return nil, err
		}
		pr, err := s.Open(a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		return pr.Files(), nil
	})
	d.Handle("gmpp.updateFile", func(p json.RawMessage) (any, error) {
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
		pr, err := s.Open(a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		u, err := pr.UpdateFile(a.Name, a.Text)
		return u, gerr(err)
	})
	d.Handle("gmpp.lint", func(p json.RawMessage) (any, error) {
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
		pr, err := s.Open(a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		out, err := pr.Lint(a.File, api.LintOptions{Confidence: a.Confidence, Kind: a.Kind})
		return out, gerr(err)
	})
	d.Handle("gmpp.expand", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[api.ExpandOptions]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		return api.Expand([]byte(a.Text), a.Options), nil
	})
	d.Handle("gmpp.collapse", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[struct {
			NoNormalize bool `json:"noNormalize"`
		}]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		return api.Collapse([]byte(a.Text), a.Options.NoNormalize), nil
	})
	d.Handle("gmpp.canonical", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[api.CanonicalOptions]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		return api.Canonical([]byte(a.Text), a.Options), nil
	})
	d.Handle("gmpp.format", func(p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[textReq[api.FormatOptions]](p)
		if err != nil || checkText(a.Text) != nil {
			return nil, firstErr(err, checkText(a.Text))
		}
		r, err := api.FormatText([]byte(a.Text), a.Options)
		return r, gerr(err)
	})
	// STUB: a dry-run sync needs a game dump and a store (api.SyncOptions.Store / Transport), and the
	// way the desktop app gets a dump from a connected world is undecided. Until then it is refused
	// with a typed error the page can show.
	d.Handle("gmpp.sync", func(json.RawMessage) (any, error) {
		return nil, &diskbridge.Error{Code: diskbridge.CodeUnsupported, Message: "sync is not connected to a game yet"}
	})
}

func firstErr(a, b error) error {
	if a != nil {
		return a
	}
	return b
}
