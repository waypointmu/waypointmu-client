#!/bin/sh
# Signs WaypointMU.app with the Developer ID certificate, notarizes it with Apple and staples the ticket.
#   build/darwin/sign.sh [app] [--no-notarize]       (make sign)
# The certificate lives in the login keychain, the notarization login in the keychain profile NOTARY_PROFILE
# (made once with: xcrun notarytool store-credentials "waypointmu-notary"). Nothing secret is in this repository.
set -e
cd "$(dirname "$0")/../.."
APP="build/bin/WaypointMU.app"
for a in "$@"; do case "$a" in --*) ;; *) APP="$a";; esac; done
IDENTITY="${SIGN_IDENTITY:-Developer ID Application}"
PROFILE="${NOTARY_PROFILE:-waypointmu-notary}"
ENT=build/darwin/entitlements.plist
[ -d "$APP" ] || { echo "no $APP: run make build first"; exit 1; }

echo "== signing $APP"
# the executables inside first, then the bundle (a bundle's signature covers what is signed before it)
find "$APP" -type f | while read -r f; do
  if file -b "$f" | grep -q "Mach-O"; then codesign --force --options runtime --timestamp --entitlements "$ENT" --sign "$IDENTITY" "$f"; fi
done
codesign --force --options runtime --timestamp --entitlements "$ENT" --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
case "$*" in *--no-notarize*) echo "signed, not notarized"; exit 0;; esac

echo "== notarizing (Apple scans it; usually a few minutes)"
ZIP="$(mktemp -d)/WaypointMU.zip"
ditto -c -k --keepParent "$APP" "$ZIP"
xcrun notarytool submit "$ZIP" --keychain-profile "$PROFILE" --wait
xcrun stapler staple "$APP"
spctl --assess --type execute --verbose=2 "$APP"
echo "signed, notarized and stapled: $APP"
