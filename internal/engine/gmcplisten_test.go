// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"fmt"
	"net"
	"strings"
	"sync"
	"testing"

	"github.com/waypointmu/waypointmu/lang/js"
	"github.com/waypointmu/waypointmu/perm"
)

// A game's GMCP messages reach a JavaScript package's wpmu.gmcp.on and a Lua script's gmcp event.
// (The desktop's gmcp.State had no Emitter, so the JavaScript listeners never ran.)
func TestGMCPReachesJSAndLuaListeners(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	conns := make(chan net.Conn, 1)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		c.Write([]byte{255, 251, 201}) // IAC WILL GMCP
		c.Write([]byte("hello from the game\r\n"))
		conns <- c
		buf := make([]byte, 1024)
		for {
			if _, err := c.Read(buf); err != nil {
				return
			}
		}
	}()
	s := newScreenEngine(t, false)
	if _, err := s.e.Connect(WorldSpec{Name: "gm", Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port}); err != nil {
		t.Fatal(err)
	}
	eventually(t, s.r, "greeting", func() bool { return s.r.has("gm|game|hello from the game") })
	c := <-conns
	defer c.Close()

	var mu sync.Mutex
	var heard []string
	var loaded bool
	var lerr error
	_ = s.e.Do(func() {
		rs, err := s.e.jsRuntimes()
		if err != nil {
			lerr = err
			return
		}
		s.e.sc.bus.Subscribe("gm", "heard", func(a ...any) {
			mu.Lock()
			defer mu.Unlock()
			heard = append(heard, fmt.Sprint(a...))
		})
		src := `export function start() {
  wpmu.gmcp.on("Room.Info", () => wpmu.events.raise("heard", "room ", wpmu.gmcp.get("Room.Info.name")));
  wpmu.gmcp.on("Char.Vitals", () => wpmu.events.raise("heard", "hp ", String(wpmu.gmcp.get("Char.Vitals.hp"))));
}`
		rs.World("gm").Load(perm.Principal{Kind: perm.WorldPkg, ID: "listener", World: "gm"},
			js.Package{Files: map[string]string{"main.js": src}, Entry: "main.js"},
			func(_ *js.Realm, err error) {
				mu.Lock()
				defer mu.Unlock()
				loaded, lerr = err == nil, err
			})
	})
	eventually(t, s.r, "the package", func() bool {
		mu.Lock()
		defer mu.Unlock()
		if lerr != nil {
			t.Fatal(lerr)
		}
		return loaded
	})
	s.e.PlayerSend("gm", `/lua wpmu.on("gmcp", function(m) wpmu.echo("lua heard " .. m.package) end) wpmu.echo("lua ready")`)
	eventually(t, s.r, "the Lua listener", func() bool { return strings.Contains(s.r.dump(), "lua ready") })

	for _, m := range []string{`Room.Info {"name":"Cellar"}`, `Char.Vitals {"hp":42}`} {
		c.Write(append(append([]byte{255, 250, 201}, m...), 255, 240)) // IAC SB GMCP ... IAC SE
	}
	eventually(t, s.r, "both listeners", func() bool {
		mu.Lock()
		js := strings.Join(heard, "|")
		mu.Unlock()
		out := s.r.dump()
		return strings.Contains(js, "room Cellar") && strings.Contains(js, "hp 42") &&
			strings.Contains(out, "lua heard Room.Info") && strings.Contains(out, "lua heard Char.Vitals")
	})
}
