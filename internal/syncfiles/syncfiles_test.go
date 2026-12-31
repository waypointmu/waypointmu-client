// SPDX-License-Identifier: GPL-3.0-or-later

package syncfiles

import (
	"os"
	"path/filepath"
	"testing"
)

// A cloud name must not reach outside the startup files and the synced folder.
func TestNamesStayInTheirPlaces(t *testing.T) {
	dir := t.TempDir()
	f := Files{Home: filepath.Join(dir, "home"), Data: filepath.Join(dir, "data")}
	outside := filepath.Join(dir, "outside")
	for _, d := range []string{f.Home, f.Folder(), outside} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(f.Folder(), "link")); err != nil {
		t.Skip(err)
	}
	for _, name := range []string{"../x", "a/../../x", "/etc/x", `a\b`, ".wpmu/client.json", ".WPMU/dev-secrets.json", "link/x", ""} {
		if ok, err := f.Write(name, "", []byte("x")); ok || err == nil {
			t.Errorf("%q was written", name)
		}
	}
	if ok, err := f.Write("notes/a.txt", "", []byte("x")); !ok || err != nil {
		t.Fatal(ok, err)
	}
	if ok, _ := f.Write("notes/a.txt", "", []byte("y")); ok {
		t.Error("an existing file was replaced without its hash")
	}
}
