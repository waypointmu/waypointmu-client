Copy of github.com/wailsapp/go-webview2 v1.0.19 (MIT, see LICENSE) used through a replace directive in the
client's go.mod. The only change: pkg/edge/chromium.go Focus() logs a MoveFocus error instead of exiting the
program (see the comment there). Drop this copy and the replace when a go-webview2 release does the same.
