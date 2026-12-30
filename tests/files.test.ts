// Saving a file while Windows holds it for a moment (a virus scanner, the indexer): try again, then write in place.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { replaceFile, writeAtomic } from "../electron/files";

const busy = (code: string) => Object.assign(new Error(code), { code });
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "opc-files-"));

describe("replaceFile", () => {
  it("tries again while the file is held, and then succeeds", () => {
    const d = dir(), tmp = path.join(d, "a.tmp"), file = path.join(d, "a.json");
    fs.writeFileSync(tmp, "new"); fs.writeFileSync(file, "old");
    let calls = 0; const waits: number[] = [];
    replaceFile(tmp, file, (from, to) => { if (++calls < 4) throw busy("EPERM"); fs.renameSync(from, to); }, (ms) => waits.push(ms));
    expect(calls).toBe(4);
    expect(waits.length).toBe(3);
    expect(fs.readFileSync(file, "utf8")).toBe("new");
    expect(fs.existsSync(tmp)).toBe(false);
  });
  it("writes over the file in place when the rename never gets through", () => {
    const d = dir(), tmp = path.join(d, "a.tmp"), file = path.join(d, "a.json");
    fs.writeFileSync(tmp, "new"); fs.writeFileSync(file, "old");
    let calls = 0;
    replaceFile(tmp, file, () => { calls++; throw busy("EBUSY"); }, () => {});
    expect(calls).toBe(11);
    expect(fs.readFileSync(file, "utf8")).toBe("new");
    expect(fs.existsSync(tmp)).toBe(false);
  });
  it("passes on any other error at once", () => {
    const d = dir(), tmp = path.join(d, "a.tmp"), file = path.join(d, "a.json");
    fs.writeFileSync(tmp, "new");
    let calls = 0;
    expect(() => replaceFile(tmp, file, () => { calls++; throw busy("ENOSPC"); }, () => {})).toThrow("ENOSPC");
    expect(calls).toBe(1);
  });
});

describe("writeAtomic", () => {
  it("saves even when the backup cannot be written", () => {
    const d = dir(), file = path.join(d, "team.json");
    fs.writeFileSync(file, "old");
    writeAtomic(file, "new", path.join(d, "no-such-folder", "team.bak"));
    expect(fs.readFileSync(file, "utf8")).toBe("new");
  });
});
