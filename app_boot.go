// SPDX-License-Identifier: GPL-3.0-or-later

package main

// app_boot.go: the start-up (waypointmu docs/design/08, "Startup: TF is the boot layer"): the start
// options on the command line, the questions cairn-tf asks in the window, the recorded library
// decisions, and Help > Restart in Safe Mode.

import (
	"os"
	"os/exec"

	"github.com/waypointmu/waypointmu/paths"
	"github.com/waypointmu/waypointmu/pkg"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu-client/internal/engine"
	"github.com/waypointmu/waypointmu/lang/tf/boot"
)

// startMode is the start mode from the command line (--safe, --no-stdlib, --no-rc, --no-ext,
// --stdlib=<path>) over $WPMU_BOOTMODE and $WPMU_STDLIB.
var startMode = parseStartMode(os.Args[1:])

func parseStartMode(args []string) boot.Mode {
	var m boot.Mode
	for i := 0; i < len(args); i++ {
		next := ""
		if i+1 < len(args) {
			next = args[i+1]
		}
		if ok, used := m.Flag(args[i], next); ok && used {
			i++
		}
	}
	return m.Over(boot.FromEnv(os.Getenv))
}

// noSystemRC is --no-system-rc: skip the administrator's startup files. Only root or developer mode may,
// since those files may restrict what the client does.
func noSystemRC() bool {
	for _, a := range os.Args[1:] {
		if a == "--no-system-rc" {
			return os.Geteuid() == 0 || pkg.Developer(paths.DataDir())
		}
	}
	return false
}

// PendingQuestions lists the start-up and script questions (/lib offer, /wpask) waiting for an answer.
func (a *App) PendingQuestions() ([]engine.AskQuestion, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.PendingQuestions()), nil
}

// AnswerQuestion answers a question: yes or no (closing the dialog is no).
func (a *App) AnswerQuestion(id int, yes bool) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.AnswerQuestion(id, yes)
}

// SetLibDecision records a library's decision (installed, declined, ask) in the decisions file
// both clients share (~/.wpmu/state.json).
func (a *App) SetLibDecision(id, decision string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetLibDecision(id, decision)
}

// SetLibAutoUpdate records a library's update preference (ask, on, off); id "" is the default.
func (a *App) SetLibAutoUpdate(id, v string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetLibAutoUpdate(id, v)
}

// ClaimAutoConnect is true once, when start-up has reached its restore step: the window then
// connects the worlds marked "connect at start".
func (a *App) ClaimAutoConnect() bool {
	e, err := a.engine()
	if err != nil {
		return false
	}
	return e.ClaimAutoConnect()
}

// BootMode is the start mode: "normal", or the modes in use (safe, no-stdlib, no-rc, no-ext).
func (a *App) BootMode() string {
	e, err := a.engine()
	if err != nil {
		return startMode.String()
	}
	return e.BootMode()
}

// RestartSafe starts the client again in safe mode (Help > Restart in Safe Mode) and quits this one.
func (a *App) RestartSafe() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, "--safe")
	cmd.Env = os.Environ()
	if err := cmd.Start(); err != nil {
		return err
	}
	_ = cmd.Process.Release()
	if a.ctx != nil {
		wailsruntime.Quit(a.ctx)
	}
	return nil
}
