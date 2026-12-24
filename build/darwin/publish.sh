#!/bin/sh
# Builds, signs, notarizes and uploads the macOS app to the GitHub release of a tag. CI does not build macOS.
#   build/darwin/publish.sh [TAG] [--no-upload] [--allow-dirty] [--allow-untagged-head]       (make publish-mac)
# TAG defaults to the latest tag. The release (made by CI when the tag was pushed) must already exist; the DMG,
# is added to it, replacing an earlier upload of the same name, and its line is put into the release's
# SHA256SUMS: the app's own updater (internal/appupdate) installs only what SHA256SUMS lists.
# Needs on this Mac: the Developer ID certificate in the login keychain, the notarytool keychain profile
# NOTARY_PROFILE (default waypointmu-notary), and `gh auth login` for the repository's account.
# The checks (tag, clean tree, gh login, release exists) run before anything is built. --no-upload builds and signs only.
set -e
cd "$(dirname "$0")/../.."

UPLOAD=1; DIRTY=0; UNTAGGED=0; TAG=""
for a in "$@"; do
  case "$a" in
    --no-upload) UPLOAD=0 ;;
    --allow-dirty) DIRTY=1 ;;
    --allow-untagged-head) UNTAGGED=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) echo "unknown option $a"; exit 2 ;;
    *) TAG="$a" ;;
  esac
done
[ -n "$TAG" ] || TAG=$(git describe --tags --abbrev=0) || { echo "no tag to publish"; exit 1; }
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || { echo "no tag $TAG here"; exit 1; }
VERSION="${TAG#v}"; export VERSION

# build exactly what was tagged
if [ "$UNTAGGED" = 0 ] && [ "$(git rev-parse HEAD)" != "$(git rev-parse "$TAG^{commit}")" ]; then
  echo "HEAD is not $TAG ($(git rev-parse --short HEAD) vs $(git rev-parse --short "$TAG^{commit}")): check the tag out, or pass --allow-untagged-head"; exit 1
fi
if [ "$DIRTY" = 0 ] && [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "tracked files are modified (the app would not be what $TAG contains):"; git status --short --untracked-files=no
  echo "commit or stash them, or pass --allow-dirty"; exit 1
fi
if [ "$UPLOAD" = 1 ]; then
  command -v gh >/dev/null || { echo "gh is not installed"; exit 1; }
  gh auth status >/dev/null 2>&1 || { echo "gh is not logged in: gh auth login"; exit 1; }
  gh release view "$TAG" >/dev/null 2>&1 || { echo "no GitHub release for $TAG yet: push the tag and let CI make the release, then run this again"; exit 1; }
fi

echo "== the packed libraries and the pinned engine's cairn against the registry"
if [ "${ALLOW_DRIFT:-}" != 1 ]; then
  (cd ../waypointmu && go run ./tools/check-core-packages -registry ../waypointmu-packages -web "" -client "$OLDPWD") || { echo "a system library is behind the registry: git pull ../waypointmu-packages, bump the engine tag in go.mod (ALLOW_DRIFT=1 builds anyway)"; exit 1; }
fi
echo "== $TAG: building $VERSION"
make build VERSION="$VERSION"
echo "== signing and notarizing the app"
make sign
echo "== the disk image"
make dmg VERSION="$VERSION"

DMG="build/bin/WaypointMU-$VERSION.dmg"
spctl --assess --type open --context context:primary-signature "$DMG"
xcrun stapler validate "$DMG" >/dev/null
cat "$DMG.sha256"

if [ "$UPLOAD" = 0 ]; then echo "built, not uploaded (--no-upload): $DMG"; exit 0; fi
echo "== uploading to the $TAG release"
gh release upload "$TAG" "$DMG" --clobber
# the updater reads SHA256SUMS from the release (CI wrote the Linux and Windows lines): add or replace ours
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
if gh release download "$TAG" --pattern SHA256SUMS --dir "$W" >/dev/null 2>&1; then
  grep -v "  WaypointMU-$VERSION.dmg\$" "$W/SHA256SUMS" > "$W/new" || true
else : > "$W/new"; fi
cat "$DMG.sha256" >> "$W/new"
sort -k2 "$W/new" > "$W/SHA256SUMS.new"; mv "$W/SHA256SUMS.new" "$W/SHA256SUMS"
gh release upload "$TAG" "$W/SHA256SUMS" --clobber
cat "$W/SHA256SUMS"
gh release view "$TAG" --json url,assets --jq '.url, (.assets[] | "  " + .name + "  " + (.size|tostring))'
