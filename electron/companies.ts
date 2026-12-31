// The companies on this computer (spec section 42): companies.json in the app's data folder, and one folder a company.
// The first company's files are in the data folder itself; every other company has companies/<id>/.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { MAIN_COMPANY, addCompany, companyFolder, firstTheme, isTheme, markCompany, nameCompany, openCompany, readCompanies, removeCompany, type CompanyList, type Listed, type Theme } from "../shared/workforce/companies";
import { writeAtomic } from "./files";

const ON_PROFILE = "open-on-profile";

/** What a new company takes from the open one when asked: nothing of the company, only what the person set up on this computer. */
const DEVICE_KEEPS = ["baseUrls", "defaultModel", "runOnThisDevice", "keepInBackground", "agentsLearn"] as const;

export class Companies {
  private file: string;
  list: CompanyList;

  constructor(private root: string, now = new Date().toISOString()) {
    this.file = path.join(root, "companies.json");
    let value: unknown;
    try {
      value = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      value = undefined;
    }
    this.list = readCompanies(value, now);
    // A company whose folder is gone cannot be opened: fall back to the first one.
    if (this.list.active !== MAIN_COMPANY && !fs.existsSync(this.dir(this.list.active))) this.list = { ...this.list, active: MAIN_COMPANY };
  }

  dir = (id: string) => path.join(this.root, companyFolder(id));
  /** The folder of the open company: every store of the app reads and writes here. */
  activeDir = () => this.dir(this.list.active);

  private save(next: CompanyList) {
    writeAtomic(this.file, JSON.stringify(next, null, 1));
    this.list = next;
  }

  /** The app's theme, the same for every company (spec section 55). The first time it is found in the companies and written down. */
  theme(): Theme {
    if (this.list.theme) return this.list.theme;
    const theme = firstTheme(this.list, (id) => {
      try {
        return (JSON.parse(fs.readFileSync(path.join(this.dir(id), "planner.json"), "utf8")) as { settings?: { theme?: unknown } }).settings?.theme;
      } catch {
        return undefined; // A company without a planner file yet.
      }
    });
    this.setTheme(theme);
    return theme;
  }

  setTheme(theme: unknown) {
    if (!isTheme(theme) || theme === this.list.theme) return;
    const next = { ...this.list, theme };
    try {
      this.save(next);
    } catch {
      this.list = next; // It holds until the app closes; the next change is written again.
    }
  }

  /** The open company's name on Company Profile is the name it is listed under, and the sample in its team file is its mark. */
  sync(name: string, sample: string | undefined) {
    const next = nameCompany(markCompany(this.list, this.list.active, sample, name), this.list.active, name);
    if (next !== this.list) this.save(next);
  }

  /** Adds a company with an empty folder. `keepSetup` copies the AI model keys and the default model of the open company.
   *  With `sample` the app fills it with that sample when it first opens. */
  add(name: unknown, keepSetup: boolean, sample?: string): Listed<string> {
    const id = randomBytes(6).toString("hex");
    const r = addCompany(this.list, name, id, new Date().toISOString(), sample);
    if (!r.ok) return r;
    const dir = this.dir(id);
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (keepSetup) this.copySetup(this.activeDir(), dir);
      this.save(r.value);
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      return { ok: false, error: "The company could not be added. Check that the disk is not full, then try again." };
    }
    return { ok: true, value: id };
  }

  /** Provider keys stay encrypted as they are: both files are read by the same person on the same computer. */
  private copySetup(from: string, to: string) {
    try {
      const secrets = JSON.parse(fs.readFileSync(path.join(from, "secrets.json"), "utf8")) as { items?: Record<string, string> };
      const items = Object.fromEntries(Object.entries(secrets.items ?? {}).filter(([name, v]) => name.startsWith("provider:") && typeof v === "string"));
      if (Object.keys(items).length) fs.writeFileSync(path.join(to, "secrets.json"), JSON.stringify({ v: 1, items }, null, 1), { mode: 0o600 });
    } catch {
      // No keys yet, or a file that cannot be read: the new company starts without keys.
    }
    try {
      const device = JSON.parse(fs.readFileSync(path.join(from, "device.json"), "utf8")) as Record<string, unknown>;
      const kept = Object.fromEntries(DEVICE_KEEPS.filter((k) => k in device).map((k) => [k, device[k]]));
      // The AI data notice is accepted again for the new company: `consent` is never copied.
      if (Object.keys(kept).length) fs.writeFileSync(path.join(to, "device.json"), JSON.stringify(kept, null, 1), { mode: 0o600 });
    } catch {
      // The new company starts with the app's defaults.
    }
  }

  open(id: string): Listed<undefined> {
    const r = openCompany(this.list, id);
    if (!r.ok) return r;
    if (id !== MAIN_COMPANY && !fs.existsSync(this.dir(id))) return { ok: false, error: "The files of this company are no longer on this computer." };
    try {
      this.save(r.value);
    } catch {
      return { ok: false, error: "The company could not be opened. Try again." };
    }
    try {
      fs.writeFileSync(path.join(this.dir(id), ON_PROFILE), "");
    } catch {
      // It opens where it always does.
    }
    return { ok: true, value: undefined };
  }

  /** True once after a company was chosen: the app then starts on its Company Profile (spec section 64). */
  takeProfile(): boolean {
    const mark = path.join(this.activeDir(), ON_PROFILE);
    if (!fs.existsSync(mark)) return false;
    fs.rmSync(mark, { force: true });
    return true;
  }

  /** Takes a company off the list. Its folder is not deleted: it moves to `removed companies`, so a mistake can be undone by hand. */
  remove(id: string): Listed<undefined> {
    const r = removeCompany(this.list, id);
    if (!r.ok) return r;
    try {
      const dir = this.dir(id);
      if (fs.existsSync(dir)) {
        const kept = path.join(this.root, "removed companies");
        fs.mkdirSync(kept, { recursive: true, mode: 0o700 });
        fs.renameSync(dir, path.join(kept, `${id}-${Date.now()}`));
      }
      this.save(r.value);
    } catch {
      return { ok: false, error: "The company could not be removed. Close any program that has its files open, then try again." };
    }
    return { ok: true, value: undefined };
  }
}
