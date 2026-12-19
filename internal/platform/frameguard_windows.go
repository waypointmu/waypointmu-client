//go:build windows

// SPDX-License-Identifier: GPL-3.0-or-later

package platform

// ScreenIsolation reports that package screens may be shown on Windows (waypointmu docs/adr/0006).
//
// Tried on WebView2 (runtime 158.0.4370.61, Wails 2.10.2, Windows Server 2025, 2026-12-09) with a
// sandboxed origin-less srcdoc frame, and a frame inside it:
//   - a frame's chrome.webview.postMessage of a Wails call ("C{...}") and of "Q" reached no Go method and
//     did not quit the program: WebView2 raises WebMessageReceived for the top-level document only;
//   - with the page policy frame-src 'none' (frontend/index.html) and the frame sandbox without
//     allow-same-origin / allow-top-navigation / allow-popups (screens/frame.ts), none of location=,
//     location.href=, window.open, form submit, link clicks (_self, _top, _blank), <meta refresh>, a nested
//     <iframe src>, top.location or parent.location loaded anything or moved the app window.
//
// The navigation half is held by that page policy alone: without it, a frame's <meta refresh> and a
// nested <iframe src> did load an address. Wails 2.10.2 does not expose WebView2's NavigationStarting or
// NewWindowRequested, so there is no second layer as on macOS (frameguard_darwin.m). TestFramePolicy
// keeps the policy in place. A Wails upgrade must repeat the test.
func ScreenIsolation() bool { return true }
