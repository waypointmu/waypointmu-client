package platform

import (
	"strings"
	"sync"
	"time"
)

// Assistive technology detection. PRIVACY: the result is for this computer's UI only (see waypointmu-ui-common
// docs/accessibility-privacy.md). It is never sent to a game, a relay or a server, never put in a bug report or a
// diagnostics log, never stored in a world or project file, and nothing in this file or its per-OS files logs it.
// The only thing a game may learn is the MTTS screen-reader bit, which is a different path.

// Closed sets of Kind values.
const (
	KindUnknown = "unknown"
	KindOther   = "other"

	KindNVDA        = "nvda"
	KindJAWS        = "jaws"
	KindNarrator    = "narrator"
	KindVoiceOver   = "voiceover"
	KindOrca        = "orca"
	KindZDSR        = "zdsr"
	KindSupernova   = "supernova"
	KindSystemAcces = "systemaccess"

	KindDragon             = "dragon"
	KindWindowsVoiceAccess = "windows-voice-access"
	KindMacOSVoiceControl  = "macos-voice-control"
	KindMacOSSwitchControl = "macos-switch-control"
	KindWindowsSwitch      = "windows-switch"
	ConfCertain            = "certain"
	ConfLikely             = "likely"
	ConfGuess              = "guess"
)

// ATTool is one kind of assistive technology: whether it seems active, which one, and how sure we are.
type ATTool struct {
	Active     bool   `json:"active"`
	Kind       string `json:"kind"`       // from the closed sets above; "unknown" when active but not identified, "" when inactive
	Confidence string `json:"confidence"` // "certain" | "likely" | "guess"; "" when inactive
}

// AssistiveTech is the best-effort picture of the assistive technology in use on this computer.
type AssistiveTech struct {
	ScreenReader ATTool  `json:"screenReader"`
	VoiceControl ATTool  `json:"voiceControl"`
	SwitchAccess ATTool  `json:"switchAccess"`
	HighContrast bool    `json:"highContrast"`
	ReduceMotion bool    `json:"reduceMotion"`
	TextScale    float64 `json:"textScale"` // 1 = normal; 0 = the OS did not report one
	Platform     string  `json:"platform"`  // "windows" | "darwin" | "linux" | other GOOS
}

// rawAT is what one OS probe saw, before interpretation. Per-OS code fills it; resolveAT (pure Go) turns it
// into AssistiveTech so the logic is testable without any OS.
type rawAT struct {
	Platform string
	Procs    []string // lower-case process image names (Windows) or command names (Linux)

	ScreenReaderFlag bool // the OS's "a screen reader is running" flag
	ToolkitA11y      bool // Linux toolkit-accessibility (AT-SPI on)
	VoiceControlFlag bool // macOS Voice Control preference
	SwitchFlag       bool // macOS Switch Control preference

	HighContrast bool
	ReduceMotion bool
	TextScale    float64
}

// processKinds maps lower-case image names to (category, kind). Category: "sr" or "voice". Magnifiers are not
// detected: the OS handles magnification and the app needs no adaptation for it.
type procKind struct{ cat, kind string }

var processKinds = map[string][]procKind{
	"nvda.exe":        {{"sr", KindNVDA}},
	"jfw.exe":         {{"sr", KindJAWS}},
	"narrator.exe":    {{"sr", KindNarrator}},
	"zdsr.exe":        {{"sr", KindZDSR}},
	"snova.exe":       {{"sr", KindSupernova}},
	"sysaccess.exe":   {{"sr", KindSystemAcces}},
	"windoweyes.exe":  {{"sr", KindOther}},
	"thunder.exe":     {{"sr", KindOther}},
	"orca":            {{"sr", KindOrca}},
	"natspeak.exe":    {{"voice", KindDragon}},
	"dragon.exe":      {{"voice", KindDragon}},
	"voiceaccess.exe": {{"voice", KindWindowsVoiceAccess}},
}

// screen reader precedence when several run (a reader that is certainly a speech engine first).
var srOrder = []string{KindNVDA, KindJAWS, KindZDSR, KindSupernova, KindSystemAcces, KindNarrator, KindOrca, KindOther}

// MatchProcesses is the pure matcher: image names in, the kinds found per category (screen readers, voice control) out (each category's kinds
// are in no particular order). Names are matched case-insensitively and with any path stripped.
func MatchProcesses(names []string) (sr, voice []string) {
	seen := map[string]bool{}
	for _, n := range names {
		n = strings.ToLower(n)
		if i := strings.LastIndexAny(n, `/\`); i >= 0 {
			n = n[i+1:]
		}
		for _, pk := range processKinds[n] {
			key := pk.cat + "/" + pk.kind
			if seen[key] {
				continue
			}
			seen[key] = true
			switch pk.cat {
			case "sr":
				sr = append(sr, pk.kind)
			case "voice":
				voice = append(voice, pk.kind)
			}
		}
	}
	return
}

func pickSR(kinds []string) string {
	for _, k := range srOrder {
		for _, f := range kinds {
			if f == k {
				return k
			}
		}
	}
	return ""
}

func firstOr(kinds []string, def string) string {
	if len(kinds) > 0 {
		return kinds[0]
	}
	return def
}

// resolveAT interprets one probe. Confidence: a running process together with the OS flag is certain; a known
// process alone is likely; a flag alone is a guess about which tool (the flag itself is real).
func resolveAT(r rawAT) AssistiveTech {
	out := AssistiveTech{Platform: r.Platform, HighContrast: r.HighContrast, ReduceMotion: r.ReduceMotion, TextScale: r.TextScale}
	sr, voice := MatchProcesses(r.Procs)

	switch {
	case r.Platform == "darwin" && r.ScreenReaderFlag:
		// NSWorkspace.isVoiceOverEnabled is VoiceOver itself.
		out.ScreenReader = ATTool{true, KindVoiceOver, ConfCertain}
	case len(sr) > 0 && r.ScreenReaderFlag:
		out.ScreenReader = ATTool{true, pickSR(sr), ConfCertain}
	case len(sr) > 0:
		out.ScreenReader = ATTool{true, pickSR(sr), ConfLikely}
	case r.ScreenReaderFlag && r.ToolkitA11y:
		out.ScreenReader = ATTool{true, KindUnknown, ConfLikely}
	case r.ScreenReaderFlag:
		out.ScreenReader = ATTool{true, KindUnknown, ConfGuess}
	}

	switch {
	case len(voice) > 0:
		out.VoiceControl = ATTool{true, firstOr(voice, KindUnknown), ConfLikely}
	case r.VoiceControlFlag && r.Platform == "darwin":
		out.VoiceControl = ATTool{true, KindMacOSVoiceControl, ConfLikely}
	}

	if r.SwitchFlag && r.Platform == "darwin" {
		out.SwitchAccess = ATTool{true, KindMacOSSwitchControl, ConfGuess}
	}
	return out
}

// atTTL is how long a result is reused. The UI calls on window focus, so this keeps repeated calls cheap.
const atTTL = 3 * time.Second

var (
	atMu     sync.Mutex
	atCached AssistiveTech
	atAt     time.Time
	atProbe  = func() rawAT { return collectRaw() } // replaced in tests
	atNow    = time.Now
)

// AssistiveTechnologies reports the assistive technology that seems to be in use, best effort and advisory. It
// is cached for a few seconds. It never spawns anything heavy: Windows reads a process snapshot and a few system
// settings; macOS reads preferences through Cocoa; Linux reads /proc and asks gsettings (short timeout) only when
// the cache is stale. The result stays on this computer (see the privacy note at the top of this file); callers
// must not log it, send it or store it.
func AssistiveTechnologies() AssistiveTech {
	atMu.Lock()
	defer atMu.Unlock()
	if !atAt.IsZero() && atNow().Sub(atAt) < atTTL {
		return atCached
	}
	atCached = resolveAT(atProbe())
	atAt = atNow()
	return atCached
}
