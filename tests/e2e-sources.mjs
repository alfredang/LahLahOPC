// End-to-end run of the real app for the sources of the Company Ontology (spec section 78) and the monthly re-training
// of the agents (79). Its own data folder, a mock keychain, made-up connectors and a stub model: nothing real is read or called.
//   npm run e2e   (runs last)
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appRoot = process.env.LAHLAH_OPC_E2E_APP || root;
const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-e2e-sources-")));
const shots = process.env.LAHLAH_OPC_E2E_OUT || path.join(work, "shots");
const dataDir = path.join(work, "data");
for (const dir of [shots, dataDir]) fs.mkdirSync(dir, { recursive: true });
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures++;
};
const until = async (probe, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(probe).catch(() => undefined);
    if (value || Date.now() > end) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
};
const DAY = 86_400_000;
const file = (name) => path.join(dataDir, name);
const readJson = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const team = () => readJson("workforce.json"), member = (name) => team().members.find((m) => m.name === name);
const runs = () => (fs.existsSync(file("runs.json")) ? readJson("runs.json") : []);

const seen = [];
const say = (content) => ({ choices: [{ message: { role: "assistant", content } }] });
const PROPOSAL = ["PROPOSAL", "KIND: new", "PAGE: Suppliers", "REASON: Agents order from them.", "SOURCE: Work: Nova, 30 Dec", "TEXT:", "Bean House delivers on Tuesdays.", "END"].join("\n");
const stub = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    seen.push(body);
    const user = body.messages?.find((m) => m.role === "user")?.content ?? "";
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(say(user.startsWith("This is your monthly re-training") ? "CONFIRMED\n- Delivery is on Tuesdays now, so I plan around it." : user.startsWith("Scan for the Company Ontology") ? PROPOSAL : "Done.")));
  });
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));
// Agents do not run by themselves here, so that no re-training starts before the test presses a button.
fs.writeFileSync(file("device.json"), JSON.stringify({ consent: true, consentAt: "2026-12-30T00:00:00Z", runOnThisDevice: false, agentsLearn: false, baseUrls: { openai: `http://127.0.0.1:${stub.address().port}/v1` }, defaultModel: { provider: "openai", model: "stub-small" } }));

const env = { ...process.env, LAHLAH_OPC_USER_DATA: dataDir, LAHLAH_OPC_SAMPLE_FOLDERS: path.join(work, "samples"), LAHLAH_OPC_NO_FIRST_DEFAULTS: "1", LAHLAH_OPC_CLI: JSON.stringify({ "claude-code": null, codex: null }) };
delete env.ELECTRON_RUN_AS_NODE;
const problems = [];
const start = async () => {
  const app = await electron.launch({ args: [appRoot, "--use-mock-keychain"], cwd: appRoot, env, ...(appRoot === root ? {} : { executablePath: createRequire(import.meta.url)("electron") }) });
  const page = await app.firstWindow();
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.locator("nav").getByRole("button", { name: /^Tasks/ }).waitFor();
  return { app, page };
};
let { app, page } = await start();
await page.evaluate(() => window.workforce.setSecret("provider:openai", "e2e-dummy-key-openai-0123456789"));
await page.evaluate(() => window.workforce.edit({ type: "team.start" }));
await until(() => member("Nova"));
await app.close();

// The company as it is some months later: a session two days ago or more, which two agents missed, one of them stopped.
const now = new Date(), two = new Date(now.getTime() - 2 * DAY), day = Math.min(two.getDate(), 28);
const iso = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");
const long = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const learned = iso(now.getTime() - 50 * DAY);
{
  const t = team(), agents = t.members.filter((m) => m.kind === "agent");
  for (const m of agents) Object.assign(m, { onboardedAt: learned, onboardingNote: "I ask first." });
  for (const m of agents.filter((x) => x.name !== "Nova").slice(0, -1)) Object.assign(m, { trainedAt: iso(now.getTime() - DAY), trainingNote: "- I use the new price list." });
  agents.filter((x) => x.name !== "Nova").at(-1).enabled = false;
  t.company = { name: "Kopi Kaki", mission: "Good coffee for every office." };
  t.ontologyTraining = { on: true, day, since: iso(now.getTime() - 100 * DAY) };
  t.ontology = [
    { id: "p1", title: "Customers", text: "Who buys from us.\n\nCafes and offices in the east.\n", updatedAt: iso(now.getTime() - 60 * DAY) },
    { id: "p2", title: "Suppliers", text: "Who we buy from.\n\nBean House delivers on Tuesdays.\n", updatedAt: iso(now.getTime() - 5 * DAY) },
  ];
  t.connectors = [["w", "Google Workspace"], ["g", "Gmail"], ["q", "QuickBooks"]].map(([id, name]) => ({ id, name, url: `mac://sample-${id}`, enabled: true, updatedAt: learned }));
  fs.writeFileSync(file("workforce.json"), JSON.stringify(t));
}
({ app, page } = await start());
const shot = (name) => page.screenshot({ path: path.join(shots, name), scale: "css" });
const dark = async (on) => { await page.locator("[data-theme-button]").click(); await until(() => page.evaluate((d) => getComputedStyle(document.body).colorScheme.includes("dark") === d || document.documentElement.dataset.theme === (d ? "dark" : "light"), on), 3000); };
const nav = (name) => page.locator("nav button.nav:not(.nav-child)").filter({ hasText: new RegExp(`^\\s*${name}\\s*\\d*\\s*$`) }).first().click();
const agents = () => team().members.filter((m) => m.kind === "agent"), stopped = agents().find((m) => !m.enabled), active = agents().filter((m) => m.enabled);
const dialog = page.locator("dialog[open]");

// ---- section 79: the flag on the Agents page and on the agent's own page ----
await nav("Agent");
const row = (name) => page.locator(`[data-member="${name}"]`);
await row("Nova").waitFor();
check((await row("Nova").locator("[data-retraining]").innerText()) === "Re-training missed" && (await row(stopped.name).locator("[data-retraining]").innerText()) === "Re-training missed" && (await page.locator("[data-member] [data-retraining]").count()) === 2,
  "an agent that missed the re-training carries the pill, a stopped one too, and one that was re-trained does not");
await shot("80-agents-missed.png");
await dark(true);
await shot("80-agents-missed-dark.png");
await dark(false);
await row(stopped.name).locator(".body").click();
check(/ It is stopped: set it to Active and save first\.$/.test((await dialog.locator("[data-missed] p").innerText()).trim()) && await dialog.locator("[data-missed] button").isDisabled(), "the page of a stopped agent says how to make it active, with the button dimmed");
await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
await row("Nova").locator(".body").click();
const session = new Date(two.getFullYear(), two.getMonth(), day);
check((await dialog.locator("[data-missed] p").innerText()).trim() === `Nova missed the re-training on the Company Ontology of ${long(session)}. It last learned on ${long(learned)}, so it may work from old facts.`, `the page of the agent starts with a red banner: ${await dialog.locator("[data-missed] p").innerText()}`);
await shot("81-agent-missed.png");
await dialog.locator("[data-editor-retraining]").scrollIntoViewIfNeeded();
check(new RegExp(`^Last learned ${long(learned)}\\. Next re-training \\d+ \\w+ \\d{4}\\.$`).test((await dialog.locator("[data-retraining-note]").innerText()).trim()), "the group Profile says when it last learned and when the next re-training is");
await shot("81-agent-profile.png");
await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

// ---- the workflow ----
await nav("Agentic Workflows");
const flows = page.getByRole("list", { name: "Agentic Workflows" }), line = flows.locator('[data-job="Ontology re-training"]');
check((await flows.locator("[data-job]").nth(1).getAttribute("data-job")) === "Ontology re-training" && (await line.locator("[data-retraining-line]").innerText()) === `${active.length - 1} of ${active.length} active agents re-trained, 2 missed it`, `it is the second row: ${await line.locator("[data-retraining-line]").innerText()}`);
await shot("82-retraining-row.png");
await line.locator(".body").click();
const flow = page.locator('[data-workflow="Ontology re-training"]');
check((await flow.locator("[data-box]").evaluateAll((all) => all.map((b) => b.dataset.box).join("|"))) === "Every month|Pages that changed|The whole Company Ontology|Confirmation" && (await flow.locator("[data-agent]").count()) === agents().length
  && (await flow.getByRole("switch", { name: "Every month" }).getAttribute("aria-checked")) === "true" && (await flow.getByLabel("Day of the month").inputValue()) === String(day), "its page has the switch, the day, the four boxes and every agent");
await shot("83-retraining.png");
await dark(true);
await shot("83-retraining-dark.png");
await dark(false);
await flow.getByRole("button", { name: "Re-train Nova now" }).click();
check(await until(() => !!member("Nova").trainedAt) && member("Nova").trainingNote === "- Delivery is on Tuesdays now, so I plan around it." && await until(async () => (await flow.locator('[data-agent="Nova"] [data-retraining]').innerText()) === "Re-trained"), "Re-train now: the agent confirms, and stands at Re-trained with what it said");
const task = seen.at(-1)?.messages.find((m) => m.role === "user").content ?? "";
check(task.startsWith("This is your monthly re-training on the Company Ontology of Kopi Kaki. You last learned it on ") && task.includes("\n1. Read the pages that changed since then first: Suppliers.\n") && task.indexOf("## Suppliers") < task.indexOf("## Customers"), "its task names the page that changed and gives it first");
await flow.getByRole("button", { name: "Re-train all now" }).click();
check(await until(() => runs().filter((r) => r.origin === "retraining" && r.status === "succeeded").length === 1 + active.length), "Re-train all now starts every active agent");
await flow.getByRole("radio", { name: "Execution" }).click();
check((await flow.locator(".ex-task").count()) === 1 + active.length, "its Execution tab lists the runs");
await shot("84-retraining-runs.png");
await flow.getByRole("radio", { name: "Workflow" }).click();
await flow.getByRole("switch", { name: "Every month" }).click();
check(await until(() => team().ontologyTraining.on === false) && (await flow.locator("[data-next-session]").innerText()) === "Re-training is off." && await flow.getByLabel("Day of the month").isDisabled(), "the switch turns it off");
await flow.getByRole("switch", { name: "Every month" }).click();
await flow.getByLabel("Day of the month").selectOption("15");
check(await until(() => team().ontologyTraining.day === 15 && Date.parse(team().ontologyTraining.since) > now.getTime() - 60_000) && await until(async () => /^The first is on 15 /.test(await flow.locator("[data-retraining-line]").innerText())), "turned on again and on another day, the sessions count from now");
await flow.getByRole("button", { name: "All workflows" }).click();
await page.getByRole("radio", { name: "Execution" }).click();
check((await page.locator("[data-all-runs]").innerText()).includes("Ontology re-training"), "the executions of all workflows have them as Ontology re-training");
await page.getByRole("radio", { name: "Workflows" }).click();

// ---- section 78: the sheet with every source, one scan, and its record ----
await nav("Company Ontology");
const onto = page.locator("[data-ontology]");
await onto.locator("[data-scan-button]").click();
const sheet = dialog, toggle = (name) => sheet.getByRole("switch", { name });
await sheet.locator('[data-source="accounts"]').waitFor();
const SOURCES = ["Email", "Calendar", "Meeting Minutes and Transcripts", "Accounting Records", "The Team's Own Work"];
check((await sheet.locator("[data-source]").evaluateAll((all) => all.map((x) => x.dataset.source).join("|"))) === "email|calendar|documents|accounts|work" && (await Promise.all(SOURCES.map((s) => toggle(s).getAttribute("aria-checked")))).every((v) => v === "false"), "the sheet has the five sources, all off at first");
await shot("85-sheet-off.png");
for (const s of SOURCES) await toggle(s).click();
check((await sheet.getByLabel("Email: Through").locator("option").allInnerTexts()).join("|") === "Google Workspace|Gmail" && (await sheet.getByLabel("Accounting Records: Through").locator("option").allInnerTexts()).join("|") === "QuickBooks" && (await sheet.getByLabel("Period").count()) === 1, "each has the connectors it can be read through, and there is one period");
await sheet.getByLabel("Agent", { exact: true }).selectOption({ label: await sheet.getByLabel("Agent", { exact: true }).locator("option", { hasText: "Nova" }).innerText() });
check(!(await sheet.locator("[data-scan-authorise]").isDisabled()), "with a source and an agent the button can be pressed");
await shot("85-sheet.png");
await toggle("Repeat on a schedule").click();
await sheet.locator("[data-scan-repeat-note]").scrollIntoViewIfNeeded();
await shot("85-sheet-repeat.png");
await toggle("Repeat on a schedule").click();
for (const s of SOURCES.slice(0, 4)) await toggle(s).click();
await sheet.locator("[data-scan-authorise]").click();
check(await until(() => team().ontologyScans?.[0]?.status === "done") && JSON.stringify(team().ontologyScans[0].sources) === '{"work":{"days":30}}', "the press starts one scan of the team's own work only");
check(JSON.stringify(seen.at(-1).tools.map((t) => t.function.name).sort()) === JSON.stringify(["ontology_read", "ontology_search", "scan_work_list", "scan_work_read"]), "the agent got the tools of that source and no others");
await onto.locator("[data-scans]").click();
check(/Read: 0 emails and 0 files\. Chosen: the team's own work of the last 30 days\./.test(await until(async () => { const t = await onto.innerText(); return t.includes("Chosen:") && t; })), "the record names the source");
await shot("86-scan-record.png");
// Without a connector a source is dimmed and says why.
await page.evaluate(() => window.workforce.edit({ type: "connector.delete", id: "q" }));
await onto.locator("[data-scan-button]").click();
await sheet.locator('[data-scan-no-connector="accounts"]').waitFor();
check((await sheet.locator('[data-scan-no-connector="accounts"]').innerText()) === "No connector for this is connected in this app. Connect one on the Connectors page." && await toggle("Accounting Records").isDisabled(), "a source without a connector is dimmed, with the reason");
await sheet.locator("[data-scan-cancel]").click();
check(problems.length === 0, `no errors in the window ${problems.join(" | ")}`);
await app.close();
await new Promise((r) => { stub.closeAllConnections(); stub.close(r); });
console.log(`Screenshots: ${shots}`);
console.log(failures ? `${failures} check(s) failed` : "All checks passed");
process.exit(failures ? 1 : 0);
