//go:build linux

package platform

import (
	"context"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// procNames lists the command names (/proc/<pid>/comm) of running processes: no process is spawned.
func procNames() []string {
	ents, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range ents {
		if e.Name() == "" || e.Name()[0] < '0' || e.Name()[0] > '9' {
			continue
		}
		b, err := os.ReadFile("/proc/" + e.Name() + "/comm")
		if err != nil {
			continue
		}
		out = append(out, strings.TrimSpace(string(b)))
	}
	return out
}

// parseTextScale reads a gsettings double ("1.25"); 0 when it is not a number.
func parseTextScale(out string) float64 {
	f, err := strconv.ParseFloat(strings.TrimSpace(out), 64)
	if err != nil || f <= 0 {
		return 0
	}
	return f
}

func collectRaw() rawAT {
	r := rawAT{Platform: "linux", Procs: procNames()}
	path, err := exec.LookPath("gsettings")
	if err != nil {
		return r
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	get := func(schema, key string) string {
		out, err := exec.CommandContext(ctx, path, "get", schema, key).Output()
		if err != nil {
			return ""
		}
		return string(out)
	}
	var wg sync.WaitGroup
	run := func(f func()) { wg.Add(1); go func() { defer wg.Done(); f() }() }
	run(func() {
		r.ScreenReaderFlag = parseGsettingsBool(get("org.gnome.desktop.a11y.applications", "screen-reader-enabled"))
	})
	run(func() {
		r.ToolkitA11y = parseGsettingsBool(get("org.gnome.desktop.interface", "toolkit-accessibility"))
	})
	run(func() { r.HighContrast = parseGsettingsBool(get("org.gnome.desktop.a11y.interface", "high-contrast")) })
	run(func() {
		// enable-animations false means the user wants less motion
		if v := strings.TrimSpace(get("org.gnome.desktop.interface", "enable-animations")); v == "false" {
			r.ReduceMotion = true
		}
	})
	run(func() { r.TextScale = parseTextScale(get("org.gnome.desktop.interface", "text-scaling-factor")) })
	wg.Wait()
	return r
}
