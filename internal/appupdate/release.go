// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

package appupdate

// The release lookup, the version comparison and the checksum check are copied from wpmu's
// internal/update (it is internal to that module); the two should share one package when wpmu is next
// open for it. What differs: the repository, and the files being an app, not a tarball.

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
)

// DefaultRepo and DefaultAPI are where releases are published.
const (
	DefaultRepo = "waypointmu/waypointmu-client"
	DefaultAPI  = "https://api.github.com"
)

const (
	maxAPIBody   = 4 << 20
	maxAsset     = 200 << 20
	maxFile      = 150 << 20
	maxTree      = 400 << 20
	checksumFile = "SHA256SUMS"
)

// Doer is the part of *http.Client that is used; tests inject an httptest-backed client.
type Doer interface {
	Do(*http.Request) (*http.Response, error)
}

// Client talks to the GitHub releases API.
type Client struct {
	HTTP Doer   // default http.DefaultClient
	API  string // default DefaultAPI
	Repo string // default DefaultRepo
	Web  string // default DefaultWeb: where the release feed and downloads live (the API-free fallback)
}

// DefaultWeb is the GitHub web site: its releases.atom feed is not rate limited, unlike the API.
const DefaultWeb = "https://github.com"

// Asset is one downloadable file of a release.
type Asset struct {
	Name string `json:"name"`
	URL  string `json:"browser_download_url"`
}

// Release is a GitHub release.
type Release struct {
	Tag        string  `json:"tag_name"`
	Prerelease bool    `json:"prerelease"`
	Draft      bool    `json:"draft"`
	Assets     []Asset `json:"assets"`
	// DownloadBase is set for a release learned from the feed (no asset list): files are at DownloadBase/<name>.
	DownloadBase string `json:"-"`
}

// Version is the tag without a leading "v" and without the "-rel" marker of final releases.
func (r Release) Version() string { return strings.TrimSuffix(strings.TrimPrefix(r.Tag, "v"), "-rel") }

func (c *Client) doer() Doer {
	if c != nil && c.HTTP != nil {
		return c.HTTP
	}
	return http.DefaultClient
}

func (c *Client) get(ctx context.Context, url string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "wpmu-update")
	req.Header.Set("Accept", "application/vnd.github+json, application/octet-stream, */*")
	resp, err := c.doer().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: %s", url, resp.Status)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("GET %s: response too large", url)
	}
	return b, nil
}

// Latest returns the newest (by semver, not by API order) published release allowed by the channel.
// Releases whose tag is not a version, and drafts, are ignored. ErrNoRelease if none qualifies.
func (c *Client) Latest(ctx context.Context, channel string) (Release, error) {
	api, repo := DefaultAPI, DefaultRepo
	if c != nil && c.API != "" {
		api = strings.TrimRight(c.API, "/")
	}
	if c != nil && c.Repo != "" {
		repo = c.Repo
	}
	body, err := c.get(ctx, fmt.Sprintf("%s/repos/%s/releases?per_page=50", api, repo), maxAPIBody)
	if err == nil {
		var rels []Release
		if err = json.Unmarshal(body, &rels); err != nil {
			err = fmt.Errorf("releases list: %w", err)
		} else {
			return PickLatest(rels, channel)
		}
	}
	// The API allows only 60 calls an hour per IP address (a 403 for anyone behind a shared address):
	// fall back to the release feed, which is not rate limited.
	rels, ferr := c.feedReleases(ctx, repo)
	if ferr != nil {
		return Release{}, err // the API's error is the one worth showing
	}
	return PickLatest(rels, channel)
}

var feedTag = regexp.MustCompile(`<id>tag:github\.com,2008:Repository/[0-9]+/([^<]+)</id>`)

// feedReleases lists releases from <web>/<repo>/releases.atom. Assets are not listed there; they are
// found by name under <web>/<repo>/releases/download/<tag>/ (see Download).
func (c *Client) feedReleases(ctx context.Context, repo string) ([]Release, error) {
	web := DefaultWeb
	if c != nil && c.Web != "" {
		web = strings.TrimRight(c.Web, "/")
	}
	body, err := c.get(ctx, fmt.Sprintf("%s/%s/releases.atom", web, repo), maxAPIBody)
	if err != nil {
		return nil, err
	}
	var rels []Release
	for _, m := range feedTag.FindAllSubmatch(body, -1) {
		tag := string(m[1])
		v, err := ParseVersion(tag)
		if err != nil {
			continue
		}
		rels = append(rels, Release{Tag: tag, Prerelease: v.IsPrerelease(),
			DownloadBase: fmt.Sprintf("%s/%s/releases/download/%s", web, repo, tag)})
	}
	if len(rels) == 0 {
		return nil, ErrNoRelease
	}
	return rels, nil
}

// ErrNoRelease means no release matches the channel.
var ErrNoRelease = errors.New("no matching release found")

// PickLatest chooses the newest release for the channel from a list.
func PickLatest(rels []Release, channel string) (Release, error) {
	var best Release
	var bestV Version
	found := false
	for _, r := range rels {
		if r.Draft {
			continue
		}
		v, err := ParseVersion(r.Tag)
		if err != nil {
			continue
		}
		if channel == ChannelStable && (r.Prerelease || v.IsPrerelease()) {
			continue
		}
		if !found || v.Compare(bestV) > 0 {
			best, bestV, found = r, v, true
		}
	}
	if !found {
		return Release{}, ErrNoRelease
	}
	return best, nil
}

// AssetLabel is the os-arch part of the release file name: GOARCH "arm" is published as "armv7".

// FindAsset returns the release asset called name.
func (r Release) FindAsset(name string) (Asset, bool) {
	for _, a := range r.Assets {
		if a.Name == name {
			return a, true
		}
	}
	if r.DownloadBase != "" { // learned from the feed: the file is at its conventional URL
		return Asset{Name: name, URL: r.DownloadBase + "/" + name}, true
	}
	return Asset{}, false
}

// ParseChecksums parses a sha256sum-style file ("<hex>  <name>" per line) into name -> hex digest.
func ParseChecksums(r io.Reader) (map[string]string, error) {
	out := map[string]string{}
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) != 2 || len(f[0]) != 64 {
			continue
		}
		out[strings.TrimPrefix(f[1], "*")] = strings.ToLower(f[0])
	}
	return out, sc.Err()
}

// VerifyChecksum checks data against the digest listed for name in a SHA256SUMS body.
// A missing entry is an error: an unverifiable download is never installed.
func VerifyChecksum(sums []byte, name string, data []byte) error {
	m, err := ParseChecksums(strings.NewReader(string(sums)))
	if err != nil {
		return err
	}
	want, ok := m[name]
	if !ok {
		return fmt.Errorf("%s has no entry for %s; refusing to install", checksumFile, name)
	}
	sum := sha256.Sum256(data)
	if got := hex.EncodeToString(sum[:]); got != want {
		return fmt.Errorf("checksum mismatch for %s (want %s, got %s)", name, want, got)
	}
	return nil
}

// The two channels: stable is the final releases, prerelease also takes alphas and betas.
const (
	ChannelStable     = "stable"
	ChannelPrerelease = "prerelease"
)

// ValidChannel reports whether c is a channel.
func ValidChannel(c string) bool { return c == ChannelStable || c == ChannelPrerelease }
