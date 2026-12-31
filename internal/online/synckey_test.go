package online

import (
	"net/url"
	"testing"
)

func TestTakeSyncKey(t *testing.T) {
	var kept []string
	c := &Client{o: Options{Secret: func(string) {}, SyncKey: func(_, id, key string) error { kept = append(kept, id, key); return nil }}}
	id, key := "0123456789abcdef0123456789abcdef", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
	for _, x := range []struct {
		form url.Values
		want string
	}{
		{url.Values{"sync_key_id": {id}, "sync_key": {key}}, ""},
		{url.Values{"sync": {"locked"}}, "done:locked"},
		{url.Values{"sync": {"x&why=1"}}, ""},
		{url.Values{"sync_key_id": {id}, "sync_key": {"short"}}, ""},
		{url.Values{}, ""},
	} {
		if got := c.takeSyncKey(x.form); got != x.want {
			t.Errorf("%v: %q, want %q", x.form, got, x.want)
		}
	}
	if len(kept) != 2 || kept[0] != id || kept[1] != key {
		t.Errorf("kept %v", kept)
	}
}
