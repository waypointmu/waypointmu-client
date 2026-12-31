// SPDX-License-Identifier: GPL-3.0-or-later

package app

import "github.com/waypointmu/waypointmu/pkg/mpkg"

// WpmuArt is what can be viewed of the art library an art link names: from the signed registry,
// signatures checked, nothing installed or saved.
func (a *App) WpmuArt(id string) (mpkg.ArtView, error) {
	e, err := a.engine()
	if err != nil {
		return mpkg.ArtView{}, err
	}
	return e.RegistryArt(id)
}
