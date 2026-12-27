**Pre-release (beta).** Please report problems as issues, with your OS version.

- **macOS:** the app and DMG are signed with our Developer ID and notarized by Apple. They are built and signed on a Mac, not by this workflow, and uploaded to the release by hand (`make publish-mac`); until they appear, the release has no macOS download.
- **Windows:** `WaypointMU-<version>-windows-amd64.exe` is the program itself (no setup program), code-signed; SmartScreen may still warn while the publisher is new.
- **Linux:** unpack the .tar.gz and run `install.sh` (installs for your user only). The program carries our signature inside it: `gmcpkg verify-binary WaypointMU`.
- `SHA256SUMS` lists every download. The app's updater installs only what is listed there.
