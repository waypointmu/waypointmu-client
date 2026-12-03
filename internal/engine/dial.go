// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"context"
	"errors"
	"net"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/itsnotyoutoday/gtfparser"
	gnet "github.com/itsnotyoutoday/waypointmu/net"
	"github.com/itsnotyoutoday/waypointmu/net/certpin"
	"github.com/itsnotyoutoday/waypointmu/net/telnet"
)

// Dialer opens a connection to a world (wpmu's dialer: IPv4 addresses one after the other, as the
// reference tf does, IPv6 only when there is no IPv4 address).
type Dialer interface {
	Dial(ctx context.Context, w gtfparser.WorldInfo, env *telnet.Env, tr *DialTrace) (*gnet.Conn, error)
}

// DialTrace receives the connection's progress; every field is optional.
type DialTrace struct {
	Try    func(addr string)
	Failed func(addr, why string)
	// Without are the telnet options to refuse (MXP, option 91, when it is off).
	Without []byte
	// TLS is the certificate policy of a TLS world (tlscheck.go); nil verifies.
	TLS *certpin.Check
	// Tap is the Developer Tools tap for the connection (nil: none).
	Tap telnet.Tap
}

// DialError says why a connection could not be made.
type DialError struct {
	Lookup bool
	Addr   string
	Why    string
	// Cert is set when the server's TLS certificate was refused.
	Cert *certpin.Error
}

func (e *DialError) Error() string {
	if e.Lookup {
		return e.Why
	}
	return e.Addr + ": " + e.Why
}

// NetDialer dials over TCP or TLS.
type NetDialer struct{}

// Dial implements Dialer.
func (NetDialer) Dial(ctx context.Context, w gtfparser.WorldInfo, env *telnet.Env, tr *DialTrace) (*gnet.Conn, error) {
	addrs, err := resolve(ctx, w.Host)
	if err != nil {
		return nil, &DialError{Lookup: true, Why: lookupWhy(err)}
	}
	var tp gnet.Transport = gnet.TCP{Timeout: 15 * time.Second}
	if w.SSL {
		ck := &certpin.Check{Mode: certpin.ModeVerify, Host: w.Host}
		if tr != nil && tr.TLS != nil {
			ck = tr.TLS
		}
		tp = gnet.TLS{Timeout: 15 * time.Second, ServerName: w.Host, Check: ck}
	}
	if env == nil {
		env = telnet.NewEnv()
	}
	var last *DialError
	for i, ip := range addrs {
		addr := ip + " " + w.Port
		if tr != nil && tr.Try != nil {
			tr.Try(addr)
		}
		var without []byte
		if tr != nil {
			without = tr.Without
		}
		var tap telnet.Tap
		if tr != nil {
			tap = tr.Tap
		}
		conn, err := gnet.Dial(ctx, tp, ip, w.Port, gnet.Options{Env: env, Without: without, Tap: tap})
		if err == nil {
			return conn, nil
		}
		if ce, ok := certpin.AsError(err); ok { // another address would not change the verdict
			return nil, &DialError{Addr: addr, Why: capitalize(ce.Error()), Cert: ce}
		}
		last = &DialError{Addr: addr, Why: strerror(err)}
		if i+1 < len(addrs) && tr != nil && tr.Failed != nil {
			tr.Failed(addr, last.Why)
		}
	}
	return nil, last
}

func resolve(ctx context.Context, host string) ([]string, error) {
	if ip := net.ParseIP(host); ip != nil {
		return []string{ip.String()}, nil
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	var v4, v6 []string
	seen := map[string]bool{}
	for _, a := range ips {
		s := a.IP.String()
		if seen[s] {
			continue
		}
		seen[s] = true
		if a.IP.To4() != nil {
			v4 = append(v4, s)
		} else {
			v6 = append(v6, s)
		}
	}
	if len(v4) > 0 {
		return v4, nil
	}
	if len(v6) == 0 {
		return nil, &net.DNSError{Err: "no such host", Name: host, IsNotFound: true}
	}
	return v6, nil
}

func lookupWhy(err error) string {
	if de, ok := errors.AsType[*net.DNSError](err); ok {
		switch {
		case de.IsNotFound:
			return "Unknown host"
		case de.IsTimeout || de.IsTemporary:
			return "Host name lookup failure"
		}
	}
	return capitalize(err.Error())
}

func strerror(err error) string {
	if en, ok := errors.AsType[syscall.Errno](err); ok {
		return capitalize(en.Error())
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "Operation timed out"
	}
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		return "Operation timed out"
	}
	msg := err.Error()
	if i := strings.LastIndex(msg, ": "); i >= 0 {
		msg = msg[i+2:]
	}
	return capitalize(msg)
}

func capitalize(s string) string {
	r, n := utf8.DecodeRuneInString(s)
	if n == 0 {
		return s
	}
	return string(unicode.ToUpper(r)) + s[n:]
}
