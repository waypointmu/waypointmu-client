package platform

import "testing"

func TestAnnouncePriority(t *testing.T) {
	for in, want := range map[string]int{"high": 2, "HIGH": 2, " high ": 2, "low": 0, "normal": 1, "medium": 1, "": 1, "x": 1} {
		if got := announcePriority(in); got != want {
			t.Errorf("announcePriority(%q) = %d, want %d", in, got, want)
		}
	}
}

func TestAnnounceEmptyIsRefused(t *testing.T) {
	for _, s := range []string{"", "   ", "\n"} {
		if Announce(s, "high") {
			t.Errorf("Announce(%q) = true", s)
		}
	}
}

func TestAnnounceDoesNotPanic(t *testing.T) {
	_ = Announce("test announcement", "normal") // on a Mac without an application it is refused or does nothing; elsewhere false
	_ = AnnounceAvailable()
}
