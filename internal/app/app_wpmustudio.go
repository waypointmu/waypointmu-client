// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"errors"
	"fmt"
	"strings"

	"github.com/waypointmu/waypointmu-client/internal/studioapp"
	"github.com/waypointmu/waypointmu-client/internal/wpmulink"
	"github.com/waypointmu/waypointmu/pkg/mpkg"
)

// WpmuStudio says whether a package link can offer "Open in Studio".
func (a *App) WpmuStudio() bool { return studioapp.Find() != "" }

// WpmuOpenInStudio opens a copy of the registry package a link names in the Studio: verified like an
// install, written into an empty folder the player picks, and nothing installed. It is the folder, or
// "" when the player cancelled. Only the id comes from the page; it is checked as a link's is.
func (a *App) WpmuOpenInStudio(id string) (string, error) {
	if l, err := wpmulink.Parse(wpmulink.Scheme + "//" + wpmulink.Package + "/" + id); err != nil || l.ID != id {
		return "", errors.New("that is not a package name")
	}
	program := studioapp.Find()
	if program == "" {
		return "", errors.New("WaypointMU Studio was not found on this computer")
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	release, err := e.RegistrySource(id)
	if err != nil {
		return "", err
	}
	name := id[strings.LastIndex(id, "/")+1:]
	dir, err := a.PickFolder(fmt.Sprintf("Choose a new, empty folder for a copy of %s", name), "")
	if err != nil || dir == "" {
		return "", err
	}
	if err := release.WriteCopy(dir); errors.Is(err, mpkg.ErrFolderNotEmpty) {
		return "", errors.New("that folder is not empty; choose a new, empty one for the copy")
	} else if err != nil {
		return "", err
	}
	if err := studioapp.Open(program, dir); err != nil {
		return "", fmt.Errorf("the copy is in %s, but Studio did not start: %w", dir, err)
	}
	return dir, nil
}
