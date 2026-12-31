// SPDX-License-Identifier: GPL-3.0-or-later

// Package wpmulink reads wpmu:// links. A link names something to look at: a catalog game, an
// address, a piece of art or a package. It carries no password, command, script, relay or URL, and
// opening one never connects or installs by itself. The grammar is the link contract's; anything
// outside it is refused.
package wpmulink

import (
	"errors"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
)

// Scheme is what a link starts with.
const Scheme = "wpmu:"

// Flag is how an installer's registration hands a link to the program.
const Flag = "--link"

const maxLength = 512

// The kinds of link.
const (
	World   = "world"
	Telnet  = "telnet"
	Art     = "art"
	Package = "package"
)

// Link is a parsed link. Only the fields of its kind are set.
type Link struct {
	Kind string `json:"kind"`
	// World: the game page's last part on the website, or the catalog id.
	Slug string `json:"slug,omitempty"`
	// Telnet.
	Host string `json:"host,omitempty"`
	Port int    `json:"port,omitempty"`
	TLS  bool   `json:"tls,omitempty"`
	// Art and Package: the registry id, <kind>/<owner>/<name>.
	ID string `json:"id,omitempty"`
}

var (
	errBad  = errors.New("this is not a WaypointMU link this version understands")
	slugRe  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,99}$`)
	idRe    = regexp.MustCompile(`^(?:dev|mu|srv|c|cv)/[a-z0-9][a-z0-9._-]{0,63}/[a-z0-9][a-z0-9._-]{0,63}$`)
	labelRe = regexp.MustCompile(`^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$`)
	digits  = regexp.MustCompile(`^[0-9]+$`)
)

// Parse reads one link.
func Parse(s string) (Link, error) {
	var none Link
	if len(s) > maxLength {
		return none, errBad
	}
	for i := 0; i < len(s); i++ {
		if c := s[i]; c <= ' ' || c > '~' || strings.IndexByte("%\\\"'<>#@", c) >= 0 {
			return none, errBad
		}
	}
	if len(s) < len(Scheme)+2 || !strings.EqualFold(s[:len(Scheme)], Scheme) || !strings.HasPrefix(s[len(Scheme):], "//") {
		return none, errBad
	}
	path, query, hasQuery := strings.Cut(s[len(Scheme)+2:], "?")
	kind, rest, ok := strings.Cut(strings.TrimSuffix(path, "/"), "/")
	if !ok || (hasQuery && kind != Telnet) {
		return none, errBad
	}
	l := Link{Kind: kind}
	switch kind {
	case World:
		if !slugRe.MatchString(rest) {
			return none, errBad
		}
		l.Slug = rest
	case Art, Package:
		if !idRe.MatchString(rest) {
			return none, errBad
		}
		l.ID = rest
	case Telnet:
		host, port, ok := strings.Cut(rest, "/")
		if !ok {
			return none, errBad
		}
		if l.Host, ok = hostOf(host); !ok {
			return none, errBad
		}
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 || strconv.Itoa(n) != port {
			return none, errBad
		}
		l.Port = n
		if hasQuery {
			if query != "tls=0" && query != "tls=1" {
				return none, errBad
			}
			l.TLS = query == "tls=1"
		}
	default:
		return none, errBad
	}
	return l, nil
}

// hostOf is a DNS name or an IP address (IPv6 with or without brackets, returned without).
func hostOf(h string) (string, bool) {
	bare, open := strings.CutPrefix(h, "[")
	if open {
		var closed bool
		if bare, closed = strings.CutSuffix(bare, "]"); !closed {
			return "", false
		}
	}
	if a, err := netip.ParseAddr(bare); err == nil {
		return bare, a.Zone() == "" && (!open || a.Is6())
	}
	if open || len(h) > 253 {
		return "", false
	}
	labels := strings.Split(h, ".")
	for _, label := range labels {
		if !labelRe.MatchString(label) {
			return "", false
		}
	}
	// 2130706433, 127.1 and the like are addresses written to look like something else
	return h, !digits.MatchString(labels[len(labels)-1])
}

// FromArgs picks the link out of a command line (without the program name). A command line that is
// a link's holds nothing else worth reading: whatever follows may have been made up by the link
// itself, so the caller drops it. ok is false when the command line is not a link's.
func FromArgs(args []string) (link string, ok bool) {
	switch {
	case len(args) == 0:
		return "", false
	case args[0] == Flag:
		if len(args) < 2 {
			return "", true // the menu entry's "--link %u" with no link
		}
		return args[1], true
	case len(args[0]) >= len(Scheme) && strings.EqualFold(args[0][:len(Scheme)], Scheme):
		return args[0], true
	}
	return "", false
}
