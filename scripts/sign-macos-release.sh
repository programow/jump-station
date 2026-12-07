#!/usr/bin/env bash
set -euo pipefail

for name in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY APPLE_API_ISSUER APPLE_API_KEY APPLE_API_KEY_CONTENT TAURI_SIGNING_PRIVATE_KEY; do
  if [[ -z "${!name:-}" ]]; then
    echo "Missing signing input $name in the macos-release environment." >&2
    exit 1
  fi
done
if [[ "$APPLE_SIGNING_IDENTITY" != "Developer ID Application: "* ]]; then
  echo "Expected a Developer ID Application signing identity." >&2
  exit 1
fi

umask 022
private_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/jump-signing.XXXXXXXX")
trap 'rm -rf "$private_dir"' EXIT
export APPLE_API_KEY_PATH="$private_dir/AuthKey.p8"
(umask 077; printf '%s' "$APPLE_API_KEY_CONTENT" | /usr/bin/base64 -D > "$APPLE_API_KEY_PATH")
unset APPLE_API_KEY_CONTENT

# Tauri imports the .p12 into its temporary keychain, signs both bundles
# and obtains and staples the ticket for the inner app.
bun run tauri bundle --ci --target universal-apple-darwin --bundles app,dmg \
  --config '{"bundle":{"createUpdaterArtifacts":"v1Compatible"}}'
unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD

bundle=src-tauri/target/universal-apple-darwin/release/bundle
app="$bundle/macos/Jump Station.app"
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")
dmg="$bundle/dmg/Jump Station_${version}_universal.dmg"

executable=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Contents/Info.plist")
/usr/bin/lipo "$app/Contents/MacOS/$executable" -verify_arch arm64 x86_64
verify_signer() {
  /usr/bin/codesign --verify --strict --verbose=2 "$1"
  /usr/bin/codesign --display --verbose=4 "$1" 2>&1 | grep -Fx "Authority=$APPLE_SIGNING_IDENTITY" >/dev/null
}
verify_signer "$app"
# Camera access in a hardened release requires both the entitlement and usage string.
/usr/bin/codesign -d --entitlements - --xml "$app" 2>/dev/null > "$private_dir/app-entitlements.plist"
[[ "$(/usr/libexec/PlistBuddy -c 'Print com.apple.security.device.camera' "$private_dir/app-entitlements.plist")" == true ]]
/usr/libexec/PlistBuddy -c 'Print NSCameraUsageDescription' "$app/Contents/Info.plist" >/dev/null
xcrun stapler validate "$app"
spctl --assess --type execute --verbose=2 "$app"
verify_signer "$dmg"

# The disk image has its own notarization submission and ticket.
auth=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER")
report="$private_dir/submission.json"
if ! xcrun notarytool submit "$dmg" "${auth[@]}" --wait --timeout 45m --output-format json > "$report" ||
   ! jq -e '.status == "Accepted"' "$report" >/dev/null; then
  echo "Apple did not accept the disk image for notarization." >&2
  if [[ -s "$report" ]]; then jq '{id, status, message}' "$report" >&2; fi
  exit 1
fi
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"

mkdir -p release-output
cp "$dmg" release-output/Jump-Station-macOS-universal.dmg

# Tauri creates the updater archive from the signed and stapled .app.
archive="Jump-Station-macOS-universal.app.tar.gz"
cp "$bundle/macos/Jump Station.app.tar.gz" "release-output/$archive"
cp "$bundle/macos/Jump Station.app.tar.gz.sig" "release-output/$archive.sig"
bash scripts/macos-update-manifest.sh "$version" "$archive" > release-output/update.json
