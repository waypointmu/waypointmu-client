// SPDX-License-Identifier: GPL-3.0-or-later

package config

// worldfile.go: the world list both clients share, ~/.wpmu/worlds.tf.
//
// It is TinyFugue: one "/test addworld(...)" line per world, exactly what TF's /saveworld writes,
// so wpmu loads it with its own interpreter and saves it with /saveworld, and a person can edit it
// as they always edited a TF world file. It holds what TinyFugue knows of a world: name, type,
// host, port, character, TLS and (only when wpmu wrote one there) a password. The WaypointMU
// Client never writes a password into it: its passwords stay in the OS keychain. What only the
// client uses (group, notes, login template, layout, overrides) lives in client.json, keyed by the
// TF world name, so a /saveworld from wpmu loses none of it.

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"unicode"

	"github.com/itsnotyoutoday/gtfparser"
)

// WorldFileName is the shared world list in ~/.wpmu.
const WorldFileName = "worlds.tf"

// TFWorldName is the TinyFugue world name of a world's display name: characters TF macros
// cannot quote become "_" (the engine names its worlds the same way).
func TFWorldName(name string) string {
	n := strings.TrimSpace(name)
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '%' || r == '$' || r == '\\' || r == ';' || r == '"' || r == '\'' || r == '`' {
			return '_'
		}
		return r
	}, n)
}

type quietHost struct{}

func (quietHost) Echo(string)               {}
func (quietHost) Send(string, string) bool { return false }

// readWorldFile reads the TF worlds of path (none when it does not exist).
func readWorldFile(path string) ([]gtfparser.WorldInfo, error) {
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	in := gtfparser.New(quietHost{}, gtfparser.WithoutEnvironment())
	if err := in.LoadFile(path); err != nil {
		return nil, err
	}
	var out []gtfparser.WorldInfo
	for _, w := range in.Worlds() {
		if w.Temp || strings.EqualFold(w.Name, "default") {
			continue
		}
		out = append(out, w)
	}
	return out, nil
}

// writeWorldFile writes ws as /saveworld does.
func writeWorldFile(path string, ws []gtfparser.WorldInfo) error {
	in := gtfparser.New(quietHost{}, gtfparser.WithoutEnvironment())
	for _, w := range ws {
		if _, err := in.PutWorld(w); err != nil {
			return err
		}
	}
	var b strings.Builder
	b.WriteString(";;; The worlds of wpmu and the WaypointMU Client (TinyFugue's /saveworld format).\n")
	b.WriteString(";;; The WaypointMU Client keeps its passwords in the OS keychain, never here.\n")
	for _, l := range in.WorldDefinitions() {
		b.WriteString(l + "\n")
	}
	return atomicWrite(path, []byte(b.String()))
}

// tfWorld is the shared part of a client world (pw: a password wpmu keeps in the file).
func tfWorld(w World, tfType, pw string) gtfparser.WorldInfo {
	t := gtfparser.WorldInfo{Name: TFWorldName(w.Name), Type: tfType, Host: w.Host, Port: strconv.Itoa(w.Port), SSL: w.TLS, Password: pw}
	if w.Login != nil {
		t.Character = w.Login.CharName
	}
	return t
}
