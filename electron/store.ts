// The planner file: %APPDATA%\LahLah OPC\planner.json, with the previous save kept as planner.bak.json.
import fs from "node:fs";
import path from "node:path";
import { emptyData, readData } from "../shared/planner";
import type { PlannerData } from "../shared/types";

export class PlannerStore {
  readonly file: string;
  readonly backup: string;

  constructor(private dir: string) {
    this.file = path.join(dir, "planner.json");
    this.backup = path.join(dir, "planner.bak.json");
  }

  load(): { data: PlannerData; warning: string | null } {
    const main = this.tryRead(this.file);
    if (main.data) return { data: main.data, warning: null };
    if (main.exists) {
      // Never overwrite a file we could not read: keep it beside the new one.
      const kept = path.join(this.dir, `planner.unreadable-${Date.now()}.json`);
      fs.renameSync(this.file, kept);
    }
    const old = this.tryRead(this.backup);
    if (old.data) return { data: old.data, warning: "Your planner file could not be read, so the previous save was opened. The last change may be missing." };
    if (main.exists || old.exists) return { data: emptyData(), warning: `Your planner file could not be read. It was kept in ${this.dir}, and a new planner was started.` };
    return { data: emptyData(), warning: null };
  }

  save(data: PlannerData) {
    const json = JSON.stringify(readData(JSON.stringify(data)), null, 1);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeFileSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.backup);
    fs.renameSync(tmp, this.file);
  }

  private tryRead(file: string): { exists: boolean; data: PlannerData | null } {
    if (!fs.existsSync(file)) return { exists: false, data: null };
    try {
      return { exists: true, data: readData(fs.readFileSync(file, "utf8")) };
    } catch {
      return { exists: true, data: null };
    }
  }
}
