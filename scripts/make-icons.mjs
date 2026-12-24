// Makes the Windows icons from the shared 1024 px app icon (the org chart in the ember ring), so every
// platform shows the same drawing. The results in resources/ are committed; run this only when the
// icon changes.
//   npm run icons -- /path/to/icon-1024.png      (macOS: uses sips; default resources/icon.png)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "resources");
fs.mkdirSync(out, { recursive: true });
const given = process.argv[2] ? path.resolve(process.argv[2]) : path.join(out, "icon.png");
if (!fs.existsSync(given)) throw new Error(`No icon at ${given}`);
// Work from a copy, so the master can be resources/icon.png itself.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-icon-"));
const master = path.join(work, "master.png");
fs.copyFileSync(given, master);
const png = (size, file) => execFileSync("sips", ["-z", String(size), String(size), master, "--out", file], { stdio: "ignore" });

png(1024, path.join(out, "icon.png"));
png(256, path.join(out, "icon-256.png"));

// .ico: a directory of PNG images (Windows Vista and later read these directly).
const sizes = [16, 24, 32, 48, 64, 128, 256];
const tmp = work;
const images = sizes.map((s) => {
  const f = path.join(tmp, `${s}.png`);
  png(s, f);
  return fs.readFileSync(f);
});
fs.rmSync(tmp, { recursive: true, force: true });
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(s === 256 ? 0 : s, at);
  header.writeUInt8(s === 256 ? 0 : s, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(images[i].length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
fs.writeFileSync(path.join(out, "icon.ico"), Buffer.concat([header, ...images]));
console.log("icons written to resources/");
