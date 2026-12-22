// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"fmt"

	"github.com/waypointmu/waypointmu/front/remote"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

// route.go: where the session commands go when typed in a relay tab or in the console (plan section
// 4b, desktop hole 4). It is today's behaviour written as a table, plus the two control commands
// (/assume, /release, waypointmu docs/design/38 section 5): typed by the player in a relay tab they act
// on that session's control on that relay (the link's lock calls), typed in the console there is no
// session to act on, and a script or a button cannot run them. The base rule is waypointmu's
// front/remote RouteTyped (client-level commands run here, the rest goes to the relay with the
// world's input); this table pins the commands the plan names so a change is a deliberate edit.

// cmdDest is where a typed command runs.
type cmdDest int

const (
	// destHere: this computer's engine (the client's own command).
	destHere cmdDest = iota
	// destRelay: the relay that holds the world (it runs the line as its own command).
	destRelay
	// destUnbuilt: not built yet; the window says so and runs nothing.
	destUnbuilt
	// destControl: the control of the tab's session on its relay (the link's lock calls, control.go),
	// run only for a line the player typed; the answer is a system line in the tab.
	destControl
	// destNoRelay: needs a relay tab; in the console the window says so and runs nothing.
	destNoRelay
)

func (d cmdDest) String() string {
	return [...]string{"here", "relay", "unbuilt", "control", "no-relay"}[d]
}

// cmdRoute is one command's destination typed in a relay tab and typed in the console (which is
// always this computer's engine: a relay tab is the only place a command can reach a relay).
type cmdRoute struct {
	Cmd     string
	InRelay cmdDest
	Console cmdDest
	Why     string
}

// notBuilt is the line for a command whose feature is not built yet.
const notBuilt = "not available yet"

var routeTable = []cmdRoute{
	{"connect", destHere, destHere, "opens a world on this computer; /connect -r opens it on a relay (the engine's relay carrier), nothing is typed to the relay"},
	{"listworlds", destHere, destHere, "this client's world list (opens the World manager)"},
	{"listsockets", destHere, destHere, "a TinyFugue builtin: in a relay tab the attached world's interpreter on this computer answers it (AttachedTyped), the relay is not asked; it lists this computer's sockets"},
	{"fg", destHere, destHere, "a TinyFugue builtin: in a relay tab it runs in the attached world's interpreter on this computer, not on the relay"},
	{"assume", destControl, destNoRelay, "take control of the tab's session on its relay, or of the named one (/assume name, or name#N when several share it) (the relay's scripts stop running game effects for it; another client holding it is asked); only typed by the player; in the console there is no session, so it is a local error"},
	{"release", destControl, destNoRelay, "give control of the tab's session back to its relay; only typed by the player; in the console there is no session, so it is a local error"},
}

// commandRoute says where a command (lower case, no slash) typed in a relay tab (inRelay) or the
// console goes. A command the table does not name follows waypointmu's RouteTyped.
func commandRoute(cmd string, inRelay bool) cmdDest {
	for _, r := range routeTable {
		if r.Cmd == cmd {
			if inRelay {
				return r.InRelay
			}
			return r.Console
		}
	}
	if !inRelay || remote.IsLocalCommand(cmd) {
		return destHere
	}
	return destRelay
}

// unbuiltCommand is the error for a typed line whose command is not built yet, or that needs a relay
// tab and was typed in the console, else nil.
func unbuiltCommand(line string, inRelay bool) error {
	cmd := remote.CommandName(line)
	if cmd == "" {
		return nil
	}
	switch commandRoute(cmd, inRelay) {
	case destUnbuilt:
		return fmt.Errorf("/%s: %s", cmd, notBuilt)
	case destNoRelay:
		return fmt.Errorf("/%s: it acts on the session of a relay tab: open a relay tab and type it there", cmd)
	}
	return nil
}

// controlLine runs /assume or /release typed in a relay tab: the answer is a system line there.
// Only a line the player typed may: a script or a button cannot take or give control (doc 38 section 7).
func (a *App) controlLine(r *attach.Service, id, line string, byPlayer bool) error {
	cmd, arg, ok := attach.ControlCommand(line)
	if !ok {
		return nil
	}
	if !byPlayer {
		return fmt.Errorf("/%s: only the player can run it, typed at the keyboard", cmd)
	}
	if arg != "" && cmd != "assume" {
		return fmt.Errorf("/%s: it acts on this tab's session; it takes no name here", cmd)
	}
	target := id
	if arg != "" { // /assume <name> or <name>#N: another session than the tab's; the answer still shows in this tab
		sid, err := r.ResolveSession(arg)
		if err != nil {
			_ = r.Note(id, "% /assume: "+err.Error())
			return nil
		}
		target = sid
	}
	var out attach.ControlOutcome
	var err error
	if cmd == "assume" {
		out, err = r.Assume(target)
	} else {
		out, err = r.Release(id)
	}
	if err != nil {
		_ = r.Note(id, "% /"+cmd+": "+err.Error())
		return nil
	}
	_ = r.Note(id, "% "+out.Text)
	return nil
}
