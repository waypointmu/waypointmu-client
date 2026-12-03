// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
	"github.com/itsnotyoutoday/waypointmu/emoji"
)

// app_speech.go: the window's calls for emoji and speech to text (waypointmu docs/design/18).

// EmojiTable is the shortcode table (gemoji, MIT) as tab-separated lines: emoji, category,
// shortcodes, tags, "1" when it takes a skin tone, name. The window indexes it once.
func (a *App) EmojiTable() string { return emoji.Table() }

// EmojiSuggestion is one entry of the shortcode popup.
type EmojiSuggestion struct {
	Char string `json:"char"`
	Code string `json:"code"`
}

// EmojiSuggest is the shortcode popup's list for a typed prefix, ranked by the engine's
// emoji.Suggest (an exact shortcode, then the player's recent emoji, then the common ones) so wpmu
// and the WaypointMU Client rank the same way.
func (a *App) EmojiSuggest(prefix string, recent []string, max int) []EmojiSuggestion {
	if max <= 0 || max > 50 {
		max = 8
	}
	out := []EmojiSuggestion{}
	for _, m := range emoji.Suggest(prefix, recent, max) {
		out = append(out, EmojiSuggestion{Char: m.Emoji.Char, Code: m.Code})
	}
	return out
}

// SpeechInfo says whether this build and platform can listen, and the recognizer's state.
func (a *App) SpeechInfo() (engine.SpeechStatus, error) {
	e, err := a.engine()
	if err != nil {
		return engine.SpeechStatus{}, err
	}
	var st engine.SpeechStatus
	_ = e.Do(func() { st = e.SpeechInfo() })
	return st, nil
}

// SpeechStart opens the microphone for the player on a session: route "input" or "send", mode
// "ptt" or "continuous". It returns at once; a refusal that needs the player (consent, macOS's
// permission) arrives later as a "speech" event.
func (a *App) SpeechStart(id, route, mode string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	var res error
	_ = e.Do(func() { e.SpeechStart(id, route, mode, func(err error) { res = err }) })
	return res
}

// SpeechStop ends the capture and keeps the last phrase.
func (a *App) SpeechStop(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	var res error
	_ = e.Do(func() { res = e.SpeechStop(id) })
	return res
}

// SpeechCancel ends the capture and drops the phrase in progress.
func (a *App) SpeechCancel(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	var res error
	_ = e.Do(func() { res = e.SpeechCancel(id) })
	return res
}

// SpeechConsent is the player's answer to "may WaypointMU use the microphone?": remembered in the
// settings (speechConsent), then given to the capture that asked.
func (a *App) SpeechConsent(allow bool) error {
	cfg, err := a.config()
	if err != nil {
		return err
	}
	if allow {
		st := cfg.Settings()
		st.SpeechConsent = true
		if err := cfg.SaveSettings(st); err != nil {
			return err
		}
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	_ = e.Do(func() { e.AnswerSpeechConsent(allow) })
	return nil
}
