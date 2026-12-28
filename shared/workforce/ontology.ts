// Company Ontology (spec section 26): the company described in pages of Markdown. Every agent knows which pages there
// are and opens the ones its task touches. Only the CEO writes it.
import { searchKnowledge } from "./knowledge";
import { cut, type OntologyPage, type Team } from "./types";

export const ONTOLOGY_MAX = 40, ONTOLOGY_TEXT_MAX = 20_000, ONTOLOGY_TITLE_MAX = 80, SUMMARY_MAX = 120;
export const ONTOLOGY_INTRO = "The company in pages. Open one with ontology_read, or look through all of them with ontology_search, when the task touches it.";

export const cleanTitle = (v: unknown) => cut((typeof v === "string" ? v : "").replace(/\s+/g, " ").trim(), ONTOLOGY_TITLE_MAX);
export const cleanPageText = (v: unknown) => cut(typeof v === "string" ? v.replace(/\r\n?/g, "\n") : "", ONTOLOGY_TEXT_MAX);
const sameTitle = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A page that cannot be read, or whose title is there already, is skipped instead of refusing the file. */
export function readOntology(raw: unknown): OntologyPage[] {
  const out: OntologyPage[] = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id) continue;
    const title = cleanTitle(p.title);
    if (!title || out.some((x) => x.id === p.id || sameTitle(x.title, title)) || out.length >= ONTOLOGY_MAX) continue;
    out.push({ ...p, id: p.id, title, text: cleanPageText(p.text), updatedAt: typeof p.updatedAt === "string" && p.updatedAt ? p.updatedAt : new Date().toISOString() });
  }
  return out;
}
/** A team without pages is written without the key, as an older app wrote it. */
export function withOntology<T extends { ontology?: OntologyPage[] }>(team: T, pages: OntologyPage[]): T {
  const { ontology: _ontology, ...rest } = team;
  return { ...rest, ...(pages.length ? { ontology: pages } : {}) } as T;
}

/** The first line of the text that is not empty and not a heading, cut to 120 characters. */
export function pageSummary(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#")) ?? "";
  return cut(line, SUMMARY_MAX);
}
export const pageLine = (p: OntologyPage) => { const s = pageSummary(p.text); return s ? `- ${p.title}: ${s}` : `- ${p.title}`; };
/** The part of the prompt. Empty when there is no page. */
export function ontologyText(team: Team): string {
  const pages = team.ontology ?? [];
  return pages.length ? [`## Company ontology\n${ONTOLOGY_INTRO}`, ...pages.map(pageLine)].join("\n") : "";
}

/** The page with this title, without regard to case; else the first whose title contains it. */
export const findPage = (pages: OntologyPage[], title: string): OntologyPage | undefined => {
  const key = title.replace(/\s+/g, " ").trim().toLowerCase();
  return key ? pages.find((p) => p.title.toLowerCase() === key) ?? pages.find((p) => p.title.toLowerCase().includes(key)) : undefined;
};
/** What ontology_read answers. */
export function readPage(pages: OntologyPage[], title: string): { ok: boolean; text: string } {
  const page = findPage(pages, title);
  return page ? { ok: true, text: page.text.trim() || "This page is empty." } : { ok: false, text: `No page with that title. The pages are: ${pages.map((p) => p.title).join(", ")}.` };
}
/** What ontology_search answers: up to 5 passages with their titles, the best first. */
export function searchPages(pages: OntologyPage[], query: string): string {
  const hits = searchKnowledge(pages, query);
  return hits.length ? hits.map((h) => `## ${h.title}\n${h.text}`).join("\n\n") : "Nothing in the company ontology matches.";
}

/** The starters "Add page" offers, each with a few headings to fill in. */
export const STARTERS: { title: string; text: string }[] = [
  ["Customers", ["Who they are", "What they need from us", "How they find us", "What they complain about"]],
  ["Suppliers", ["Who supplies what", "Terms and lead times", "Who to contact", "What we do when one fails"]],
  ["Products and Services", ["What we sell", "Prices", "What is included", "What we do not do"]],
  ["Processes", ["From order to delivery", "Who does each step", "Where it goes wrong", "How we check the work"]],
  ["Policies", ["Refunds and complaints", "Privacy and data", "Money and approvals", "What needs the CEO's yes"]],
  ["People and Roles", ["Who does what", "Who decides what", "Who covers for whom"]],
  ["Glossary", ["Words we use", "Short forms", "Names of our systems"]],
].map(([title, heads]) => ({ title: title as string, text: `# ${title}\n\n${(heads as string[]).map((h) => `## ${h}\n\n`).join("")}` }));
/** The starters that are not there yet. */
export const startersLeft = (pages: OntologyPage[]) => STARTERS.filter((s) => !pages.some((p) => sameTitle(p.title, s.title)));
/** The title of a page that a Markdown file becomes: the file name without `.md`. */
export const titleOfFile = (name: string) => cleanTitle(name.replace(/^.*[\\/]/, "").replace(/\.(md|markdown|txt)$/i, ""));
/** The file a page is saved as. */
export const fileOfPage = (title: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "") || "Page"}.md`;
