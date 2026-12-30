#!/bin/bash
# Builds the Mac app (the training edition: the same app as Windows) into release/LahLah-OPC.dmg, and for the
# app's own updates (spec section 45) release/LahLah-OPC.zip with release/latest-mac.yml. All three go on the release.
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
rm -rf release/mac-universal release/LahLah-OPC.dmg release/LahLah-OPC.zip release/latest-mac.yml release/*.blockmap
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

# The update file: an installed app fetches the zip named in latest-mac.yml. The app inside must be the notarized one.
ZIP=release/LahLah-OPC.zip
[ -s "$ZIP" ] || { echo "ERROR: $ZIP was not built, so installed apps could not update."; exit 1; }
CHECK="$(mktemp -d)"
ditto -x -k "$ZIP" "$CHECK"
codesign --verify --deep --strict "$CHECK/LahLah OPC.app"
xcrun stapler validate "$CHECK/LahLah OPC.app"
rm -rf "$CHECK"
# Written here, after the DMG was signed again, so it names the zip only and its checksum is the file's own.
node -e '
const fs = require("fs"), crypto = require("crypto");
const zip = "release/LahLah-OPC.zip", version = require("./package.json").version;
const sha512 = crypto.createHash("sha512").update(fs.readFileSync(zip)).digest("base64"), size = fs.statSync(zip).size;
fs.writeFileSync("release/latest-mac.yml", `version: ${version}\nfiles:\n  - url: LahLah-OPC.zip\n    sha512: ${sha512}\n    size: ${size}\npath: LahLah-OPC.zip\nsha512: ${sha512}\nreleaseDate: \x27${new Date().toISOString()}\x27\n`);
'
cat release/latest-mac.yml
shasum -a 256 "$DMG"
