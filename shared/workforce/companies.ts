// Several companies in one app (spec section 42) and the company profile file (spec section 43).
// Pure rules: no file is read or written here.
import type { Settings } from "../types";
import { ABOUT_MAX, REVENUE_MAX, VISION_MAX, type Team } from "./types";

/** The first company. Its files are in the app's data folder itself, so an update moves nothing. */
export const MAIN_COMPANY = "main";
export const COMPANY_NAME_MAX = 80;
export const COMPANIES_MAX = 20;

/** `sample` is the id of the sample company it holds, left out when it holds none. */
export interface CompanyEntry { id: string; name: string; createdAt: string; sample?: string }
/** `theme` is the app's, the same for every company (spec section 55). Left out until the app has written it down. */
export interface CompanyList { v: 1; active: string; companies: CompanyEntry[]; theme?: Theme }
export type Theme = Settings["theme"];
export type Listed<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{4,32}$/.test(id);
export const isTheme = (v: unknown): v is Theme => v === "system" || v === "light" || v === "dark";
const validSample = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id);
const tidyName = (name: unknown) => (typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, COMPANY_NAME_MAX) : "");

/** The list when the app has never had one: only the first company. */
export const firstList = (now: string): CompanyList => ({ v: 1, active: MAIN_COMPANY, companies: [{ id: MAIN_COMPANY, name: "", createdAt: now }] });

/** Reads companies.json. Anything unreadable gives the first company alone; a bad entry is left out; the first company is always there. */
export function readCompanies(value: unknown, now: string): CompanyList {
  if (!isObj(value) || !Array.isArray(value.companies)) return firstList(now);
  const seen = new Set<string>();
  const companies: CompanyEntry[] = [];
  for (const raw of value.companies) {
    if (!isObj(raw) || !validId(raw.id) || seen.has(raw.id) || companies.length >= COMPANIES_MAX) continue;
    seen.add(raw.id);
    companies.push({ id: raw.id, name: tidyName(raw.name), createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now, ...(validSample(raw.sample) ? { sample: raw.sample } : {}) });
  }
  if (!seen.has(MAIN_COMPANY)) companies.unshift({ id: MAIN_COMPANY, name: "", createdAt: now });
  const active = typeof value.active === "string" && seen.has(value.active) ? value.active : MAIN_COMPANY;
  return { v: 1, active, companies, ...(isTheme(value.theme) ? { theme: value.theme } : {}) };
}

/** The app's theme at its first start. From the time when each company had its own (spec section 55): the open company's, or the
 *  first in the list that chose light or dark, otherwise System when a company saved it. With nothing saved it is Light (spec section 62). */
export function firstTheme(list: CompanyList, themeOf: (id: string) => unknown): Theme {
  const saved = [list.active, ...list.companies.map((c) => c.id)].map(themeOf);
  const chosen = saved.find((t) => t === "light" || t === "dark") as Theme | undefined;
  return chosen ?? (saved.includes("system") ? "system" : "light");
}
/** What the button in the top bar sets: the other one of light and dark. */
export const otherTheme = (theme: Theme, systemIsDark: boolean): Theme => ((theme === "system" ? systemIsDark : theme === "dark") ? "light" : "dark");

/** Where a company's files are, under the app's data folder. "" is the data folder itself. */
export const companyFolder = (id: string) => (id === MAIN_COMPANY ? "" : `companies/${id}`);

/** The name a company is listed under. */
export const companyLabel = (entry: CompanyEntry) => entry.name || (entry.id === MAIN_COMPANY ? "My company" : "Company");

const taken = (list: CompanyList, name: string, but?: string) =>
  list.companies.some((c) => c.id !== but && companyLabel(c).toLowerCase() === name.toLowerCase());

/** With `sample` the company is a sample from the menu: its name may be in use already. */
export function addCompany(list: CompanyList, name: unknown, id: string, now: string, sample?: string): Listed<CompanyList> {
  const clean = tidyName(name);
  if (!clean) return { ok: false, error: "Give the company a name." };
  if (list.companies.length >= COMPANIES_MAX) return { ok: false, error: `There is room for ${COMPANIES_MAX} companies.` };
  if (!sample && taken(list, clean)) return { ok: false, error: "A company with this name is already here." };
  if (!validId(id) || list.companies.some((c) => c.id === id)) return { ok: false, error: "The company could not be added. Try again." };
  return { ok: true, value: { ...list, companies: [...list.companies, { id, name: clean, createdAt: now, ...(sample ? { sample } : {}) }] } };
}

/** Keeps the listed name in step with the name on Company Profile. A blank name changes nothing. */
export function nameCompany(list: CompanyList, id: string, name: unknown): CompanyList {
  const clean = tidyName(name);
  if (!clean || !list.companies.some((c) => c.id === id && c.name !== clean)) return list;
  return { ...list, companies: list.companies.map((c) => (c.id === id ? { ...c, name: clean } : c)) };
}

/** Keeps the mark of a sample in step with the team file. When the sample was cleared, the name it gave goes too, unless the profile has one. */
export function markCompany(list: CompanyList, id: string, sample: string | undefined, name: string): CompanyList {
  const entry = list.companies.find((c) => c.id === id);
  if (!entry || entry.sample === sample) return list;
  const { sample: _had, ...rest } = entry;
  const next: CompanyEntry = sample ? { ...rest, sample } : { ...rest, name: tidyName(name) };
  return { ...list, companies: list.companies.map((c) => (c.id === id ? next : c)) };
}

/** The company that holds a sample: the first one with its mark. */
export const sampleEntry = <T extends { sample?: string }>(companies: T[], sample: string): T | undefined => companies.find((c) => c.sample === sample);

/** The companies under "Your companies" in the menu: all but the ones that its sample rows open. */
export const ownCompanies = <T extends { id: string; sample?: string }>(companies: T[], samples: string[]): T[] =>
  companies.filter((c) => !c.sample || !samples.includes(c.sample) || sampleEntry(companies, c.sample)?.id !== c.id);

export function openCompany(list: CompanyList, id: string): Listed<CompanyList> {
  if (!list.companies.some((c) => c.id === id)) return { ok: false, error: "This company is no longer here." };
  return { ok: true, value: { ...list, active: id } };
}

/** The open company and the first company stay. */
export function removeCompany(list: CompanyList, id: string): Listed<CompanyList> {
  if (!list.companies.some((c) => c.id === id)) return { ok: false, error: "This company is no longer here." };
  if (id === list.active) return { ok: false, error: "This company is open. Open another company first, then remove it." };
  if (id === MAIN_COMPANY) return { ok: false, error: "The first company cannot be removed." };
  return { ok: true, value: { ...list, companies: list.companies.filter((c) => c.id !== id) } };
}

// ---- the company profile file (spec section 43) ----

export const PROFILE_SCHEMA = "lahlah.company/1";
export type CompanyProfile = Team["company"];
export interface ProfileFile { schema: typeof PROFILE_SCHEMA; exportedAt: string; app: string; company: CompanyProfile }

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** The text of a company profile file: the five fields of Company Profile, and nothing else of the company. */
export function profileFileText(company: CompanyProfile, now: string, app: string): string {
  const out: CompanyProfile = { name: text(company.name, 200), mission: text(company.mission, 2000) };
  const vision = text(company.vision, VISION_MAX);
  const revenueModel = text(company.revenueModel, REVENUE_MAX);
  const about = text(company.about, ABOUT_MAX);
  if (vision) out.vision = vision;
  if (revenueModel) out.revenueModel = revenueModel;
  if (about) out.about = about;
  const file: ProfileFile = { schema: PROFILE_SCHEMA, exportedAt: now, app, company: out };
  return JSON.stringify(file, null, 2) + "\n";
}

/** Reads a company profile file. A team file is accepted too: its `company` part is the profile. */
export function readProfileFile(json: string): Listed<CompanyProfile> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: "This file is not valid JSON." };
  }
  if (!isObj(raw) || typeof raw.schema !== "string") return { ok: false, error: "This is not a company profile file." };
  const kind = raw.schema.split("/")[0];
  if (kind !== "lahlah.company" && kind !== "lahlah.workforce") return { ok: false, error: "This is not a company profile file." };
  if (kind === "lahlah.company" && raw.schema !== PROFILE_SCHEMA) return { ok: false, error: "This company profile file is from a newer version of LahLah OPC. Update the app, then import it." };
  if (!isObj(raw.company)) return { ok: false, error: "This file has no company profile." };
  const c = raw.company;
  const company: CompanyProfile = { name: text(c.name, 200), mission: text(c.mission, 2000) };
  const vision = text(c.vision, VISION_MAX);
  const revenueModel = text(c.revenueModel, REVENUE_MAX);
  const about = text(c.about, ABOUT_MAX);
  if (vision) company.vision = vision;
  if (revenueModel) company.revenueModel = revenueModel;
  if (about) company.about = about;
  if (!company.name && !company.mission && !vision && !revenueModel && !about) return { ok: false, error: "The company profile in this file is empty." };
  return { ok: true, value: company };
}

/** A file name for the export: the company's name in plain letters, or "company". */
export const profileFileName = (company: CompanyProfile) =>
  `${company.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "company"}-profile.json`;
