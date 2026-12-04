// SPDX-License-Identifier: GPL-3.0-or-later

package attach

// relay.go: what the window does with a relay's world beyond showing it (waypointmu
// docs/design/05-forwarding.md, "Relays"): reconnecting an ended world there (ext.head session),
// notes in its tab, and the label of a world the relay holds without a name of its own.

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/itsnotyoutoday/waypointmu/front/remote"
	"github.com/itsnotyoutoday/waypointmu/swp/proto"

	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// ErrRelayTooOld is Reconnect's error when the relay does not serve ext.head's session feature.
var ErrRelayTooOld = errors.New("relay too old")

// tooOld is ErrRelayTooOld with the words the window shows.
type tooOld string

func (e tooOld) Error() string      { return string(e) }
func (tooOld) Is(target error) bool { return target == ErrRelayTooOld }

// ReconnectWorld asks the relay that holds an ended world to connect it again. The answer is the new
// session (often with a new id); the old tab is the window's to close.
func (s *Service) ReconnectWorld(id string) (engine.SessionInfo, error) {
	c, rid, err := s.connOf(id)
	if err != nil {
		return engine.SessionInfo{}, err
	}
	c.mu.Lock()
	name := c.q.Name
	c.mu.Unlock()
	switch c.link.Info().State {
	case remote.StateAttached, remote.StateDetached:
	default:
		return engine.SessionInfo{}, fmt.Errorf("%s is not connected: reconnect to the relay first (Relays)", name)
	}
	ctx, cancel := context.WithTimeout(s.ctx, 30*time.Second)
	defer cancel()
	in, err := c.link.Reconnect(ctx, rid)
	if errors.Is(err, remote.ErrNoReconnect) {
		return engine.SessionInfo{}, tooOld(fmt.Sprintf("%s runs a wpmu too old to reconnect a world from this window: update wpmu there, or /connect the world again on %s itself", name, name))
	}
	if err != nil {
		return engine.SessionInfo{}, fmt.Errorf("%s: %w", name, err)
	}
	c.sessionState(in)
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.infoLocked(in.ID, c.sess[in.ID]), nil
}

// Note shows a line in a relay world's tab (never sent, never kept).
func (s *Service) Note(id, text string) error {
	c, rid, err := s.connOf(id)
	if err != nil {
		return err
	}
	c.note(rid, text)
	return nil
}

// unnamed is TinyFugue's name for a world /connect host port made.
var unnamed = regexp.MustCompile(`^\(unnamed\d*\)$`)

// RelayLabel is how the window names a relay's world: its own name, or host:port @relay for one
// without a name of its own.
func RelayLabel(name, host string, port int, relay string) string {
	if name != "" && !unnamed.MatchString(name) {
		return name
	}
	addr := host
	if port > 0 {
		addr = host + ":" + strconv.Itoa(port)
	}
	if strings.TrimSpace(addr) == "" {
		addr = name
	}
	return addr + " @" + relay
}

// OpenOn opens a world on the named relay (by id or name), as /connect -r and Quick connect's
// "Connect on" do.
func (s *Service) OpenOn(relay string, w proto.World) (engine.SessionInfo, error) {
	for _, q := range s.List() {
		if q.ID == relay || strings.EqualFold(q.Name, relay) {
			return s.OpenWorld(q.ID, w)
		}
	}
	return engine.SessionInfo{}, fmt.Errorf("no relay %s is paired", relay)
}
