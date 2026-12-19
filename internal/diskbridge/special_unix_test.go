// SPDX-License-Identifier: GPL-3.0-or-later

//go:build unix

package diskbridge

import (
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestSpecialFilesRefused(t *testing.T) {
	f := newFixture(t, nil)
	if err := syscall.Mkfifo(filepath.Join(f.dir, "pipe"), 0o644); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, err := f.b.Read(f.id, "pipe") // must not block on the open
		wantCode(t, "read fifo", err, CodeInvalidPath)
		_, err = f.b.Write(WriteRequest{Root: f.id, Path: "pipe", Content: "x"})
		wantCode(t, "write fifo", err, CodeInvalidPath)
		es, _ := f.b.List(f.id, "")
		for _, e := range es {
			if e.Name == "pipe" && e.Kind != KindOther {
				t.Errorf("fifo listed as %s", e.Kind)
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("reading a fifo blocked")
	}
}
