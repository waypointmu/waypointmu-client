// SPDX-License-Identifier: GPL-3.0-or-later

package attach

// Ended worlds through a real relay: a `wpmu --headless` this test starts, with a temporary home,
// holding a game this test serves. Run with WPMU_RELAY_BIN (a built wpmu) and
// WPMU_RELAY_TFLIB (a tf-lib folder, such as wpmu/testdata/libs/tf-lib).

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu/swp/proto"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

// startRelay runs a headless wpmu and returns its port and a pairing code.
func startRelay(t *testing.T, bin string) (int, string) {
	t.Helper()
	home := t.TempDir()
	port := freePort(t)
	rc := filepath.Join(home, "rc.tf")
	body := fmt.Sprintf("/set squatter_port=%d\n/set squatter_bind=127.0.0.1\n/set squatter=on\n", port)
	if err := os.WriteFile(rc, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	env := []string{"HOME=" + home, "WPMU_HOME=" + filepath.Join(home, "data"), "PATH=" + os.Getenv("PATH"), "TMPDIR=" + os.TempDir()}
	cmd := exec.Command(bin, "--headless", "-L"+os.Getenv("WPMU_RELAY_TFLIB"), "-f"+rc)
	cmd.Env, cmd.Dir = env, home
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _, _ = cmd.Process.Wait() })
	deadline := time.Now().Add(15 * time.Second)
	for {
		c, err := net.Dial("tcp", "127.0.0.1:"+strconv.Itoa(port))
		if err == nil {
			c.Close()
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the relay does not listen")
		}
		time.Sleep(100 * time.Millisecond)
	}
	pair := exec.Command(bin, "--pair", "admin")
	pair.Env, pair.Dir = env, home
	out, err := pair.CombinedOutput()
	if err != nil {
		t.Fatalf("pair: %v %s", err, out)
	}
	m := regexp.MustCompile(`(?i)code[^A-Z0-9\n]*([A-Z0-9]{4}(?:-?[A-Z0-9]{4})*)`).FindSubmatch(out)
	if m == nil {
		t.Fatalf("no code in %s", out)
	}
	return port, string(m[1])
}

func TestEndedWorldsOnALiveRelay(t *testing.T) {
	bin := os.Getenv("WPMU_RELAY_BIN")
	if bin == "" {
		t.Skip("WPMU_RELAY_BIN not set")
	}
	rport, code := startRelay(t, bin)

	// a game that says 1100 lines and hangs up
	game, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer game.Close()
	go func() {
		for {
			c, err := game.Accept()
			if err != nil {
				return
			}
			for i := range 1100 {
				fmt.Fprintf(c, "line %d\r\n", i)
			}
			time.Sleep(500 * time.Millisecond)
			c.Close()
		}
	}()
	gport := game.Addr().(*net.TCPAddr).Port
	dead := freePort(t) // nothing listens here

	cfg, sec := &memConfig{}, secrets.NewMemory()
	window1 := func() (*Service, *window) {
		w := &window{}
		s := New(Options{Config: cfg, Secrets: sec, Emit: w.emit})
		return s, w
	}
	wait := func(what string, f func() bool) {
		t.Helper()
		deadline := time.Now().Add(20 * time.Second)
		for !f() {
			if time.Now().After(deadline) {
				t.Fatalf("timed out: %s", what)
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	allEnded := func(s *Service, n int) func() bool {
		return func() bool {
			ss := s.Sessions()
			for _, x := range ss {
				if x.State != proto.StateEnded {
					return false
				}
			}
			return len(ss) == n
		}
	}
	launch := func() *Service {
		s := New(Options{Config: cfg, Secrets: sec, Emit: (&window{}).emit})
		s.Start()
		t.Cleanup(s.Close)
		return s
	}

	s, _ := window1()
	pr, err := s.Pair("127.0.0.1", rport, "Testrelay", code, "wpmu", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Confirm(pr.ID, true); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, p := range []int{gport, dead} {
		in, err := s.OpenOn("Testrelay", proto.World{Host: "localhost", Port: p})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, in.ID)
	}
	wait("both ended", allEnded(s, 2))
	wait("the text", func() bool { ls, _ := s.Scrollback(ids[0], 0, 5000); return len(ls) == 1100 })
	for _, si := range s.Sessions() {
		_ = s.Ack(si.ID, si.LastSeq)
	}

	// Reconnect where nothing listens says why, and leaves no new tab behind
	_, err = s.ReconnectWorld(ids[1])
	if err == nil || !strings.Contains(err.Error(), "could not connect") || !strings.Contains(err.Error(), "Testrelay itself") {
		t.Fatalf("reconnect: %v", err)
	}
	t.Log(err)
	wait("the failed try is gone", allEnded(s, 2))
	s.Close()

	// the next launch: what was read stays read
	s2 := launch()
	wait("both again", allEnded(s2, 2))
	wait("the text again", func() bool { ls, _ := s2.Scrollback(ids[0], 0, 5000); return len(ls) == 1100 })
	for _, si := range s2.Sessions() {
		if si.Unread != 0 {
			t.Errorf("%s: %d unread again", si.Name, si.Unread)
		}
		if err := s2.Dismiss(si.ID); err != nil {
			t.Fatal(err)
		}
	}
	if n := len(s2.Sessions()); n != 0 {
		t.Fatalf("%d tabs after closing them all", n)
	}
	wait("the relay forgot them", func() bool { return len(cfg.Squatters()[0].Dismissed) == 0 })
	s2.Close()

	// and the one after: nothing comes back, even for a device with nothing remembered
	s3 := launch()
	wait("attached", func() bool { l := s3.List(); return len(l) == 1 && l[0].State == SqConnected })
	time.Sleep(500 * time.Millisecond)
	if ss := s3.Sessions(); len(ss) != 0 {
		t.Fatalf("they came back: %+v", ss)
	}
}
