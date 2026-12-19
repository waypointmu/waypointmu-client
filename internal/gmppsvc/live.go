// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/minc"
	"github.com/waypointmu/gmpp/store"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// The live flows: fetch, sync, standing, upload and verify against a connected game, over the
// api.Transport of this package (SessionTransport). See contract.go for the JSON shapes.

// EventProgress is the Wails event the long calls emit.
const EventProgress = "gmpp:progress"

// Progress is the payload of EventProgress. Per call (ID) the events come in order: one with phase
// "start", then "connect", then the work's own phases with Done and Total non-decreasing within a
// phase, and last exactly one "done" (status: done, cancelled, connection-lost or error) before
// the call's reply is returned.
type Progress struct {
	ID      string `json:"id"`
	Method  string `json:"method"`
	Phase   string `json:"phase"`
	Done    int    `json:"done"`
	Total   int    `json:"total"`
	Current string `json:"current,omitempty"`
	Status  string `json:"status,omitempty"`
	At      int64  `json:"at"` // unix milliseconds
}

// LiveOptions connect the Service to the app's sessions and window.
type LiveOptions struct {
	// Hub is the session host (required).
	Hub *Hub
	// Emit sends a Wails event (nil: events are dropped).
	Emit func(event string, payload any)
	// AllowRoots lets callers of ModeRoots (packages) use the live methods; default: only the File
	// Manager's ModeOS caller may touch a game.
	AllowRoots bool
	// CancelGrace is how long a cancelled call waits for its worker to hand back what it has
	// (default 5 s); after it the reply is the error "cancelled" and the worker ends on its own.
	CancelGrace time.Duration
	// Now is the clock of build records (nil: time.Now).
	Now func() time.Time
}

type liveState struct {
	o     LiveOptions
	mu    sync.Mutex
	jobs  map[string]*job
	seq   int
	plans map[string]*planEntry
	order []string
	locks map[string]bool      // store paths in use
	ids   map[string]identInfo // identity of the account on each game session, read when a call connected
	// the results of finished upload runs (by caller and job id, 8 deep) for gmpp.extractMinc
	results map[string]*api.UploadResult
	rorder  []string
}

type job struct {
	caller string
	cancel context.CancelFunc
}

type planEntry struct {
	caller     string
	root, dir  string
	sched      *api.UploadSchedule
	argv       []string
	mincPath   string
	game       string
	maxReplies int
}

const maxPlans = 16

func newLiveState(o LiveOptions) *liveState {
	if o.CancelGrace <= 0 {
		o.CancelGrace = 5 * time.Second
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	return &liveState{o: o, jobs: map[string]*job{}, plans: map[string]*planEntry{}, locks: map[string]bool{}, ids: map[string]identInfo{}}
}

// EnableLive turns the game calls on (the project calls and their jobs work without it). Call it
// before Register.
func (s *Service) EnableLive(o LiveOptions) {
	n := newLiveState(o)
	s.lv.mu.Lock()
	s.lv.o = n.o
	s.lv.mu.Unlock()
}

func unsupported() error {
	return &diskbridge.Error{Code: diskbridge.CodeUnsupported, Message: "live game calls are not connected in this build"}
}

func (s *Service) registerLive(d *diskbridge.Dispatcher) {
	live := func(name string, h func(c diskbridge.Caller, p json.RawMessage) (any, error)) {
		d.HandleCaller(name, func(c diskbridge.Caller, p json.RawMessage) (any, error) {
			if s.lv == nil || s.lv.o.Hub == nil {
				return nil, unsupported()
			}
			if c.Policy.Effective().Mode != diskbridge.ModeOS && !s.lv.o.AllowRoots {
				return nil, &diskbridge.Error{Code: diskbridge.CodePermission, Message: "this caller may not use the game connection"}
			}
			return h(c, p)
		})
	}
	live("gmpp.session.current", s.callSessionCurrent)
	live("gmpp.session.list", s.callSessionList)
	live("gmpp.fetch", s.callFetch)
	live("gmpp.sync", s.callSync)
	live("gmpp.standing", s.callStanding)
	live("gmpp.upload.plan", s.callUploadPlan)
	live("gmpp.upload.run", s.callUploadRun)
	live("gmpp.upload.verify", s.callUploadVerify)
	live("gmpp.games.list", s.callGamesList)
	live("gmpp.games.get", s.callGamesGet)
	live("gmpp.games.save", s.callGamesSave)
	live("gmpp.init", s.callInit)
	// cancel works for the project jobs too, which need no game
	d.HandleCaller("gmpp.cancel", s.callCancel)
}

// ---- errors and jobs ------------------------------------------------------------------------

// liveErr maps what a live call can fail with to the bridge's typed codes.
func liveErr(err error) error {
	var te *diskbridge.Error
	switch {
	case err == nil:
		return nil
	case errors.As(err, &te):
		return te
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return &diskbridge.Error{Code: diskbridge.CodeCancelled, Message: "the call was cancelled"}
	case errors.Is(err, api.ErrConnectionLost):
		return &diskbridge.Error{Code: diskbridge.CodeConnLost, Message: err.Error()}
	case errors.Is(err, ErrNoSession):
		return &diskbridge.Error{Code: diskbridge.CodeNoSession, Message: err.Error()}
	}
	var ie *api.InitError
	if errors.As(err, &ie) {
		m := "init " + ie.Code + ": " + ie.Msg
		if len(ie.Details) > 0 {
			m += " (" + strings.Join(ie.Details[:min(len(ie.Details), 5)], "; ") + ")"
		}
		if len(ie.Present) > 0 {
			m += " [present: " + strings.Join(ie.Present[:min(len(ie.Present), 8)], ", ") + "]"
		}
		return &diskbridge.Error{Code: diskbridge.CodeGmpp, Message: m}
	}
	return &diskbridge.Error{Code: diskbridge.CodeGmpp, Message: err.Error()}
}

// statusOf names how a run that has a (possibly partial) result ended.
func statusOf(err error) string {
	switch {
	case err == nil:
		return "done"
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return "cancelled"
	case errors.Is(err, api.ErrConnectionLost):
		return "connection-lost"
	}
	return "error"
}

type liveReq struct {
	projRef
	Session   string `json:"session"`
	ID        string `json:"id"`
	TimeoutMs int    `json:"timeoutMs"`
	Marker    string `json:"marker"`
}

// prog reports progress of a running call.
type prog func(phase string, done, total int, current string)

// runJob runs work on its own goroutine, behind the panic guard, as call id of method for caller c.
// The caller's goroutine waits for it but never longer than the call's context plus the grace: when
// the context ends (gmpp.cancel, timeoutMs) the worker is asked to stop and given CancelGrace to
// hand back what it has; after that the reply is "cancelled" and the worker is left to end alone.
// work returns the reply data, which may be partial together with an error (then the reply is ok
// with a status, see replyOf) or an error with no data (then it is the reply's error).
func (s *Service) runJob(c diskbridge.Caller, method string, rq liveReq, work func(ctx context.Context, p prog) (any, error)) (any, error) {
	return s.runJobQ(c, method, rq, 0, work)
}

// jobID makes the id of a call: the caller's own or a generated one (the workbench calls need it
// before the job runs, because the output they keep is named by it).
func (s *Service) jobID(id string) string {
	if id != "" {
		return id
	}
	s.lv.mu.Lock()
	defer s.lv.mu.Unlock()
	s.lv.seq++
	return "g" + strconv.Itoa(s.lv.seq)
}

// runJobQ is runJob with a quiet period: a call that ends within it emits no progress event at all
// (the cheap workbench calls reply at once), one that outlasts it emits its "start" and what came
// since, then the rest as usual (the events of a long call are as runJob's).
func (s *Service) runJobQ(c diskbridge.Caller, method string, rq liveReq, quiet time.Duration, work func(ctx context.Context, p prog) (any, error)) (any, error) {
	lv := s.lv
	lv.mu.Lock()
	id := rq.ID
	if id == "" {
		lv.seq++
		id = "g" + strconv.Itoa(lv.seq)
	}
	if _, busy := lv.jobs[id]; busy {
		lv.mu.Unlock()
		return nil, &diskbridge.Error{Code: diskbridge.CodeBusy, Message: "a call with the id " + id + " is running"}
	}
	ctx, cancel := context.WithCancel(context.Background())
	if rq.TimeoutMs > 0 {
		var c2 context.CancelFunc
		ctx, c2 = context.WithTimeout(ctx, time.Duration(rq.TimeoutMs)*time.Millisecond)
		inner := cancel
		cancel = func() { c2(); inner() }
	}
	lv.jobs[id] = &job{caller: c.ID, cancel: cancel}
	lv.mu.Unlock()
	var emu sync.Mutex
	started, closed := quiet <= 0, false
	var pend []Progress
	send := func(ev Progress) {
		if lv.o.Emit != nil {
			lv.o.Emit(EventProgress, ev)
		}
	}
	emit := func(phase string, done, total int, cur, status string) {
		ev := Progress{ID: id, Method: method, Phase: phase, Done: done, Total: total, Current: cur, Status: status, At: time.Now().UnixMilli()}
		emu.Lock()
		defer emu.Unlock()
		switch {
		case started:
			send(ev)
		case phase == "done":
			closed = true // it ended inside the quiet period: nothing was said, nothing is
		default:
			pend = append(pend, ev)
		}
	}
	if quiet > 0 {
		t := time.AfterFunc(quiet, func() {
			emu.Lock()
			defer emu.Unlock()
			if closed {
				return
			}
			started = true
			for _, ev := range pend {
				send(ev)
			}
			pend = nil
		})
		defer t.Stop()
	}
	emit("start", 0, 0, "", "")
	type res struct {
		data any
		err  error
	}
	ch := make(chan res, 1)
	go func() {
		var r res
		if gerr := diskbridge.Guard(method, func() error {
			r.data, r.err = work(ctx, func(phase string, done, total int, cur string) { emit(phase, done, total, cur, "") })
			return nil
		}); gerr != nil {
			r = res{nil, gerr}
		}
		ch <- r
	}()
	finish := func() {
		lv.mu.Lock()
		delete(lv.jobs, id)
		lv.mu.Unlock()
		cancel()
	}
	var r res
	select {
	case r = <-ch:
	case <-ctx.Done():
		select {
		case r = <-ch:
		case <-time.After(lv.o.CancelGrace):
			finish()
			emit("done", 0, 0, "", "cancelled")
			return nil, &diskbridge.Error{Code: diskbridge.CodeCancelled, Message: "the call was cancelled; it was still running and is being stopped"}
		}
	}
	finish()
	status := statusOf(r.err)
	if r.data == nil && r.err != nil {
		emit("done", 0, 0, "", status)
		return nil, liveErr(r.err)
	}
	emit("done", 0, 0, "", status)
	return replyOf(id, status, r.err, r.data), nil
}

// replyOf wraps a result: {id, status, error?, ...the result's own fields}.
func replyOf(id, status string, err error, data any) any {
	m := map[string]any{}
	b, _ := json.Marshal(data)
	_ = json.Unmarshal(b, &m)
	m["id"], m["status"] = id, status
	if err != nil {
		m["error"] = err.Error()
	}
	return m
}

func (s *Service) callCancel(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct{ ID string }](p)
	if err != nil {
		return nil, err
	}
	lv := s.lv
	lv.mu.Lock()
	j := lv.jobs[a.ID]
	lv.mu.Unlock()
	if j == nil || j.caller != c.ID {
		return map[string]bool{"cancelled": false}, nil
	}
	j.cancel()
	return map[string]bool{"cancelled": true}, nil
}

// ---- session, store, project helpers ---------------------------------------------------------

func (s *Service) resolveSession(rq liveReq) (SessionRef, error) {
	h := s.lv.o.Hub.Host
	if rq.Session == "" {
		return h.Current()
	}
	return h.Get(rq.Session)
}

// identInfo is what the identity probe found on a session, kept until a call asks for a refresh.
type identInfo struct {
	Account    string
	Dbref      string
	Exempt     bool
	CanExamine bool
}

// sessionOut is the session of gmpp.session.current: the host's reference and the identity probe's
// findings (absent when the probe could not run or failed: identityError says why).
type sessionOut struct {
	SessionRef
	Account       string `json:"account,omitempty"`
	Dbref         string `json:"dbref,omitempty"`
	Exempt        *bool  `json:"exempt,omitempty"`
	CanExamine    *bool  `json:"canExamine,omitempty"`
	IdentityError string `json:"identityError,omitempty"`
}

func (s *Service) keepIdentity(session string, t *SessionTransport) {
	id, _ := t.Identity(context.Background()) // cached by Identify: no game call
	lv := s.lv
	lv.mu.Lock()
	lv.ids[session] = identInfo{Account: id.Account, Dbref: id.Dbref, Exempt: t.Pace().Exempt, CanExamine: id.CanExamine}
	lv.mu.Unlock()
}

func (s *Service) callSessionCurrent(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		Refresh bool `json:"refresh"`
	}](p)
	if err != nil {
		return nil, err
	}
	ref, err := s.lv.o.Hub.Host.Current()
	if errors.Is(err, ErrNoSession) {
		return map[string]any{"session": nil}, nil
	}
	if err != nil {
		return nil, liveErr(err)
	}
	out := sessionOut{SessionRef: ref}
	lv := s.lv
	lv.mu.Lock()
	in, have := lv.ids[ref.ID]
	if ref.State != "connected" {
		delete(lv.ids, ref.ID) // a session that is not up has no known account
		have = false
	}
	lv.mu.Unlock()
	if ref.State == "connected" && (a.Refresh || !have) {
		// one probe (three commands against the quota), then cached per session
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		t := NewSessionTransport(lv.o.Hub, ref.ID, TransportOptions{})
		if _, err := t.Identify(ctx); err != nil {
			out.IdentityError = err.Error()
			have = false
		} else {
			s.keepIdentity(ref.ID, t)
			lv.mu.Lock()
			in, have = lv.ids[ref.ID], true
			lv.mu.Unlock()
		}
	}
	if have {
		ex, ce := in.Exempt, in.CanExamine
		out.Account, out.Dbref, out.Exempt, out.CanExamine = in.Account, in.Dbref, &ex, &ce
	}
	return map[string]any{"session": out}, nil
}

// callSessionList lists the game connections the player has open, the one in front marked by id, each with the
// identity already known for it. A connected session whose identity is not known has none, unless the call
// asks identify:true (one probe, 3 commands against that session's quota, for each such session).
func (s *Service) callSessionList(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		Identify bool `json:"identify"`
	}](p)
	if err != nil {
		return nil, err
	}
	var refs []SessionRef
	front := ""
	if l, ok := s.lv.o.Hub.Host.(SessionLister); ok {
		if refs, front, err = l.List(); err != nil {
			return nil, liveErr(err)
		}
	} else if cur, cerr := s.lv.o.Hub.Host.Current(); cerr == nil {
		refs, front = []SessionRef{cur}, cur.ID
	} else if !errors.Is(cerr, ErrNoSession) {
		return nil, liveErr(cerr)
	}
	out := make([]sessionOut, 0, len(refs))
	for _, ref := range refs {
		o := sessionOut{SessionRef: ref}
		lv := s.lv
		lv.mu.Lock()
		in, have := lv.ids[ref.ID]
		if ref.State != "connected" {
			delete(lv.ids, ref.ID)
			have = false
		}
		lv.mu.Unlock()
		if !have && a.Identify && ref.State == "connected" {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			t := NewSessionTransport(lv.o.Hub, ref.ID, TransportOptions{})
			if _, ierr := t.Identify(ctx); ierr != nil {
				o.IdentityError = ierr.Error()
			} else {
				s.keepIdentity(ref.ID, t)
				lv.mu.Lock()
				in, have = lv.ids[ref.ID], true
				lv.mu.Unlock()
			}
			cancel()
		}
		if have {
			ex, ce := in.Exempt, in.CanExamine
			o.Account, o.Dbref, o.Exempt, o.CanExamine = in.Account, in.Dbref, &ex, &ce
		}
		out = append(out, o)
	}
	return map[string]any{"sessions": out, "current": front}, nil
}

// transport opens the adapter on the request's session and reads the identity.
func (s *Service) transport(ctx context.Context, rq liveReq, pg prog) (*SessionTransport, error) {
	ref, err := s.resolveSession(rq)
	if err != nil {
		return nil, err
	}
	pg("connect", 0, 1, ref.Name)
	t := NewSessionTransport(s.lv.o.Hub, ref.ID, TransportOptions{Marker: rq.Marker})
	if _, err := t.Identify(ctx); err != nil {
		return nil, err
	}
	s.keepIdentity(ref.ID, t)
	pg("connect", 1, 1, ref.Name)
	return t, nil
}

func (s *Service) viewOf(c diskbridge.Caller) *diskbridge.Bridge { return s.b.View(c.ID, c.Policy) }

func mustWrite(c diskbridge.Caller) error {
	if c.Policy.ReadOnly {
		return &diskbridge.Error{Code: diskbridge.CodeReadOnly, Message: "this caller may not change anything"}
	}
	return nil
}

// storePage is the root-relative path of the project's store: the project file's `store`, else
// ".murcs", in the project folder.
func storePage(pr *api.Project, dir string) string {
	n := pr.Config().Store
	if n == "" {
		n = api.DefaultStoreName
	}
	return path.Join(dir, n)
}

// withStore opens the store of a project folder for fn and closes it after (a pack must be closed
// to flush). A file that does not exist gives nil (BASE unknown) unless create. One call at a time
// per store file: another is "busy". write opens it for writing (the caller must not be read-only).
func (s *Service) withStore(b *diskbridge.Bridge, root, page string, write, create bool, fn func(*api.Store) error) error {
	abs, err := b.AbsPath(root, page, write || create)
	if err != nil {
		return err
	}
	_, serr := os.Stat(abs)
	exists := serr == nil
	if !exists && !create {
		return fn(nil)
	}
	if !exists {
		if dir := path.Dir(page); dir != "." && dir != "" {
			if _, err := b.Mkdir(root, dir, true); err != nil {
				var te *diskbridge.Error
				if !errors.As(err, &te) || te.Code != diskbridge.CodeExists {
					return err
				}
			}
		}
	}
	lv := s.lv
	lv.mu.Lock()
	if lv.locks[abs] {
		lv.mu.Unlock()
		return &diskbridge.Error{Code: diskbridge.CodeBusy, Message: "the store is in use by another call"}
	}
	lv.locks[abs] = true
	lv.mu.Unlock()
	defer func() { lv.mu.Lock(); delete(lv.locks, abs); lv.mu.Unlock() }()
	pk, err := store.OpenPackFile(abs, store.PackOptions{ReadOnly: !write && !create})
	if err != nil {
		return &diskbridge.Error{Code: diskbridge.CodeBusy, Message: "the store cannot be opened (is another program using it?): " + err.Error()}
	}
	st, err := api.OpenStore(pk, create)
	if err != nil {
		_ = pk.Close()
		return err
	}
	ferr := fn(st)
	if cerr := pk.Close(); ferr == nil {
		ferr = cerr
	}
	return ferr
}

func parseObjects(in []string) ([]int64, error) {
	out := make([]int64, 0, len(in))
	for _, o := range in {
		n, err := strconv.ParseInt(strings.TrimPrefix(strings.TrimSpace(o), "#"), 10, 64)
		if err != nil || n < 0 {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "object " + strconv.Quote(o) + " is not #N"}
		}
		out = append(out, n)
	}
	return out, nil
}

// parseUnits checks the unit ids ("#N/ATTR") and object ids of a restricted sync and returns them in
// the form the library takes (the attribute name in upper case).
func parseUnits(units, objects []string) ([]string, []int64, error) {
	var only []string
	for _, u := range units {
		db, attr, ok := strings.Cut(strings.TrimSpace(u), "/")
		n, err := strconv.ParseInt(strings.TrimPrefix(db, "#"), 10, 64)
		if !ok || err != nil || n < 0 || attr == "" || !strings.HasPrefix(db, "#") {
			return nil, nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "unit " + strconv.Quote(u) + " is not #N/ATTR"}
		}
		only = append(only, "#"+strconv.FormatInt(n, 10)+"/"+strings.ToUpper(attr))
	}
	objs, err := parseObjects(objects)
	return only, objs, err
}

// FetchSummary is a fetch's outcome without the dump text.
type FetchSummary struct {
	Requested []string      `json:"requested"`
	Fetched   []string      `json:"fetched"`
	Complete  bool          `json:"complete"`
	Problems  []api.Problem `json:"problems"`
	Captures  int           `json:"captures"`
	Commands  int           `json:"commands"`
	WaitedMs  int           `json:"waitedMs"`
	DumpBytes int           `json:"dumpBytes"`
	Notes     []string      `json:"notes,omitempty"`
	// Dump is the dump text, only when the call asked (includeDump).
	Dump string `json:"dump,omitempty"`
}

func summarize(fr *api.FetchResult, withDump bool) *FetchSummary {
	if fr == nil {
		return nil
	}
	f := &FetchSummary{Requested: nz(fr.Requested), Fetched: nz(fr.Fetched), Complete: fr.Complete, Problems: fr.Problems,
		Captures: fr.Captures, Commands: fr.Commands, WaitedMs: fr.WaitedMs, DumpBytes: len(fr.Dump), Notes: dumpNotes(fr.Dump)}
	if f.Problems == nil {
		f.Problems = []api.Problem{}
	}
	if withDump {
		f.Dump = string(fr.Dump)
	}
	return f
}

func nz(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// fetchOpts makes the FetchOptions that report progress as (done of total, the object being read).
func fetchOpts(pg prog, objs []int64) api.FetchOptions {
	return api.FetchOptions{Progress: func(done, total int) {
		cur := ""
		if len(objs) > 0 {
			cur = "#" + strconv.FormatInt(objs[min(done, len(objs)-1)], 10)
		}
		pg("fetch", done, total, cur)
	}}
}

// ---- gmpp.fetch ------------------------------------------------------------------------------

func (s *Service) callFetch(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Objects     []string `json:"objects"`
		IncludeDump bool     `json:"includeDump"`
	}](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	objs := pr.Objects()
	if len(a.Objects) > 0 {
		if objs, err = parseObjects(a.Objects); err != nil {
			return nil, err
		}
	}
	if len(objs) == 0 {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "no objects: the project tracks none and the call named none"}
	}
	return s.runJob(c, "gmpp.fetch", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		fr, err := api.Fetch(ctx, t, objs, fetchOpts(pg, objs))
		if fr == nil {
			return nil, err
		}
		return map[string]any{"fetch": summarize(fr, a.IncludeDump)}, err
	})
}

// ---- gmpp.sync and gmpp.standing -----------------------------------------------------------------

func (s *Service) callSync(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Apply              bool   `json:"apply"`
		AdoptAdded         bool   `json:"adoptAdded"`
		DropInlineComments bool   `json:"dropInlineComments"`
		Game               string `json:"game"`
		Base               string `json:"base"`
		Build              string `json:"build"`
		IncludeDump        bool   `json:"includeDump"`
		// Units ("#N/ATTR") and Objects ("#N") restrict what is applied (in a dry run: planned) to
		// those attributes and objects; both empty: everything.
		Units   []string `json:"units"`
		Objects []string `json:"objects"`
	}](p)
	if err != nil {
		return nil, err
	}
	only, onlyObjs, err := parseUnits(a.Units, a.Objects)
	if err != nil {
		return nil, err
	}
	if a.Apply {
		if err := mustWrite(c); err != nil {
			return nil, err
		}
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	if len(pr.Objects()) == 0 {
		return nil, liveErr(api.ErrNoTracked)
	}
	return s.runJob(c, "gmpp.sync", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		var out map[string]any
		var rerr error
		serr := s.withStore(b, a.Root, storePage(pr, a.Dir), a.Apply, false, func(st *api.Store) error {
			pg("sync", 0, 1, "")
			m, merr := profileMap(st, gameIDOf(pr, a.Game))
			if merr != nil {
				return merr
			}
			o := api.SyncOptions{Map: m, Store: st, Game: a.Game, Base: a.Base, Build: a.Build, Apply: a.Apply, AdoptAdded: a.AdoptAdded, DropInlineComments: a.DropInlineComments, Only: only, OnlyObjects: onlyObjs}
			rep, fr, err := pr.SyncLive(ctx, t, o, fetchOpts(pg, pr.Objects()))
			out = map[string]any{"report": rep, "fetch": summarize(fr, a.IncludeDump), "applied": a.Apply && err == nil && rep != nil}
			rerr = err
			if err == nil {
				pg("sync", 1, 1, "")
			}
			return nil
		})
		if serr != nil {
			return nil, serr
		}
		if rerr != nil && out["fetch"] == (*FetchSummary)(nil) {
			return nil, rerr
		}
		return out, rerr
	})
}

func (s *Service) callStanding(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		VerifyWrites bool   `json:"verifyWrites"`
		NoText       bool   `json:"noText"`
		Unchanged    bool   `json:"unchanged"`
		Game         string `json:"game"`
		Base         string `json:"base"`
		Build        string `json:"build"`
		// BaseFromExisting (default true): when the store has no BASE, the project's existing/ texts are BASE
		BaseFromExisting *bool `json:"baseFromExisting"`
	}](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	if len(pr.Objects()) == 0 {
		return nil, liveErr(api.ErrNoTracked)
	}
	return s.runJob(c, "gmpp.standing", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		var out map[string]any
		var rerr error
		serr := s.withStore(b, a.Root, storePage(pr, a.Dir), false, false, func(st *api.Store) error {
			m, merr := profileMap(st, gameIDOf(pr, a.Game))
			if merr != nil {
				return merr
			}
			o := api.StandingOptions{Map: m, Store: st, Game: a.Game, Base: a.Base, Build: a.Build, VerifyWrites: a.VerifyWrites, NoText: a.NoText, Unchanged: a.Unchanged, BaseFromExisting: a.BaseFromExisting == nil || *a.BaseFromExisting}
			rep, fr, err := pr.StandingLive(ctx, t, o, fetchOpts(pg, pr.Objects()))
			out = map[string]any{"report": rep, "fetch": summarize(fr, false)}
			rerr = err
			return nil
		})
		if serr != nil {
			return nil, serr
		}
		if rerr != nil && out["fetch"] == (*FetchSummary)(nil) {
			return nil, rerr
		}
		return out, rerr
	})
}

// ---- gmpp.upload.* ------------------------------------------------------------------------------

type planReq struct {
	projRef
	Argv       []string          `json:"argv"`
	Entry      string            `json:"entry"`
	MincPath   string            `json:"mincPath"`
	Game       string            `json:"game"`
	OnceAnchor string            `json:"onceAnchor"`
	ChunkSize  int               `json:"chunkSize"`
	BuildID    string            `json:"buildId"`
	Trailer    string            `json:"trailer"`
	Recreate   map[string]bool   `json:"recreate"`
	Adopt      map[string]string `json:"adopt"`
	Passwords  map[string]string `json:"passwords"` // by in-game name; held in memory only, never returned or stored
	Session    string            `json:"session"`
	// Users: cobradeploy's account rules applied to the build before it is planned
	// (api.ApplyUploadUsers); MaxReplies: how many reply lines a step keeps (0: 50, negative: all).
	Users      *api.UploadUserOptions `json:"users"`
	MaxReplies int                    `json:"maxReplies"`
}

// argvOf is the umpp command line of the plan. The call's "argv" is umpp-style (-DNAME[=v], -Idir,
// -uf, -w, -b, -imacros f, --game g ...) and "entry" the main file:
//   - argv holding an input file (the old form) and no entry: used as it is;
//   - otherwise the line is the project's -D and -I, then argv, then --minc when mincPath is given,
//     then the entry (default: the project's first root);
//   - an entry together with an input file in argv is "bad-request", and so is a flag umpp does not
//     have (named in the message).
func argvOf(pr *api.Project, a planReq) ([]string, error) {
	entry, err := cleanEntry(a.Entry)
	if err != nil {
		return nil, err
	}
	hasInput, err := checkArgv(a.Argv)
	if err != nil {
		return nil, err
	}
	if hasInput {
		if entry != "" {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "entry and an input file in argv: give one of them"}
		}
		return a.Argv, nil
	}
	cfg := pr.Config()
	if entry == "" {
		if len(cfg.Roots) == 0 {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "the project names no entry file (roots) and the call gave no entry or argv input"}
		}
		entry = cfg.Roots[0]
	}
	var v []string
	for _, d := range cfg.Defines {
		v = append(v, "-D"+d)
	}
	for _, i := range cfg.Include {
		v = append(v, "-I"+i)
	}
	v = append(v, a.Argv...)
	if a.MincPath != "" {
		v = append(v, "--minc", a.MincPath)
	}
	return append(v, entry), nil
}

// checkArgv walks an umpp command line as gmpp.ParseCommandLine does and refuses what it would take
// for a file: a flag that does not exist, or one that is known but means nothing here. hasInput says
// the line names an input file (or "-c").
func checkArgv(argv []string) (hasInput bool, err error) {
	bad := func(m string) error { return &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: m} }
	noMore := false
	for i := 0; i < len(argv) && argv[i] != "" && argv[i] != "0"; i++ {
		a := argv[i]
		if noMore || !strings.HasPrefix(a, "-") {
			hasInput = true
			continue
		}
		value := func() error {
			if i+1 >= len(argv) {
				return bad("argv: the argument to `" + a + "' is missing")
			}
			i++
			return nil
		}
		switch {
		case a == "-":
			noMore = true
		case a == "-c":
			hasInput = true
		case a == "-b" || a == "-uf" || a == "-w" || a == "-d" || a == "-dd" || a == "-dl":
		case strings.HasPrefix(a, "-D") || strings.HasPrefix(a, "-I"):
			if len(a) == 2 {
				if err := value(); err != nil {
					return false, err
				}
			}
		case a == "-imacros" || a == "-dpre" || a == "-dpost":
			if err := value(); err != nil {
				return false, err
			}
		case a == "--compat" || a == "--game" || a == "--minc":
			if err := value(); err != nil {
				return false, err
			}
		case strings.HasPrefix(a, "--compat=") || strings.HasPrefix(a, "--game=") || strings.HasPrefix(a, "--minc="):
		case a == "-e" || a == "-h" || a == "-v" || a == "-ds" || a == "-tf":
			return false, bad("argv: the flag " + a + " is not supported in a plan")
		default:
			return false, bad("argv: unknown flag " + a)
		}
	}
	return hasInput, nil
}

type compiledInfo struct {
	Commands    int    `json:"commands"`
	Creates     int    `json:"creates"`
	Diagnostics string `json:"diagnostics,omitempty"`
	Fatal       bool   `json:"fatal,omitempty"`
}

func (s *Service) callUploadPlan(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[planReq](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	argv, err := argvOf(pr, a)
	if err != nil {
		return nil, err
	}
	fsys := fsOf(b, a.Root, mustClean(a.Dir))
	var out any
	err = diskbridge.Guard("gmpp.upload.plan", func() error {
		comp, err := api.CompileBuild(fsys, argv, s.lv.o.Now())
		if err != nil {
			return err
		}
		var userProblems []api.Problem
		if a.Users != nil && !comp.Fatal {
			var uerr error
			comp, userProblems, uerr = api.ApplyUploadUsers(comp, *a.Users)
			if uerr != nil {
				return &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "users: " + uerr.Error()}
			}
		}
		ci := compiledInfo{Commands: len(comp.Commands), Creates: len(comp.Creates), Diagnostics: comp.Diagnostics, Fatal: comp.Fatal}
		if comp.Fatal {
			out = map[string]any{"compiled": ci, "schedule": nil, "planId": ""}
			return nil
		}
		// the planner takes the pace of the game when a session is open; else the defaults
		pace := api.Pace{}
		if ref, e := s.resolveSession(liveReq{Session: a.Session}); e == nil {
			t := NewSessionTransport(s.lv.o.Hub, ref.ID, TransportOptions{})
			if _, e := t.Identify(context.Background()); e == nil {
				pace = t.Pace()
			}
		}
		var dbMap map[string]string
		if a.Game != "" {
			// a game whose objects have other dbrefs than the project's is not uploaded to (the plan says so)
			_ = s.withStore(b, a.Root, storePage(pr, a.Dir), false, false, func(st *api.Store) error {
				if st != nil {
					if g, gerr := st.Game(a.Game); gerr == nil {
						dbMap = g.Map
					}
				}
				return nil
			})
		}
		sched := api.UploadPlan(api.UploadInput{DBRefMap: dbMap, Compiled: comp, MincPath: a.MincPath, Minc: MincFS{fsys}, Passwords: a.Passwords, Pace: pace,
			Options: api.UploadPlanOptions{ChunkSize: a.ChunkSize, OnceAnchor: a.OnceAnchor, BuildID: a.BuildID, Trailer: a.Trailer, Recreate: a.Recreate, Adopt: a.Adopt}})
		sched.Problems = append(sched.Problems, userProblems...)
		s.keepPlan(&planEntry{caller: c.ID, root: a.Root, dir: mustClean(a.Dir), sched: sched, argv: argv, mincPath: a.MincPath, game: a.Game, maxReplies: a.MaxReplies})
		out = map[string]any{"planId": sched.ID, "compiled": ci, "schedule": sched}
		return nil
	})
	return out, liveErr(err)
}

func mustClean(p string) string {
	if d, err := diskbridge.CleanPath(p); err == nil {
		return d
	}
	return p
}

func (s *Service) keepPlan(e *planEntry) {
	lv := s.lv
	lv.mu.Lock()
	defer lv.mu.Unlock()
	k := e.caller + "\x00" + e.sched.ID
	if _, ok := lv.plans[k]; !ok {
		lv.order = append(lv.order, k)
	}
	lv.plans[k] = e
	for len(lv.order) > maxPlans {
		delete(lv.plans, lv.order[0])
		lv.order = lv.order[1:]
	}
}

func (s *Service) plan(c diskbridge.Caller, id string) (*planEntry, error) {
	lv := s.lv
	lv.mu.Lock()
	defer lv.mu.Unlock()
	e := lv.plans[c.ID+"\x00"+id]
	if e == nil {
		return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no plan " + strconv.Quote(id) + " (plans are kept in memory: plan again)"}
	}
	return e, nil
}

func (s *Service) callUploadRun(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		PlanID          string          `json:"planId"`
		Game            string          `json:"game"`
		Role            string          `json:"role"`
		Record          *bool           `json:"record"`
		Resume          json.RawMessage `json:"resume"`
		Accept          map[string]bool `json:"accept"`
		ContinueOnError bool            `json:"continueOnError"`
		AdoptSingle     bool            `json:"adoptSingle"`
		ErrorPatterns   []string        `json:"errorPatterns"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	pe, err := s.plan(c, a.PlanID)
	if err != nil {
		return nil, err
	}
	a.Root, a.Dir = pe.root, pe.dir
	game := a.Game
	if game == "" {
		game = pe.game
	}
	var resume *api.UploadResult
	if len(a.Resume) > 0 && string(a.Resume) != "null" {
		resume = &api.UploadResult{}
		if err := json.Unmarshal(a.Resume, resume); err != nil {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "resume: " + err.Error()}
		}
	}
	accept := map[int]bool{}
	for k, v := range a.Accept {
		n, err := strconv.Atoi(k)
		if err != nil {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "accept: " + strconv.Quote(k) + " is not a step number"}
		}
		accept[n] = v
	}
	b := s.viewOf(c)
	pr, err := s.open(b, pe.root, pe.dir)
	if err != nil {
		return nil, gerr(err)
	}
	record := game != "" && (a.Record == nil || *a.Record)
	fsys := fsOf(b, pe.root, pe.dir)
	var kept *api.UploadResult // read only after the job replied (the channel orders it)
	rep, rerr0 := s.runJob(c, "gmpp.upload.run", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		var res *api.UploadResult
		var rerr error
		serr := s.withStore(b, pe.root, storePage(pr, pe.dir), game != "", game != "", func(st *api.Store) error {
			now := s.lv.o.Now()
			recompile := func(context.Context) (*api.Compiled, error) { return api.CompileBuild(fsys, pe.argv, now) }
			o := api.UploadOptions{MaxReplies: pe.maxReplies, Recompile: recompile, ErrorPatterns: a.ErrorPatterns, ContinueOnError: a.ContinueOnError,
				Resume: resume, Accept: accept, AdoptSingle: a.AdoptSingle, Game: game, Role: a.Role,
				Progress: func(done, total int) { pg("upload", done, total, "") }}
			if game != "" {
				o.Store = st
				if record {
					o.Record = &api.RecordBuildOptions{Now: now, MincPath: pe.mincPath, Minc: MincFS{fsys}}
				}
			}
			res, rerr = api.RunUpload(ctx, t, pe.sched, o)
			return nil
		})
		if serr != nil {
			return nil, serr
		}
		if res == nil {
			return nil, rerr
		}
		kept = res
		return map[string]any{"result": res}, rerr
	})
	if m, ok := rep.(map[string]any); ok && kept != nil {
		if id, _ := m["id"].(string); id != "" {
			s.keepResult(c, id, kept)
		}
	}
	return rep, rerr0
}

const maxResults = 8

// keepResult remembers the result of an upload run for gmpp.extractMinc {uploadResultId}.
func (s *Service) keepResult(c diskbridge.Caller, id string, r *api.UploadResult) {
	lv := s.lv
	lv.mu.Lock()
	defer lv.mu.Unlock()
	if lv.results == nil {
		lv.results = map[string]*api.UploadResult{}
	}
	k := c.ID + "\x00" + id
	if _, ok := lv.results[k]; !ok {
		lv.rorder = append(lv.rorder, k)
	}
	lv.results[k] = r
	for len(lv.rorder) > maxResults {
		delete(lv.results, lv.rorder[0])
		lv.rorder = lv.rorder[1:]
	}
}

func (s *Service) resultOf(c diskbridge.Caller, id string) *api.UploadResult {
	s.lv.mu.Lock()
	defer s.lv.mu.Unlock()
	return s.lv.results[c.ID+"\x00"+id]
}

// needsDecision names the steps a stopped run cannot go on from without the caller's say: the run
// stops at the first step that may have run and is not idempotent (ErrNeedsDecision), which is the
// last one in the result. Hand its seq back as accept:{"<seq>":true} (send it again) to continue.
func needsDecision(res *api.UploadResult, err error) []int {
	out := []int{}
	if errors.Is(err, api.ErrNeedsDecision) && res != nil && len(res.Steps) > 0 {
		out = append(out, res.Steps[len(res.Steps)-1].Seq)
	}
	return out
}

// CreateStop is the stop of the creations stage (a minc.StopError): the name that could not be
// bound and the objects in the game that might be it (adopt one: adopt:{name:"#N"} in the plan, or
// recreate).
type CreateStop struct {
	Name       string   `json:"name"`
	Candidates []string `json:"candidates"`
}

func createStop(err error) *CreateStop {
	var se *minc.StopError
	if !errors.As(err, &se) {
		return nil
	}
	c := se.Candidates
	if c == nil {
		c = []string{}
	}
	return &CreateStop{Name: se.Name, Candidates: c}
}

func (s *Service) callUploadVerify(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		Game     string `json:"game"`
		Build    string `json:"build"`
		Standing bool   `json:"standing"`
	}](p)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	pr, err := s.open(b, a.Root, a.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	return s.runJob(c, "gmpp.upload.verify", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		t, err := s.transport(ctx, a.liveReq, pg)
		if err != nil {
			return nil, err
		}
		var rep *api.VerifyReport
		var rerr error
		serr := s.withStore(b, a.Root, storePage(pr, a.Dir), false, false, func(st *api.Store) error {
			if st == nil {
				return &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "the project has no store (no build record to verify against)"}
			}
			o := api.VerifyOptions{Store: st, Game: a.Game, Build: a.Build}
			if a.Standing {
				o.Project = pr
			}
			o.Fetch = api.FetchOptions{Progress: func(done, total int) { pg("verify", done, total, "") }}
			rep, rerr = api.VerifyUpload(ctx, t, o)
			return nil
		})
		if serr != nil {
			return nil, serr
		}
		if rep == nil {
			return nil, rerr
		}
		return map[string]any{"report": rep}, rerr
	})
}

// ---- gmpp.games.* ----------------------------------------------------------------------------------

func (s *Service) gamesCall(c diskbridge.Caller, rq projRef, write bool, fn func(*api.Store) (any, error)) (any, error) {
	b := s.viewOf(c)
	pr, err := s.open(b, rq.Root, rq.Dir)
	if err != nil {
		return nil, gerr(err)
	}
	var out any
	err = s.withStore(b, rq.Root, storePage(pr, rq.Dir), write, write, func(st *api.Store) error {
		if st == nil {
			out = nil
			return nil
		}
		var e error
		out, e = fn(st)
		return e
	})
	return out, liveErr(err)
}

func (s *Service) callGamesList(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[projRef](p)
	if err != nil {
		return nil, err
	}
	out, err := s.gamesCall(c, a, false, func(st *api.Store) (any, error) {
		g, err := st.Games()
		if g == nil {
			g = []api.GameProfile{}
		}
		return map[string]any{"games": g}, err
	})
	if err == nil && out == nil {
		out = map[string]any{"games": []api.GameProfile{}}
	}
	return out, err
}

func (s *Service) callGamesGet(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		ID string `json:"id"`
	}](p)
	if err != nil {
		return nil, err
	}
	out, err := s.gamesCall(c, a.projRef, false, func(st *api.Store) (any, error) {
		g, err := st.Game(a.ID)
		if errors.Is(err, api.ErrNoGame) {
			return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no game profile " + strconv.Quote(a.ID)}
		}
		return map[string]any{"game": g}, err
	})
	if err == nil && out == nil {
		return nil, &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "the project has no store"}
	}
	return out, err
}

func (s *Service) callGamesSave(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		projRef
		Game api.GameProfile `json:"game"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	if why := a.Game.Validate(); why != "" {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: why}
	}
	return s.gamesCall(c, a.projRef, true, func(st *api.Store) (any, error) {
		if a.Game.V == 0 {
			a.Game.V = api.GameVersion
		}
		if err := st.SaveGame(a.Game); err != nil {
			return nil, err
		}
		return map[string]any{"game": a.Game}, nil
	})
}

// ---- gmpp.init -----------------------------------------------------------------------------------------

func (s *Service) callInit(c diskbridge.Caller, p json.RawMessage) (any, error) {
	a, err := diskbridge.Decode[struct {
		liveReq
		// the source: Dump (text), DumpPath (a file of the root), or Fetch (read it from the game)
		Dump      string   `json:"dump"`
		DumpPath  string   `json:"dumpPath"`
		Fetch     bool     `json:"fetch"`
		DumpName  string   `json:"dumpName"`
		Snapshot  string   `json:"snapshot"`
		Objects   []string `json:"objects"`
		AllInDump bool     `json:"allInDump"`
		Recipe    string   `json:"recipe"`
		Group     string   `json:"group"`
		Whole     bool     `json:"whole"`
		Force     bool     `json:"force"`
		Allow     bool     `json:"allowLeftOut"`
		Game      string   `json:"game"`
		Style     string   `json:"style"`
		Note      string   `json:"note"`
		StoreName string   `json:"storeName"`
	}](p)
	if err != nil {
		return nil, err
	}
	if err := mustWrite(c); err != nil {
		return nil, err
	}
	dir, err := diskbridge.CleanPath(a.Dir)
	if err != nil {
		return nil, err
	}
	b := s.viewOf(c)
	if _, err := b.RootInfo(a.Root); err != nil {
		return nil, err
	}
	n := 0
	for _, x := range []bool{a.Dump != "", a.DumpPath != "", a.Fetch, a.Snapshot != ""} {
		if x {
			n++
		}
	}
	if n != 1 {
		return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "name exactly one source: dump, dumpPath, fetch or snapshot"}
	}
	var fetchObjs []int64
	if a.Fetch {
		if fetchObjs, err = parseObjects(a.Objects); err != nil || len(fetchObjs) == 0 {
			return nil, firstErr(err, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "a fetch needs the objects to read"})
		}
	}
	var dump []byte
	switch {
	case a.Dump != "":
		if err := checkText(a.Dump); err != nil {
			return nil, err
		}
		dump = []byte(a.Dump)
	case a.DumpPath != "":
		cp, err := diskbridge.CleanPath(a.DumpPath)
		if err != nil {
			return nil, err
		}
		if dump, _, err = b.ReadBytes(a.Root, cp); err != nil {
			return nil, err
		}
	}
	storeName := a.StoreName
	if storeName == "" {
		storeName = api.DefaultStoreName
	}
	return s.runJob(c, "gmpp.init", a.liveReq, func(ctx context.Context, pg prog) (any, error) {
		var fsum *FetchSummary
		if a.Fetch {
			t, err := s.transport(ctx, a.liveReq, pg)
			if err != nil {
				return nil, err
			}
			fr, err := api.Fetch(ctx, t, fetchObjs, fetchOpts(pg, fetchObjs))
			fsum = summarize(fr, false)
			if err != nil || fr == nil || len(fr.Fetched) == 0 {
				if err == nil {
					err = errors.New("the fetch reached none of the objects")
				}
				if fsum == nil {
					return nil, err
				}
				return map[string]any{"fetch": fsum}, err
			}
			dump = fr.Dump
			if a.DumpName == "" {
				a.DumpName = "live"
			}
		}
		pg("init", 0, 1, "")
		var res *api.InitResult
		serr := s.withStore(b, a.Root, path.Join(dir, storeName), true, true, func(st *api.Store) error {
			var e error
			res, e = api.Init(api.InitOptions{FS: fsOf(b, a.Root, dir), Store: st, StoreName: storeName, Game: a.Game, Dump: dump, DumpName: a.DumpName,
				Snapshot: a.Snapshot, Objects: a.Objects, AllInDump: a.AllInDump, Recipe: []byte(a.Recipe), Group: a.Group, Whole: a.Whole,
				Force: a.Force, AllowLeftOut: a.Allow, Style: a.Style, Note: a.Note, Now: s.lv.o.Now})
			return e
		})
		if serr != nil {
			return nil, serr
		}
		s.closeAs(b, a.Root, dir) // the project on disk is new: the next open reads it
		pg("init", 1, 1, "")
		out := map[string]any{"result": res}
		if fsum != nil {
			out["fetch"] = fsum
		}
		return out, nil
	})
}
