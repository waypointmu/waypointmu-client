package main

import "github.com/waypointmu/waypointmu/ui/wm"

// SetClientThemes publishes the theme the window shows to the worlds' packages: def is the All
// worlds theme, bySession the tabs whose world has a theme of its own.
func (a *App) SetClientThemes(def wm.ClientTheme, bySession map[string]wm.ClientTheme) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetClientThemes(def, bySession)
}
