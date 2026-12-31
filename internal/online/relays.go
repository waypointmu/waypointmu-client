// SPDX-License-Identifier: GPL-3.0-or-later

package online

import (
	"context"
	"errors"
	"strings"

	"github.com/waypointmu/waypointmu/swp/account"
)

// Relays is the relays the signed-in player's own relays have listed in the account (empty when
// signed out, or where the service has no list). The names are text from outside, cleaned here.
func (c *Client) Relays(ctx context.Context) ([]account.Relay, error) {
	if !c.SignedIn() {
		return []account.Relay{}, nil
	}
	token, err := c.Token(ctx)
	if err != nil {
		return nil, err
	}
	list, err := account.API{Rest: c.o.Config.Rest, Key: c.o.Config.APIKey, HTTP: c.o.HTTP}.List(ctx, token)
	if errors.Is(err, account.ErrNotOffered) {
		return []account.Relay{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := make([]account.Relay, 0, len(list))
	for _, r := range list {
		r.Name = strings.TrimSpace(account.Clean(r.Name))
		r.Fingerprint = account.Clean(r.Fingerprint)
		out = append(out, r)
	}
	return out, nil
}
