// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

// The pure parts of the Trash support: no OS calls, so their tests run on every machine.

// uniqueName returns base, or "stem 2.ext", "stem 3.ext"... the first one taken() does not know.
func uniqueName(base string, taken func(name string) bool) string {
	name := base
	ext := filepath.Ext(base)
	stem := base[:len(base)-len(ext)]
	for i := 2; taken(name); i++ {
		name = stem + " " + strconv.Itoa(i) + ext
	}
	return name
}

// restoredName is the name a restore uses when the original is taken: "stem (restored N).ext".
func restoredName(base string, taken func(name string) bool) string {
	ext := filepath.Ext(base)
	stem := base[:len(base)-len(ext)]
	for i := 1; ; i++ {
		name := stem + " (restored " + strconv.Itoa(i) + ")" + ext
		if !taken(name) {
			return name
		}
	}
}

// percentEncodePath encodes a path the way the freedesktop Trash specification asks for its Path key
// (RFC 2396 URL form): every byte but unreserved characters and "/" becomes %XX.
func percentEncodePath(p string) string {
	const hexd = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(p); i++ {
		c := p[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '-', c == '_', c == '.', c == '~', c == '/':
			b.WriteByte(c)
		default:
			b.WriteByte('%')
			b.WriteByte(hexd[c>>4])
			b.WriteByte(hexd[c&15])
		}
	}
	return b.String()
}

// trashInfo is the content of a freedesktop ".trashinfo" file.
func trashInfo(path string, at time.Time) string {
	return "[Trash Info]\nPath=" + percentEncodePath(path) + "\nDeletionDate=" + at.Format("2006-01-02T15:04:05") + "\n"
}

// errPathTooLong: the Recycle Bin call takes a path of MAX_PATH (260) UTF-16 units at most
// (SHFileOperation does not take the \\?\ long form); a longer one is refused, never deleted for good.
var errPathTooLong = errors.New("the path is too long for the Recycle Bin")

// recycleBuffer is the "pFrom" of SHFileOperationW: the path in UTF-16, ending in TWO NUL units (a
// list of paths ends with an empty one). A path with a NUL, an empty one or one over MAX_PATH-1 is an error.
func recycleBuffer(path string) ([]uint16, error) {
	if path == "" || strings.ContainsRune(path, 0) {
		return nil, errors.New("bad path")
	}
	u := utf16.Encode([]rune(path))
	if len(u) > 259 {
		return nil, errPathTooLong
	}
	return append(u, 0, 0), nil
}

// newItemID is a time-ordered unique id for an app-trash item.
func newItemID(now time.Time) string {
	var r [4]byte
	_, _ = rand.Read(r[:])
	return now.UTC().Format("20060102T150405") + "-" + hex.EncodeToString(r[:])
}
