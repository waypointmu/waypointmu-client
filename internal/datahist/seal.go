// SPDX-License-Identifier: GPL-3.0-or-later

// Package datahist reads the data layer's copy of a relay session's history: the sealed chunks the
// relay uploaded (waypointmu relay internal/relay historyseal.go, historyup.go), through the
// platform's PostgREST functions (api.my_history, api.get_history_chunks, ...), opened with the
// account's history key the relay handed to this account's own client (the history_key frame).
//
// The platform reaches this package through Account, which says who is signed in and gives their
// access token; the desktop has no platform sign-in of its own yet, so the app supplies none and
// the source then reads nothing (see Source).
package datahist

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/binary"
	"errors"
)

const (
	nonceLen = 12
	tagLen   = 16
	// Overhead is how much longer a sealed chunk is than its text.
	Overhead = nonceLen + tagLen
)

// ErrBadChunk is a chunk that does not open under the key for its place: damaged, moved to another
// session or range, or sealed under another key.
var ErrBadChunk = errors.New("a stored history chunk does not open with this key")

// aad binds a chunk to its place: "WPMUHIS1" || be16(len sid) || sid || be64(start) || be64(end).
func aad(sid string, start, end int64) []byte {
	b := make([]byte, 0, 8+2+len(sid)+16)
	b = append(b, "WPMUHIS1"...)
	b = binary.BigEndian.AppendUint16(b, uint16(len(sid)))
	b = append(b, sid...)
	b = binary.BigEndian.AppendUint64(b, uint64(start))
	return binary.BigEndian.AppendUint64(b, uint64(end))
}

func gcm(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("a history key is 32 bytes")
	}
	blk, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(blk)
}

// OpenChunk opens sealed (nonce || AES-256-GCM(text || tag)) as the text of session sid at the
// offsets [start, end); end must be start plus the text's length.
func OpenChunk(key []byte, sid string, start, end int64, sealed []byte) ([]byte, error) {
	g, err := gcm(key)
	if err != nil {
		return nil, err
	}
	if len(sealed) < Overhead || end-start != int64(len(sealed)-Overhead) {
		return nil, ErrBadChunk
	}
	plain, err := g.Open(nil, sealed[:nonceLen], sealed[nonceLen:], aad(sid, start, end))
	if err != nil {
		return nil, ErrBadChunk
	}
	return plain, nil
}

// SealChunk is the relay's SealChunk, for tests and tools.
func SealChunk(key []byte, nonce []byte, sid string, start int64, plain []byte) ([]byte, error) {
	g, err := gcm(key)
	if err != nil {
		return nil, err
	}
	if len(nonce) != nonceLen {
		return nil, errors.New("a nonce is 12 bytes")
	}
	out := append(make([]byte, 0, Overhead+len(plain)), nonce...)
	return g.Seal(out, nonce, plain, aad(sid, start, start+int64(len(plain)))), nil
}
