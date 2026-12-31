// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"errors"

	"github.com/waypointmu/waypointmu/app/attach"
	"github.com/waypointmu/waypointmu/swp/account"
)

// The relays listed in the player's account. The window reads the list here (the account's token
// stays in internal/online) and names one to pair with; where it is and which certificate to
// expect are read from the list again here, never taken from the window. A relay gets the device's
// key and the passphrase exchange, nothing of the account.

// OnlineRelays is the account's relay list.
func (a *App) OnlineRelays() ([]account.Relay, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return []account.Relay{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	return c.Relays(ctx)
}

// PairAccountRelay pairs this device with a listed relay, using the passphrase set on it. replace
// names a paired relay to pair again.
func (a *App) PairAccountRelay(relay, passphrase, replace string) (attach.PairResult, error) {
	list, err := a.OnlineRelays()
	if err != nil {
		return attach.PairResult{}, err
	}
	s, err := a.attachSvc()
	if err != nil {
		return attach.PairResult{}, err
	}
	for _, r := range list {
		if r.ID == relay {
			return s.PairAccount(attach.AccountRelay{Relay: r.ID, Name: r.Name, Addresses: r.Addresses,
				Fingerprint: r.Fingerprint, Passphrase: passphrase, Replace: replace})
		}
	}
	return attach.PairResult{}, errors.New("that relay is no longer listed in your account")
}
