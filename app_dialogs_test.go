// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"errors"
	"testing"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu/lang/js"
)

type dialogCalls struct {
	open   []wailsruntime.OpenDialogOptions
	save   []wailsruntime.SaveDialogOptions
	multi  bool
	answer string
	many   []string
	err    error
}

func fakeRuntime(c *dialogCalls) dialogRuntime {
	return dialogRuntime{
		openFile: func(_ context.Context, o wailsruntime.OpenDialogOptions) (string, error) {
			c.open = append(c.open, o)
			return c.answer, c.err
		},
		openFiles: func(_ context.Context, o wailsruntime.OpenDialogOptions) ([]string, error) {
			c.open, c.multi = append(c.open, o), true
			return c.many, c.err
		},
		openDir: func(_ context.Context, o wailsruntime.OpenDialogOptions) (string, error) {
			c.open = append(c.open, o)
			return c.answer, c.err
		},
		save: func(_ context.Context, o wailsruntime.SaveDialogOptions) (string, error) {
			c.save = append(c.save, o)
			return c.answer, c.err
		},
	}
}

func TestWailsDialogsOpenAndFilters(t *testing.T) {
	c := &dialogCalls{answer: "/x/a.mush", many: []string{"/x/a", "/x/b"}}
	w := &wailsDialogs{ctx: func() context.Context { return context.Background() }, rt: fakeRuntime(c)}
	fs := []js.DialogFilter{{Name: "MUSHcode", Extensions: []string{"mush", "mc"}}, {Name: "none"}}
	got, err := w.OpenFiles("Open", fs, false, "/start")
	if err != nil || len(got) != 1 || got[0] != "/x/a.mush" || c.multi {
		t.Fatalf("single: %v %v", got, err)
	}
	o := c.open[0]
	if o.Title != "Open" || o.DefaultDirectory != "/start" || len(o.Filters) != 2 ||
		o.Filters[0].DisplayName != "MUSHcode (*.mush, *.mc)" || o.Filters[0].Pattern != "*.mush;*.mc" || o.Filters[1].Pattern != "*" {
		t.Fatalf("options: %+v", o)
	}
	if got, _ := w.OpenFiles("Open", nil, true, ""); len(got) != 2 || !c.multi || len(c.open[1].Filters) != 0 {
		t.Fatalf("multiple: %v %+v", got, c.open[1])
	}
	c.answer = ""
	if got, err := w.OpenFiles("Open", nil, false, ""); got != nil || err != nil {
		t.Fatalf("cancel must be empty and not an error: %v %v", got, err)
	}
	c.answer = "/x/dir"
	if p, err := w.OpenFolder("Folder", "/start"); p != "/x/dir" || err != nil || c.open[len(c.open)-1].DefaultDirectory != "/start" {
		t.Fatalf("folder: %q %v", p, err)
	}
}

func TestWailsDialogsSaveAndErrors(t *testing.T) {
	c := &dialogCalls{answer: "/x/out.mush"}
	w := &wailsDialogs{ctx: func() context.Context { return context.Background() }, rt: fakeRuntime(c)}
	p, err := w.SaveFile("Save", "out.mush", []js.DialogFilter{{Name: "Code", Extensions: []string{"mush"}}}, "/s")
	if p != "/x/out.mush" || err != nil {
		t.Fatalf("save: %q %v", p, err)
	}
	s := c.save[0]
	if s.DefaultFilename != "out.mush" || s.DefaultDirectory != "/s" || len(s.Filters) != 1 || !s.CanCreateDirectories {
		t.Fatalf("save options: %+v", s)
	}
	c.err = errors.New("boom")
	if _, err := w.SaveFile("Save", "", nil, ""); err == nil {
		t.Fatal("a panel error must come back")
	}
	// before the window exists
	for _, w := range []*wailsDialogs{{rt: fakeRuntime(c)}, {ctx: func() context.Context { return nil }, rt: fakeRuntime(c)}} {
		if _, err := w.OpenFiles("x", nil, false, ""); !errors.Is(err, errDialogNotReady) {
			t.Fatalf("not ready: %v", err)
		}
		if _, err := w.OpenFolder("x", ""); !errors.Is(err, errDialogNotReady) {
			t.Fatalf("not ready: %v", err)
		}
		if _, err := w.SaveFile("x", "", nil, ""); !errors.Is(err, errDialogNotReady) {
			t.Fatalf("not ready: %v", err)
		}
	}
}
