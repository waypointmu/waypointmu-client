// SPDX-License-Identifier: GPL-3.0-or-later

package attach

// packages.go: packages of an attached world. Its session, and so its scripts, run on the engine
// it is attached from (waypointmu ruling R7), so its packages are the engine's: every operation of
// the Package Manager, the Mudlet repository browser, a dropped file and /package goes to that
// engine over ext.head pkg (waypointmu front/remote pkg.go), and the engine's install question is
// shown in this window and answered back. A package installed on this computer for an attached
// world (what older versions did) never runs: Misplaced finds those and MoveToHost installs them
// on the engine and removes the local copy.

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/itsnotyoutoday/waypointmu/front/remote"
	"github.com/itsnotyoutoday/waypointmu/pkg/mpkg"

	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// pkgWait bounds a package request (an install waits for the question to be answered).
const pkgWait = 30 * time.Minute

// ConsentBase is where the ids of an attached engine's install questions start, so the window
// tells them from the local engine's (which count from 1).
const ConsentBase = 1 << 30

// Where says where a world's packages are installed and run (frontend contract: PackageWhere).
type Where struct {
	Remote    bool   `json:"remote"`
	Host      string `json:"host,omitempty"`      // the attached engine's name ("Nexus-tailscale")
	HostWorld string `json:"hostWorld,omitempty"` // the world's name there, when known
	Session   string `json:"session,omitempty"`   // the world's name as the window shows it
	Supported bool   `json:"supported"`           // the engine manages packages for attached windows
	CanChange bool   `json:"canChange"`           // this device may install and change (operator or admin)
	Text      string `json:"text"`                // "installs on Nexus-tailscale for world X" / "on this computer"
}

type pkgConsents struct {
	mu   sync.Mutex
	next int
	open map[int]pkgQuestion
}

type pkgQuestion struct {
	c   *conn
	ask int
	q   engine.PkgConsent
}

// WhereFor says where a window session's packages live.
func (s *Service) WhereFor(id string) Where {
	c, rid, err := s.connOf(id)
	if err != nil {
		return Where{Text: "installs on this computer"}
	}
	c.mu.Lock()
	host, name := c.q.Name, rid
	if r := c.sess[rid]; r != nil && r.info.Name != "" {
		name = r.info.Name
	}
	c.mu.Unlock()
	in := c.link.Info()
	w := Where{Remote: true, Host: host, Session: name, Supported: c.link.Has(remote.FeatPkg), CanChange: in.Role != "viewer"}
	w.Text = "installs on " + host + " for world " + name + ", where the world runs"
	return w
}

// pkgCall runs one package request on the engine holding a window session.
func (s *Service) pkgCall(id string, req remote.PkgReq) (remote.PkgRes, *conn, error) {
	c, rid, err := s.connOf(id)
	if err != nil {
		return remote.PkgRes{}, nil, err
	}
	req.Session = rid
	ctx, cancel := context.WithTimeout(s.ctx, pkgWait)
	defer cancel()
	res, err := c.link.Package(ctx, req)
	if err != nil {
		return res, c, fmt.Errorf("%s: %w", c.q.Name, err)
	}
	return res, c, nil
}

// pkgInfo is an engine's record as the window shows it.
func pkgInfo(r remote.PkgRecord) engine.PkgInfo {
	p := engine.PkgInfo{Name: r.Name, Title: r.Title(), Kind: r.Kind, Version: r.Version, Origin: r.Origin, Source: r.Source,
		Path: r.Path, Linked: r.Linked, Enabled: r.Enabled, SHA256: r.SHA256, Signer: r.Signer, Author: firstLine(r.Info["author"]),
		Description: r.Info["description"], Grants: append([]string{}, r.Grants...), Running: map[string]int{}, Info: r.Info}
	if !r.Installed.IsZero() {
		p.Installed = r.Installed.UnixMilli()
	}
	for k, v := range r.Running {
		if v > 0 {
			p.Running[k] = v
		}
	}
	if r.Origin == mpkg.OriginRepo {
		p.Page = mpkg.SiteURL(r.Name)
	}
	return p
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(s)
}

// PackageList lists an attached world's packages, as its engine has them.
func (s *Service) PackageList(id string) ([]engine.PkgInfo, error) {
	res, _, err := s.pkgCall(id, remote.PkgReq{Op: remote.PkgList})
	if err != nil {
		return nil, err
	}
	out := make([]engine.PkgInfo, 0, len(res.Packages))
	for _, r := range res.Packages {
		out = append(out, pkgInfo(r))
	}
	return out, nil
}

// PackageAction enables, disables, reloads, uninstalls or updates a package on the engine.
func (s *Service) PackageAction(id, action, name string) (string, error) {
	switch action {
	case remote.PkgEnable, remote.PkgDisable, remote.PkgReload, remote.PkgUninstall, remote.PkgUpdate:
	default:
		return "", errors.New("unknown package action " + action)
	}
	res, c, err := s.pkgCall(id, remote.PkgReq{Op: action, Name: name})
	if err != nil {
		return "", err
	}
	if action == remote.PkgUninstall {
		c.setLeft(name, res.Left)
	}
	return res.Msg, nil
}

// PackageLeft is what an uninstalled package still had running on the engine.
func (s *Service) PackageLeft(id, name string) map[string]int {
	c, _, err := s.connOf(id)
	if err != nil {
		return map[string]int{}
	}
	return c.left(name)
}

// PackageInstall installs a package from Mudlet's repository or a URL on the engine. A path on
// this computer is sent to the engine as a file.
func (s *Service) PackageInstall(id, arg, origin string) (string, error) {
	if origin == mpkg.OriginFile || (origin == "" && !strings.Contains(arg, "://") && fileExists(arg)) {
		b, err := os.ReadFile(arg)
		if err != nil {
			return "", err
		}
		return s.PackageInstallData(id, filepath.Base(arg), b)
	}
	res, _, err := s.pkgCall(id, remote.PkgReq{Op: remote.PkgInstall, Arg: arg, Origin: origin})
	if err != nil {
		return "", err
	}
	return res.Msg, nil
}

func fileExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

// PackageInstallData sends a dropped package file to the engine and installs it there.
func (s *Service) PackageInstallData(id, name string, data []byte) (string, error) {
	c, rid, err := s.connOf(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(s.ctx, pkgWait)
	defer cancel()
	up, err := c.link.PackageUpload(ctx, name, data)
	if err != nil {
		return "", fmt.Errorf("%s: %w", c.q.Name, err)
	}
	res, err := c.link.Package(ctx, remote.PkgReq{Session: rid, Op: remote.PkgInstall, Upload: up})
	if err != nil {
		return "", fmt.Errorf("%s: %w", c.q.Name, err)
	}
	return res.Msg, nil
}

// MudletRepo is Mudlet's repository as the engine reads it (installed versions are the engine's).
func (s *Service) MudletRepo(id string, refresh bool) (engine.RepoListing, error) {
	res, _, err := s.pkgCall(id, remote.PkgReq{Op: remote.PkgRepoOp, Refresh: refresh})
	if err != nil {
		return engine.RepoListing{}, err
	}
	installed := map[string]string{}
	if l, err := s.PackageList(id); err == nil {
		for _, p := range l {
			v := p.Version
			if v == "" {
				v = "?"
			}
			installed[strings.ToLower(p.Name)] = v
		}
	}
	out := engine.RepoListing{Packages: []engine.RepoPackage{}}
	if res.Repo == nil {
		return out, nil
	}
	out.Updated, out.Fetched = res.Repo.Updated, res.Repo.Fetched
	for _, p := range res.Repo.Packages {
		title := p.Title
		if title == "" {
			title = p.Name
		}
		out.Packages = append(out.Packages, engine.RepoPackage{Name: p.Name, Title: title, Author: p.Author, Version: p.Version,
			Description: p.Description, Icon: p.Icon != "", Page: mpkg.SiteURL(p.Name), Installed: installed[strings.ToLower(p.Name)]})
	}
	sort.Slice(out.Packages, func(i, j int) bool {
		return strings.ToLower(out.Packages[i].Title) < strings.ToLower(out.Packages[j].Title)
	})
	return out, nil
}

// MudletRepoIcon is a repository package's icon, fetched by the engine, as a data URL.
func (s *Service) MudletRepoIcon(id, name string) (string, error) {
	res, _, err := s.pkgCall(id, remote.PkgReq{Op: remote.PkgRepoIcon, Name: name})
	if err != nil {
		return "", err
	}
	return engine.DataURL(res.Icon), nil
}

// ---- install questions from the engines ----

// asked shows an engine's install question in the window.
func (s *Service) asked(c *conn, a remote.PkgAsk) {
	s.pc.mu.Lock()
	if s.pc.open == nil {
		s.pc.open = map[int]pkgQuestion{}
	}
	s.pc.next++
	id := ConsentBase + s.pc.next
	q := engine.PkgConsent{ID: id, World: c.pre.id(a.Session), Title: a.Title, Warn: a.Warn, Lines: append([]string{}, a.Lines...),
		Kind: a.Kind, Name: a.Name, Source: a.Source, SHA256: a.SHA256, Size: a.Size, Offer: a.Offer, Host: c.q.Name, HostWorld: a.World}
	s.pc.open[id] = pkgQuestion{c: c, ask: a.Ask, q: q}
	s.pc.mu.Unlock()
	s.emit("package.consent", q)
}

// PendingConsents are the engines' questions waiting for an answer.
func (s *Service) PendingConsents() []engine.PkgConsent {
	s.pc.mu.Lock()
	defer s.pc.mu.Unlock()
	out := []engine.PkgConsent{}
	for _, q := range s.pc.open {
		out = append(out, q.q)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// AnswerConsent answers an engine's install question.
func (s *Service) AnswerConsent(id int, yes bool) error {
	s.pc.mu.Lock()
	q, ok := s.pc.open[id]
	delete(s.pc.open, id)
	s.pc.mu.Unlock()
	if !ok {
		return errors.New("that question was already answered")
	}
	q.c.link.AnswerPackage(q.ask, yes)
	return nil
}

// forgetConsents drops a link's open questions (the engine declines them when the link goes).
func (s *Service) forgetConsents(c *conn) {
	s.pc.mu.Lock()
	defer s.pc.mu.Unlock()
	for id, q := range s.pc.open {
		if q.c == c {
			delete(s.pc.open, id)
			s.emit("package.consent.gone", map[string]int{"id": id})
		}
	}
}

func (c *conn) setLeft(name string, left map[string]int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pkgLeft == nil {
		c.pkgLeft = map[string]map[string]int{}
	}
	c.pkgLeft[strings.ToLower(name)] = left
}

func (c *conn) left(name string) map[string]int {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := map[string]int{}
	for k, v := range c.pkgLeft[strings.ToLower(name)] {
		if v > 0 {
			out[k] = v
		}
	}
	return out
}

// ---- packages installed on this computer for attached worlds ----

// LocalPackages is the local engine's package manager as the attach service uses it.
type LocalPackages interface {
	PackageList(world string) []engine.PkgInfo
	PackageForget(world, name string) (string, error)
}

// Misplaced are the packages installed on this computer for an attached world: they never run
// (the world's scripts run on its engine).
func (s *Service) Misplaced(local LocalPackages, id string) []engine.PkgInfo {
	if !IsRemote(id) || local == nil {
		return []engine.PkgInfo{}
	}
	return local.PackageList(id)
}

// MisplacedWorlds lists the attached worlds (window ids) that have packages installed on this
// computer, from the folders under <data>/packages: an attached world's folder is its window id
// made safe ("@sq1/abc" is "_sq1_abc"), for the squatters paired now.
func (s *Service) MisplacedWorlds(data string) []string {
	ents, err := os.ReadDir(filepath.Join(data, "packages"))
	if err != nil {
		return []string{}
	}
	var out []string
	for _, q := range s.o.Config.Squatters() {
		pre := mpkg.SafeWorld("@" + q.ID + "/") // "_sq..._"
		for _, e := range ents {
			if e.IsDir() && strings.HasPrefix(e.Name(), pre) && len(e.Name()) > len(pre) {
				if b, err := os.ReadFile(filepath.Join(data, "packages", e.Name(), "index.json")); err == nil && (bytes.Contains(b, []byte(`"name"`)) || bytes.Contains(b, []byte(`"id"`))) { // schema 1 lists packages by name, schema 2 (waypointmu v0.0.72) activations by id
					out = append(out, Join(q.ID, e.Name()[len(pre):]))
				}
			}
		}
	}
	sort.Strings(out)
	return out
}

// MoveToHost installs a package that was installed on this computer for an attached world on
// the world's engine, and removes the local copy once the engine has it: from Mudlet's
// repository by name, from its web address, else its installed files are sent as a file.
func (s *Service) MoveToHost(local LocalPackages, id, name string) (string, error) {
	if !IsRemote(id) {
		return "", errors.New(id + " is not an attached world")
	}
	var rec *engine.PkgInfo
	for _, p := range local.PackageList(id) {
		if strings.EqualFold(p.Name, name) {
			rec = &p
			break
		}
	}
	if rec == nil {
		return "", fmt.Errorf("no package %s on this computer for %s", name, id)
	}
	if rec.Kind != mpkg.KindMudlet {
		return "", fmt.Errorf("%s is a %s package: install it on the engine from its source (%s)", rec.Name, rec.Kind, rec.Source)
	}
	var msg string
	var err error
	switch {
	case rec.Origin == mpkg.OriginRepo:
		msg, err = s.PackageInstall(id, rec.Name, mpkg.OriginRepo)
	case rec.Origin == mpkg.OriginURL && strings.HasPrefix(rec.Source, "https://"):
		msg, err = s.PackageInstall(id, rec.Source, mpkg.OriginURL)
	default:
		var b []byte
		if b, err = zipFolder(rec.Path); err == nil {
			msg, err = s.PackageInstallData(id, rec.Name+".mpackage", b)
		}
	}
	if err != nil {
		return "", err
	}
	if _, ferr := local.PackageForget(id, rec.Name); ferr != nil {
		return msg, fmt.Errorf("installed on the engine, but the copy on this computer could not be removed: %w", ferr)
	}
	return msg + " The copy on this computer was removed.", nil
}

// zipFolder packs an installed Mudlet package's folder as a .mpackage.
func zipFolder(dir string) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	total := 0
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(dir, p)
		if err != nil {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		if total += len(b); total > remote.MaxPkgUpload {
			return errors.New("the package is too large to send to the engine")
		}
		w, err := zw.Create(filepath.ToSlash(rel))
		if err != nil {
			return err
		}
		_, err = w.Write(b)
		return err
	})
	if err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
