#!/bin/bash
# Builds the Mac app (the training edition: the same app as Windows) into release/LahLah-OPC.dmg.
# One file for Apple silicon and Intel. Run on the Mac that holds the signing key:
#
#   npm run dist:mac
#
# The app is signed with Developer ID, notarized and stapled, and so is the DMG, so macOS opens it with no
# warning. Settings come from the environment, with this team's defaults; nothing secret is in this file.
# To try the app without signing: npm run build && npx electron-builder --mac dir -c.mac.identity=null
set -euo pipefail
cd "$(dirname "$0")/.."

export CSC_KEYCHAIN="${SIGNING_KEYCHAIN:-${HOME}/Library/Keychains/tia-signing.keychain-db}"
# Two certificates share one name, so sign by SHA-1.
export CSC_NAME="${DEVID_SHA1:-556D9C3C4A651A3F8A19EB6700D6957A2A040AB2}"
PASS_FILE="${HOME}/.config/tertiary/ios-signing/keychain.pass"
export APPLE_API_KEY_ID="${APPLE_API_KEY_ID:-YQHNLVGDWK}"
export APPLE_API_ISSUER="${APPLE_API_ISSUER:-f026f849-65f1-4ca4-9d49-1b6764131f40}"
export APPLE_API_KEY="${APPLE_API_KEY:-${HOME}/.appstoreconnect/private_keys/AuthKey_${APPLE_API_KEY_ID}.p8}"
[ -f "$APPLE_API_KEY" ] || { echo "ERROR: no App Store Connect key at $APPLE_API_KEY, so the app cannot be notarized."; exit 1; }
[ -f "$PASS_FILE" ] && security unlock-keychain -p "$(cat "$PASS_FILE")" "$CSC_KEYCHAIN"

# codesign with retries when the timestamp server is slow.
export PATH="$PWD/scripts/codesign-retry:$PATH"

npm run build
rm -rf release/mac-universal release/LahLah-OPC.dmg
npx electron-builder --mac --universal --publish never -c.mac.notarize=true

DMG=release/LahLah-OPC.dmg
codesign --force --sign "$CSC_NAME" --keychain "$CSC_KEYCHAIN" --timestamp "$DMG"
xcrun notarytool submit "$DMG" --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait --timeout 30m
xcrun stapler staple "$DMG"

APP="release/mac-universal/LahLah OPC.app"
codesign --verify --deep --strict "$APP"
xcrun stapler validate "$APP"
spctl -a -vv -t exec "$APP"
spctl -a -vv -t install "$DMG"
lipo -archs "$APP/Contents/MacOS/LahLah OPC"
shasum -a 256 "$DMG"
