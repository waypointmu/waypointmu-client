// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/waypointmu/waypointmu/ui/mud3d"
)

func TestModelPicturesGoAheadOfTheAssets(t *testing.T) {
	var asked string
	h := modelPictures(func(name string) ([]byte, error) {
		if asked = name; name == "gone?w=1" {
			return nil, mud3d.ErrGone
		}
		return []byte("png"), nil
	})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("asset")) }))
	for url, want := range map[string]string{"/mud3d/k?az=1&w=64": "200 png", "/mud3d/gone?w=1": "404", "/index.html": "200 asset"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", url, nil))
		got := "404"
		if rec.Code == 200 {
			got = "200 " + rec.Body.String()
		}
		if got != want {
			t.Errorf("%s: %s, want %s (asked %q)", url, got, want, asked)
		}
	}
}
