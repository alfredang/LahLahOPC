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
  if (backup && fs.existsSync(file)) fs.copyFileSync(file, backup);
  fs.renameSync(tmp, file);
}

export function readJson(file: string): { exists: boolean; value: unknown } {
  if (!fs.existsSync(file)) return { exists: false, value: undefined };
  try {
    return { exists: true, value: JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch {
    return { exists: true, value: undefined };
  }
}
