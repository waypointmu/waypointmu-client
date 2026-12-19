//go:build !darwin

package platform

// InstallWindowCycle: only macOS cycles an app's windows with Cmd-`; the pages take Ctrl-` here
// (frontend lib/windowCycle.ts).
func InstallWindowCycle() {}

// SetNativeWindowMenu: the native menu is macOS's; Windows and Linux draw the Window menu in the
// page (components/menu/MenuBar.tsx) from the "windows" event.
func SetNativeWindowMenu([]WinMenuItem) {}
