// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// ConsoleHost is a SessionHost over `cobralaunch console` (the front door of a CobraMUSH on this
// computer), for developing and testing the live flows without the window. Each capture is one
// console run (one login, no password); like the engine's capturer it brackets the commands with
// its own BEGIN and END marker lines (SQUATCAP-<hex>), and returns what lies between them. It has
// ONE session, "console".
type ConsoleHost struct {
	// Dir is the game folder (the one that holds cobralaunch); Binary overrides Dir/cobralaunch.
	Dir    string
	Binary string
	// User logs in as that player (--user NAME --nopasswd); "" is --root (#1).
	User string
	// Run is a seam for tests: nil runs the binary.
	Run func(ctx context.Context, args []string) (out []byte, exit int, err error)
}

// ConsoleSession is the id of the one session of a ConsoleHost.
const ConsoleSession = "console"

var _ SessionHost = (*ConsoleHost)(nil)

func (c *ConsoleHost) bin() string {
	if c.Binary != "" {
		return c.Binary
	}
	return filepath.Join(c.Dir, "cobralaunch")
}

func (c *ConsoleHost) ref() SessionRef {
	return SessionRef{ID: ConsoleSession, Name: "cobralaunch console", State: "connected"}
}

// Current implements SessionHost.
func (c *ConsoleHost) Current() (SessionRef, error) {
	if _, err := os.Stat(c.bin()); err != nil {
		return SessionRef{}, fmt.Errorf("%w: %v", ErrNoSession, err)
	}
	return c.ref(), nil
}

// Get implements SessionHost.
func (c *ConsoleHost) Get(id string) (SessionRef, error) {
	if id != ConsoleSession {
		return SessionRef{}, ErrNoSession
	}
	return c.Current()
}

func (c *ConsoleHost) args(timeoutS int, cmds []string) []string {
	a := []string{"console", "--timeout", strconv.Itoa(timeoutS)}
	if c.User == "" {
		a = append(a, "--root")
	} else {
		a = append(a, "--user", c.User, "--nopasswd")
	}
	for _, x := range cmds {
		a = append(a, "-c", x)
	}
	return a
}

func (c *ConsoleHost) run(ctx context.Context, args []string) ([]byte, int, error) {
	if c.Run != nil {
		return c.Run(ctx, args)
	}
	cmd := exec.CommandContext(ctx, c.bin(), args...)
	if c.Dir != "" {
		cmd.Dir = c.Dir
	}
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	err := cmd.Run()
	code := 0
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		code = ee.ExitCode()
	}
	return out.Bytes(), code, err
}

func markerOf(template, token string) string {
	if template == "" {
		template = "think %s"
	}
	if strings.Contains(template, "%s") {
		return strings.Replace(template, "%s", token, 1)
	}
	return template + " " + token
}

// Capture implements SessionHost. The run happens on its own goroutine; done is called from it.
func (c *ConsoleHost) Capture(session string, req HostCapture, done func([]string, error)) {
	if session != ConsoleSession {
		done(nil, ErrNoSession)
		return
	}
	var b [8]byte
	_, _ = rand.Read(b[:])
	tok := "SQUATCAP-" + hex.EncodeToString(b[:])
	cmds := append(append([]string{markerOf(req.Marker, tok+"-BEGIN")}, req.Cmds...), markerOf(req.Marker, tok+"-END"))
	to := int(req.Timeout / time.Second)
	if to < 10 {
		to = 10
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), req.Timeout+15*time.Second)
		defer cancel()
		out, code, err := c.run(ctx, c.args(to, cmds))
		var lines []string
		in, ended := false, false
		for _, l := range strings.Split(string(out), "\n") {
			l = strings.TrimRight(l, "\r")
			switch {
			case l == tok+"-BEGIN":
				in = true
			case l == tok+"-END":
				ended, in = true, false
			case in:
				lines = append(lines, l)
			}
		}
		switch {
		case ended:
			done(lines, nil)
		case code == 3 || errors.Is(ctx.Err(), context.DeadlineExceeded):
			done(lines, ErrHostTimeout)
		default:
			done(lines, fmt.Errorf("%w: console: %v", ErrHostEnded, err))
		}
	}()
}

// Send implements SessionHost: one console run for the line.
func (c *ConsoleHost) Send(session, line string) error {
	if session != ConsoleSession {
		return ErrNoSession
	}
	ctx, cancel := context.WithTimeout(context.Background(), 70*time.Second)
	defer cancel()
	_, _, err := c.run(ctx, c.args(60, []string{line}))
	if err != nil {
		return fmt.Errorf("%w: console: %v", ErrHostEnded, err)
	}
	return nil
}

// NewConsoleTransport is the dev Transport: a SessionTransport over a ConsoleHost in dir, its
// identity read from the game. The returned Hub is the one it uses (for more transports on the same
// connection).
func NewConsoleTransport(ctx context.Context, dir, user string) (*SessionTransport, *Hub, error) {
	h := NewHub(&ConsoleHost{Dir: dir, User: user})
	t := NewSessionTransport(h, ConsoleSession, TransportOptions{})
	if _, err := t.Identify(ctx); err != nil {
		return nil, nil, err
	}
	return t, h, nil
}
