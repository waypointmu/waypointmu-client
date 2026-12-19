//go:build !darwin

package platform

// FixEditMenu is only needed on macOS, where the native Edit menu claims Cmd+Z.
func FixEditMenu(func(action string)) {}

// SetMenuTooltips is only needed on macOS, where the native menu draws the world menus.
func SetMenuTooltips([]MenuTip) {}
