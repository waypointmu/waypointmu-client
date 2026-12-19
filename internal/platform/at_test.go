package platform

import (
	"encoding/json"
	"reflect"
	"sort"
	"testing"
	"time"
)

func TestMatchProcesses(t *testing.T) {
	cases := []struct {
		in        string
		sr, voice []string
	}{
		{"nvda.exe", []string{"nvda"}, nil},
		{"NVDA.EXE", []string{"nvda"}, nil},
		{`C:\Program Files\JAWS\jfw.exe`, []string{"jaws"}, nil},
		{"narrator.exe", []string{"narrator"}, nil},
		{"zdsr.exe", []string{"zdsr"}, nil},
		{"snova.exe", []string{"supernova"}, nil},
		{"sysaccess.exe", []string{"systemaccess"}, nil},
		{"natspeak.exe", nil, []string{"dragon"}},
		{"VoiceAccess.exe", nil, []string{"windows-voice-access"}},
		{"orca", []string{"orca"}, nil},
		{"notepad.exe", nil, nil},
		{"", nil, nil},
	}
	for _, c := range cases {
		sr, voice := MatchProcesses([]string{c.in})
		if !reflect.DeepEqual(sr, c.sr) || !reflect.DeepEqual(voice, c.voice) {
			t.Errorf("%q = %v %v", c.in, sr, voice)
		}
	}
	sr, _ := MatchProcesses([]string{"nvda.exe", "nvda.exe", "jfw.exe"})
	sort.Strings(sr)
	if !reflect.DeepEqual(sr, []string{"jaws", "nvda"}) {
		t.Errorf("dedupe: %v", sr)
	}
}

func TestResolveAT(t *testing.T) {
	cases := []struct {
		name string
		in   rawAT
		sr   ATTool
		vc   ATTool
		sw   ATTool
	}{
		{"nothing", rawAT{Platform: "windows"}, ATTool{}, ATTool{}, ATTool{}},
		{"nvda+flag", rawAT{Platform: "windows", Procs: []string{"nvda.exe"}, ScreenReaderFlag: true}, ATTool{true, "nvda", "certain"}, ATTool{}, ATTool{}},
		{"jaws no flag", rawAT{Platform: "windows", Procs: []string{"jfw.exe"}}, ATTool{true, "jaws", "likely"}, ATTool{}, ATTool{}},
		{"flag only", rawAT{Platform: "windows", ScreenReaderFlag: true}, ATTool{true, "unknown", "guess"}, ATTool{}, ATTool{}},
		{"nvda beats narrator", rawAT{Platform: "windows", Procs: []string{"narrator.exe", "nvda.exe"}, ScreenReaderFlag: true}, ATTool{true, "nvda", "certain"}, ATTool{}, ATTool{}},
		{"supernova", rawAT{Platform: "windows", Procs: []string{"snova.exe"}}, ATTool{true, "supernova", "likely"}, ATTool{}, ATTool{}},
		{"dragon", rawAT{Platform: "windows", Procs: []string{"zt.exe", "natspeak.exe"}}, ATTool{}, ATTool{true, "dragon", "likely"}, ATTool{}},
		{"mac vo", rawAT{Platform: "darwin", ScreenReaderFlag: true}, ATTool{true, "voiceover", "certain"}, ATTool{}, ATTool{}},
		{"mac vc sw", rawAT{Platform: "darwin", VoiceControlFlag: true, SwitchFlag: true}, ATTool{}, ATTool{true, "macos-voice-control", "likely"}, ATTool{true, "macos-switch-control", "guess"}},
		{"orca", rawAT{Platform: "linux", Procs: []string{"orca"}, ScreenReaderFlag: true}, ATTool{true, "orca", "certain"}, ATTool{}, ATTool{}},
		{"linux flag+toolkit", rawAT{Platform: "linux", ScreenReaderFlag: true, ToolkitA11y: true}, ATTool{true, "unknown", "likely"}, ATTool{}, ATTool{}},
		{"linux flags not mac-only", rawAT{Platform: "linux", VoiceControlFlag: true, SwitchFlag: true}, ATTool{}, ATTool{}, ATTool{}},
	}
	for _, c := range cases {
		got := resolveAT(c.in)
		if got.ScreenReader != c.sr || got.VoiceControl != c.vc || got.SwitchAccess != c.sw {
			t.Errorf("%s: %+v", c.name, got)
		}
	}
	got := resolveAT(rawAT{Platform: "windows", HighContrast: true, ReduceMotion: true, TextScale: 1.5})
	if !got.HighContrast || !got.ReduceMotion || got.TextScale != 1.5 || got.Platform != "windows" {
		t.Errorf("settings: %+v", got)
	}
}

func TestAssistiveTechJSONShape(t *testing.T) {
	b, err := json.Marshal(resolveAT(rawAT{Platform: "windows"}))
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	for _, k := range []string{"screenReader", "voiceControl", "switchAccess", "highContrast", "reduceMotion", "textScale", "platform"} {
		if _, ok := m[k]; !ok {
			t.Errorf("missing key %s in %s", k, b)
		}
	}
	sr := m["screenReader"].(map[string]any)
	for _, k := range []string{"active", "kind", "confidence"} {
		if _, ok := sr[k]; !ok {
			t.Errorf("screenReader missing %s", k)
		}
	}
	if len(m) != 7 {
		t.Errorf("unexpected keys: %s", b)
	}
}

func TestAssistiveTechnologiesCache(t *testing.T) {
	oldProbe, oldNow := atProbe, atNow
	defer func() { atProbe, atNow = oldProbe, oldNow; atAt = time.Time{} }()
	calls := 0
	atProbe = func() rawAT { calls++; return rawAT{Platform: "windows", Procs: []string{"nvda.exe"}} }
	now := time.Unix(1000, 0)
	atNow = func() time.Time { return now }
	atAt = time.Time{}
	if AssistiveTechnologies().ScreenReader.Kind != "nvda" {
		t.Fatal("fake probe not used")
	}
	AssistiveTechnologies()
	if calls != 1 {
		t.Errorf("cache: %d probes", calls)
	}
	now = now.Add(4 * time.Second)
	AssistiveTechnologies()
	if calls != 2 {
		t.Errorf("expiry: %d probes", calls)
	}
}

func TestRealProbeDoesNotPanic(t *testing.T) { _ = collectRaw() }
