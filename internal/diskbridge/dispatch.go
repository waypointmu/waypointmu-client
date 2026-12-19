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
	methods map[string]Handler
	// Enabled is the diskFiles capability switch; nil means on. Off, every call is CodeDisabled.
	Enabled func() bool
	// OnPanic is told of a recovered panic (the app logs it).
	OnPanic func(method string, v any, stack []byte)
}

// NewDispatcher returns an empty Dispatcher.
func NewDispatcher() *Dispatcher { return &Dispatcher{methods: map[string]Handler{}} }

// Handle registers a method (replacing a previous one of the same name).
func (d *Dispatcher) Handle(name string, h Handler) {
	d.mu.Lock()
	d.methods[name] = h
	d.mu.Unlock()
}

// Call runs a method. It never panics and never returns a nil Error with OK false.
func (d *Dispatcher) Call(method string, params json.RawMessage) (rep Reply) {
	d.mu.RLock()
	h := d.methods[method]
	d.mu.RUnlock()
	if h == nil {
		return Reply{Error: errf(CodeBadRequest, "", "unknown method %q", method)}
	}
	if d.Enabled != nil && !d.Enabled() {
		return Reply{Error: errf(CodeDisabled, "", "file access is turned off")}
	}
	data, err := d.guard(method, h, params)
	if err != nil {
		return Reply{Error: AsError(err)}
	}
	if data == nil {
		data = struct{}{}
	}
	return Reply{OK: true, Data: data}
}

func (d *Dispatcher) guard(method string, h Handler, params json.RawMessage) (data any, err error) {
	defer func() {
		if v := recover(); v != nil {
			st := debug.Stack()
			if d.OnPanic != nil {
				d.OnPanic(method, v, st)
			}
			data, err = nil, errf(CodePanic, "", "%s failed unexpectedly: %v", method, v)
		}
	}()
	return h(params)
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
// gets granted.
func (b *Bridge) Register(d *Dispatcher, pick func() (string, error)) {
	d.Handle("caps", func(json.RawMessage) (any, error) {
		return map[string]any{"capabilities": []string{CapDiskFiles, CapProjectFolder, CapRevealFile}}, nil
	})
	d.Handle("roots.list", func(json.RawMessage) (any, error) { return b.Roots(), nil })
	d.Handle("roots.pick", func(json.RawMessage) (any, error) {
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
	d.Handle("roots.remove", func(p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root string }](p)
		if err != nil {
			return nil, err
		}
		return nil, b.RemoveRoot(a.Root)
	})
	rp := func(f func(rootPath) (any, error)) Handler {
		return func(p json.RawMessage) (any, error) {
			a, err := Decode[rootPath](p)
			if err != nil {
				return nil, err
			}
			return f(a)
		}
	}
	d.Handle("list", rp(func(a rootPath) (any, error) { return b.List(a.Root, a.Path) }))
	d.Handle("stat", rp(func(a rootPath) (any, error) { return b.Stat(a.Root, a.Path) }))
	d.Handle("read", rp(func(a rootPath) (any, error) { return b.Read(a.Root, a.Path) }))
	d.Handle("trash", rp(func(a rootPath) (any, error) { return nil, b.Trash(a.Root, a.Path) }))
	d.Handle("reveal", rp(func(a rootPath) (any, error) { return nil, b.Reveal(a.Root, a.Path) }))
	d.Handle("write", func(p json.RawMessage) (any, error) {
		a, err := Decode[WriteRequest](p)
		if err != nil {
			return nil, err
		}
		return b.Write(a)
	})
	d.Handle("mkdir", func(p json.RawMessage) (any, error) {
		a, err := Decode[struct {
			rootPath
			Parents bool `json:"parents"`
		}](p)
		if err != nil {
			return nil, err
		}
		return b.Mkdir(a.Root, a.Path, a.Parents)
	})
	d.Handle("rename", func(p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root, From, To string }](p)
		if err != nil {
			return nil, err
		}
		return b.Rename(a.Root, a.From, a.To)
	})
	d.Handle("remove", func(p json.RawMessage) (any, error) {
		a, err := Decode[struct {
			rootPath
			Recursive bool `json:"recursive"`
		}](p)
		if err != nil {
			return nil, err
		}
		return nil, b.Remove(a.Root, a.Path, a.Recursive)
	})
	d.Handle("watch", func(p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root string }](p)
		if err != nil {
			return nil, err
		}
		return nil, b.Watch(a.Root)
	})
	d.Handle("unwatch", func(p json.RawMessage) (any, error) {
		a, err := Decode[struct{ Root string }](p)
		if err != nil {
			return nil, err
		}
		return nil, b.Unwatch(a.Root)
	})
}
