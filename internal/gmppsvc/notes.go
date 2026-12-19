// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"bytes"
	"strconv"
	"unicode/utf8"
)

// dumpNotes is the cheap guard over a fetched dump: it counts the lines with an ESC byte (colour or
// terminal codes in a value) and the lines that are not valid UTF-8, and says so. The dump itself is
// never changed; there is no colour or charset handling here. Printable UTF-8 is what the game
// holds (CobraMUSH bsd.c process_input_helper keeps bytes >= 0x20 except 0x7F; charset.c converts
// every client to UTF-8), so a note means the value came in some other way (a console, a softcode
// ansi() that was stored as markup) and the page may want to show it.
func dumpNotes(dump []byte) []string {
	esc, bad := 0, 0
	for _, l := range bytes.Split(dump, []byte("\n")) {
		if bytes.IndexByte(l, 0x1b) >= 0 {
			esc++
		}
		if !utf8.Valid(l) {
			bad++
		}
	}
	var out []string
	if esc > 0 {
		out = append(out, strconv.Itoa(esc)+" line(s) of the fetched dump hold an ESC byte (colour or terminal codes); the values are kept as the game sent them")
	}
	if bad > 0 {
		out = append(out, strconv.Itoa(bad)+" line(s) of the fetched dump are not valid UTF-8; the values are kept as the game sent them")
	}
	return out
}
