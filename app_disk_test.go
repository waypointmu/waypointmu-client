// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"encoding/json"
	"testing"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
	"github.com/waypointmu/waypointmu/app/config"
)

func TestDiskCallThroughTheApp(t *testing.T) {
	cfg, err := config.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a := &App{cfg: cfg}
	rep := a.DiskCall("roots.list", nil)
	if !rep.OK {
		t.Fatalf("%+v", rep.Error)
	}
	// the page cannot grant a folder by itself; the picker needs a window, which a test does not have
	if rep := a.DiskCall("roots.grant", json.RawMessage(`{"path":"/"}`)); rep.OK || rep.Error.Code != diskbridge.CodeBadRequest {
		t.Fatalf("%+v", rep)
	}
	if rep := a.DiskCall("roots.pick", nil); rep.OK {
		t.Fatalf("picked without a window: %+v", rep)
	}
	if rep := a.DiskCall("list", json.RawMessage(`{"root":"r00000000","path":""}`)); rep.OK || rep.Error.Code != diskbridge.CodeNotGranted {
		t.Fatalf("%+v", rep)
	}
	if rep := a.DiskCall("gmpp.detect", json.RawMessage(`{"name":"a.mush","head":"&A #1=x\n"}`)); !rep.OK {
		t.Fatalf("%+v", rep.Error)
	}
	if got := a.DiskCapabilities(); len(got) != 3 || got[0] != "diskFiles" {
		t.Fatalf("%v", got)
	}
}
