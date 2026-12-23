**Pre-release (beta).** Please report problems as issues, with your OS version.

- **macOS:** the app and DMG are signed with our Developer ID and notarized by Apple. They are built and signed on a Mac, not by this workflow, and uploaded to the release by hand (`make publish-mac`); until they appear, the release has no macOS download.
- **Windows:** `WaypointMU-<version>-windows-amd64.exe` is the program itself (no setup program), not code-signed yet, so SmartScreen warns about an unknown publisher. Choose "More info", then "Run anyway". Check the file against `SHA256SUMS` first if you like. The installer repository's `windows-manifest.py` still expects the old setup and unpacks `WaypointMU.exe` from it with 7z; its owner will adapt it to the raw executable.
- **Linux:** unpack the .tar.gz and run `install.sh` (installs for your user only).
- `SHA256SUMS` lists every download. The app's updater installs only what is listed there.
