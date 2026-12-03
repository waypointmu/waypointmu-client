#!/bin/sh
# Installs WaypointMU for the current user (no root): the program, its icon and a menu entry.
set -e
here=$(cd "$(dirname "$0")" && pwd)
bin="$HOME/.local/bin"
icons="$HOME/.local/share/icons/hicolor/1024x1024/apps"
apps="$HOME/.local/share/applications"
mkdir -p "$bin" "$icons" "$apps"
install -m 755 "$here/waypointmu-client" "$bin/waypointmu-client"
install -m 644 "$here/waypointmu-client.png" "$icons/waypointmu-client.png"
sed "s|^Exec=.*|Exec=$bin/waypointmu-client|" "$here/waypointmu-client.desktop" > "$apps/waypointmu-client.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q "$HOME/.local/share/icons/hicolor" || true
echo "Installed. Start WaypointMU from your application menu, or run: $bin/waypointmu-client"
echo "It needs GTK 3 and WebKitGTK (libwebkit2gtk-4.0) installed on the system."
echo "To remove it: rm $bin/waypointmu-client $icons/waypointmu-client.png $apps/waypointmu-client.desktop"
