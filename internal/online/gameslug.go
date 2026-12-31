// SPDX-License-Identifier: GPL-3.0-or-later

package online

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
)

var catalogID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// GameID is the catalog id of the game a wpmu://world link names: the id itself, or the last part of
// the game's page on the website, looked up in the website's list of pages.
func (c *Client) GameID(ctx context.Context, slug string) (string, error) {
	if catalogID.MatchString(slug) {
		return slug, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(c.Config().Site, "/")+"/games/paths.json", nil)
	if err != nil {
		return "", err
	}
	res, err := c.o.HTTP.Do(req)
	if err != nil {
		return "", errors.New("the list of games cannot be reached right now")
	}
	defer res.Body.Close()
	var paths map[string]string
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&paths) != nil {
		return "", errors.New("the list of games cannot be read right now")
	}
	// the list names each page twice, by address and by id
	for id, p := range paths {
		if catalogID.MatchString(id) && gamePath.MatchString(p) && strings.HasSuffix(p, "/"+slug+"/") {
			return id, nil
		}
	}
	return "", errors.New("the World Catalog has no game of that name")
}
