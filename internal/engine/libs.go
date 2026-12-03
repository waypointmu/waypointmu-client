// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// libs.go: script libraries live outside the binary (waypointmu ruling R6). The client shares
// wpmu's library folder, ~/.wpmu/libs (recorded in ~/.wpmu/libs.lock), so a library either
// program downloaded serves both.
//
// The TinyFugue library (tf-lib) is found, in order: $TFLIBDIR, $WPMU_SCRIPTLIBS/tf-lib, and the
// locked install in ~/.wpmu/libs. Script libraries (wpmu-ui, cmcp-0.2) are found in
// $WPMU_SCRIPTLIBS/<id> (a development checkout of waypointmu-libs: <id>/files) and in
// ~/.wpmu/libs. /fetch_libs downloads what is missing from the WaypointMU registry (signature and
// sha256 checked by waypointmu/pkg).

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/itsnotyoutoday/waypointmu/core"
	"github.com/itsnotyoutoday/waypointmu/fetch"
	"github.com/itsnotyoutoday/waypointmu/pkg"
)

// libNeeds are the libraries this client works with.
var libNeeds = []pkg.Need{{ID: "tf-lib", Range: "^5.0.8"}, {ID: "wpmu-ui", Range: "*"}, {ID: "cmcp-0.2", Range: "*"}}

func wpmuHome(home string) string { return filepath.Join(home, ".wpmu") }

func newLibs(home, version string) *pkg.Libs {
	h := wpmuHome(home)
	return &pkg.Libs{
		Home:  h,
		Fetch: fetch.New(fetch.Config{CacheDir: filepath.Join(h, "cache", "fetch"), UserAgent: WireName + "/" + version}),
	}
}

// devLib is a library in $WPMU_SCRIPTLIBS: <dir>/<id> or a waypointmu-libs checkout's <dir>/<id>/files.
func devLib(id, probe string) (string, bool) {
	d := os.Getenv("WPMU_SCRIPTLIBS")
	if d == "" {
		return "", false
	}
	for _, c := range []string{filepath.Join(d, id), filepath.Join(d, id, "files")} {
		if fileExists(filepath.Join(c, probe)) {
			return c, true
		}
	}
	return "", false
}

// FindTFLib returns the tf library folder (holding stdlib.tf), or "" when none is installed.
func FindTFLib(home string) string {
	if d := os.Getenv("TFLIBDIR"); d != "" {
		return d
	}
	if d, ok := devLib("tf-lib", "stdlib.tf"); ok {
		return d
	}
	if f, ok := newLibs(home, "").Find(libNeeds[0]); ok && fileExists(filepath.Join(f.Dir, "stdlib.tf")) {
		return f.Dir
	}
	return ""
}

// scriptLib finds an installed script library by id (its folder holds <id>.js).
func (e *Engine) scriptLib(id string) (string, bool) {
	if d, ok := devLib(id, id+".js"); ok {
		return d, true
	}
	if f, ok := newLibs(e.o.Home, e.o.Version).Find(pkg.Need{ID: id, Range: "*"}); ok && fileExists(filepath.Join(f.Dir, id+".js")) {
		return f.Dir, true
	}
	return "", false
}

// cmdFetchLibs is /fetch_libs: download the missing libraries (on a network worker; the result is
// reported on the loop). tf-lib is used from the next start; script libraries at once.
func (e *Engine) cmdFetchLibs(string) {
	e.echo("% Looking for missing libraries in the WaypointMU registry...")
	l := newLibs(e.o.Home, e.o.Version)
	core.Async(e.loop, srcNet, func(ctx context.Context) ([]string, error) {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		defer cancel()
		var miss []pkg.Missing
		var done []string
		for _, n := range libNeeds { // one at a time: a library the registry does not carry yet is skipped
			m, err := l.Resolve(ctx, []pkg.Need{n})
			if errors.Is(err, pkg.ErrNotFound) {
				done = append(done, "nothing for "+n.ID+": not in the registry yet")
				continue
			}
			if err != nil {
				return done, err
			}
			miss = append(miss, m...)
		}
		for _, m := range miss {
			f, err := l.Install(ctx, m)
			if err != nil {
				return done, fmt.Errorf("%s: %w", m.Need.ID, err)
			}
			done = append(done, fmt.Sprintf("Installed %s %s (%s) in %s", f.ID, f.Version, m.Release.Licence, f.Dir))
		}
		return done, nil
	}, func(done []string, err error) {
		for _, d := range done {
			e.echo("% " + d + ".")
		}
		switch {
		case err != nil:
			e.echo("% /fetch_libs: " + err.Error())
		case len(done) == 0:
			e.echo("% Every library is installed.")
		case e.libDir == "" && strings.Contains(strings.Join(done, " "), "tf-lib"):
			e.echo("% Restart the client to load the TinyFugue library.")
		}
		e.afterTask()
	})
}
