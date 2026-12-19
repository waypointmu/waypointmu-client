// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"
)

// fakeHost is a scripted session: what the engine's capturer does, with delays, drops and a flood.
type fakeHost struct {
	mu       sync.Mutex
	state    string
	captures [][]string // the commands of every Capture, exactly as the adapter passed them
	reqs     []HostCapture
	sends    []string
	cur      atomic.Int32
	maxCur   atomic.Int32
	// script answers one capture; nil: the identity probe is answered and everything else echoes.
	script func(n int, cmds []string) ([]string, error)
	delay  time.Duration
	exempt string // "1" or "0" in the identity answer
}

func newFake() *fakeHost { return &fakeHost{state: "connected", exempt: "1"} }

func (f *fakeHost) Current() (SessionRef, error) { return f.Get("s1") }
func (f *fakeHost) Get(id string) (SessionRef, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if id != "s1" {
		return SessionRef{}, ErrNoSession
	}
	return SessionRef{ID: "s1", Name: "Fake", State: f.state}, nil
}
func (f *fakeHost) Send(session, line string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sends = append(f.sends, line)
	return nil
}

func (f *fakeHost) Capture(session string, req HostCapture, done func([]string, error)) {
	f.mu.Lock()
	n := len(f.captures)
	f.captures = append(f.captures, append([]string(nil), req.Cmds...))
	f.reqs = append(f.reqs, req)
	sc, d, ex := f.script, f.delay, f.exempt
	f.mu.Unlock()
	c := f.cur.Add(1)
	for {
		m := f.maxCur.Load()
		if c <= m || f.maxCur.CompareAndSwap(m, c) {
			break
		}
	}
	go func() {
		defer f.cur.Add(-1)
		time.Sleep(d)
		if len(req.Cmds) == 1 && strings.HasPrefix(req.Cmds[0], "think GMPPID:") {
			done([]string{"GMPPID:Wiz:#7:1:" + ex + ":TestMUSH 1.0"}, nil)
			return
		}
		if sc != nil {
			l, e := sc(n, req.Cmds)
			done(l, e)
			return
		}
		done(append([]string(nil), req.Cmds...), nil)
	}()
}

func newTransport(t *testing.T, f *fakeHost) (*SessionTransport, *Hub) {
	t.Helper()
	h := NewHub(f)
	tr := NewSessionTransport(h, "s1", TransportOptions{})
	if _, err := tr.Identify(context.Background()); err != nil {
		t.Fatal(err)
	}
	return tr, h
}

func TestIdentityAndPace(t *testing.T) {
	f := newFake()
	tr, _ := newTransport(t, f)
	id, _ := tr.Identity(context.Background())
	if id.Account != "Wiz" || id.Dbref != "#7" || !id.CanExamine || id.Server != "TestMUSH 1.0" || id.Game != "Fake" {
		t.Fatalf("%+v", id)
	}
	if !tr.Pace().Exempt {
		t.Fatal("not exempt")
	}
	f2 := newFake()
	f2.exempt = "0"
	tr2, _ := newTransport(t, f2)
	if tr2.Pace().Exempt || tr2.Pace().Burst != api.DefaultBurst {
		t.Fatalf("%+v", tr2.Pace())
	}
	if tr.Caps().Switch || !tr.Caps().Capture || !tr.Caps().Send {
		t.Fatalf("%+v", tr.Caps())
	}
	if err := tr.Switch(context.Background(), api.Account{Name: "x"}); !errors.Is(err, api.ErrNoSwitch) {
		t.Fatal(err)
	}
}

// The adapter hands the host only the commands: the capturer's markers are the only framing.
func TestCaptureDoesNotDoubleFrame(t *testing.T) {
	f := newFake()
	tr, _ := newTransport(t, f)
	cmds := []string{"think a", "think b"}
	lines, err := tr.Capture(context.Background(), cmds, api.CaptureOpts{Token: "GMPPDUMP-x", TimeoutMs: 2500})
	if err != nil {
		t.Fatal(err)
	}
	last := f.captures[len(f.captures)-1]
	if strings.Join(last, "|") != "think a|think b" {
		t.Fatalf("the host got %q", last)
	}
	if got := f.reqs[len(f.reqs)-1].Timeout; got != 2500*time.Millisecond {
		t.Fatalf("timeout %v", got)
	}
	if len(lines) != 2 || string(lines[0]) != "think a" {
		t.Fatalf("%q", lines)
	}
}

func TestCaptureTimeoutAndLostMapping(t *testing.T) {
	f := newFake()
	tr, _ := newTransport(t, f)
	f.script = func(n int, c []string) ([]string, error) {
		return []string{"partial"}, fmt.Errorf("%w: late", ErrHostTimeout)
	}
	lines, err := tr.Capture(context.Background(), []string{"x"}, api.CaptureOpts{})
	if !errors.Is(err, api.ErrCaptureTimeout) || len(lines) != 1 {
		t.Fatalf("%v %q", err, lines)
	}
	f.script = func(n int, c []string) ([]string, error) { return nil, ErrHostEnded }
	if _, err := tr.Capture(context.Background(), []string{"x"}, api.CaptureOpts{}); !errors.Is(err, api.ErrConnectionLost) {
		t.Fatal(err)
	}
	// a dropped connection seen before sending
	f.mu.Lock()
	f.state = "ended"
	f.mu.Unlock()
	n := len(f.captures)
	if _, err := tr.Capture(context.Background(), []string{"x"}, api.CaptureOpts{}); !errors.Is(err, api.ErrConnectionLost) {
		t.Fatal(err)
	}
	if len(f.captures) != n {
		t.Fatal("sent to an ended session")
	}
	if err := tr.Send(context.Background(), []string{"x"}); !errors.Is(err, api.ErrConnectionLost) {
		t.Fatal(err)
	}
}

func TestCaptureRefusesBadLines(t *testing.T) {
	f := newFake()
	tr, _ := newTransport(t, f)
	n := len(f.captures)
	for _, c := range []string{"a\nb", "a\x00b", strings.Repeat("x", 5000)} {
		if _, err := tr.Capture(context.Background(), []string{c}, api.CaptureOpts{}); err == nil {
			t.Errorf("accepted %q", c[:min(len(c), 10)])
		}
	}
	too := make([]string, 255)
	for i := range too {
		too[i] = "think x"
	}
	if _, err := tr.Capture(context.Background(), too, api.CaptureOpts{}); err == nil {
		t.Error("accepted 255 commands (257 with the markers)")
	}
	if len(f.captures) != n {
		t.Fatal("a refused capture reached the host")
	}
}

// Two transports on one session never have two captures in flight.
func TestOneCaptureAtATimePerSession(t *testing.T) {
	f := newFake()
	f.delay = 10 * time.Millisecond
	h := NewHub(f)
	a := NewSessionTransport(h, "s1", TransportOptions{})
	b := NewSessionTransport(h, "s1", TransportOptions{})
	for _, tr := range []*SessionTransport{a, b} {
		if _, err := tr.Identify(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			tr := a
			if i%2 == 1 {
				tr = b
			}
			if _, err := tr.Capture(context.Background(), []string{fmt.Sprint("c", i)}, api.CaptureOpts{}); err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	if m := f.maxCur.Load(); m != 1 {
		t.Fatalf("%d captures at once", m)
	}
}

// A cancelled call returns at once with ctx.Err(); the gate stays shut until the host's capture
// ends, so the next call does not start inside it.
func TestCancelAbandonsAndKeepsGate(t *testing.T) {
	f := newFake()
	f.delay = 150 * time.Millisecond
	tr, _ := newTransport(t, f)
	ctx, cancel := context.WithCancel(context.Background())
	start := time.Now()
	go func() { time.Sleep(20 * time.Millisecond); cancel() }()
	_, err := tr.Capture(ctx, []string{"slow"}, api.CaptureOpts{})
	if !errors.Is(err, context.Canceled) || time.Since(start) > 100*time.Millisecond {
		t.Fatalf("%v after %v", err, time.Since(start))
	}
	// the next capture waits for the abandoned one, and never overlaps it
	if _, err := tr.Capture(context.Background(), []string{"next"}, api.CaptureOpts{}); err != nil {
		t.Fatal(err)
	}
	if f.maxCur.Load() != 1 {
		t.Fatalf("overlap: %d", f.maxCur.Load())
	}
	// a waiter whose context ends while the gate is shut leaves at once
	ctx2, c2 := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer c2()
	f.delay = 100 * time.Millisecond
	go tr.Capture(context.Background(), []string{"holder"}, api.CaptureOpts{})
	time.Sleep(10 * time.Millisecond)
	if _, err := tr.Capture(ctx2, []string{"waiter"}, api.CaptureOpts{}); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
}

func TestSendPaysAndSerialises(t *testing.T) {
	f := newFake()
	tr, _ := newTransport(t, f)
	if err := tr.Send(context.Background(), []string{"one", "two"}); err != nil {
		t.Fatal(err)
	}
	if strings.Join(f.sends, "|") != "one|two" {
		t.Fatalf("%q", f.sends)
	}
}

// A flood: a limited account's calls are spread by the limiter whatever the caller does.
func TestFloodIsLimited(t *testing.T) {
	f := newFake()
	f.exempt = "0"
	h := NewHub(f)
	var clk fakeClock
	h.Now, h.Sleep = clk.now, clk.sleep
	tr := NewSessionTransport(h, "s1", TransportOptions{Pace: &api.Pace{Burst: 20, RatePerSec: 5, MaxCapture: 256}})
	if _, err := tr.Identify(context.Background()); err != nil {
		t.Fatal(err)
	}
	clk.reset()
	sent := 0
	for i := 0; i < 30; i++ { // 30 captures of 3 commands (5 with the markers = 5 tokens each)
		if _, err := tr.Capture(context.Background(), []string{"a", "b", "c"}, api.CaptureOpts{}); err != nil {
			t.Fatal(err)
		}
		sent += 5
	}
	// 150 tokens against a burst of 20 and 5/s: at least (150-20)/5 = 26 s of virtual waiting
	if w := clk.waited(); w < 25*time.Second || w > 30*time.Second {
		t.Fatalf("waited %v for %d commands", w, sent)
	}
	// a call that costs more than the burst is refused, not stuck
	big := make([]string, 30)
	for i := range big {
		big[i] = "x"
	}
	if _, err := tr.Capture(context.Background(), big, api.CaptureOpts{}); !errors.Is(err, ErrOverBurst) {
		t.Fatal(err)
	}
}

func TestBadIdentityAnswer(t *testing.T) {
	f := newFake()
	h := NewHub(f)
	f.script = nil
	tr := NewSessionTransport(h, "s1", TransportOptions{})
	// a game that answers the probe with nothing useful
	f2 := &fakeHost{state: "connected", exempt: "1"}
	h2 := NewHub(wrongProbe{f2})
	tr2 := NewSessionTransport(h2, "s1", TransportOptions{})
	if _, err := tr2.Identify(context.Background()); err == nil {
		t.Fatal("identified from nothing")
	}
	_ = tr
}

type wrongProbe struct{ *fakeHost }

func (w wrongProbe) Capture(s string, r HostCapture, done func([]string, error)) {
	done([]string{"Huh?  (Type \"help\" for help.)"}, nil)
}
