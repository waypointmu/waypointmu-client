// SPDX-License-Identifier: GPL-3.0-or-later

package online

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
)

var gamePath = regexp.MustCompile(`^/games/[a-z0-9-]+/[a-z0-9-]+/[a-z0-9-]+/$`)

// GamePage is the address of a catalog game's page on the website, where problems are reported and
// information suggested. The website's list of pages says where it is; a game it does not list, or a
// list that cannot be read, gives the list of games.
func (c *Client) GamePage(ctx context.Context, id string) string {
	site := strings.TrimRight(c.Config().Site, "/")
	games := site + "/games/"
	if id == "" {
		return games
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, games+"paths.json", nil)
	if err != nil {
		return games
	}
	res, err := c.o.HTTP.Do(req)
	if err != nil {
		return games
	}
	defer res.Body.Close()
	var paths map[string]string
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&paths) != nil {
		return games
	}
	if p := paths[id]; gamePath.MatchString(p) {
		return site + p
	}
	return games
}
