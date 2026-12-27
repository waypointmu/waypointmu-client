package app

import (
	"errors"
	"testing"
	"time"
)

// A call the window makes while startup is still building the engine waits for it; it does not fail as
// "not running" (the first start installs the bundled packages, which can take seconds on a slow disk).
func TestCallsWaitForStartup(t *testing.T) {
	a := &App{starting: make(chan struct{})}
	done := make(chan error, 1)
	go func() { _, err := a.engine(); done <- err }()
	select {
	case err := <-done:
		t.Fatalf("returned before startup finished: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	a.mu.Lock()
	a.initErr = errors.New("boom")
	a.mu.Unlock()
	close(a.starting)
	select {
	case err := <-done:
		if !errors.Is(err, errNotReady) {
			t.Fatalf("after a failed startup: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("still waiting after startup finished")
	}
	// no startup under way (a test, or before it begins): the old immediate answer
	if _, err := (&App{}).engine(); !errors.Is(err, errNotReady) {
		t.Fatalf("no startup: %v", err)
	}
}

// A startup script's /connect asks about relays while the engine is still being built. It must be
// answered at once: waiting would be startup waiting on itself.
func TestRelayQuestionsDoNotWaitForStartup(t *testing.T) {
	a := &App{starting: make(chan struct{})}
	done := make(chan struct{})
	go func() {
		r := appRelays{a}
		r.RouteOf("demo")
		r.Default()
		r.Last()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("a relay question waited for startup")
	}
}
