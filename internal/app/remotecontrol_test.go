// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/waypointmu/waypointmu/remotecontrol"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

func TestRemoteDialogsIncludeTheManagers(t *testing.T) {
	for _, n := range []string{"widget-manager", "file-manager", "packages", "worlds"} {
		if !slices.Contains(remoteDialogs, n) {
			t.Errorf("open_dialog cannot open %s", n)
		}
	}
}

func TestControlInfoSaysWhoControls(t *testing.T) {
	mine := controlInfo("@relay/s1", attach.ControlView{Supported: true, Who: attach.WhoYou, CanRelease: true})
	if !mine.Mine || !mine.CanRelease || mine.World != "@relay/s1" {
		t.Fatalf("%+v", mine)
	}
	other := controlInfo("@relay/s1", attach.ControlView{Supported: true, Who: attach.WhoClient, CanTake: true})
	if other.Mine || !other.CanTake {
		t.Fatalf("%+v", other)
	}
}

func shotPNG(t *testing.T, w, h int, mark image.Rectangle) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{255, 255, 255, 255}), image.Point{}, draw.Src)
	draw.Draw(img, mark, image.NewUniform(color.RGBA{255, 0, 0, 255}), image.Point{}, draw.Src)
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// The window's picture is cut to an element's box, allowing for a title bar above the web view and
// for a display that draws more pixels than the view has.
func TestCropPNGAllowsForTheTitleBarAndScale(t *testing.T) {
	// a 2x display, view 400x300 css px; the picture is 800 wide and 600+56 high (a title bar of 28 css px)
	pic := shotPNG(t, 800, 656, image.Rect(200, 56+100, 300, 56+200))
	out, err := cropPNG(pic, shotBox{X: 100, Y: 50, W: 50, H: 50}, 400, 300)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := png.Decode(bytes.NewReader(out))
	if got.Bounds().Dx() != 100 || got.Bounds().Dy() != 100 {
		t.Fatalf("%v", got.Bounds())
	}
	if r, g, b, _ := got.At(50, 50).RGBA(); r>>8 != 255 || g != 0 || b != 0 {
		t.Fatalf("the cut is not the marked area: %d %d %d", r>>8, g, b)
	}
	if _, err := cropPNG(pic, shotBox{X: 5000, Y: 0, W: 10, H: 10}, 400, 300); err == nil {
		t.Fatal("an element outside the window")
	}
	if _, err := cropPNG(pic, shotBox{W: 1, H: 1}, 0, 0); err == nil {
		t.Fatal("no view size")
	}
}

func TestMenuItemFindsByPathIgnoringCaseAndAmpersands(t *testing.T) {
	m := menu.NewMenu()
	tools := m.AddSubmenu("&Tools")
	called := ""
	tools.AddText("Developer Tools", nil, func(*menu.CallbackData) { called = "devtools" })
	tools.AddSubmenu("More").AddText("Deep", nil, func(*menu.CallbackData) { called = "deep" })
	m.AddSubmenu("Help").AddText("About", nil, nil)
	it := menuItem(m, []string{"tools", "developer tools"})
	if it == nil || it.Click == nil {
		t.Fatal("not found")
	}
	it.Click(&menu.CallbackData{MenuItem: it})
	if called != "devtools" {
		t.Fatal(called)
	}
	if d := menuItem(m, []string{"Tools", "More", "Deep"}); d == nil {
		t.Fatal("nested")
	}
	if menuItem(m, []string{"Tools", "Nope"}) != nil || menuItem(m, []string{"Nowhere"}) != nil || menuItem(m, []string{"Help", "About", "Deeper"}) != nil {
		t.Fatal("found something that is not there")
	}
}

type bearer struct{ token string }

func (b bearer) RoundTrip(r *http.Request) (*http.Response, error) {
	r.Header.Set("Authorization", "Bearer "+b.token)
	return http.DefaultTransport.RoundTrip(r)
}

// Every tool of the desktop registers (a bad schema panics at start) and is marked read-only or not
// as it should: the drag family acts, drop_zones and the shell probes only look.
func TestDesktopToolsRegisterWithTheRightModes(t *testing.T) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	dir := t.TempDir()
	a := &App{}
	s := remotecontrol.Start(remotecontrol.Config{Options: remotecontrol.Options{Inspect: true, Act: true, Port: port}, App: "test-desktop", Version: "1", Dir: dir,
		DefaultPort: 47798, Host: remoteHost{a}})
	if s == nil {
		t.Fatal("no server")
	}
	defer s.Close()
	tok, err := os.ReadFile(filepath.Join(dir, "remote-control", "test-desktop-token"))
	if err != nil {
		t.Fatal(err)
	}
	c := mcp.NewClient(&mcp.Implementation{Name: "t", Version: "1"}, nil)
	cs, err := c.Connect(context.Background(), &mcp.StreamableClientTransport{Endpoint: s.State().Address,
		HTTPClient: &http.Client{Transport: bearer{strings.TrimSpace(string(tok))}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer cs.Close()
	tools, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	readOnly := map[string]bool{}
	for _, x := range tools.Tools {
		readOnly[x.Name] = x.Annotations != nil && x.Annotations.ReadOnlyHint
	}
	for _, n := range []string{"shell", "dom_query", "dom_tree", "dom_html", "drop_zones", "ui_windows", "state", "widgets", "surfaces"} {
		if ro, ok := readOnly[n]; !ok || !ro {
			t.Errorf("%s: present %v, read-only %v", n, ok, ro)
		}
	}
	for _, n := range []string{"click", "type", "key", "drag", "hover", "scroll", "focus", "menu", "command", "eval", "abi_call", "package_enable"} {
		if ro, ok := readOnly[n]; !ok || ro {
			t.Errorf("%s: present %v, read-only %v", n, ok, ro)
		}
	}
}

func TestRemotePackageSettingsLink(t *testing.T) {
	for in, ok := range map[string]bool{
		"package-settings://waypointmu/waypoint-quickbar": true,
		"package-settings://":                             false,
		"package-settings://a b":                          false,
		"package-settings:waypoint-quickbar":              false,
	} {
		if got := pkgSettingsLink.MatchString(in); got != ok {
			t.Errorf("%q: %v, want %v", in, got, ok)
		}
	}
}
