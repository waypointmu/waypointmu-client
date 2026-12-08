// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"strings"
	"testing"
	"time"
)

// Nothing but a line the player entered in the input box may raise what code may do, or switch
// remote control on.
func TestOnlyTheInputBoxMayGiveTrust(t *testing.T) {
	e, _ := newEngine(t)
	var asked []string
	e.o.Remote = func(_, verb string) { asked = append(asked, verb) }
	console := func() string {
		var b strings.Builder
		for _, l := range e.ConsoleLines(0) {
			b.WriteString(l.Text() + "\n")
		}
		return b.String()
	}
	refusals := func() int { return strings.Count(console(), "Refused: only a line you type") }
	e.Exec("", "/def m = /remote act")
	e.Exec("", "/def p = /package developer on")
	e.Exec("", `/def -b'^T' tt = /dokey newline`)
	for name, run := range map[string]func(){
		"script":                   func() { e.Exec("", "/remote act") },
		"script, state only":       func() { e.Exec("", "/remote") },
		"a macro the player names": func() { e.Head().SendLine("", "/m") },
		"/eval typed":              func() { e.Head().SendLine("", "/eval /remote inspect") },
		"a script fills the input line and a binding submits it": func() {
			_ = e.Do(func() { e.in.Input().Set("/remote act", 11) })
			e.Head().Key("", "\x14")
			time.Sleep(100 * time.Millisecond)
		},
		"developer mode from a script": func() { e.Exec("", "/package developer on") },
		"developer mode by a macro":    func() { e.Head().SendLine("", "/p") },
		"yes":                          func() { e.Exec("", "/package yes") },
		"grant":                        func() { e.Exec("", "/package grant x fs:read:/profile/y") },
		"scripts on":                   func() { e.Exec("", "/scripts on") },
	} {
		before := refusals()
		run()
		if err := e.Do(func() {}); err != nil {
			t.Fatal(err)
		}
		if refusals() == before {
			t.Errorf("%s: not refused\n%s", name, console())
		}
	}
	_ = e.Do(func() {})
	if on, _ := e.DeveloperMode(); on || len(asked) != 0 || len(e.PendingPackageConsents()) != 0 {
		t.Fatalf("a script got somewhere: developer %v, remote %v", on, asked)
	}
	before := refusals()
	e.Head().SendLine("", "/remote act")
	e.Head().SendLine("", "/package developer on")
	_ = e.Do(func() {})
	if len(asked) != 1 || asked[0] != "act" || len(e.PendingPackageConsents()) != 1 || refusals() != before {
		t.Fatalf("typed: remote %v, questions %v\n%s", asked, e.PendingPackageConsents(), console())
	}
}
