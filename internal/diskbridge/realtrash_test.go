// SPDX-License-Identifier: GPL-3.0-or-later

//go:build darwin

package diskbridge

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestRealTrash puts real files in the real macOS Trash and takes exactly those back out. It is
// skipped unless WPMU_REAL_TRASH=1. Run it twice: with cgo (NSFileManager) and with CGO_ENABLED=0
// (the ~/.Trash rename fallback). Each case removes only the single path it created in the Trash
// (a directory case removes its one file and then the directory by name): no glob, no recursion.
func TestRealTrash(t *testing.T) {
	if os.Getenv("WPMU_REAL_TRASH") != "1" {
		t.Skip("set WPMU_REAL_TRASH=1 to trash real files in ~/.Trash")
	}
	home, _ := os.UserHomeDir()
	trashDir := filepath.Join(home, ".Trash")
	uniq := func() string {
		var r [5]byte
		_, _ = rand.Read(r[:])
		return hex.EncodeToString(r[:])
	}
	cases := []struct {
		name string
		dir  bool
		ro   bool
	}{
		{name: "wpmu-trash-verify-%s.txt"},
		{name: "wpmu-trash-verify-ro-%s.txt", ro: true},
		{name: "wpmu-trash-verify dir %s", dir: true},
		{name: "wpmu trash verify é日本語 ü %s.txt"},
	}
	for _, c := range cases {
		c := c
		t.Run(strings.Fields(c.name)[0], func(t *testing.T) {
			tmp, err := os.MkdirTemp("", "wpmu-trash-case-")
			if err != nil {
				t.Fatal(err)
			}
			defer os.Remove(tmp) // the empty temp folder only
			name := strings.Replace(c.name, "%s", uniq(), 1)
			item := filepath.Join(tmp, name)
			content := []byte("wpmu verify " + uniq())
			var inner string
			if c.dir {
				if err := os.Mkdir(item, 0o755); err != nil {
					t.Fatal(err)
				}
				inner = "inside.txt"
				if err := os.WriteFile(filepath.Join(item, inner), content, 0o644); err != nil {
					t.Fatal(err)
				}
			} else {
				mode := os.FileMode(0o644)
				if c.ro {
					mode = 0o444
				}
				if err := os.WriteFile(item, content, mode); err != nil {
					t.Fatal(err)
				}
			}
			t.Logf("created %s", item)
			dst, err := osTrashResult(item)
			if err != nil {
				t.Fatalf("trash: %v", err)
			}
			t.Logf("trashed to %s", dst)
			if _, err := os.Lstat(item); !os.IsNotExist(err) {
				t.Errorf("original still there: %v", err)
			}
			if filepath.Dir(dst) != trashDir && !strings.HasPrefix(dst, trashDir+"/") {
				t.Errorf("result %q is not in %s", dst, trashDir)
			}
			path := dst
			if c.dir {
				path = filepath.Join(dst, inner)
			}
			got, err := os.ReadFile(path)
			if err != nil || string(got) != string(content) {
				t.Errorf("item in Trash: %q %v", got, err)
			}
			// clean up exactly what we created, nothing else
			if err := os.Remove(path); err != nil {
				t.Errorf("cleanup %s: %v", path, err)
			}
			t.Logf("removed %s", path)
			if c.dir {
				if err := os.Remove(dst); err != nil {
					t.Errorf("cleanup %s: %v", dst, err)
				}
				t.Logf("removed %s", dst)
			}
		})
	}
}
