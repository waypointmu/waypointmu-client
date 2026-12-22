// SPDX-License-Identifier: GPL-3.0-or-later

package datahist

import (
	"encoding/hex"
	"testing"
)

// The same vector is in the web client's tests (webui/tests/platform-history.test.ts): one chunk
// sealed as the relay does, so both clients are held to the one format.
const (
	goldenKey    = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
	goldenNonce  = "a0a1a2a3a4a5a6a7a8a9aaab"
	goldenSID    = "relay-session-7"
	goldenStart  = 4096
	goldenPlain  = "Hello\r\nworld \x1b[31mred\x1b[0m\n"
	goldenSealed = "a0a1a2a3a4a5a6a7a8a9aaabae7d10412ac608c80d17ebb727619bed41c12b75f6ac195cf1049034daf89a7aafae8ba9f04c1366f9a2"
)

func TestGoldenVector(t *testing.T) {
	key, _ := hex.DecodeString(goldenKey)
	nonce, _ := hex.DecodeString(goldenNonce)
	sealed, err := SealChunk(key, nonce, goldenSID, goldenStart, []byte(goldenPlain))
	if err != nil {
		t.Fatal(err)
	}
	got := hex.EncodeToString(sealed)
	if got != goldenSealed {
		t.Fatalf("sealed %s", got)
	}
	plain, err := OpenChunk(key, goldenSID, goldenStart, goldenStart+int64(len(goldenPlain)), sealed)
	if err != nil || string(plain) != goldenPlain {
		t.Fatalf("%q %v", plain, err)
	}
}
