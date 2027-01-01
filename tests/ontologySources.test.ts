// Spec section 78: a scan also reads the calendar, meeting documents, accounting records and the team's own work.
// Everything here is made up: the connectors are objects in memory and the model is a stub.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import { Engine } from "../shared/workforce/engine";
import type { McpSource } from "../shared/workforce/mcp";
import {
  EVERY_CRON, SCAN, SCAN_JOB_ID, SCAN_JOB_NAME, SCAN_LIMITS, SCAN_TOOLS, ScanSession, calendarWindow, connectorsFor, documentLines, documentQuery, finishedWork, goesOnFrom, jobReport, lookCut, notATool,
  onlyNew, readScans, readSources, recordLines, scanAllows, scanSummary, scanSystemPrompt, sourceTool, sourcesWords, withScans, type ScanRecord, type ScanSources, type ScanStanding,
} from "../shared/workforce/ontologyScan";
import { emptyTeam, newConnector, newMember, readTeam, serializeTeam } from "../shared/workforce/team";
import type { Run, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, type Stub } from "./stub";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const ZONE = "Asia/Singapore", DAY = 86_400_000;
const ALL: ScanSources = {
  email: { connectorId: "m", connector: "Gmail", days: 90 }, calendar: { connectorId: "c", connector: "Google Calendar", days: 90 }, documents: { connectorId: "d", connector: "Google Drive", days: 90 },
  accounts: { connectorId: "q", connector: "QuickBooks" }, work: { days: 90 }, folders: ["Handbook"],
};
const noon = new Date("2027-01-01T04:00:00Z");
const before = (days: number, now = noon) => new Date(now.getTime() - days * DAY);
const args = (session: ScanSession, source: "calendar" | "documents" | "accounts", name: string, input: Record<string, unknown> = {}) => session.arguments(sourceTool(source, name)!, input);

describe("spec section 78: the tools", () => {
  it("test vector: with every source chosen the scan may use the tools of the two tables and no others", () => {
    const table = [
      "google_gmail_search", "google_gmail_read", "search_threads", "get_thread", "google_calendar_agenda", "list_events", "google_drive_search", "google_docs_read", "search_files", "read_file_content",
      "company_info", "qbo_accounting_get_product_service_list", "qbo_accounting_get_sales_by_customer_summary", "qbo_accounting_get_sales_by_product_summary", "qbo_sales_get_invoices", "qbo_sales_get_estimates", "qbo_billpay_get_bills",
      "list-organisation-details", "list-contacts", "list-items", "list-invoices", "list-quotes", "list-tax-rates", "list-tracking-categories", "list-contact-groups",
    ];
    expect(SCAN_TOOLS.map((t) => t.name).sort()).toEqual([...table].sort());
    for (const name of [...table, "scan_work_list", "scan_work_read", "scan_files_list", "scan_file_read", "ontology_read", "ontology_search"]) expect(scanAllows(name, ALL), name).toBe(true);
    for (const name of ["google_drive_move", "google_calendar_create_event", "create_event", "create-invoice", "list-payments", "list-payroll-employees", "qbo_payroll_get_employees", "qbo_sales_create_invoice", "cash_flow_quickbooks_account", "stripe_api_read", "download_file_content"]) expect(scanAllows(name, ALL), name).toBe(false);
    const calendar = { calendar: ALL.calendar };
    expect(scanAllows("list_events", calendar)).toBe(true);
    for (const name of ["search_files", "google_gmail_search", "scan_work_list"]) expect(scanAllows(name, calendar), name).toBe(false);
    // A tool belongs to its source: a calendar connector's tools are not given for email.
    expect(sourceTool("email", "list_events")).toBeUndefined();
  });

  it("test vector: the window of the calendar", () => {
    expect(calendarWindow(before(30), noon, ZONE)).toEqual({ time_min: "2026-12-02T04:00:00Z", days: 60, startTime: "2026-12-02T12:00:00", endTime: "2027-01-31T12:00:00" });
    expect(calendarWindow(before(365), noon, ZONE)).toMatchObject({ time_min: "2026-11-02T04:00:00Z", days: 90 });
    const session = new ScanSession({ calendar: { ...ALL.calendar!, days: 30 } }, noon, undefined, { zone: ZONE });
    expect(args(session, "calendar", "google_calendar_agenda", { calendar_id: "other", time_min: "2001-01-01T00:00:00Z", days: 900 })).toEqual({ ok: true, args: { time_min: "2026-12-02T04:00:00Z", days: 60, max_results: 100 } });
    expect(args(session, "calendar", "list_events", { startTime: "2001-01-01T00:00:00", fullText: "class", pageToken: "p2", calendarId: "other" })).toEqual({ ok: true, args: { startTime: "2026-12-02T12:00:00", endTime: "2027-01-31T12:00:00", pageSize: 100, fullText: "class", pageToken: "p2" } });
  });

  it("test vector: the search for documents, whatever the agent's words hold", () => {
    const since = new Date("2026-12-02T04:00:00Z"), titles = "modifiedTime > '2026-12-02T04:00:00Z' and (title contains 'minutes' or title contains 'transcript' or title contains 'meeting' or title contains 'notes')";
    expect(documentQuery("price's \\ list", since)).toBe(`${titles} and fullText contains 'prices  list'`);
    expect(documentQuery(" ' ", since)).toBe(titles);
    const session = new ScanSession({ documents: { ...ALL.documents!, days: 30 } }, noon, undefined, { zone: ZONE });
    expect(args(session, "documents", "search_files", { query: "", pageSize: 500, excludeContentSnippets: false })).toEqual({ ok: true, args: { query: titles, pageSize: 25, excludeContentSnippets: true } });
    expect(args(session, "documents", "google_drive_search", { mime_type: "application/pdf", folder_id: "x" })).toEqual({ ok: true, args: { query: "meeting", mime_type: "application/vnd.google-apps.document", max_results: 10 } });
  });

  it("test vector: of the answer of google_drive_search only the meeting documents of the period, and only those can be opened", () => {
    const session = new ScanSession({ documents: { ...ALL.documents!, days: 30 } }, noon, undefined, { zone: ZONE });
    const answer = JSON.stringify({ files: [{ id: "doc-00001", name: "Weekly Meeting", modified: "2026-12-20T02:00:00Z" }, { id: "doc-00002", name: "Salary review", modified: "2026-12-20T02:00:00Z" }, { id: "doc-00003", name: "Minutes", modified: "2026-11-01T02:00:00Z" }] });
    expect(session.took(sourceTool("documents", "google_drive_search")!, {}, answer, false)).toBe("doc-00001 | Weekly Meeting | 2026-12-20T02:00:00Z");
    expect(args(session, "documents", "google_docs_read", { document_id: "doc-00001", tab: 2 })).toEqual({ ok: true, args: { document_id: "doc-00001" } });
    for (const id of ["doc-00002", "doc-00003", "doc", ""]) expect(args(session, "documents", "google_docs_read", { document_id: id })).toEqual({ ok: false, error: "Open only a document that a search of this scan found: give its id as the search answered it." });
    expect(documentLines("not json", before(30))).toBe("Nothing found.");
    expect(documentLines(JSON.stringify({ files: [] }), before(30))).toBe("Nothing found.");
  });

  it("test vector: at most 25 rows of an account, and no argument that is not in the table", () => {
    const session = new ScanSession({ accounts: ALL.accounts }, noon);
    const list = "qbo_accounting_get_sales_by_customer_summary";
    expect(args(session, "accounts", list, { top_n: 500, customer_id: "7", date_range: "last year" })).toEqual({ ok: true, args: { top_n: 25, date_range: "last year" } });
    expect(args(session, "accounts", list)).toEqual({ ok: true, args: { top_n: 25 } });
    expect(args(session, "accounts", "qbo_sales_get_invoices", { limit: 3, order_by: "date" })).toEqual({ ok: true, args: { limit: 3, order_by: "date" } });
    expect(args(session, "accounts", "qbo_billpay_get_bills", { limit: 3, status: "open", vendor: "x" })).toEqual({ ok: true, args: { status: "open" } });
    expect(args(session, "accounts", "list-contacts", { page: 2, searchTerm: "x" })).toEqual({ ok: true, args: { page: 2 } });
    expect(args(session, "accounts", "company_info", { a: 1 })).toEqual({ ok: true, args: {} });
    expect(args(session, "calendar", "list_events")).toEqual({ ok: false, error: SCAN.notChosen });
  });

  it("holds a scan to its looks, its searches and its documents, and cuts a list", () => {
    const session = new ScanSession(ALL, noon, undefined, { zone: ZONE, work: () => Array.from({ length: 41 }, (_, i) => ({ id: `w${i + 1}`, day: "2026-12-30", agent: "Nova", task: "t".repeat(400), result: "r".repeat(6100) })) });
    const many = (times: number, source: "calendar" | "documents" | "accounts", name: string, input: (i: number) => Record<string, unknown>, text = "ok") => {
      for (let i = 0; i < times; i++) {
        const c = args(session, source, name, input(i));
        if (!c.ok) throw new Error(c.error);
        session.took(sourceTool(source, name)!, c.args, text, false);
      }
      return args(session, source, name, input(times));
    };
    expect(many(10, "calendar", "list_events", () => ({}))).toEqual({ ok: false, error: "This scan has made its 10 looks at the calendar. Work with what you have." });
    expect(many(15, "accounts", "company_info", () => ({}))).toEqual({ ok: false, error: "This scan has made its 15 looks at the accounts. Work with what you have." });
    const ids = Array.from({ length: 31 }, (_, i) => `document-${100 + i}`);
    expect(many(20, "documents", "search_files", () => ({}), ids.join(" "))).toEqual({ ok: false, error: "This scan has made its 20 searches for documents. Work with what you have." });
    expect(many(30, "documents", "read_file_content", (i) => ({ fileId: ids[i] }))).toEqual({ ok: false, error: "This scan has opened its 30 documents. Work with what you have." });
    // One that is open already can be read again. An answer that is an error counts for nothing.
    expect(args(session, "documents", "read_file_content", { fileId: ids[0] }).ok).toBe(true);
    for (let i = 1; i <= 40; i++) expect(session.workCall("scan_work_read", { id: `w${i}` }).isError).toBe(false);
    expect(session.workCall("scan_work_read", { id: "w41" })).toEqual({ text: "This scan has opened its 40 pieces of work. Work with what you have.", isError: true });
    expect(session.workCall("scan_work_read", { id: "w99" })).toEqual({ text: "There is no work with that id. Take one from scan_work_list.", isError: true });
    expect(session.workCall("scan_work_read", { id: "w1" }).text).toBe(`Task: ${"t".repeat(300)}\n\n${"r".repeat(6000)}\n\n(Cut: a scan reads the first 6,000 characters of each email and file.)`);
    expect(session.workCall("scan_work_list", {}).text.split("\n")[0]).toBe(`w1 | 2026-12-30 | Nova | ${"t".repeat(100)}`);
    expect(session.counts).toEqual({ calendarLooks: 10, documentsRead: 30, accountLooks: 15, workRead: 40 });
    const other = new ScanSession(ALL, noon);
    expect(other.took(sourceTool("calendar", "list_events")!, {}, "No access.", true)).toBe("No access.");
    expect(other.counts).toEqual({});
    expect(lookCut("a".repeat(20_001))).toBe(`${"a".repeat(20_000)}\n\n(Cut: a scan reads the first 20,000 characters of a list.)`);
    expect(lookCut("a".repeat(20_000))).toHaveLength(20_000);
  });

  it("finds the connectors by their names, never one that only an AI account has", () => {
    const c = (id: string, name: string, patch = {}) => ({ ...newConnector(), id, name, url: "https://x.example/mcp", ...patch });
    const team = { connectors: [c("m", "Gmail"), c("w", " google WORKSPACE "), c("c", "Google Calendar"), c("d", "Google Drive"), c("q", "QuickBooks Online"), c("x", "Our Xero"), c("off", "Xero", { enabled: false }), c("s", "Stripe")] };
    const ids = (s: Parameters<typeof connectorsFor>[0]) => connectorsFor(s, team).map((x) => x.id);
    expect([ids("email"), ids("calendar"), ids("documents"), ids("accounts")]).toEqual([["m", "w"], ["w", "c"], ["w", "d"], ["q", "x"]]);
  });
});

const sam = newMember("human", { name: "Sam", role: "CEO" });
const nova = newMember("agent", { name: "Nova", role: "Researcher", managerId: sam.id, model: { provider: "openai", model: "stub-model", effort: "" } });
let n = 0;
const run = (patch: Partial<Run>): Run => ({ id: `r${++n}`, memberId: nova.id, parentRunId: null, origin: "task", input: "Find suppliers\nof beans", output: "Bean House delivers on Tuesdays.", status: "succeeded", steps: [], startedAt: "2026-12-30T01:00:00Z", endedAt: "2026-12-30T20:00:00Z", error: "", ...patch }) as unknown as Run;

describe("spec section 78: the team's own work", () => {
  const team = { ...emptyTeam(), members: [sam, nova] };
  it("test vector: a finished task is work; a chat, a failed task, an onboarding, an old task and a silent job are not", () => {
    const runs = [
      run({ id: "done" }), run({ origin: "chat" }), run({ status: "failed" }), run({ origin: "onboarding" }), run({ endedAt: before(40).toISOString() }), run({ origin: "schedule", job: "j1", output: "[SILENT]" }),
      run({ origin: "retraining" as Run["origin"] }), run({ origin: "review" }), run({ origin: "tidy" }), run({ origin: "ontology-scan" as Run["origin"] }), run({ origin: "jobnow", job: SCAN_JOB_ID }), run({ parentRunId: "done" }), run({ output: "" }),
    ];
    // The day is the one on this computer's clock: 20:00Z is the next day in Singapore.
    expect(finishedWork(runs, team, before(30), noon, ZONE)).toEqual([{ id: "w1", day: "2026-12-31", agent: "Nova", task: "Find suppliers", result: "Bean House delivers on Tuesdays." }]);
  });
  it("lists the newest first, scheduled jobs too, at most 100", () => {
    const runs = [run({ id: "a", endedAt: "2026-12-20T01:00:00Z", output: "old" }), run({ id: "b", origin: "schedule", job: "j1", endedAt: "2026-12-29T01:00:00Z", output: "job" })];
    expect(finishedWork(runs, team, before(30), noon, ZONE).map((w) => [w.id, w.result])).toEqual([["w1", "job"], ["w2", "old"]]);
    expect(finishedWork(Array.from({ length: 120 }, () => run({})), team, before(30), noon)).toHaveLength(100);
    expect(new ScanSession({ work: { days: 30 } }, noon).workCall("scan_work_list", {})).toEqual({ text: "No finished work in this period.", isError: false });
  });
});

describe("spec section 78: only what is new", () => {
  const sources: ScanSources = { email: { connectorId: "m", connector: "Gmail", days: 90 }, work: { days: 90 } };
  const standing = { id: "st", by: "Sam", at: "2027-01-04T01:00:00Z", until: "2027-12-01T00:00:00Z", every: "daily", agentId: nova.id, sources, device: "SAM-PC" } satisfies ScanStanding;
  const scan = (patch: Partial<ScanRecord>): ScanRecord => ({ id: "s", at: "2027-01-10T01:00:00Z", by: "Sam", agentId: nova.id, agent: "Nova", sources, status: "done", ...patch });
  const now = new Date("2027-01-11T01:00:00Z");
  it("test vector: goes on a day before the last scan of the same authorisation, that is done and read the same", () => {
    expect(goesOnFrom(standing, [scan({})], now)).toEqual({ since: new Date("2027-01-09T01:00:00Z"), last: new Date("2027-01-10T01:00:00Z") });
    for (const no of [scan({ status: "failed" }), scan({ sources: { ...sources, folders: ["Handbook"] } }), scan({ sources: { email: { ...sources.email!, days: 30 }, work: { days: 30 } } }), scan({ at: "2027-01-03T01:00:00Z" })]) expect(goesOnFrom(standing, [no], now)).toBeNull();
    // The newest that counts, wherever it is in the list; and one from before the chosen period makes it no shorter.
    expect(goesOnFrom(standing, [scan({ at: "2027-01-06T01:00:00Z" }), scan({}), scan({ at: "2027-01-10T20:00:00Z", status: "failed" })], now)!.since).toEqual(new Date("2027-01-09T01:00:00Z"));
    expect(goesOnFrom(standing, [scan({})], new Date("2027-06-01T01:00:00Z"))).toBeNull();
    // Files are read again each time.
    expect(goesOnFrom({ ...standing, sources: { folders: ["Handbook"] } }, [scan({ sources: { folders: ["Handbook"] } })], now)).toBeNull();
    expect(new ScanSession(sources, now).since).toEqual(new Date("2026-10-13T01:00:00Z"));
    const session = new ScanSession(sources, now, undefined, { from: goesOnFrom(standing, [scan({ at: "2027-01-10T20:00:00Z" })], now), zone: ZONE });
    expect([session.since, session.last]).toEqual([new Date("2027-01-09T20:00:00Z"), "2027-01-11"]);
  });
  it("says so at the end of the prompt", () => {
    const prompt = scanSystemPrompt("Kopi Kaki", sources, [], {}, "2027-01-10");
    expect(prompt.endsWith("\n\nOnly what is new. The last scan was on 2027-01-10, so the app gives you email, events, documents and work from the day before it. What was there before has been read already.")).toBe(true);
    expect(scanSystemPrompt("Kopi Kaki", sources, [], {})).not.toContain("Only what is new.");
    expect(onlyNew("x")).toContain("The last scan was on x,");
  });
});

describe("spec section 78: the words and the file", () => {
  it("names the sources in their order, and the prompts come in the same order", () => {
    expect(sourcesWords(ALL)).toBe("email of the last 90 days through Gmail, the calendar through Google Calendar, meeting minutes and transcripts of the last 90 days through Google Drive, accounting records through QuickBooks, the team's own work of the last 90 days, and 1 folder or file (Handbook)");
    expect(sourcesWords({ calendar: ALL.calendar })).toBe("the calendar through Google Calendar");
    const prompt = scanSystemPrompt("Kopi Kaki", ALL, [], { calendar: ["b__x", "a__x"], documents: ["d__search_files"] }, "2027-01-10");
    const at = ["\n\nEmail. ", "\n\nCalendar. Look at the company's calendar with these tools only: a__x, b__x. ", "\n\nMeeting minutes and transcripts. Read them with these tools only: d__search_files. The app finds only documents of the last 90 days", "\n\nAccounting records. Look at them with these tools only: none could be reached, so say in no proposal that you read accounting records. ", "\n\nThe team's own work. Read what the agents of the company finished in the last 90 days ", "\n\nFiles. ", "\n\nOnly what is new. "].map((x) => prompt.indexOf(x));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(prompt).not.toMatch(/\{(tools|days|names|phrase)\}/);
    expect(SCAN.button).toBe("Update from Sources…");
    expect(SCAN.sheetTitle).toBe("Update the Company Ontology from sources");
    expect(SCAN.nothingChosen).toBe("Choose at least one source.");
  });
  it("the prompts are the ones of the spec, word for word", () => {
    const spec = fs.readFileSync(path.join(__dirname, "..", "docs", "WORKFORCE-SPEC.md"), "utf8"), part = spec.slice(spec.indexOf("\n## 78."), spec.indexOf("\n## 79."));
    const blocks = [...part.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]);
    expect(blocks).toHaveLength(4);
    const prompt = scanSystemPrompt("Kopi Kaki", ALL, [], { calendar: ["T"], documents: ["T"], accounts: ["T"] });
    for (const b of blocks) expect(prompt).toContain(`\n\n${b.replace("{tools}", "T").replace("{days}", "90")}`);
  });
  it("counts what was read between the emails and the files", () => {
    const record: ScanRecord = { id: "s", at: "2027-01-10T01:00:00Z", by: "Sam", agentId: "a", agent: "Nova", sources: { work: { days: 90 } }, status: "done", emailsRead: 12, calendarLooks: 2, documentsRead: 3, accountLooks: 1, workRead: 9 };
    expect(recordLines(record, "now")[1]).toBe("Read: 12 emails, 2 looks at the calendar, 3 documents, 1 look at the accounts, 9 pieces of work and 0 files. Chosen: the team's own work of the last 90 days.");
    expect(scanSummary(0, { emailsRead: 12, calendarLooks: 2 })).toBe("Read 12 emails, 2 looks at the calendar and 0 files. Nothing to propose.");
    expect(readScans(JSON.parse(JSON.stringify([record])))).toEqual([record]);
  });
  it("test vector: a file with only email and folders is read and written as before; the new sources are kept", () => {
    const old: ScanSources = { email: { connectorId: "c1", connector: "Gmail", days: 90, phrase: "supplier" }, folders: ["Handbook"] };
    expect(JSON.stringify(readSources(JSON.parse(JSON.stringify(old))))).toBe(JSON.stringify(old));
    expect(readSources(JSON.parse(JSON.stringify(ALL)))).toEqual(ALL);
    const team = withScans(emptyTeam(), [], { id: "st", by: "Sam", at: "2027-01-04T01:00:00Z", until: "2027-12-01T00:00:00Z", every: "daily", agentId: "a", sources: ALL, device: "SAM-PC" });
    expect(readTeam(JSON.parse(serializeTeam(team))).ontologyScanStanding!.sources).toEqual(ALL);
  });
});

/** A connector with these tools, each with its answer. One that is not `reads` says it can change things. */
function source(tools: Record<string, string>, changes: string[] = []): McpSource & { calls: { name: string; args: unknown }[] } {
  const calls: { name: string; args: unknown }[] = [];
  return {
    calls,
    listTools: async () => [...Object.keys(tools), ...changes].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} }, readOnly: name in tools })),
    callTool: async (name, a) => { calls.push({ name, args: a }); return { text: tools[name] ?? "done", isError: false }; },
  };
}
const stub = async (steps: [string, Record<string, unknown>][], answer: string): Promise<Stub> => {
  const s = await serve((req) => { const k = toolMessages(req).length; return { json: k < steps.length ? toolCall(steps[k][0], steps[k][1]) : say(answer) }; });
  cleanup.push(() => s.close());
  return s;
};
const ONE = ["PROPOSAL", "KIND: new", "PAGE: Suppliers", "SOURCE: Work: Nova, 30 Dec", "TEXT:", "Bean House delivers on Tuesdays.", "END"].join("\n");

describe("spec section 78: a scan from start to end", () => {
  it("gives the tools of each chosen source, holds every call, and counts what was read", async () => {
    const workspace = { ...newConnector(), name: "Google Workspace", url: "mac://workspace" }, books = { ...newConnector(), name: "QuickBooks", url: "mac://books" };
    const team: Team = { ...emptyTeam(), company: { name: "Kopi Kaki", mission: "" }, coordinatorId: nova.id, members: [sam, nova], connectors: [workspace, books], ontology: [{ id: "p1", title: "Customers", text: "Who buys.\n", updatedAt: "2026-12-01T00:00:00Z" }] };
    const google = source({
      google_calendar_agenda: "Weekly Meeting, Mondays", google_drive_search: JSON.stringify({ files: [{ id: "doc-00001", name: "Weekly Meeting", modified: "2026-12-20T02:00:00Z" }, { id: "doc-00002", name: "Salary review", modified: "2026-12-20T02:00:00Z" }] }),
      google_docs_read: "MINUTES-BODY The price of beans changes in March.", google_gmail_search: "mail", google_drive_read: "x",
    }, ["google_calendar_create_event", "google_drive_move"]);
    const qb = source({ qbo_sales_get_invoices: "INVOICE-BODY", qbo_payroll_get_employees: "x" }, ["qbo_sales_create_invoice"]);
    const through = (c: typeof workspace) => ({ connectorId: c.id, connector: c.name });
    const sources: ScanSources = { calendar: { ...through(workspace), days: 30 }, documents: { ...through(workspace), days: 30 }, accounts: through(books), work: { days: 30 } };
    const s = await stub([
      ["google_workspace__google_calendar_agenda", { days: 900 }], ["google_workspace__google_drive_search", { query: "price's" }], ["google_workspace__google_docs_read", { document_id: "doc-00002" }], ["google_workspace__google_docs_read", { document_id: "doc-00001" }],
      ["quickbooks__qbo_sales_get_invoices", { limit: 500, customer_id: "7" }], ["quickbooks__qbo_sales_create_invoice", { amount: 1 }], ["google_workspace__google_gmail_search", { query: "x" }], ["scan_work_list", {}], ["scan_work_read", { id: "w1" }], ["scan_work_read", { id: "w2" }],
    ], ONE);
    const host = fakeHost(team, s.url, { clock: noon, program: (c) => (c.url === "mac://books" ? qb : google), allRuns: () => [run({}), run({ origin: "chat" })] });
    const { done, runId } = new Engine(host).scan(nova.id, { sources, by: "Sam" });
    const record = await done;
    expect(record).toMatchObject({ status: "done", calendarLooks: 1, documentsRead: 1, accountLooks: 1, workRead: 1, proposed: 1 });
    expect("emailsRead" in record || "searches" in record).toBe(false);
    const names = ["google_workspace__google_calendar_agenda", "google_workspace__google_docs_read", "google_workspace__google_drive_search"];
    const given = s.seen[0].body.tools.map((t: any) => t.function.name);
    // The agenda has no word of reading in its name: the connector says that it reads.
    expect([...given].sort()).toEqual([...names, "ontology_read", "ontology_search", "quickbooks__qbo_sales_get_invoices", "scan_work_list", "scan_work_read"].sort());
    expect(systemOf(s.seen[0])).toBe(scanSystemPrompt("Kopi Kaki", sources, team.ontology!, { calendar: [names[0]], documents: [names[1], names[2]], accounts: ["quickbooks__qbo_sales_get_invoices"] }));
    const got = toolMessages(s.seen.at(-1)!).map((m: any) => m.content);
    expect(got[1]).toBe("doc-00001 | Weekly Meeting | 2026-12-20T02:00:00Z");
    expect(got[2]).toBe(SCAN.documentNotFound);
    expect([got[5], got[6]]).toEqual([notATool("quickbooks__qbo_sales_create_invoice"), notATool("google_workspace__google_gmail_search")]);
    expect(got[7]).toMatch(/^w1 \| 2026-12-3[01] \| Nova \| Find suppliers$/);
    expect(got[8]).toBe("Task: Find suppliers\n\nBean House delivers on Tuesdays.");
    expect(got[9]).toBe(SCAN.workUnknown);
    expect(google.calls).toEqual([
      { name: "google_calendar_agenda", args: { time_min: "2026-12-02T04:00:00Z", days: 60, max_results: 100 } },
      { name: "google_drive_search", args: { query: "prices", mime_type: "application/vnd.google-apps.document", max_results: 10 } },
      { name: "google_docs_read", args: { document_id: "doc-00001" } },
    ]);
    expect(qb.calls).toEqual([{ name: "qbo_sales_get_invoices", args: { limit: 25 } }]);
    const made = host.runs.find((r) => r.id === runId)!;
    expect(made.output).toBe("Read 0 emails, 1 look at the calendar, 1 document, 1 look at the accounts, 1 piece of work and 0 files. 1 proposal waits for your yes or no.");
    for (const text of ["MINUTES-BODY", "INVOICE-BODY", "Bean House delivers"]) expect(JSON.stringify(made), text).not.toContain(text);
    expect(host.current.ontology).toEqual(team.ontology);
  });

  it("goes on without a connector that is gone, and notes it", async () => {
    const team: Team = { ...emptyTeam(), company: { name: "Kopi Kaki", mission: "" }, members: [sam, nova] };
    const s = await stub([], "NO PROPOSALS"), host = fakeHost(team, s.url);
    const gone = { connectorId: "x", connector: "Gone" };
    const { done, runId } = new Engine(host).scan(nova.id, { sources: { calendar: { ...gone, days: 30 }, documents: { ...gone, days: 30 }, accounts: gone }, by: "Sam" });
    expect(await done).toMatchObject({ status: "done" });
    expect(host.runs.find((r) => r.id === runId)!.steps.slice(0, 3).map((x) => x.title)).toEqual(["The calendar connector is not available", "The documents connector is not available", "The accounts connector is not available"]);
    expect(systemOf(s.seen[0])).toContain("none could be reached, so say in no proposal that you read the calendar.");
  });
});

describe("spec section 78: in the app", () => {
  it("offers each source the connectors it can be read through, and a standing scan goes on from the last one", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-sources-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const models = await stub([["scan_work_list", {}]], "NO PROPOSALS");
    const store = new WorkforceStore(dir, { available: () => true, encrypt: (t) => Buffer.from(t).reverse(), decrypt: (b) => Buffer.from(b).reverse().toString() });
    const c = (id: string, name: string) => ({ ...newConnector(), id, name, url: `mac://${id}` });
    store.setTeam({ ...emptyTeam(), company: { name: "Kopi Kaki", mission: "" }, coordinatorId: nova.id, members: [sam, nova], connectors: [c("w", "Google Workspace"), c("q", "QuickBooks")] });
    store.setDevice({ consent: true, baseUrls: { openai: `${models.url}/v1` } });
    store.setSecret(secretName.provider("openai"), "sk-test");
    const now = Date.now();
    store.addRun(run({ id: "old", endedAt: new Date(now - 20 * DAY).toISOString(), input: "An old task" }));
    store.addRun(run({ id: "new", endedAt: new Date(now - 60_000).toISOString(), input: "A new task" }));
    const host = new WorkforceHost({ store, planner: { get: emptyData, set: () => {} }, fetch, openBrowser: async () => {}, appVersion: "0", deviceName: "SAM-PC", send: () => {}, warning: null });
    cleanup.push(() => host.stop());
    const idle = async () => { for (let i = 0; i < 400 && (host.state().scan!.busy || store.runs.some((r) => r.status === "running")); i++) await new Promise((r) => setTimeout(r, 20)); };
    const w = [{ id: "w", name: "Google Workspace" }];
    expect(host.scanSheet().connectors).toEqual({ email: w, calendar: w, documents: w, accounts: [{ id: "q", name: "QuickBooks" }] });
    expect(host.scanAuthorise({ agentId: nova.id, days: 30 })).toEqual({ ok: false, error: "Choose at least one source." });
    expect(host.scanAuthorise({ agentId: nova.id, days: 30, accounts: { connectorId: "w" } })).toEqual({ ok: false, error: SCAN.noConnector });
    const until = new Date(now + 800 * DAY).toISOString().slice(0, 10);
    expect(host.scanAuthorise({ agentId: nova.id, days: 90, work: true, standing: { every: "daily", until } }).ok).toBe(true);
    await idle();
    const standing = store.team.ontologyScanStanding!;
    expect(standing.sources).toEqual({ work: { days: 90 } });
    // At most 365 days after it was given.
    expect(Date.parse(standing.until) - Date.parse(standing.at)).toBe(SCAN_LIMITS.standingDays * DAY);
    expect(store.team.members.find((m) => m.id === nova.id)!.schedules[0].cron).toBe(EVERY_CRON.daily);
    const listed = () => toolMessages(models.seen.at(-1)!)[0].content as string;
    expect(listed()).toMatch(/^w1 \| .* \| Nova \| A new task\nw2 \| .* \| Nova \| An old task$/);
    expect(systemOf(models.seen.at(-1)!)).not.toContain("Only what is new.");
    // The job: what is new since a day before the last scan.
    const again = host.run(nova.id, "x", SCAN_JOB_ID);
    expect(again.ok).toBe(true);
    await idle();
    expect(listed()).toMatch(/^w1 \| .* \| Nova \| A new task$/);
    expect(systemOf(models.seen.at(-1)!)).toContain("\n\nOnly what is new. The last scan was on ");
    expect(store.runs.find((r) => again.ok && r.id === again.value)).toMatchObject({ jobName: SCAN_JOB_NAME, output: jobReport(0, 0) });
  });
});
