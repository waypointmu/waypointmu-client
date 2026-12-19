// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/waypointmu/gmpp/api"
)

// ErrOverBurst: one call costs more commands than the burst allows, so it could never be paid.
var ErrOverBurst = errors.New("gmppsvc: the call costs more commands than the burst allows")

// Limiter is a token bucket for the commands one game connection may take: Burst at once, then
// RatePerSec. The client has no flood limiter of its own, and gmpp's runner only paces what it
// knows about; this one stands between every call of every caller and the connection, so the
// total never exceeds what the account may do. An Exempt account is not limited. It is safe for
// concurrent use; Wait callers are served as tokens come, each rechecking after its sleep.
type Limiter struct {
	mu     sync.Mutex
	rate   float64
	burst  float64
	tokens float64
	last   time.Time
	exempt bool
	now    func() time.Time
	sleep  func(ctx context.Context, d time.Duration) error
}

// NewLimiter returns a limiter for p, full. now and sleep are seams for tests (nil: the clock).
func NewLimiter(p api.Pace, now func() time.Time, sleep func(context.Context, time.Duration) error) *Limiter {
	if now == nil {
		now = time.Now
	}
	if sleep == nil {
		sleep = sleepCtx
	}
	l := &Limiter{now: now, sleep: sleep}
	l.Configure(p)
	l.mu.Lock()
	l.tokens = l.burst
	l.last = now()
	l.mu.Unlock()
	return l
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// Configure takes a new Pace (after the identity is known); the tokens already there are kept,
// within the new burst.
func (l *Limiter) Configure(p api.Pace) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.refill()
	l.exempt = p.Exempt
	l.rate, l.burst = p.RatePerSec, float64(p.Burst)
	if l.rate <= 0 {
		l.rate = api.DefaultRate
	}
	if l.burst <= 0 {
		l.burst = api.DefaultBurst
	}
	if l.tokens > l.burst {
		l.tokens = l.burst
	}
}

// Burst is the most one call may cost (0 for an exempt account: no limit).
func (l *Limiter) Burst() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.exempt {
		return 0
	}
	return int(l.burst)
}

func (l *Limiter) refill() {
	t := l.now()
	if !l.last.IsZero() && t.After(l.last) {
		l.tokens += t.Sub(l.last).Seconds() * l.rate
		if l.tokens > l.burst {
			l.tokens = l.burst
		}
	}
	l.last = t
}

// Wait blocks until n commands may be sent, and takes them. It returns ctx.Err() when the context
// ends first (nothing is taken), ErrOverBurst when n is more than the burst.
func (l *Limiter) Wait(ctx context.Context, n int) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		l.mu.Lock()
		if l.exempt || n <= 0 {
			l.mu.Unlock()
			return nil
		}
		if float64(n) > l.burst {
			l.mu.Unlock()
			return ErrOverBurst
		}
		l.refill()
		if l.tokens >= float64(n) {
			l.tokens -= float64(n)
			l.mu.Unlock()
			return nil
		}
		d := time.Duration((float64(n) - l.tokens) / l.rate * float64(time.Second))
		l.mu.Unlock()
		if err := l.sleep(ctx, d); err != nil {
			return err
		}
	}
}
