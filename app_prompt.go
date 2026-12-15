// SPDX-License-Identifier: GPL-3.0-or-later

package main

import "github.com/waypointmu/waypointmu-client/internal/engine"

// PendingPrompts lists the text prompts packages are waiting on (wpmu.dialog.prompt).
func (a *App) PendingPrompts() ([]engine.PackagePrompt, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return e.PendingPrompts(), nil
}

// AnswerPrompt answers a package's text prompt; ok false is Cancel.
func (a *App) AnswerPrompt(id int, ok bool, text string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.AnswerPrompt(id, ok, text)
}
