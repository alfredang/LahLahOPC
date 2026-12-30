// Small file helpers shared by the stores: write-then-rename so a crash never leaves half a file.
import fs from "node:fs";
import path from "node:path";

export function writeAtomic(file: string, text: string, backup?: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (backup && fs.existsSync(file)) {
    // The backup is a convenience: a scanner holding it for a moment must not stop the save.
    try {
      fs.copyFileSync(file, backup);
    } catch {
      /* the last good backup stays */
    }
  }
  replaceFile(tmp, file);
}

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Puts `tmp` in the place of `file`. On Windows a virus scanner or the search indexer often holds a file for a moment
 * after it was written or copied, and the rename then fails with EPERM, EACCES or EBUSY: wait and try again (about a
 * second and a half in all), and after that write over the file in place, so that a change is never lost to a scanner.
 */
export function replaceFile(tmp: string, file: string, rename: (from: string, to: string) => void = fs.renameSync, wait: (ms: number) => void = pause) {
  for (let tries = 0; ; tries++) {
    try {
      return rename(tmp, file);
    } catch (e) {
      if (!BUSY.has((e as NodeJS.ErrnoException).code ?? "")) throw e;
      if (tries >= 10) break;
      wait(20 + tries * 25);
    }
  }
  fs.copyFileSync(tmp, file);
  fs.rmSync(tmp, { force: true });
}

export function readJson(file: string): { exists: boolean; value: unknown } {
  if (!fs.existsSync(file)) return { exists: false, value: undefined };
  try {
    return { exists: true, value: JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch {
    return { exists: true, value: undefined };
  }
}
