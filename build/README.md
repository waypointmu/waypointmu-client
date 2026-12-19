# Build Directory

The build directory is used to house all the build files and assets for your application. 

The structure is:

* bin - Output directory
* darwin - macOS specific files
* windows - Windows specific files

## Mac

The `darwin` directory holds files specific to Mac builds.
These may be customised and used as part of the build. To return these files to the default state, simply delete them
and
build with `wails build`.

The directory contains the following files:

- `Info.plist` - the main plist file used for Mac builds. It is used when building using `wails build`.
- `Info.dev.plist` - same as the main plist file but used when building using `wails dev`.

## Windows

The `windows` directory contains the manifest and rc files used when building with `wails build`.
These may be customised for your application. To return these files to the default state, simply delete them and
build with `wails build`.

- `icon.ico` - The icon used for the application. This is used when building using `wails build`. If you wish to
  use a different icon, simply replace this file with your own. If it is missing, a new `icon.ico` file
  will be created using the `appicon.png` file in the build directory.
- `installer/*` - The files used to create the Windows installer. These are used when building using `wails build`.
- `info.json` - Application details used for Windows builds. The data here will be used by the Windows installer,
  as well as the application itself (right click the exe -> properties -> details)
- `wails.exe.manifest` - The main application manifest file (assembly identity `com.itsnotyoutoday.waypointmu`).

`make installer-windows` builds the NSIS installer (`build/bin/waypointmu-client-amd64-installer.exe`, makensis on
PATH). It installs `waypointmu-client.exe` into `Program Files\itsnotyoutoday\WaypointMU`, Start menu and desktop
shortcuts, the WebView2 runtime if missing, and the uninstall entry `itsnotyoutodayWaypointMU`. The base libraries
(tf-lib, cairn-tf, help) and the object editor ride beside the program as signed `.mudcpk` files in a `libs` folder
(inside the app on macOS; the Windows installer puts them in the install folder's `libs`, staged from `build/windows/libs`); the first start installs them into the data folder (`%APPDATA%\WaypointMU`), and mudlet-lua is
downloaded from the WaypointMU registry when a world needs it.
The uninstaller removes the toast identity (`HKCU\Software\Classes\AppUserModelId\WaypointMU`) and leaves the data
folder alone.

## Linux

- `waypointmu-client.desktop` - the menu entry. Notifications and the launcher badge are tied to its id,
  `waypointmu-client` (`internal/platform/native_linux.go`, `internal/desktop`), so they need it installed.
- `install.sh` - installs the program, the icon and the menu entry for the current user (`~/.local`, no root).

`make package-linux` (on Linux) makes `build/bin/waypointmu-client-<version>-linux-amd64.tar.gz` with these and the icon.