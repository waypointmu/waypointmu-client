package app

import "github.com/waypointmu/waypointmu/app/engine"

// The trust settings page (Preferences > Security > Package trust). Everything here but TrustSettings changes what is
// trusted or goes to the network: it is for the player at the window, never for a preview, a script or a tool
// (previewRefused).

// TrustRefresh is the page after a refresh, with what could not be fetched.
type TrustRefresh struct {
	Settings engine.TrustSettings `json:"settings"`
	Warnings []string             `json:"warnings"`
}

// TrustSettings reads what packages and connections trust.
func (a *App) TrustSettings() (engine.TrustSettings, error) {
	e, err := a.engine()
	if err != nil {
		return engine.TrustSettings{}, err
	}
	s, err := e.TrustSettings()
	s.Certificates = nonNil(s.Certificates)
	return s, err
}

// RefreshTrust fetches the trust list and revocations again.
func (a *App) RefreshTrust() (TrustRefresh, error) {
	e, err := a.engine()
	if err != nil {
		return TrustRefresh{Warnings: []string{}}, err
	}
	s, warn, err := e.RefreshTrust()
	s.Certificates = nonNil(s.Certificates)
	return TrustRefresh{Settings: s, Warnings: nonNil(warn)}, err
}

func (a *App) trustChange(f func(*engine.Engine) error) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return f(e)
}

// AcceptName agrees that a moved name now belongs to the key shown.
func (a *App) AcceptName(namespace, keyID string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.AcceptName(namespace, keyID) })
}

// ForgetRoot drops what is remembered of a root.
func (a *App) ForgetRoot(id string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.ForgetRoot(id) })
}

// RemoveConfiguredRoot removes a root added in repository.json.
func (a *App) RemoveConfiguredRoot(keyID string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.RemoveConfiguredRoot(keyID) })
}

// ForgetRepository removes an added package repository.
func (a *App) ForgetRepository(name string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.ForgetRepository(name) })
}

// ForgetGame withdraws trust in a game's address and its key.
func (a *App) ForgetGame(origin string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.ForgetGame(origin) })
}

// ForgetTrustedFile withdraws trust in an author's package files for an id.
func (a *App) ForgetTrustedFile(id string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.ForgetTrustedFile(id) })
}

// ForgetCertificate drops the TLS certificate accepted for an address.
func (a *App) ForgetCertificate(host, port string) error {
	return a.trustChange(func(e *engine.Engine) error { return e.ForgetCertificate(host, port) })
}
