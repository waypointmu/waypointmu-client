// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"encoding/json"
	"fmt"
	"runtime/debug"
	"sync"
)

// Handler runs one method. Its params are the call's JSON object (possibly null).
type Handler func(params json.RawMessage) (any, error)

// CallerHandler is a Handler that also knows who is calling (and so which Policy applies).
type CallerHandler func(c Caller, params json.RawMessage) (any, error)

// Dispatcher is the one entry point for the page (App.DiskCall): it looks the method up, decodes
// the parameters, runs the handler behind a panic guard and wraps the outcome in a Reply.
//
// Threading: Wails v2 runs every bound call on its own goroutine (frontend.go: each message from the
// page is handled in a "go func"), never on the window's UI thread, and the page gets a Promise. A
// Dispatcher therefore only has to be safe for concurrent use, which it is: handlers use the
// Bridge (safe for concurrent use) and the gmpp handles (which carry their own locks). A slow call
// (a whole-project open) holds only its own goroutine.
type Dispatcher struct {
	mu      sync.RWMutex
	methods map[string]CallerHandler
	// Default is who Call (a call with no identity) is: the confined ModeRoots policy. The host passes
	// anyone else through CallAs; the identity is never read from the page's parameters.
	Default Caller
	// Enabled is the diskFiles capability switch; nil means on. Off, every call is CodeDisabled.
	Enabled func() bool
	// OnPanic is told of a recovered panic (the app logs it).
	OnPanic func(method string, v any, stack []byte)
}

// NewDispatcher returns an empty Dispatcher.
func NewDispatcher() *Dispatcher {
	return &Dispatcher{methods: map[string]CallerHandler{}, Default: Caller{ID: "default", Policy: RootsPolicy()}}
}

// Handle registers a method (replacing a previous one of the same name).
func (d *Dispatcher) Handle(name string, h Handler) {
	d.HandleCaller(name, func(_ Caller, p json.RawMessage) (any, error) { return h(p) })
}

// HandleCaller registers a method that needs the caller.
func (d *Dispatcher) HandleCaller(name string, h CallerHandler) {
	d.mu.Lock()
	d.methods[name] = h
	d.mu.Unlock()
}

// Call runs a method. It never panics and never returns a nil Error with OK false.
func (d *Dispatcher) Call(method string, params json.RawMessage) Reply {
	return d.CallAs(d.Default, method, params)
}

// CallAs runs a method for a caller the HOST identified (the built-in File Manager window, or a
// package whose grants the host read). The page's parameters have no say in it.
func (d *Dispatcher) CallAs(c Caller, method string, params json.RawMessage) (rep Reply) {
	d.mu.RLock()
	h := d.methods[method]
	d.mu.RUnlock()
	if h == nil {
		return Reply{Error: errf(CodeBadRequest, "", "unknown method %q", method)}
	}
	if d.Enabled != nil && !d.Enabled() {
		return Reply{Error: errf(CodeDisabled, "", "file access is turned off")}
	}
	data, err := d.guard(method, c, h, params)
	if err != nil {
		return Reply{Error: AsError(err)}
	}
	if data == nil {
		data = struct{}{}
	}
	return Reply{OK: true, Data: data}
}

func (d *Dispatcher) guard(method string, c Caller, h CallerHandler, params json.RawMessage) (data any, err error) {
	defer func() {
		if v := recover(); v != nil {
			st := debug.Stack()
			if d.OnPanic != nil {
				d.OnPanic(method, v, st)
			}
			data, err = nil, errf(CodePanic, "", "%s failed unexpectedly: %v", method, v)
		}
	}()
	return h(c, params)
}

// Decode reads a handler's parameters (null or empty is the zero value).
func Decode[T any](params json.RawMessage) (T, error) {
	var v T
	if len(params) == 0 || string(params) == "null" {
		return v, nil
	}
	if err := json.Unmarshal(params, &v); err != nil {
		return v, errf(CodeBadRequest, "", "parameters: %v", err)
	}
	return v, nil
}

// Guard runs fn, turning a panic into a CodePanic error (for code that calls a library in-process).
func Guard(what string, fn func() error) (err error) {
	defer func() {
		if v := recover(); v != nil {
			err = errf(CodePanic, "", "%s failed unexpectedly: %v", what, fmt.Sprint(v))
		}
	}()
	return fn()
}

type rootPath struct {
	Root string `json:"root"`
	Path string `json:"path"`
}

// Register puts the bridge's methods (the table in the package comment) on d. pick shows the
// native folder panel and returns the chosen folder ("" when cancelled); it is the only way a root
// gets granted. Every method runs on the bridge as the caller's Policy sees it.
func (b *Bridge) Register(d *Dispatcher, pick func() (string, error)) {
	view := func(c Caller) *Bridge { return b.View(c.ID, c.Policy) }
	d.HandleCaller("caps", func(c Caller, _ json.RawMessage) (any, error) {
		return map[string]any{
			"capabilities": []string{CapDiskFiles, CapProjectFolder, CapRevealFile},
			"policy":       c.Policy.Effective(),
			"trash":        view(c).TrashCaps(),
		}, nil
	})
	d.HandleCaller("roots.list", func(c Caller, _ json.RawMessage) (any, error) { return view(c).Roots(), nil })
	d.HandleCaller("roots.pick", func(c Caller, _ json.RawMessage) (any, error) {
		if c.Policy.Folders != nil {
			return nil, errf(CodePermission, "", "this caller cannot grant folders")
		}
		if pick == nil {
			return nil, errf(CodeUnsupported, "", "no folder panel")
		}
		p, err := pick()
		if err != nil {
			return nil, err
		}
		if p == "" {
			return map[string]any{"root": nil}, nil // cancelled: no grant
		}
		r, err := b.o.Roots.Grant(p)
		if err != nil {
			return nil, err
		}
		return map[string]any{"root": r}, nil
	})
	d.HandleCaller("roots.remove", func(c Caller, p json.RawMessage) (any, error) {
		if c.Policy.Folders != nil {
			return nil, errf(CodePermission, "", "this caller cannot forget folders")
		}
		a, err := Decode[struct{ Root string }](p)
		if err != nil {
			return nil, err
		}
		return nil, b.RemoveRoot(a.Root)
	})
	rp := func(f func(*Bridge, rootPath) (any, error)) CallerHandler {
		return func(c Caller, p json.RawMessage) (any, error) {
			a, err := Decode[rootPath](p)
			if err != nil {
				return nil, err
			}
			return f(view(c), a)
		}
	}
	d.HandleCaller("list", rp(func(v *Bridge, a rootPath) (any, error) { return v.List(a.Root, a.Path) }))
	d.HandleCaller("stat", rp(func(v *Bridge, a rootPath) (any, error) { return v.Stat(a.Root, a.Path) }))
	d.HandleCaller("read", rp(func(v *Bridge, a rootPath) (any, error) { return v.Read(a.Root, a.Path) }))
	d.HandleCaller("trash", rp(func(v *Bridge, a rootPath) (any, error) { return v.TrashItem(a.Root, a.Path) }))
	d.HandleCaller("trash.list", func(c Caller, _ json.RawMessage) (any, error) { return view(c).TrashList() })
	d.HandleCaller("trash.restore", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[RestoreRequest](p)
		if err != nil {
			return nil, err
		}
		return view(c).TrashRestore(a)
	})
	d.HandleCaller("trash.purge", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct{ ID string }](p)
		if err != nil {
			return nil, err
		}
		return nil, view(c).TrashPurge(a.ID)
	})
	d.HandleCaller("trash.empty", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct {
			OlderThanDays int `json:"olderThanDays"`
		}](p)
		if err != nil {
			return nil, err
		}
		n, err := view(c).TrashEmpty(a.OlderThanDays)
		return map[string]int{"removed": n}, err
	})
	d.HandleCaller("reveal", rp(func(v *Bridge, a rootPath) (any, error) { return nil, v.Reveal(a.Root, a.Path) }))
	d.HandleCaller("write", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[WriteRequest](p)
		if err != nil {
			return nil, err
		}
		return view(c).Write(a)
	})
	d.HandleCaller("mkdir", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct {
			rootPath
			Parents bool `json:"parents"`
		}](p)
		if err != nil {
			return nil, err
		}
		return view(c).Mkdir(a.Root, a.Path, a.Parents)
	})
	d.HandleCaller("rename", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root, From, To string }](p)
		if err != nil {
			return nil, err
		}
		return view(c).Rename(a.Root, a.From, a.To)
	})
	d.HandleCaller("remove", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct {
			rootPath
			Recursive bool `json:"recursive"`
		}](p)
		if err != nil {
			return nil, err
		}
		return nil, view(c).Remove(a.Root, a.Path, a.Recursive)
	})
	d.HandleCaller("watch", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root string }](p)
		if err != nil {
			return nil, err
		}
		return nil, view(c).Watch(a.Root)
	})
	d.HandleCaller("unwatch", func(c Caller, p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root string }](p)
		if err != nil {
			return nil, err
		}
		return nil, view(c).Unwatch(a.Root)
	})
}
