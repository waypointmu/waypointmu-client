//go:build !darwin

package main

// fixEditMenu is only needed on macOS, where the native Edit menu claims Cmd+Z.
func fixEditMenu(func(action string)) {}

// setMenuTooltips is only needed on macOS, where the native menu draws the world menus.
func setMenuTooltips([]menuTip) {}
