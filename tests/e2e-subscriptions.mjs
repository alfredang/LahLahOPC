// End-to-end run of the real app with agents on a Claude and an OpenAI subscription (spec sections 15 and 50). The two
// programs are stand-ins (tests/fakeCli.mjs) that never reach a model or the internet, and the app has its own
// data folder and a mock keychain. No API key is set anywhere in this run.
//   npm run e2e   (runs after tests/e2e.mjs; screenshots go to $LAHLAH_OPC_E2E_OUT or a temp folder)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { installFakeCli } from "./fakeCliSetup.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-e2e-sub-"));
const shots = process.env.LAHLAH_OPC_E2E_OUT || path.join(work, "shots");
const dataDir = path.join(work, "data");
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (probe, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    let value;
    try {
      value = await probe();
    } catch {
      value = undefined;
    }
    if (value || Date.now() > end) return value;
    await sleep(150);
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const fake = installFakeCli(work);
fake.script({ codex: { signedOut: true } });
// The owner agreed before: the consent question has its own test in e2e.mjs.
fs.writeFileSync(path.join(dataDir, "device.json"), JSON.stringify({ consent: true, consentAt: "2026-12-30T00:00:00Z" }));

const env = { ...process.env, LAHLAH_OPC_USER_DATA: dataDir, LAHLAH_OPC_CLI: JSON.stringify(fake.programs), ANTHROPIC_API_KEY: "sk-ant-made-up-must-not-reach-the-program" };
delete env.ELECTRON_RUN_AS_NODE;
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8"));
const team = () => readJson("workforce.json");
const member = (name) => team().members.find((m) => m.name === name);
const problems = [];

const app = await electron.launch({ args: [root, "--use-mock-keychain"], cwd: root, env });
const page = await app.firstWindow();
page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(String(e)));
page.setDefaultTimeout(20000);
await page.locator("nav").getByRole("button", { name: /^Tasks/ }).waitFor();
await app.evaluate(({ shell, Notification }) => {
  shell.openExternal = async () => {};
  Notification.prototype.show = () => {};
});
const nav = (name) => page.locator("nav button.nav:not(.nav-child)").filter({ hasText: new RegExp(`^\\s*${name}\\s*\\d*\\s*$`) }).first().click();
const dialog = page.locator("dialog[open]");
const shot = (name) => page.screenshot({ path: path.join(shots, name), scale: "css" });
const state = () => page.evaluate(() => window.workforce.state());
const runOf = async (id) => (await state()).runs.find((r) => r.id === id);
const finished = (id) => until(async () => {
  const run = await runOf(id);
  return run && run.status !== "running" && run;
}, 30000);
const thisComputer = process.platform === "darwin" ? "this Mac" : "this PC";

// 1. Settings ▸ AI models: the subscription that is signed in is ready, with its models
const settings = async (tab = "AI models") => {
  await nav("Settings");
  await page.locator(".settings [role=tab]").filter({ hasText: new RegExp(`^${tab}`) }).click();
};
const ai = page.locator("[data-ai-models]");
const card = (id) => ai.locator(`[data-ai-option="${id}"]`);
const open = (id) => ai.locator(`[data-ai-open="${id}"]`);
await settings();
await card("claude-code").locator("[data-ai-state]", { hasText: "Signed in, Max plan" }).waitFor();
check((await card("codex").locator("[data-ai-state]").innerText()) === "Not signed in" && await open("claude-code").isVisible(), "the subscription that is signed in is ready and open by itself, and the other says Not signed in");
check((await open("claude-code").locator("[data-subscription-status]").innerText()).trim() === `Signed in, Max plan, through Claude Code on ${thisComputer}. No API key is needed.` && (await open("claude-code").locator("ol li").count()) === 0
  && (await open("claude-code").locator("[data-model]:not(:disabled)").count()) === 4 && (await ai.locator("[data-default-model]").getAttribute("data-works")) === "false" && /Claude subscription is ready on/.test(await ai.locator("[data-default-model]").innerText()),
  "it shows no steps, its models can be pressed, and the top says it is ready to be chosen");
const first = await state();
check(!/owner@example\.test|Made-up Org/.test(await page.content()) && !/owner@example\.test|Made-up Org|claude\.ai/.test(JSON.stringify(first.subscriptions)) && JSON.stringify(first.subscriptions) === '{"claude-code":{"state":"ready","plan":"Max"},"codex":{"state":"signedOut"}}',
  "the window is told only ready or not and the plan's name: nothing else of the sign-in");
const about = await open("claude-code").locator("[data-subscriptions-about]").innerText();
check(/never reads, stores or shows your sign-in/.test(about) && /counts towards the plan's usage limits/.test(about.replace("count towards", "counts towards")), "it says the app never reads the sign-in, and that the work counts towards the plan");
await shot("sub-1-settings.png");
await card("codex").click();
const codexSteps = (await open("codex").locator("ol li").allInnerTexts()).join(" | ");
check(/run codex login and sign in/.test(codexSteps) && /Press Check again/.test(codexSteps) && !/Install Codex/.test(codexSteps) && /(Terminal|PowerShell)/.test(codexSteps) && (await open("codex").locator("[data-model]:not(:disabled)").count()) === 0,
  `a program that is not signed in shows how to sign in, and its models wait: ${codexSteps}`);
fake.script({});
await open("codex").getByRole("button", { name: "Check again" }).click();
check(await until(async () => /^(Signed in with ChatGPT|In use)$/.test(await card("codex").locator("[data-ai-state]").innerText()), 8000) && /^Checked at /.test(await open("codex").locator("[data-subscriptions-note]").innerText()), "after signing in, Check again shows Codex as signed in");
check(await until(() => readJson("device.json").defaultRunner === "codex" && readJson("device.json").defaultModel?.model === "gpt-6.2-sol", 4000) && (await ai.locator('[data-model][aria-checked="true"]').getAttribute("data-model")) === "gpt-6.2-sol",
  "nothing worked before, so new agents now run on the one that was just connected, on its first model");
await card("claude-code").click();
await open("claude-code").locator('[data-model="claude-haiku-5-5"]').click();
check(await until(() => readJson("device.json").defaultRunner === "claude-code", 4000) && await until(async () => (await ai.locator("[data-default-note]").innerText()) === "Claude subscription · Claude Haiku 5.5", 4000) && (await card("claude-code").locator("[data-ai-state]").innerText()) === "In use",
  "pressing a model of the Claude subscription puts it in use for new agents, kept on this computer");
await shot("sub-2-default.png");

// 2. A new team starts on the subscription; cards say so
await page.locator("nav").getByRole("button", { name: /^Tasks/ }).click();
await page.getByRole("button", { name: "Start with people and AI agents" }).click();
await page.getByRole("button", { name: "Start with people and AI agents" }).waitFor({ state: "detached" });
check(team().members.filter((m) => m.kind === "agent").every((m) => m.runner === "claude-code") && team().members.filter((m) => m.kind === "human").every((m) => m.runner === "api")
  && !fs.readFileSync(path.join(dataDir, "workforce.json"), "utf8").includes("defaultRunner"), "the starter team's agents run on the Claude subscription, and the device's choice is not in the team file");
await nav("Org Chart");
await page.locator('[data-node="Echo"]').waitFor();
check((await page.locator('[data-node="Atlas"] .node-kind').innerText()).startsWith("Claude subscription · Claude Haiku 5.5"), "the org chart says what an agent really runs on");

// 3. The agent editor: Powered by
await nav("Agent");
check((await page.locator('[data-member="Nova"] .clip').first().innerText()) === "Claude subscription · Claude Haiku 5.5", "and so does the list of agents");
await page.locator('[data-member="Nova"] .body').click();
await dialog.waitFor();
await dialog.getByRole("tab", { name: "How I think", exact: true }).click();
const pick = dialog.getByLabel("Powered by");
check((await pick.inputValue()) === "claude-code" && (await pick.locator("option").allInnerTexts()).join("|") === "API key|Claude subscription|OpenAI subscription"
  && (await dialog.getByRole("button", { name: "Load models" }).count()) === 0 && /works through Claude Code on this (Mac|PC), on your claude subscription: no API key is needed/.test(await dialog.locator("[data-runs-on-note]").innerText()),
  "the editor has Powered by, with the three choices, and says no API key is needed");
await pick.selectOption("codex");
check((await dialog.locator('[aria-label="Model choices"] button[aria-pressed="true"]').innerText()) === "GPT-6.2 Sol" && /works through Codex/.test(await dialog.locator("[data-runs-on-note]").innerText()), "choosing the OpenAI subscription offers its own models");
await shot("sub-3-editor.png");
await dialog.getByRole("button", { name: "Save", exact: true }).click();
await dialog.waitFor({ state: "detached" });
check(member("Nova").runner === "codex" && member("Nova").model.provider === "openai" && (await page.locator('[data-member="Nova"] .clip').first().innerText()) === "OpenAI subscription · GPT-6.2 Sol", "Nova now runs on the OpenAI subscription");

// 4. A task: Atlas (Claude Code) hands a part to Nova (Codex); no API key exists
fake.script({ claude: { calls: [{ name: "delegate_task", input: { to: "Nova", task: "Find three facts about kites." } }, { name: "board_add", input: { title: "Order kite string" } }], answer: "Atlas: {results}" }, codex: { answer: "Nova on Codex read “{task}”." } });
const given = await page.evaluate(() => window.workforce.giveTask({ text: "Tell me about kites.\nKeep it short." }));
const run = given.ok && await finished(given.value);
check(run && run.status === "succeeded" && run.output.startsWith("Atlas: Nova on Codex read “Find three facts about kites.”. | ") && run.memberId === member("Atlas").id, `the task ran through the two programs: ${run && (run.output || run.error)}`);
const after = await state();
const child = after.runs.find((r) => r.parentRunId === run.id);
check(child && child.memberId === member("Nova").id && child.status === "succeeded" && run.steps.some((s) => s.kind === "handoff" && /Nova/.test(s.title)) && run.steps.filter((s) => s.kind !== "handoff").length >= 1
  && team().cards.some((c) => c.title === "Order kite string"), "the hand-off and the tool call are steps of the run, as on an API key, and the card is on the board");
check(after.secrets.filter((s) => s.startsWith("provider:")).length === 0, "no API key was set for any of it");
const seen = fake.seen();
const atlas = seen.find((s) => s.kind === "claude"), nova = seen.find((s) => s.kind === "codex");
check(atlas && nova && atlas.system.startsWith("You are Atlas,") && atlas.stdin === "Tell me about kites.\nKeep it short." && nova.system.startsWith("You are Nova,") && nova.task === "Find three facts about kites."
  && atlas.tools.includes("delegate_task") && atlas.tools.includes("planner_list") && atlas.tools.includes("remember"), "each program got the agent's own system prompt, its task and the team's tools");
check([atlas, nova].every((s) => s.hasToken && !s.tokenInArgs && s.cwdEmpty && !s.apiKeyInEnv && !/You are (Atlas|Nova)|kites/.test(s.args.join(" "))) && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(atlas.url) && atlas.url !== nova.url,
  "the prompt, the task and the token were not on a command line, each run had its own address on 127.0.0.1, an empty folder, and no API key from the environment");
const gone = await Promise.all([atlas.url, nova.url].map((url) => fetch(url, { method: "POST" }).then(() => false, () => true)));
check(gone.every(Boolean), "both addresses are closed once the runs have ended");
const kept = ["workforce.json", "device.json", "runs.json"].filter((f) => fs.existsSync(path.join(dataDir, f))).map((f) => fs.readFileSync(path.join(dataDir, f), "utf8")).join("\n");
check(!/Bearer |[0-9a-f]{64}|owner@example\.test|sk-ant-made-up/.test(kept), "no token and nothing of the sign-in is in the team file, the device settings or the run history");
await page.locator("nav").getByRole("button", { name: /^Tasks/ }).click();
await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Execution" }).click();
await sleep(400);
await shot("sub-4-execution.png");

// 5. Stop ends the program and what it started
fake.script({ claude: { hang: true } });
const chat = await page.evaluate((id) => window.workforce.chat(id, "Wait for me."), member("Atlas").id);
const pids = await until(() => fake.pids(), 15000);
check(chat.ok && pids && pids.length === 2 && pids.every(alive), "a run that is going has its program and that program's own child");
await page.evaluate((id) => window.workforce.stopRun(id), chat.value);
const stopped = await finished(chat.value);
check(stopped && stopped.status === "failed" && stopped.error === "You stopped this task." && await until(() => !pids.some(alive), 8000), "Stop ends the run, the program and its child");

// 6. A program that is signed out fails the run with one sentence
fake.script({ codex: { signedOut: true } });
await settings();
await card("codex").click();
await open("codex").getByRole("button", { name: "Check again" }).click();
await card("codex").locator("[data-ai-state]", { hasText: "Not signed in" }).waitFor();
const direct = await page.evaluate((id) => window.workforce.run(id, "Are you there?"), member("Nova").id);
const failed = direct.ok && await finished(direct.value);
check(failed && failed.status === "failed" && failed.error === "Codex is not signed in. In a terminal, run: codex login", `a signed-out program fails the run with what to do: ${failed && failed.error}`);
await nav("Agent");
await page.locator('[data-member="Nova"] .body').click();
await dialog.waitFor();
await dialog.getByRole("tab", { name: "How I think", exact: true }).click();
check((await dialog.locator("[data-runs-on-note]").innerText()).startsWith("Codex is not signed in. In a terminal, run: codex login") && (await dialog.getByLabel("Powered by").inputValue()) === "codex", "and the editor says why for an agent that is on it");
await dialog.getByRole("button", { name: "Cancel" }).click();

// 6b. The switch that lets a subscription's program use the shell, off unless switched on
const shell = page.getByRole("switch", { name: "Agents on a subscription may use the shell and edit files" });
await settings("Agents");
check((await shell.getAttribute("aria-checked")) === "false" && readJson("device.json").subscriptionFullAccess !== true, "agents on a subscription may not use the shell or change files unless the owner switches it on");
await shell.click();
check(await until(() => readJson("device.json").subscriptionFullAccess === true, 4000), "the switch is kept on this computer");
await shell.click();
await until(() => readJson("device.json").subscriptionFullAccess === false, 4000);
check((await page.getByLabel("Coordinator").locator("option").count()) === 5 && (await page.locator("[data-coordinator]").getAttribute("data-coordinator")) === member("Atlas").id, "Settings names the coordinator and offers the active agents");

// 7. "Use for all AI agents…" can put everyone back on an API key
await settings();
// The address is a closed port of this computer, so the made-up key never leaves it.
await page.evaluate(async () => { await window.workforce.setDevice({ baseUrls: { anthropic: "http://127.0.0.1:9" } }); await window.workforce.setSecret("provider:anthropic", "made-up-key"); });
await card("anthropic").click();
await open("anthropic").locator('[data-model="claude-haiku-5-5"]:not(:disabled)').click();
await until(() => readJson("device.json").defaultRunner === "api", 4000);
await ai.locator("[data-use-for-all]").click();
check(/This changes 5 AI agents to Claude · /.test(await dialog.locator("[data-apply-all-preview]").innerText()) && /on Claude subscription · /.test(await dialog.locator("[data-apply-all-preview]").innerText()), "“use for all AI agents” also changes what they run on, and says from what");
await dialog.getByRole("button", { name: /^Change 5 agents/ }).click();
await dialog.waitFor({ state: "detached" });
check(await until(() => team().members.every((m) => m.runner === "api"), 4000), "every agent is back on an API key");

check(problems.length === 0, `no errors in the window${problems.length ? `: ${problems.join(" | ")}` : ""}`);
await app.close().catch(() => {});
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failures ? `${failures} failed` : "all passed", "· screenshots in", shots);
process.exit(failures ? 1 : 0);
