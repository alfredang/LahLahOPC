// Bundles the Electron main process (ESM) and the preload bridge (CommonJS, required for a
// sandboxed preload) into app-dist/. Run after `vite build`; electron-builder packs dist/ and app-dist/.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "app-dist");
fs.rmSync(out, { recursive: true, force: true });
const common = { bundle: true, platform: "node", target: "node22", external: ["electron"], legalComments: "none", logLevel: "info" };
// The main bundle is ESM; a dependency that still calls require() gets one made for it.
const banner = { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' };
await build({ ...common, entryPoints: [path.join(root, "electron", "main.ts")], outfile: path.join(out, "main.mjs"), format: "esm", banner });
// The WhatsApp link runs in a process of its own, with its library inside the file: nothing is downloaded when the app
// runs. The library asks for these four only to make pictures and previews, which this app never sends.
await build({ ...common, entryPoints: [path.join(root, "electron", "whatsappProcess.ts")], outfile: path.join(out, "whatsapp.mjs"), format: "esm", banner, external: ["electron", "sharp", "jimp", "link-preview-js", "audio-decode"] });
await build({ ...common, entryPoints: [path.join(root, "electron", "preload.ts")], outfile: path.join(out, "preload.cjs"), format: "cjs" });
// The script of the hidden window that puts a video together (spec section 58). It runs in a page, so it is a browser file.
await build({ bundle: true, platform: "browser", target: "chrome130", format: "iife", legalComments: "none", logLevel: "info", entryPoints: [path.join(root, "electron", "encoderPage.ts")], outfile: path.join(out, "encoder.js") });
fs.copyFileSync(path.join(root, "resources", "icon-256.png"), path.join(out, "icon.png"));
fs.copyFileSync(path.join(root, "resources", "icon.ico"), path.join(out, "icon.ico"));
// Mac menu bar: Electron picks the @2x file by name and tints a "Template" image to match the bar.
for (const f of ["trayTemplate.png", "trayTemplate@2x.png"]) fs.copyFileSync(path.join(root, "resources", f), path.join(out, f));
