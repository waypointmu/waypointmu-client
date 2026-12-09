// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"errors"
	"strings"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu/lang/js"
)

// wailsDialogs shows the system's file panels for the client's own extensions (wpmu.dialog,
// waypointmu docs/design/28). It only shows the panels and returns the path the player chose: what
// may then be read or written is decided by the engine (lang/js/api_dialog.go). Calls block until
// the player answers; the engine calls them off the loop.
type wailsDialogs struct {
	ctx func() context.Context // the window's context; nil before the window exists
	rt  dialogRuntime
}

// dialogRuntime is the Wails runtime's panels, a seam for tests.
type dialogRuntime struct {
	openFile  func(ctx context.Context, o wailsruntime.OpenDialogOptions) (string, error)
	openFiles func(ctx context.Context, o wailsruntime.OpenDialogOptions) ([]string, error)
	openDir   func(ctx context.Context, o wailsruntime.OpenDialogOptions) (string, error)
	save      func(ctx context.Context, o wailsruntime.SaveDialogOptions) (string, error)
}

var realDialogRuntime = dialogRuntime{
	openFile:  wailsruntime.OpenFileDialog,
	openFiles: wailsruntime.OpenMultipleFilesDialog,
	openDir:   wailsruntime.OpenDirectoryDialog,
	save:      wailsruntime.SaveFileDialog,
}

var _ js.DialogHost = (*wailsDialogs)(nil)

func newWailsDialogs(ctx func() context.Context) *wailsDialogs {
	return &wailsDialogs{ctx: ctx, rt: realDialogRuntime}
}

var errDialogNotReady = errors.New("the window is not ready for a file panel")

func (w *wailsDialogs) context() (context.Context, error) {
	if w.ctx == nil {
		return nil, errDialogNotReady
	}
	c := w.ctx()
	if c == nil {
		return nil, errDialogNotReady
	}
	return c, nil
}

// wailsFilters turns filters into Wails' (a display name, patterns "*.a;*.b"); allFiles adds the
// "All files" choice the player may need for a file the filters do not know.
func wailsFilters(in []js.DialogFilter, allFiles bool) []wailsruntime.FileFilter {
	var out []wailsruntime.FileFilter
	for _, f := range in {
		var pats, shown []string
		for _, e := range f.Extensions {
			pats = append(pats, "*."+e)
			shown = append(shown, "*."+e)
		}
		if len(pats) == 0 {
			continue
		}
		out = append(out, wailsruntime.FileFilter{
			DisplayName: f.Name + " (" + strings.Join(shown, ", ") + ")",
			Pattern:     strings.Join(pats, ";"),
		})
	}
	if allFiles && len(out) > 0 {
		out = append(out, wailsruntime.FileFilter{DisplayName: "All files", Pattern: "*"})
	}
	return out
}

func (w *wailsDialogs) OpenFiles(title string, filters []js.DialogFilter, multiple bool, startDir string) ([]string, error) {
	ctx, err := w.context()
	if err != nil {
		return nil, err
	}
	o := wailsruntime.OpenDialogOptions{Title: title, DefaultDirectory: startDir, Filters: wailsFilters(filters, true)}
	if multiple {
		return w.rt.openFiles(ctx, o)
	}
	p, err := w.rt.openFile(ctx, o)
	if err != nil || p == "" {
		return nil, err
	}
	return []string{p}, nil
}

func (w *wailsDialogs) OpenFolder(title, startDir string) (string, error) {
	ctx, err := w.context()
	if err != nil {
		return "", err
	}
	return w.rt.openDir(ctx, wailsruntime.OpenDialogOptions{Title: title, DefaultDirectory: startDir})
}

func (w *wailsDialogs) SaveFile(title, suggestedName string, filters []js.DialogFilter, startDir string) (string, error) {
	ctx, err := w.context()
	if err != nil {
		return "", err
	}
	return w.rt.save(ctx, wailsruntime.SaveDialogOptions{
		Title: title, DefaultDirectory: startDir, DefaultFilename: suggestedName,
		Filters: wailsFilters(filters, false), CanCreateDirectories: true,
	})
}

// windowContext is the window's context, nil until the window exists.
func (a *App) windowContext() context.Context {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.ctx
}
