// SPDX-License-Identifier: GPL-3.0-or-later

package app

import "strings"

// displayWorldName is how a world's name reads in the native menus: underscores (TinyFugue names cannot hold
// spaces, so "Typhon_Accords") show as spaces, repeats collapse. DISPLAY ONLY: ids, keys and anything sent back to
// the engine keep the stored name. It matches displayWorldName in the UI's lib/worldName.ts.
func displayWorldName(name string) string {
	return strings.Join(strings.Fields(strings.ReplaceAll(name, "_", " ")), " ")
}
