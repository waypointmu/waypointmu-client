// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/waypointmu/waypointmu-client/internal/datahist"
	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

type testAccount struct{ rest, token, id string }

func (t testAccount) Session(context.Context) (string, string, string, error) {
	return t.rest, t.token, t.id, nil
}

func dataApp(t *testing.T) (*App, *[]string) {
	t.Helper()
	key := []byte("0123456789abcdef0123456789abcdef")
	sealed, _ := datahist.SealChunk(key, []byte("nonce-12byte"), "s1", 0, []byte("hello\nworld\n"))
	var calls []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fn := strings.TrimPrefix(r.URL.Path, "/rpc/")
		calls = append(calls, fn)
		switch fn {
		case "my_history":
			_, _ = w.Write([]byte(`[{"session":"s1","world":"Realm","keep":false,"bytes":12,"seq_end":12,"opened_at":"2026-12-20T00:00:00Z","expires_at":"2026-12-27T00:00:00Z"}]`))
		case "get_history_chunks":
			_, _ = w.Write([]byte(`[{"seq_start":0,"seq_end":12,"sealed":"\\x` + hex.EncodeToString(sealed) + `","key_id":"00112233445566ff"}]`))
		case "sign_out_history":
			_, _ = w.Write([]byte(`2`))
		default:
			w.WriteHeader(204)
		}
	}))
	t.Cleanup(srv.Close)
	a := &App{sec: secrets.NewMemory()}
	a.cloudOn = true
	CloudOf(a).SetPlatformAccount(testAccount{srv.URL, "tok", "acct"})
	_ = key
	return a, &calls
}

func TestHistorySignedOutIsNothingAndDefaultsAreUntouched(t *testing.T) {
	a := &App{sec: secrets.NewMemory(), cloudOn: true}
	if a.dataLayer() != nil {
		t.Fatal("a data layer with nobody signed in")
	}
	rows, err := CloudOf(a).MyHistory()
	if rows != nil || err != nil {
		t.Fatalf("%v %v", rows, err)
	}
	if ls, err := CloudOf(a).ReadStoredHistory("s1", 10); ls != nil || err != nil {
		t.Fatalf("%v %v", ls, err)
	}
	if err := CloudOf(a).KeepHistory("s1", true); !errors.Is(err, datahist.ErrNotSignedIn) {
		t.Fatalf("%v", err)
	}
}

func TestMyHistoryReadAndActions(t *testing.T) {
	a, calls := dataApp(t)
	rows, err := CloudOf(a).MyHistory()
	if err != nil || len(rows) != 1 || rows[0].HasKey || !strings.Contains(rows[0].Text, datahist.NoKeyText) || !strings.Contains(rows[0].Text, "Realm") {
		t.Fatalf("%+v %v", rows, err)
	}
	ls, _ := CloudOf(a).ReadStoredHistory("s1", 10)
	if len(ls) != 1 || ls[0].Kind != "history-gap" || ls[0].Text() != datahist.NoKeyText {
		t.Fatalf("no key: %+v", ls)
	}
	if err := CloudOf(a).StoreHistoryKey("acct", "00112233445566ff", base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef"))); err != nil {
		t.Fatal(err)
	}
	if rows, _ = CloudOf(a).MyHistory(); !rows[0].HasKey || strings.Contains(rows[0].Text, datahist.NoKeyText) {
		t.Fatalf("%+v", rows)
	}
	ls, err = CloudOf(a).ReadStoredHistory("s1", 10)
	if err != nil || len(ls) != 2 || ls[1].Text() != "world" || ls[1].Seq != 12 {
		t.Fatalf("%+v %v", ls, err)
	}
	if err := CloudOf(a).KeepHistory("s1", true); err != nil {
		t.Fatal(err)
	}
	if err := CloudOf(a).ForgetHistory("s1"); err != nil {
		t.Fatal(err)
	}
	if n, err := CloudOf(a).SignOutHistory(false); err != nil || n != 2 {
		t.Fatalf("%d %v", n, err)
	}
	if got := strings.Join(*calls, ","); !strings.Contains(got, "keep_history,forget_history,sign_out_history") {
		t.Fatalf("calls %s", got)
	}
}

// Cloud features are off by default: a platform account that is somehow set is never read, the
// calls say so, nothing is bound to the page, and a fake data layer sees no request at all.
func TestCloudOffMakesNoRequestAndBindsNothing(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(204)
	}))
	t.Cleanup(srv.Close)
	a := &App{sec: secrets.NewMemory()}
	a.platform = testAccount{srv.URL, "tok", "acct"} // even with an account in place
	c := CloudOf(a)
	c.SetPlatformAccount(testAccount{srv.URL, "tok", "acct"})
	if a.dataLayer() != nil || a.dataClient() != nil {
		t.Fatal("a data layer while cloud features are off")
	}
	if _, err := c.MyHistory(); !errors.Is(err, ErrCloudDisabled) {
		t.Fatalf("MyHistory %v", err)
	}
	if _, err := c.ReadStoredHistory("s1", 10); !errors.Is(err, ErrCloudDisabled) {
		t.Fatalf("ReadStoredHistory %v", err)
	}
	if err := c.KeepHistory("s1", true); !errors.Is(err, ErrCloudDisabled) {
		t.Fatalf("KeepHistory %v", err)
	}
	if err := c.ForgetHistory("s1"); !errors.Is(err, ErrCloudDisabled) {
		t.Fatalf("ForgetHistory %v", err)
	}
	if _, err := c.SignOutHistory(true); !errors.Is(err, ErrCloudDisabled) {
		t.Fatalf("SignOutHistory %v", err)
	}
	if err := c.StoreHistoryKey("acct", "id", "key"); !errors.Is(err, ErrCloudDisabled) {
		t.Fatalf("StoreHistoryKey %v", err)
	}
	if hits.Load() != 0 {
		t.Fatalf("%d requests reached the data layer", hits.Load())
	}
	if BoundCloud(a) != nil {
		t.Fatal("CloudHistory bound while off")
	}
	// the page-bound App has none of the cloud methods at all
	at := reflect.TypeOf(&App{})
	for _, m := range []string{"MyHistory", "KeepHistory", "ForgetHistory", "SignOutHistory", "ReadStoredHistory", "StoreHistoryKey", "SetPlatformAccount"} {
		if _, ok := at.MethodByName(m); ok {
			t.Fatalf("App.%s is bound to the page", m)
		}
	}
	EnableCloudHistory(a, true)
	if BoundCloud(a) == nil {
		t.Fatal("not bound when on")
	}
}
