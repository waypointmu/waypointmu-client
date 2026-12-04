// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// worldcmds.go: /addworld with no arguments and /listworlds -g open the window's World manager, as
// wpmu's do its text-UI form and manager (wpmu internal/client/worlddlg.go): /addworld opens it on
// a new world, /listworlds -g on the list. With any other arguments both are TinyFugue's commands,
// unchanged. Both are client-level commands (front/remote route.go), so in a tab attached from a
// relay they run here too and open this window's manager.

import (
	"strings"

	"github.com/itsnotyoutoday/gtfparser"
)

// Dialog names the "dialog" event carries for the World manager (frontend App.tsx).
const (
	DialogWorlds    = "worlds"
	DialogWorldsAdd = "worlds-add"
)

// installWorldCommands installs /addworld (gtfparser's port of tf-lib's stdlib.tf macro; the
// macro itself is removed once the library loads, adoptAddworld) and wraps /listworlds.
func (e *Engine) installWorldCommands() {
	base := gtfparser.AddWorldCommand("addworld", "")
	e.in.RegisterCommand("addworld", func(in *gtfparser.Interp, args string) gtfparser.Value {
		if strings.TrimSpace(args) != "" {
			return base(in, args)
		}
		// no arguments: the World manager on a new world; TF would only print its usage
		e.emitOnce("", "dialog", map[string]any{"name": DialogWorldsAdd})
		return gtfparser.Int(1)
	})
	if base, ok := e.in.Command("listworlds"); ok {
		e.in.RegisterCommand("listworlds", func(in *gtfparser.Interp, args string) gtfparser.Value {
			if strings.TrimSpace(args) != "-g" {
				return base(in, args)
			}
			e.emitOnce("", "dialog", map[string]any{"name": DialogWorlds})
			return gtfparser.Int(1)
		})
	}
}

// adoptAddworld removes tf-lib's /addworld macro once the library is loaded, so the command above
// (which does what that macro does) runs instead: a macro of a name always wins over a command. A
// visible /addworld, the player's own, is kept. wpmu does the same (internal/client/addworld.go).
func (e *Engine) adoptAddworld() {
	if m := e.in.FindMacro("addworld"); m != nil && m.Invisible {
		e.in.Undef("addworld")
	}
}

// WorldFile is the file TinyFugue's /saveworld writes with no argument (the WORLDFILE macro, "~"
// expanded; "" when none is defined), and whether the interpreter's restriction forbids writing
// files (TF's /restrict file).
func (e *Engine) WorldFile() (path string, restricted bool) {
	_ = e.Do(func() {
		path, _ = e.in.WorldFile()
		restricted = e.in.Restriction() >= gtfparser.RestrictFile
	})
	return path, restricted
}
