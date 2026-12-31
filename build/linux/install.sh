#!/bin/sh
# Installs WaypointMU for the current user (no root): the program, its icon and a menu entry.
set -e
here=$(cd "$(dirname "$0")" && pwd)
bin="$HOME/.local/bin"
icons="$HOME/.local/share/icons/hicolor/1024x1024/apps"
apps="$HOME/.local/share/applications"
mkdir -p "$bin" "$icons" "$apps"
install -m 755 "$here/WaypointMU" "$bin/WaypointMU"
install -m 644 "$here/WaypointMU.png" "$icons/WaypointMU.png"
# the smaller sizes (drawn simpler at 16 to 32 px), when the package has them
if [ -d "$here/icons" ]; then
  for f in "$here"/icons/*x*.png; do
    n=$(basename "$f" .png)
    mkdir -p "$HOME/.local/share/icons/hicolor/$n/apps"
    install -m 644 "$f" "$HOME/.local/share/icons/hicolor/$n/apps/WaypointMU.png"
  done
fi
# the signed packages that come with the program (the editor): the program reads ../share/waypointmu/libs
if [ -d "$here/libs" ]; then
  mkdir -p "$HOME/.local/share/waypointmu/libs"
  cp "$here"/libs/*.mudcpk "$HOME/.local/share/waypointmu/libs/"
fi
sed "s|^Exec=[^ ]*|Exec=$bin/WaypointMU|" "$here/WaypointMU.desktop" > "$apps/WaypointMU.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q "$HOME/.local/share/icons/hicolor" || true
echo "Installed. Start WaypointMU from your application menu, or run: $bin/WaypointMU"
# say now what is missing: from the menu, a program with a missing library just does nothing
missing=$(ldd "$bin/WaypointMU" 2>/dev/null | awk '/not found/ {print "  " $1}')
if [ -n "$missing" ]; then
  echo
  echo "WARNING: WaypointMU will not start. These libraries are missing:"
  echo "$missing"
  echo "On Ubuntu, Kubuntu or Debian: sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0"
  echo
fi
echo "To remove it: rm $bin/WaypointMU $icons/WaypointMU.png $apps/WaypointMU.desktop"
