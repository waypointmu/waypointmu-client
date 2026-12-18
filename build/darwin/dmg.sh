#!/bin/sh
# Puts the signed, notarized WaypointMU.app in a disk image for download, signs and notarizes the image.
#   build/darwin/dmg.sh [--no-notarize]       (make dmg, after make sign)
# Writes build/bin/WaypointMU-<version>.dmg and a .sha256 beside it. Nothing is uploaded or published.
set -e
cd "$(dirname "$0")/../.."
APP=build/bin/WaypointMU.app
VERSION="${VERSION:-$(./scripts/version.sh)}"
DMG="build/bin/WaypointMU-$VERSION.dmg"
IDENTITY="${SIGN_IDENTITY:-Developer ID Application}"
PROFILE="${NOTARY_PROFILE:-waypointmu-notary}"

# what goes in the image must already be what people should get: signed, notarized, with the base libraries
[ -d "$APP" ] || { echo "no $APP: make build, then make sign"; exit 1; }
spctl --assess --type execute "$APP" 2>/dev/null || { echo "$APP is not signed and notarized: run make sign first"; exit 1; }
xcrun stapler validate "$APP" >/dev/null || { echo "$APP has no stapled notarization ticket: run make sign first"; exit 1; }
for lib in tf-lib cairn-tf help object-editor-client; do
  ls "$APP"/Contents/Resources/libs/"$lib"-[0-9]*.mudcpk >/dev/null 2>&1 || { echo "the app carries no $lib package (is ../waypointmu-packages checked out?)"; exit 1; }
done
echo "== the app: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist") in its Info.plist; image version $VERSION"
echo "== shipped libraries:"; ls "$APP"/Contents/Resources/libs | sed 's/^/     /'

echo "== making $DMG"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/WaypointMU.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG"
hdiutil create -quiet -volname "WaypointMU" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$DMG"
codesign --force --timestamp --sign "$IDENTITY" "$DMG"
codesign --verify --strict --verbose=2 "$DMG"

case "$*" in *--no-notarize*) echo "image signed, not notarized"; exit 0;; esac
echo "== notarizing the image"
xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait
xcrun stapler staple "$DMG"
spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"
( cd build/bin && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256" )
echo; ls -lh "$DMG" | awk '{print $5"  "$9}'; cat "$DMG.sha256"
