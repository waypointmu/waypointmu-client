// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

// scripted console: finds the BEGIN/END lines among the -c arguments like the game would echo them.
func scripted(body []string, exit int, drop bool) func(context.Context, []string) ([]byte, int, error) {
	return func(_ context.Context, args []string) ([]byte, int, error) {
		var out []string
		for i, a := range args {
			if a != "-c" || i+1 >= len(args) {
				continue
			}
			c := args[i+1]
			switch {
			case strings.HasPrefix(c, "think SQUATCAP-") && strings.HasSuffix(c, "-BEGIN"):
				out = append(out, "Welcome", strings.TrimPrefix(c, "think "))
				out = append(out, body...)
			case strings.HasPrefix(c, "think SQUATCAP-") && strings.HasSuffix(c, "-END") && !drop:
				out = append(out, strings.TrimPrefix(c, "think "))
			}
		}
		var err error
		if exit != 0 {
			err = errors.New("exit")
		}
		return []byte(strings.Join(out, "\r\n") + "\r\n"), exit, err
	}
}

func capOnce(h *ConsoleHost, cmds []string) ([]string, error) {
	type r struct {
		l []string
		e error
	}
	ch := make(chan r, 1)
	h.Capture(ConsoleSession, HostCapture{Cmds: cmds, Timeout: time.Second}, func(l []string, e error) { ch <- r{l, e} })
	x := <-ch
	return x.l, x.e
}

func TestConsoleHostFramesOnceAndParses(t *testing.T) {
	h := &ConsoleHost{Dir: t.TempDir(), Run: scripted([]string{"alpha", "beta"}, 0, false)}
	l, err := capOnce(h, []string{"think x"})
	if err != nil || strings.Join(l, "|") != "alpha|beta" {
		t.Fatalf("%v %q", err, l)
	}
	// timeout (exit 3): END never came
	h.Run = scripted([]string{"some"}, 3, true)
	if _, err := capOnce(h, []string{"x"}); !errors.Is(err, ErrHostTimeout) {
		t.Fatal(err)
	}
	// the process died without a timeout code: the connection is lost
	h.Run = scripted(nil, 1, true)
	if _, err := capOnce(h, []string{"x"}); !errors.Is(err, ErrHostEnded) {
		t.Fatal(err)
	}
	if _, err := h.Get("other"); !errors.Is(err, ErrNoSession) {
		t.Fatal(err)
	}
}
