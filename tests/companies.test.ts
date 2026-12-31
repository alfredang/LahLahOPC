// Several companies in one app (spec section 42) and the company profile file (section 43).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Companies } from "../electron/companies";
import { MAIN_COMPANY, PROFILE_SCHEMA, addCompany, companyFolder, companyLabel, firstList, firstTheme, markCompany, nameCompany, openCompany, otherTheme, ownCompanies, profileFileName, profileFileText, readCompanies, readProfileFile, removeCompany, sampleEntry } from "../shared/workforce/companies";
import { emptyTeam, serializeTeam } from "../shared/workforce/team";

const NOW = "2026-12-30T08:00:00.000Z";
const dirs: string[] = [];
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-companies-"));
  dirs.push(d);
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe("the list of companies", () => {
  it("starts with the first company alone, whose files are in the data folder itself", () => {
    const list = readCompanies(undefined, NOW);
    expect(list).toEqual(firstList(NOW));
    expect(list.active).toBe(MAIN_COMPANY);
    expect(companyFolder(MAIN_COMPANY)).toBe("");
    expect(companyFolder("ab12cd34")).toBe("companies/ab12cd34");
    expect(companyLabel(list.companies[0])).toBe("My company");
  });

  it("leaves out a bad entry, keeps the first company, and falls back when the open one is unknown", () => {
    const list = readCompanies({ active: "gone", companies: [{ id: "ab12cd34", name: " Sunrise  Bakes " }, { id: "../etc", name: "x" }, { id: "ab12cd34", name: "twice" }, 7] }, NOW);
    expect(list.companies.map((c) => c.id)).toEqual([MAIN_COMPANY, "ab12cd34"]);
    expect(list.companies[1].name).toBe("Sunrise Bakes");
    expect(list.active).toBe(MAIN_COMPANY);
  });

  it("adds a company by name, and refuses a blank or a taken name", () => {
    let list = nameCompany(firstList(NOW), MAIN_COMPANY, "Kopi Kaki Co.");
    const added = addCompany(list, "  Sunrise Bakes ", "ab12cd34", NOW);
    expect(added.ok && added.value.companies[1]).toEqual({ id: "ab12cd34", name: "Sunrise Bakes", createdAt: NOW });
    if (!added.ok) return;
    list = added.value;
    expect(list.active).toBe(MAIN_COMPANY);
    expect(addCompany(list, "   ", "ef56ab78", NOW)).toEqual({ ok: false, error: "Give the company a name." });
    expect(addCompany(list, "sunrise bakes", "ef56ab78", NOW)).toEqual({ ok: false, error: "A company with this name is already here." });
    expect(addCompany(list, "kopi kaki co.", "ef56ab78", NOW).ok).toBe(false);
    expect(addCompany(list, "Another", "ab12cd34", NOW).ok).toBe(false);
  });

  it("opens a listed company only, and never removes the open one or the first one", () => {
    const added = addCompany(firstList(NOW), "Sunrise Bakes", "ab12cd34", NOW);
    if (!added.ok) throw new Error("not added");
    expect(openCompany(added.value, "nope").ok).toBe(false);
    const opened = openCompany(added.value, "ab12cd34");
    if (!opened.ok) throw new Error("not opened");
    expect(opened.value.active).toBe("ab12cd34");
    expect(removeCompany(opened.value, "ab12cd34")).toEqual({ ok: false, error: "This company is open. Open another company first, then remove it." });
    expect(removeCompany(opened.value, MAIN_COMPANY)).toEqual({ ok: false, error: "The first company cannot be removed." });
    const removed = removeCompany(added.value, "ab12cd34");
    expect(removed.ok && removed.value.companies.map((c) => c.id)).toEqual([MAIN_COMPANY]);
  });

  it("a blank name on Company Profile does not rename the company in the list", () => {
    const list = nameCompany(firstList(NOW), MAIN_COMPANY, "Kopi Kaki Co.");
    expect(nameCompany(list, MAIN_COMPANY, "  ")).toBe(list);
    expect(nameCompany(list, MAIN_COMPANY, "Kopi Kaki Co.")).toBe(list);
  });
});

describe("sample companies in the menu", () => {
  const IDS = ["kopi-kakis", "drama-mama"];

  it("adds a sample beside an own company of the same name, and finds it again by its mark", () => {
    const mine = nameCompany(firstList(NOW), MAIN_COMPANY, "Kopi Kaki Co.");
    const added = addCompany(mine, "Kopi Kaki Co.", "ab12cd34", NOW, "kopi-kakis");
    if (!added.ok) throw new Error(added.error);
    expect(added.value.companies[1]).toEqual({ id: "ab12cd34", name: "Kopi Kaki Co.", createdAt: NOW, sample: "kopi-kakis" });
    expect(sampleEntry(added.value.companies, "kopi-kakis")?.id).toBe("ab12cd34");
    expect(sampleEntry(added.value.companies, "drama-mama")).toBeUndefined();
    expect(ownCompanies(added.value.companies, IDS).map((c) => c.id)).toEqual([MAIN_COMPANY]);
    expect(readCompanies(JSON.parse(JSON.stringify(added.value)), NOW)).toEqual(added.value);
  });

  it("marks a sample loaded in place, and takes the mark and its name away when it is cleared", () => {
    const named = nameCompany(firstList(NOW), MAIN_COMPANY, "Kopi Kaki Co.");
    const marked = markCompany(named, MAIN_COMPANY, "kopi-kakis", "Kopi Kaki Co.");
    expect(ownCompanies(marked.companies, IDS)).toEqual([]);
    expect(markCompany(marked, MAIN_COMPANY, "kopi-kakis", "Kopi Kaki Co.")).toBe(marked);
    const cleared = markCompany(marked, MAIN_COMPANY, undefined, "");
    expect(cleared.companies).toEqual([{ id: MAIN_COMPANY, name: "", createdAt: NOW }]);
    expect(companyLabel(cleared.companies[0])).toBe("My company");
    expect(markCompany(marked, MAIN_COMPANY, undefined, "Sunrise Bakes").companies[0].name).toBe("Sunrise Bakes");
    expect(markCompany(named, MAIN_COMPANY, undefined, "")).toBe(named);
  });

  it("keeps every company within reach: a second one with the same mark, and one with an unknown mark, are own companies", () => {
    const companies = [{ id: "a", sample: "kopi-kakis" }, { id: "b", sample: "kopi-kakis" }, { id: "c", sample: "old-sample" }, { id: "d" }];
    expect(ownCompanies(companies, IDS).map((c) => c.id)).toEqual(["b", "c", "d"]);
  });
});

describe("the companies on disk", () => {
  it("a new company gets its own folder, and with the setup only the provider keys and the device choices", () => {
    const root = temp();
    fs.writeFileSync(path.join(root, "secrets.json"), JSON.stringify({ v: 1, items: { "provider:openai": "QUJD", "connector:c1": "REVG", "webhook:w1": "R0hJ" } }));
    fs.writeFileSync(path.join(root, "device.json"), JSON.stringify({ consent: true, consentAt: NOW, defaultModel: { provider: "openai", model: "m" }, boardCards: ["x"], channels: { a: 1 }, agentsLearn: false }));
    const companies = new Companies(root, NOW);
    expect(companies.activeDir()).toBe(root);
    const added = companies.add("Sunrise Bakes", true);
    if (!added.ok) throw new Error(added.error);
    const dir = companies.dir(added.value);
    expect(dir).toBe(path.join(root, "companies", added.value));
    expect(JSON.parse(fs.readFileSync(path.join(dir, "secrets.json"), "utf8")).items).toEqual({ "provider:openai": "QUJD" });
    expect(JSON.parse(fs.readFileSync(path.join(dir, "device.json"), "utf8"))).toEqual({ defaultModel: { provider: "openai", model: "m" }, agentsLearn: false });
    expect(fs.existsSync(path.join(dir, "workforce.json"))).toBe(false);

    const bare = companies.add("Third", false);
    if (!bare.ok) throw new Error(bare.error);
    expect(fs.readdirSync(companies.dir(bare.value))).toEqual([]);
  });

  it("opening is remembered for the next start, and a removed company's files are kept aside", () => {
    const root = temp();
    const companies = new Companies(root, NOW);
    const added = companies.add("Sunrise Bakes", false);
    if (!added.ok) throw new Error(added.error);
    fs.writeFileSync(path.join(companies.dir(added.value), "workforce.json"), "{}");
    expect(companies.open(added.value).ok).toBe(true);
    const again = new Companies(root, NOW);
    expect(again.list.active).toBe(added.value);
    expect(again.activeDir()).toBe(path.join(root, "companies", added.value));
    expect(again.remove(added.value).ok).toBe(false);
    expect(again.open(MAIN_COMPANY).ok).toBe(true);
    expect(again.remove(added.value).ok).toBe(true);
    expect(fs.existsSync(path.join(root, "companies", added.value))).toBe(false);
    const kept = fs.readdirSync(path.join(root, "removed companies"));
    expect(kept).toHaveLength(1);
    expect(fs.existsSync(path.join(root, "removed companies", kept[0], "workforce.json"))).toBe(true);
    expect(new Companies(root, NOW).list.companies.map((c) => c.id)).toEqual([MAIN_COMPANY]);
  });

  it("opens the first company when the open one's folder is gone", () => {
    const root = temp();
    fs.writeFileSync(path.join(root, "companies.json"), JSON.stringify({ v: 1, active: "ab12cd34", companies: [{ id: "main", name: "A" }, { id: "ab12cd34", name: "B" }] }));
    expect(new Companies(root, NOW).activeDir()).toBe(root);
  });
});

describe("spec section 55: one theme for the whole app", () => {
  const list = (active: string, theme?: unknown) => readCompanies({ active, theme, companies: [{ id: "main" }, { id: "ab12cd34" }] }, NOW);
  it("takes the first theme from the companies of an older app, and any other value counts as missing", () => {
    const from = (themes: Record<string, unknown>, active = "ab12cd34") => firstTheme(list(active), (id) => themes[id]);
    expect(from({ main: "light", ab12cd34: "system" })).toBe("light");
    expect(from({ main: "light", ab12cd34: "dark" })).toBe("dark");
    expect(from({ main: "system", ab12cd34: "system" })).toBe("system");
    // Spec section 62: nothing saved is Light, and so is a value that is no theme.
    expect(from({ ab12cd34: 7 })).toBe("light");
    expect(from({})).toBe("light");
    expect(from({ main: "system" })).toBe("system");
    expect(list("main", "dark").theme).toBe("dark");
    expect("theme" in list("main", "blue")).toBe(false);
  });
  it("switches to the other one of light and dark", () => {
    expect([otherTheme("dark", false), otherTheme("light", true), otherTheme("system", true), otherTheme("system", false)]).toEqual(["light", "dark", "light", "dark"]);
  });
  it("is written down at the first start and stays whichever company is opened, added or removed", () => {
    const root = temp(), planner = (dir: string, theme: string) => fs.writeFileSync(path.join(dir, "planner.json"), JSON.stringify({ settings: { theme } }));
    planner(root, "light");
    const companies = new Companies(root, NOW);
    const added = companies.add("Drama", false, "drama-mama");
    if (!added.ok) throw new Error(added.error);
    planner(companies.dir(added.value), "system");
    companies.open(added.value);
    expect(new Companies(root, NOW).theme()).toBe("light");
    expect(JSON.parse(fs.readFileSync(path.join(root, "companies.json"), "utf8")).theme).toBe("light");
    const again = new Companies(root, NOW);
    again.setTheme("dark");
    again.setTheme("blue");
    again.sync("Drama Two", undefined);
    again.open(MAIN_COMPANY);
    again.remove(added.value);
    expect(new Companies(root, NOW).theme()).toBe("dark");
  });
  it("is Light in a new app, and System in an older app where every company followed the system", () => {
    expect(new Companies(temp(), NOW).theme()).toBe("light");
    const root = temp();
    fs.writeFileSync(path.join(root, "planner.json"), JSON.stringify({ settings: { theme: "system" } }));
    expect(new Companies(root, NOW).theme()).toBe("system");
  });
});

describe("the company profile file", () => {
  const company = { name: "Kopi Kaki Co.", mission: "Good kopi for the office crowd.", vision: "A kopi bar in every MRT station.", revenueModel: "Cups sold at the bar, and monthly office subscriptions.", about: "We sell kopi." };

  it("holds the five fields and nothing else of the company, and reads back the same", () => {
    const text = profileFileText(company, NOW, "LahLah OPC 4.18.0");
    expect(JSON.parse(text)).toEqual({ schema: PROFILE_SCHEMA, exportedAt: NOW, app: "LahLah OPC 4.18.0", company });
    expect(readProfileFile(text)).toEqual({ ok: true, value: company });
    expect(profileFileName(company)).toBe("Kopi-Kaki-Co-profile.json");
    expect(profileFileName({ name: "", mission: "" })).toBe("company-profile.json");
  });

  it("leaves out an empty field, and cuts a field that is too long", () => {
    const text = profileFileText({ name: "A", mission: "", vision: "  ", revenueModel: "x".repeat(2500) }, NOW, "t");
    const file = JSON.parse(text);
    expect(Object.keys(file.company)).toEqual(["name", "mission", "revenueModel"]);
    expect(file.company.revenueModel).toHaveLength(2000);
  });

  it("takes the profile out of a team file too", () => {
    const team = { ...emptyTeam(), company: { name: "Drama Mama", mission: "Micro dramas.", revenueModel: "Ads and brand deals." } };
    expect(readProfileFile(serializeTeam(team))).toEqual({ ok: true, value: { name: "Drama Mama", mission: "Micro dramas.", revenueModel: "Ads and brand deals." } });
  });

  it("refuses what is not a profile, with the reason", () => {
    expect(readProfileFile("not json")).toEqual({ ok: false, error: "This file is not valid JSON." });
    expect(readProfileFile("[]")).toEqual({ ok: false, error: "This is not a company profile file." });
    expect(readProfileFile(JSON.stringify({ schema: "something/1", company: company }))).toEqual({ ok: false, error: "This is not a company profile file." });
    expect(readProfileFile(JSON.stringify({ schema: "lahlah.company/2", company })).ok).toBe(false);
    expect(readProfileFile(JSON.stringify({ schema: PROFILE_SCHEMA }))).toEqual({ ok: false, error: "This file has no company profile." });
    expect(readProfileFile(JSON.stringify({ schema: PROFILE_SCHEMA, company: { name: " ", mission: 4 } }))).toEqual({ ok: false, error: "The company profile in this file is empty." });
  });
});
