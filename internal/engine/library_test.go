// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/itsnotyoutoday/waypointmu/pkg/mpkg"
)

func libItem(t *testing.T, l []LibItem, id string) LibItem {
	t.Helper()
	for _, it := range l {
		if strings.EqualFold(it.ID, id) {
			return it
		}
	}
	t.Fatalf("no %s in the library: %+v", id, l)
	return LibItem{}
}

// The app-wide Package Manager's list: a package installed into one world is a library entry
// active there; it is activated in a second world from the library, ordered, suspended and
// resumed, given an auto-add rule, removed from one world (here only) and uninstalled everywhere.
// The client extensions are in the same list, client-wide, with worlds excluded by their switches.
// An attached world's activation is this computer's and waits for local relayed scripts.
func TestLibraryAppWide(t *testing.T) {
	e, _ := newEngine(t)
	xml := filepath.Join(t.TempDir(), "uitest.xml")
	if err := os.WriteFile(xml, []byte(testPkgXML), 0o644); err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	defer close(stop)
	go answerConsents(e, stop, make(chan PkgConsent, 8))
	if msg, err := e.PackageInstall("Achaea", xml, ""); err != nil {
		t.Fatalf("install: %v (%s)", err, msg)
	}
	relayKey := mpkg.RelayWorld("startrekkin.net", 1701, "Nexus") // an attached world's package world
	worlds := []string{"Achaea", "Nexus", relayKey}
	l := e.Library(worlds)
	it := libItem(t, l, "uitest")
	if it.Kind != mpkg.KindMudlet || it.Scope != mpkg.ScopeWorld || it.Trust != mpkg.TrustUser || it.State != mpkg.LibActive ||
		it.Where != "Achaea" || len(it.Worlds) != 1 || !it.CanWorld || !it.CanGlobal {
		t.Fatalf("item %+v", it)
	}
	// cmcp-0.2 is a package the user activates (waypointmu 25 4.5): off until then
	cm := libItem(t, l, cmcpExtID)
	if cm.Kind != mpkg.KindExtension || !cm.Builtin || cm.Trust != mpkg.TrustOfficial || cm.Global == nil || cm.Global.On || cm.Where != "not active" {
		t.Fatalf("cmcp %+v", cm)
	}
	if _, err := e.LibraryOp(LibOp{Op: "global-on", ID: cmcpExtID}); err != nil {
		t.Fatal(err)
	}
	if cm = libItem(t, e.Library(worlds), cmcpExtID); !cm.Global.On || !strings.HasPrefix(cm.Where, "every world") {
		t.Fatalf("cmcp on %+v", cm)
	}

	// activate in Nexus and in an attached world, from the library
	for _, w := range []string{"Nexus", relayKey} {
		if _, err := e.LibraryOp(LibOp{Op: "activate", ID: "uitest", World: w}); err != nil {
			t.Fatalf("activate in %s: %v", w, err)
		}
	}
	it = libItem(t, e.Library(worlds), "uitest")
	if len(it.Worlds) != 3 || !strings.Contains(it.Where, "Achaea") || !strings.Contains(it.Where, "Nexus") {
		t.Fatalf("after activation %+v", it)
	}
	// an attached world's packages run here (25 5.3): its activation is the same as a direct world's
	var nexus, relayed LibWorld
	for _, w := range it.Worlds {
		switch w.World {
		case "Nexus":
			nexus = w
		case relayKey:
			relayed = w
		}
	}
	if !relayed.Attached || relayed.State != nexus.State || strings.Contains(relayed.Why, "relayed") {
		t.Fatalf("attached activation %+v (Nexus %+v)", relayed, nexus)
	}
	wp := e.WorldPackages(relayKey)
	if !wp.Attached || len(wp.Packages) != 1 || wp.Packages[0].State != nexus.State {
		t.Fatalf("attached world's packages %+v", wp)
	}
	if len(wp.Every) == 0 || wp.Every[0].ID != cmcpExtID {
		t.Fatalf("every-world row %+v", wp.Every)
	}

	// exclude one world from the built-in extension, include it again
	if _, err := e.LibraryOp(LibOp{Op: "global-exclude", ID: cmcpExtID, World: "Nexus"}); err != nil {
		t.Fatal(err)
	}
	if cm = libItem(t, e.Library(worlds), cmcpExtID); !strings.Contains(cm.Where, "not Nexus") {
		t.Fatalf("excluded %+v", cm)
	}
	if w := e.WorldPackages("Nexus"); len(w.Every) == 0 || !w.Every[0].Excluded {
		t.Fatalf("Nexus every %+v", w.Every)
	}
	if _, err := e.LibraryOp(LibOp{Op: "global-include", ID: cmcpExtID, World: "Nexus"}); err != nil {
		t.Fatal(err)
	}
	if cm = libItem(t, e.Library(worlds), cmcpExtID); strings.Contains(cm.Where, "not Nexus") {
		t.Fatalf("included again %+v", cm)
	}

	// suspend and resume
	if _, err := e.LibraryOp(LibOp{Op: "suspend", ID: "uitest"}); err != nil {
		t.Fatal(err)
	}
	if it = libItem(t, e.Library(worlds), "uitest"); it.State != mpkg.LibSuspended || it.StateText != "Suspended (by you)" {
		t.Fatalf("suspended %+v", it)
	}
	if _, err := e.LibraryOp(LibOp{Op: "resume", ID: "uitest"}); err != nil {
		t.Fatal(err)
	}

	// an auto-add rule by game type, off again; a bad type is refused
	if _, err := e.LibraryOp(LibOp{Op: "autoadd", ID: "uitest", Arg: "nosuchgame"}); err == nil {
		t.Fatal("a bad game type was accepted")
	}
	if _, err := e.LibraryOp(LibOp{Op: "autoadd", ID: "uitest", Arg: "pennmush,cobramush"}); err != nil {
		t.Fatal(err)
	}
	if it = libItem(t, e.Library(worlds), "uitest"); it.AutoAdd == nil || len(it.AutoAdd.GameTypes) != 2 || !strings.Contains(it.Where, "rule:") {
		t.Fatalf("rule %+v", it)
	}
	if _, err := e.LibraryOp(LibOp{Op: "autoadd", ID: "uitest", Arg: "off"}); err != nil {
		t.Fatal(err)
	}

	// scope: client-wide needs the approval
	if _, err := e.LibraryOp(LibOp{Op: "scope", ID: "uitest", Arg: "global"}); err == nil {
		t.Fatal("client-wide without approval")
	}

	// order, deactivate, here only, everywhere
	if _, err := e.LibraryOp(LibOp{Op: "deactivate", ID: "uitest", World: "Nexus"}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.LibraryOp(LibOp{Op: "remove", ID: "uitest", World: relayKey}); err != nil {
		t.Fatal(err)
	}
	it = libItem(t, e.Library(worlds), "uitest")
	if len(it.Worlds) != 2 || it.Where != "Achaea" {
		t.Fatalf("after deactivate and remove %+v", it)
	}
	if _, err := e.LibraryOp(LibOp{Op: "uninstall", ID: "uitest"}); err != nil {
		t.Fatal(err)
	}
	for _, x := range e.Library(worlds) {
		if x.ID == "uitest" {
			t.Fatalf("still in the library %+v", x)
		}
	}
	if _, err := e.LibraryOp(LibOp{Op: "suspend", ID: cmcpExtID}); err == nil {
		t.Fatal("an extension cannot be suspended through the package library")
	}
}

// /package typed in an attached world runs on this computer and answers in that world's window.
func TestPackageCommandAttachedWorld(t *testing.T) {
	e, _ := newEngine(t)
	relayKey := mpkg.RelayWorld("startrekkin.net", 1701, "Nexus")
	got := make(chan string, 16)
	e.SetAttachedNote(func(world, text string) {
		if world == relayKey {
			got <- text
		}
	})
	e.PackageCommand(relayKey, "/package list")
	select {
	case s := <-got:
		if !strings.Contains(strings.ToLower(s), "package") {
			t.Fatalf("answer %q", s)
		}
	case <-t.Context().Done():
	}
}
