// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"os"
	"path/filepath"
	"time"
)

// trashFreedesktop moves abs into the trash folder trashDir as the freedesktop.org Trash
// specification says: the item goes to trashDir/files/<name>, a "<name>.trashinfo" with the original
// Path (URL-encoded) and DeletionDate goes to trashDir/info/. infoPath is what the Path key holds:
// the absolute path for the home trash, the path relative to the volume's top folder for any other.
// On a name clash a free name is chosen; the info file is created exclusively first, so two trashes
// never share a name. Only a rename is used: if abs is on another volume than trashDir the error is
// EXDEV and nothing is copied or deleted.
func trashFreedesktop(trashDir, abs, infoPath string, now time.Time) (string, error) {
	files, info := filepath.Join(trashDir, "files"), filepath.Join(trashDir, "info")
	for _, d := range []string{files, info} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return "", err
		}
	}
	base := filepath.Base(abs)
	for attempt := 0; attempt < 50; attempt++ {
		name := uniqueName(base, func(n string) bool {
			_, e1 := os.Lstat(filepath.Join(files, n))
			_, e2 := os.Lstat(filepath.Join(info, n+".trashinfo"))
			return e1 == nil || e2 == nil
		})
		ip := filepath.Join(info, name+".trashinfo")
		f, err := os.OpenFile(ip, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if os.IsExist(err) {
			continue // lost a race for the name
		}
		if err != nil {
			return "", err
		}
		_, werr := f.WriteString(trashInfo(infoPath, now))
		if cerr := f.Close(); werr == nil {
			werr = cerr
		}
		if werr != nil {
			_ = os.Remove(ip)
			return "", werr
		}
		dst := filepath.Join(files, name)
		if err := os.Rename(abs, dst); err != nil {
			_ = os.Remove(ip)
			return "", err
		}
		return dst, nil
	}
	return "", errf(CodeIO, "", "no free name in the Trash")
}
