// The ontology intake (spec section 26): another app of the same owner hands a page to the Company Ontology with
// lahlahopc://ontology/add?title=…&text=…&from=…&key=…. This app keeps no token, so it verifies no key: every page
// that arrives is shown to the CEO, who says Add or Don't add. Any app or web page can open the address.
import { ONTOLOGY_MAX, ONTOLOGY_TEXT_MAX, ONTOLOGY_TITLE_MAX, withOntology } from "./ontology";
import { cut, iso, type OntologyPage } from "./types";

export const INTAKE_SCHEME = "lahlahopc", INTAKE_FROM_MAX = 60, INTAKE_PREVIEW_MAX = 2_000;
export const INTAKE_QUESTION = "Add this page to the Company Ontology?";
export const INTAKE_REPLACES = "A page with this title is there. Its text is replaced.";

/** What the address asks for, cleaned and cut to the limits of a page. The key is not kept: this app has nothing to check it against. */
export type IntakeRequest = { title: string; text: string; from: string };
export type IntakeOutcome = { kind: "added" | "updated"; title: string } | { kind: "full" | "noTitle" | "noText" };

const oneLine = (v: string, max: number) => cut(v.replace(/\s+/g, " ").trim(), max).trim();
/** A text as a page keeps it: line ends are \n, nothing empty at either end, at most 20 000 characters. */
export const intakeText = (v: string) => cut(v.replace(/\r\n?/g, "\n").trim(), ONTOLOGY_TEXT_MAX);

/** The request in an address, or null when the address is not the intake: another scheme, host or path is ignored. */
export function readIntake(address: unknown): IntakeRequest | null {
  if (typeof address !== "string") return null;
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?/i.exec(address.trim());
  if (!m || m[1].toLowerCase() !== INTAKE_SCHEME || m[2].toLowerCase() !== "ontology" || (m[3] !== "/add" && m[3] !== "/add/")) return null;
  // Of a parameter given twice the first counts. A + is a +: the query is percent-encoded.
  const value = (name: string) => {
    for (const part of (m[4] ?? "").split("&")) {
      const at = part.indexOf("="), key = at < 0 ? part : part.slice(0, at);
      try {
        if (decodeURIComponent(key) === name) return at < 0 ? "" : decodeURIComponent(part.slice(at + 1));
      } catch {
        return "";
      }
    }
    return "";
  };
  return { title: oneLine(value("title"), ONTOLOGY_TITLE_MAX), text: intakeText(value("text")), from: oneLine(value("from"), INTAKE_FROM_MAX) };
}

/** The address among the words a second copy of the app was started with (Windows hands it over so). */
export const intakeIn = (argv: readonly string[]): string | undefined => argv.find((a) => a.toLowerCase().startsWith(`${INTAKE_SCHEME}://`));

/**
 * Puts a request into the pages: a page with that title (without regard to case) gets the new text and keeps its id and
 * its title; otherwise a new page goes to the end, unless there are 40 already. Nothing changes on a failure.
 */
export function placeIntake(request: IntakeRequest, pages: OntologyPage[], id: string, at = iso()): { pages: OntologyPage[]; outcome: IntakeOutcome } {
  if (!request.title) return { pages, outcome: { kind: "noTitle" } };
  if (!request.text) return { pages, outcome: { kind: "noText" } };
  const there = pages.find((p) => p.title.toLowerCase() === request.title.toLowerCase());
  if (there) return { pages: pages.map((p) => (p === there ? { ...p, text: request.text, updatedAt: at } : p)), outcome: { kind: "updated", title: there.title } };
  if (pages.length >= ONTOLOGY_MAX) return { pages, outcome: { kind: "full" } };
  return { pages: [...pages, { id, title: request.title, text: request.text, updatedAt: at }], outcome: { kind: "added", title: request.title } };
}
/** The team with the request placed, and what became of it. */
export function intakeInto<T extends { ontology?: OntologyPage[] }>(team: T, request: IntakeRequest, id: string, at = iso()): { team: T; outcome: IntakeOutcome } {
  const placed = placeIntake(request, team.ontology ?? [], id, at);
  return { team: intakeSaved(placed.outcome) ? withOntology(team, placed.pages) : team, outcome: placed.outcome };
}

export const intakeSaved = (o: IntakeOutcome): o is { kind: "added" | "updated"; title: string } => o.kind === "added" || o.kind === "updated";
/** What the CEO is told. */
export function intakeMessage(o: IntakeOutcome): string {
  switch (o.kind) {
    case "added": return `Added to Company Ontology: ${o.title}`;
    case "updated": return `Updated in Company Ontology: ${o.title}`;
    case "full": return `Nothing was added. The ontology has ${ONTOLOGY_MAX} pages, the most there can be. Delete a page first.`;
    case "noTitle": return "Nothing was added. The page has no title.";
    case "noText": return "Nothing was added. The page has no text.";
  }
}
/** How the question names the sender, which is not proven. */
export const intakeSender = (r: IntakeRequest) => (r.from ? `From ${r.from} (not verified)` : "Sender not verified");
/** What of the text the question shows. */
export const intakePreview = (r: IntakeRequest) => (r.text.length > INTAKE_PREVIEW_MAX ? `${r.text.slice(0, INTAKE_PREVIEW_MAX)}…` : r.text);
/** The question as the system's own dialog shows it: the title, the sender, what is replaced, then the text. */
export function intakeDetail(r: IntakeRequest, pages: OntologyPage[]): string {
  const replaces = pages.some((p) => p.title.toLowerCase() === r.title.toLowerCase());
  return [r.title, intakeSender(r), ...(replaces ? [INTAKE_REPLACES] : []), "", intakePreview(r)].join("\n");
}
