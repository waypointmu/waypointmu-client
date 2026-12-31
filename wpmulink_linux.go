// SPDX-License-Identifier: GPL-3.0-or-later

package main

import "github.com/godbus/dbus/v5"

// instanceRunning looks for the bus name Wails' single-instance lock takes (wails v2.10).
func instanceRunning(id string) bool {
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return false
	}
	defer conn.Close()
	var owned bool
	err = conn.BusObject().Call("org.freedesktop.DBus.NameHasOwner", 0, "org.wails_app_"+id+".SingleInstance").Store(&owned)
	return err == nil && owned
}

// the desktop entry registers the scheme (build/linux)
func registerScheme() {}
