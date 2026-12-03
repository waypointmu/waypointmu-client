// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"os"
	"path/filepath"
)

// TFVersion is the TinyFugue release the language is compatible with (wpmu's TFVersion).
const TFVersion = "5.0 beta 8"

// VersionVar is the value of TinyFugue's %version for the WaypointMU Client: what /version prints
// on its first line. It has wpmu's form, "<name> version <v>, compatible with TinyFugue <tf>", which
// the library's /ver reads the version out of.
func VersionVar(v string) string {
	return WireName + " Client version " + v + ", compatible with TinyFugue " + TFVersion
}

// setWorldFile makes the world list both WaypointMU clients share, worlds.tf in the data folder,
// TinyFugue's WORLDFILE: what a bare /saveworld writes and /loadworld reads, as in wpmu (its
// client.setWorldFile). The library defines WORLDFILE as ~/tiny.world; a user who has a
// ~/tiny.world and no worlds.tf yet keeps it, nothing is moved. Startup files run later and may
// define WORLDFILE again.
func (e *Engine) setWorldFile() {
	shared := filepath.Join(e.data, "worlds.tf")
	if missing(shared) && e.o.Home != "" && !missing(filepath.Join(e.o.Home, "tiny.world")) {
		return
	}
	// forward slashes: a macro body treats "\" as an escape (Windows accepts "/" in paths)
	if e.in.FindMacro("WORLDFILE") == nil { // no TinyFugue library
		e.in.Exec("/def -i WORLDFILE=" + filepath.ToSlash(shared))
		return
	}
	// /edit keeps the library's macro and its number, so /list output stays TinyFugue's
	e.in.Exec("/edit WORLDFILE=" + filepath.ToSlash(shared))
}

// defineVer makes /ver return the TinyFugue release the language is compatible with, %TFVERSION
// ("5.0 beta 8"), which is what scripts give /vercmp: the library's /ver cuts a version out of
// real tf's /version text. wpmu does the same (its gtflib/wpmu/identity.tf).
func (e *Engine) defineVer() {
	if e.in.FindMacro("ver") != nil {
		e.in.Exec("/undef ver")
	}
	e.in.Exec("/def -i ver = /result TFVERSION")
}

func missing(path string) bool {
	_, err := os.Stat(path)
	return os.IsNotExist(err)
}
