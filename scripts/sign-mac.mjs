// Signs the Mac app by the certificate's SHA-1 (electron-builder passes its name, and two of this team's
// certificates share one name, which codesign refuses as ambiguous). Used by package.json ▸ build.mac.sign.
import { signAsync } from "@electron/osx-sign";

export default async function signMac(options) {
  await signAsync({ ...options, identity: process.env.CSC_NAME, identityValidation: false });
}
