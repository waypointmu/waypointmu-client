// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"
)

// fakeClock is a virtual clock: sleeping advances it.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
	w  time.Duration
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.t.IsZero() {
		c.t = time.Unix(1000, 0)
	}
	return c.t
}
func (c *fakeClock) sleep(ctx context.Context, d time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.w += d
	c.mu.Unlock()
	return nil
}
func (c *fakeClock) waited() time.Duration { c.mu.Lock(); defer c.mu.Unlock(); return c.w }
func (c *fakeClock) reset()                { c.mu.Lock(); c.w = 0; c.mu.Unlock() }

// Over any window the limiter lets through at most burst + rate*elapsed commands.
func TestLimiterNeverExceedsBurstAndRate(t *testing.T) {
	var clk fakeClock
	l := NewLimiter(api.Pace{Burst: 10, RatePerSec: 2}, clk.now, clk.sleep)
	start := clk.now()
	type ev struct {
		at time.Time
		n  int
	}
	var evs []ev
	for _, n := range []int{10, 3, 3, 1, 7, 10, 2, 2, 2, 5} {
		if err := l.Wait(context.Background(), n); err != nil {
			t.Fatal(err)
		}
		evs = append(evs, ev{clk.now(), n})
	}
	for i := range evs {
		sum := 0
		for j := i; j < len(evs); j++ {
			sum += evs[j].n
			el := evs[j].at.Sub(evs[i].at).Seconds()
			if float64(sum) > 10+2*el+1e-6 {
				t.Fatalf("window %d..%d: %d commands in %.2fs (burst 10, rate 2)", i, j, sum, el)
			}
		}
	}
	if clk.now().Sub(start) <= 0 {
		t.Fatal("never waited")
	}
}

func TestLimiterExemptAndOverBurstAndCancel(t *testing.T) {
	var clk fakeClock
	l := NewLimiter(api.Pace{Exempt: true}, clk.now, clk.sleep)
	if err := l.Wait(context.Background(), 5000); err != nil || clk.waited() != 0 {
		t.Fatal(err, clk.waited())
	}
	l.Configure(api.Pace{Burst: 5, RatePerSec: 1})
	if err := l.Wait(context.Background(), 6); !errors.Is(err, ErrOverBurst) {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := l.Wait(ctx, 1); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

// Real clock: concurrent waiters are all served, none cut the rate, a cancel leaves at once.
func TestLimiterConcurrentRealClock(t *testing.T) {
	l := NewLimiter(api.Pace{Burst: 2, RatePerSec: 50}, nil, nil)
	start := time.Now()
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := l.Wait(context.Background(), 2); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	// 12 tokens, 2 in the bucket, 50/s: at least 10/50 = 0.2 s
	if el := time.Since(start); el < 180*time.Millisecond {
		t.Fatalf("12 commands in %v", el)
	}
	slow := NewLimiter(api.Pace{Burst: 1, RatePerSec: 0.01}, nil, nil)
	_ = slow.Wait(context.Background(), 1)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	s := time.Now()
	if err := slow.Wait(ctx, 1); !errors.Is(err, context.DeadlineExceeded) || time.Since(s) > time.Second {
		t.Fatal(err, time.Since(s))
	}
}
