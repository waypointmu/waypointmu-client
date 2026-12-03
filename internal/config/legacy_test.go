package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestImportLegacyOnce(t *testing.T) {
	legacy, dir := t.TempDir(), filepath.Join(t.TempDir(), "WaypointMU")
	if err := os.WriteFile(filepath.Join(legacy, "worlds.json"), []byte(`{"version":1,"worlds":[{"id":"a","name":"A","host":"h","port":1,"tlsVerify":"strict","encoding":"utf-8","via":"direct"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "settings.json"), []byte(`{"version":1,"settings":{"theme":"light"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := ImportLegacy(dir, legacy)
	if err != nil || len(got) != 2 {
		t.Fatalf("import %v %v", got, err)
	}
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if ws := st.Worlds(); len(ws) != 1 || ws[0].Name != "A" {
		t.Fatalf("worlds %+v", ws)
	}
	// the old folder is untouched
	if _, err := os.Stat(filepath.Join(legacy, "worlds.json")); err != nil {
		t.Fatal(err)
	}
	// a second start imports nothing, even if the old data changed
	if err := os.WriteFile(filepath.Join(legacy, "window.json"), []byte(`{}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := ImportLegacy(dir, legacy); err != nil || len(got) != 0 {
		t.Fatalf("second import %v %v", got, err)
	}
	// a folder that already has its own worlds is never overwritten
	own := t.TempDir()
	if err := os.WriteFile(filepath.Join(own, "worlds.json"), []byte(`{"version":1,"worlds":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := ImportLegacy(own, legacy); err != nil || len(got) != 0 {
		t.Fatalf("own folder %v %v", got, err)
	}
}
