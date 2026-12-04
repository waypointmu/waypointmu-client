// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// cmcppkg.go: CMCP 0.2 is a package the user installs (waypointmu docs/design/25 4.5). The client
// negotiates CMCP with a world (the core attached, so Core.Supports carries "Cobra 2"; the
// cmcp-0.2 extension drawing) only while cmcp-0.2 is installed and active there (pkg/mpkg
// CmcpActive). It is never offered because a game offers CMCP: /package install cmcp-0.2 (or the
// Package Manager) installs and activates it, /package -e|-d and autoadd switch it, and a connected
// world then declares CMCP at once (cmcpResume: Core.Supports.Add) or withdraws it (cmcpStop). A
// world whose game looks like a CMCP game gets one hint, once (shared with wpmu).

import "github.com/itsnotyoutoday/waypointmu/pkg/mpkg"

// cmcpInstalled reports whether the cmcp-0.2 library can be loaded (not in safe mode).
func (e *Engine) cmcpInstalled() bool {
	_, ok := e.scriptLib(cmcpExtID)
	return ok
}

// cmcpActive is the gate: cmcp-0.2 installed and active for world.
func (e *Engine) cmcpActive(world string) bool {
	return e.cmcpInstalled() && e.extEnabled(world, cmcpExtID)
}

// cmcpMigrate keeps cmcp-0.2 where it ran before it became a package: an installed copy with no
// activation becomes an "all worlds" activation (once per data folder; mpkg.MigrateCmcpPackage).
// Safe mode sees no libraries, so it does not decide.
func (e *Engine) cmcpMigrate() {
	if e.cmcpMigrated || e.safeMode() || e.data == "" {
		return
	}
	e.cmcpMigrated = true
	_, installed := findLib(e.data, cmcpExtID)
	if !installed {
		_, installed = e.devLib(cmcpExtID)
	}
	if _, err := mpkg.MigrateCmcpPackage(e.data, installed); err != nil {
		e.echo("% cmcp-0.2: " + err.Error())
	}
}

// cmcpHint tells a world whose game looks like a CMCP game, once per world, that cmcp-0.2 would
// show its screens.
func (e *Engine) cmcpHint(s *session) {
	if s == nil || s.gt == nil || !e.cmcpEnabled() {
		return
	}
	world := s.id()
	if !mpkg.GameMayOfferCmcp(s.gt.Result().Type) || e.cmcpActive(world) {
		return
	}
	if mpkg.HintOnce(e.data, mpkg.CmcpPackage, world) {
		e.echoTo(s, "", mpkg.CmcpHint(world, e.cmcpInstalled()))
	}
}
