// SPDX-License-Identifier: GPL-3.0-or-later

package attach

// pkgcmd.go: /package and /mudletrepo typed in an attached world. They act on the world's engine
// (packages.go), as the Package Manager does, and answer in the world's window; the engine's own
// /package is the same package state.

import (
	"fmt"
	"strings"
	"time"

	"github.com/itsnotyoutoday/waypointmu/front/remote"
	"github.com/itsnotyoutoday/waypointmu/head"
	"github.com/itsnotyoutoday/waypointmu/line"
	"github.com/itsnotyoutoday/waypointmu/pkg/mpkg"
)

// IsPackageCommand reports whether a typed line is /package or /mudletrepo.
func IsPackageCommand(text string) bool {
	cmd, _, _ := strings.Cut(strings.TrimSpace(text), " ")
	switch strings.ToLower(cmd) {
	case "/package", "/mudletrepo":
		return true
	}
	return false
}

// PackageCommand runs /package or /mudletrepo for an attached world; it answers in the world's
// window, in the background (an install waits for its question).
func (s *Service) PackageCommand(id, text string) error {
	c, rid, err := s.connOf(id)
	if err != nil {
		return err
	}
	go func() {
		for _, l := range s.pkgCommand(id, strings.TrimSpace(text)) {
			c.note(rid, l)
		}
	}()
	return nil
}

// note shows one line in a session's window (never kept, never sent).
func (c *conn) note(rid, text string) {
	_ = c.Deliver([]head.Message{{Class: head.Ephemeral, Session: rid,
		Payload: line.Line{Session: rid, Origin: line.Script, Time: time.Now(), Spans: []line.Span{{Text: text}}}}})
}

func (s *Service) pkgCommand(id, text string) []string {
	cmd, rest, _ := strings.Cut(text, " ")
	verb, arg, _ := strings.Cut(strings.TrimSpace(rest), " ")
	verb, arg = strings.ToLower(verb), strings.Trim(strings.TrimSpace(arg), `"'`)
	w := s.WhereFor(id)
	errs := func(err error) []string { return []string{"% " + err.Error()} }
	if strings.EqualFold(cmd, "/mudletrepo") {
		switch verb {
		case "install":
			if arg == "" {
				return []string{"% /mudletrepo install <name>"}
			}
			msg, err := s.PackageInstall(id, arg, mpkg.OriginRepo)
			if err != nil {
				return errs(err)
			}
			return []string{msg}
		case "", "list", "search", "refresh":
			repo, err := s.MudletRepo(id, verb == "refresh")
			if err != nil {
				return errs(err)
			}
			words := strings.Fields(strings.ToLower(arg))
			out := []string{fmt.Sprintf("%% Mudlet's repository, read by %s (%d packages):", w.Host, len(repo.Packages))}
			for _, p := range repo.Packages {
				hay := strings.ToLower(p.Name + " " + p.Title + " " + p.Description)
				ok := true
				for _, x := range words {
					ok = ok && strings.Contains(hay, x)
				}
				if ok {
					inst := ""
					if p.Installed != "" {
						inst = " (installed " + p.Installed + ")"
					}
					out = append(out, fmt.Sprintf("%%   %-24s %-8s %s%s", p.Name, p.Version, p.Title, inst))
				}
			}
			return out
		}
		return []string{"% /mudletrepo [search <words> | install <name> | refresh] (" + w.Text + ")"}
	}
	switch verb {
	case "", "list":
		l, err := s.PackageList(id)
		if err != nil {
			return errs(err)
		}
		out := []string{fmt.Sprintf("%% Packages of %s on %s:", w.Session, w.Host)}
		if len(l) == 0 {
			out[0] = fmt.Sprintf("%% No packages in %s on %s.", w.Session, w.Host)
		}
		for _, p := range l {
			state := "disabled"
			if p.Enabled {
				state = "enabled, not running"
				if len(p.Running) > 0 {
					state = "enabled, running"
				}
			}
			out = append(out, fmt.Sprintf("%%   %-24s %-8s %-7s %s (%s)", p.Name, p.Version, p.Kind, state, p.Origin))
		}
		return out
	case "info":
		l, err := s.PackageList(id)
		if err != nil {
			return errs(err)
		}
		for _, p := range l {
			if strings.EqualFold(p.Name, arg) {
				return []string{fmt.Sprintf("%% %s %s (%s) on %s: %s from %s, enabled %v, running %v", p.Name, p.Version, p.Kind, w.Host,
					p.Origin, p.Source, p.Enabled, p.Running)}
			}
		}
		return []string{"% no package " + arg + " in " + w.Session + " on " + w.Host}
	case "install":
		if arg == "" {
			return []string{"% /package install <repository name, URL or file> (" + w.Text + ")"}
		}
		msg, err := s.PackageInstall(id, arg, "")
		if err != nil {
			return errs(err)
		}
		return []string{msg}
	case "enable", "disable", "reload", "uninstall", "remove", "update":
		if verb == "remove" {
			verb = remote.PkgUninstall
		}
		if arg == "" {
			return []string{"% /package " + verb + " <name>"}
		}
		msg, err := s.PackageAction(id, verb, arg)
		if err != nil {
			return errs(err)
		}
		return []string{msg}
	}
	return []string{"% In an attached world /package list, info, install, enable, disable, reload, uninstall and update act on " +
		w.Host + ", where the world runs."}
}
