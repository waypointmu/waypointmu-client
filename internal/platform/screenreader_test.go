package platform

import "testing"

func TestParseGsettingsBool(t *testing.T) {
	for in, want := range map[string]bool{"true\n": true, "true": true, "false\n": false, "": false, "'true'": false, "garbage": false} {
		if got := parseGsettingsBool(in); got != want {
			t.Errorf("parseGsettingsBool(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestScreenReaderActiveDoesNotPanic(t *testing.T) {
	_ = ScreenReaderActive() // whatever this machine says; it must answer
}
