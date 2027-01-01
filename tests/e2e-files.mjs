// End-to-end run of the real app with files and a folder attached to the chat (spec section 57). Its own data folder,
// a mock keychain and a stub model: no real provider is called. The system's file dialogs are answered here.
//   npm run e2e   (runs last; screenshots go to $LAHLAH_OPC_E2E_OUT or a temp folder)
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-e2e-files-")));
const shots = process.env.LAHLAH_OPC_E2E_OUT || path.join(work, "shots");
const dataDir = path.join(work, "data"), lab = path.join(work, "kopi-kaki"), note = path.join(work, "note.md");
for (const dir of [shots, dataDir, lab]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(lab, "website-brief.md"), "# Kopi Kaki\nWarm colours, one page.");
fs.writeFileSync(path.join(lab, "menu.csv"), "item,price\nKopi,1.80\n");
fs.writeFileSync(note, "A note.");
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures++;
};
const until = async (probe, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(probe).catch(() => undefined);
    if (value || Date.now() > end) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
};

// ---- the model ----
const seen = [];
const say = (content) => ({ choices: [{ message: { role: "assistant", content } }] });
const call = (name, args) => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${seen.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
const answer = ({ messages }) => {
  const user = messages.find((m) => m.role === "user").content, results = messages.filter((m) => m.role === "tool");
  if (user.startsWith("This is a review")) return say("Nothing to save.");
  if (user.startsWith("Build the page")) return [call("files_list", {}), call("file_read", { path: "website-brief.md" }), call("file_write", { path: "outputs/website/index.html", text: "<h1>Kopi Kaki</h1>" })][results.length] ?? say("I saved the page.");
  if (user.startsWith("Raise the price")) return results.length ? say(results[0].content.startsWith("Replaced") ? "The price is changed." : "I left the menu as it was.") : call("file_write", { path: "menu.csv", text: "item,price\nKopi,2.00\n" });
  return say("I looked.");
};
const stub = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    seen.push(body);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(answer(body)));
  });
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));
fs.writeFileSync(path.join(dataDir, "device.json"), JSON.stringify({ consent: true, consentAt: "2026-12-30T00:00:00Z", baseUrls: { openai: `http://127.0.0.1:${stub.address().port}/v1` }, defaultModel: { provider: "openai", model: "stub-small" } }));

// ---- the app ----
const env = { ...process.env, LAHLAH_OPC_USER_DATA: dataDir, LAHLAH_OPC_NO_FIRST_DEFAULTS: "1", LAHLAH_OPC_SAMPLE_FOLDERS: path.join(work, "samples"), LAHLAH_OPC_CLI: JSON.stringify({ "claude-code": null, codex: null }) };
delete env.ELECTRON_RUN_AS_NODE;
const problems = [];
const start = async () => {
  const app = await electron.launch({ args: [root, "--use-mock-keychain"], cwd: root, env });
  const page = await app.firstWindow();
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.locator("nav").getByRole("button", { name: /^Tasks/ }).waitFor();
  await app.evaluate(({ dialog, shell, Notification }) => {
    globalThis.opened = [];
    globalThis.picks = [];
    dialog.showOpenDialog = async (_win, options) => { globalThis.asked = options.properties; const filePaths = globalThis.picks.shift() ?? []; return { canceled: !filePaths.length, filePaths }; };
    shell.openPath = async (file) => { globalThis.opened.push(file); return ""; };
    shell.showItemInFolder = (file) => { globalThis.opened.push(`folder of ${file}`); };
    Notification.prototype.show = () => {};
  });
  return { app, page };
};
let { app, page } = await start();
const shot = (name) => page.screenshot({ path: path.join(shots, name), scale: "css" });
await page.evaluate(() => window.workforce.setSecret("provider:openai", "e2e-dummy-key-openai-0123456789"));
await page.evaluate(() => window.workforce.edit({ type: "team.start" }));
await page.locator("[data-assistant-button]").click();
let panel = page.locator("aside[data-assistant]");
await panel.waitFor();
const box = () => panel.getByRole("textbox"), plus = () => panel.locator("[data-assistant-attach]"), chips = () => panel.locator("[data-attached] li").allInnerTexts();
const pick = async (kind, paths) => {
  await app.evaluate((_e, p) => { globalThis.picks.push(p); }, paths);
  await plus().click();
  await panel.locator(`[data-attach="${kind}"]`).click();
};

check((await plus().getAttribute("aria-label")) === "Attach files or a folder" && (await plus().boundingBox()).x < (await panel.locator(".as-model").boundingBox()).x && (await panel.getByRole("button", { name: "Send" }).isDisabled()), "a + button stands at the left of the box, before the Model menu");
await plus().click();
check((await panel.locator('.as-attach [role="menu"]').innerText()).split("\n").map((t) => t.trim()).filter(Boolean).join("|") === "ATTACH|Files and photos…|Folder…", "it opens a menu with Files and photos and Folder");
await shot("57-attach-menu.png");
await page.keyboard.press("Escape");
check((await panel.locator('.as-attach [role="menu"]').count()) === 0, "Escape closes the menu");

await pick("folder", [lab]);
check(await until(async () => (await chips()).join() === "kopi-kaki") && (await app.evaluate(() => globalThis.asked)).includes("openDirectory"), `a folder is a chip above the text: ${await chips()}`);
await pick("files", [note]);
check(await until(async () => (await chips()).join() === "kopi-kaki,note.md") && (await app.evaluate(() => globalThis.asked)).includes("multiSelections"), `files are added beside it: ${await chips()}`);
await pick("folder", [work]);
check(await until(async () => /app's own data/.test(await panel.locator(".run-error").innerText())) && (await chips()).length === 2, "a folder with the app's own data in it is refused, with the reason");
await panel.getByRole("button", { name: "Take note.md off the chat" }).click();
check(await until(async () => (await chips()).join() === "kopi-kaki") && fs.existsSync(note), "× takes a file off the chat, and the file stays on the computer");
check(!JSON.stringify(await page.evaluate(() => window.workforce.state())).includes(work), "the window does not know where the folder is");

await box().fill("Build the page from the brief");
await shot("57-attached.png");
await box().press("Enter");
const page1 = path.join(lab, "outputs", "website", "index.html");
check(await until(async () => (await panel.locator('[data-turn="agent"]').count()) === 1) && fs.readFileSync(page1, "utf8") === "<h1>Kopi Kaki</h1>", "the agent reads the brief and saves the page in the folder");
check(seen.some((b) => b.messages.some((m) => m.role === "tool" && m.content.includes("kopi-kaki/menu.csv (21 B)"))) && seen.some((b) => b.messages.some((m) => m.role === "tool" && m.content.includes("Warm colours"))) && !JSON.stringify(seen).includes(work), "the model saw the list and the text, and no path of this computer");
check((await panel.locator('[data-turn="owner"] [data-turn-files]').innerText()).trim() === "kopi-kaki" && (await chips()).join() === "kopi-kaki", "the message shows what was attached with it, and the folder stays for the next one");
await panel.locator('[data-saved="kopi-kaki/outputs/website/index.html"]').click();
check(await until(async () => (await app.evaluate(() => globalThis.opened)).join() === page1), "the saved page is a chip under the answer, and a press opens it");
await shot("57-saved.png");

await box().fill("Raise the price of kopi");
await box().press("Enter");
const ask = page.locator(".ask-box");
await ask.waitFor();
check(/wants to replace kopi-kaki\/menu\.csv/.test(await ask.innerText()) && (await ask.getByRole("button").allInnerTexts()).join() === "Replace,No" && fs.readFileSync(path.join(lab, "menu.csv"), "utf8").includes("1.80"), "replacing a file of the owner waits for a yes, with no Always");
await shot("57-replace.png");
await ask.getByRole("button", { name: "No", exact: true }).click();
check(await until(async () => /I left the menu/.test(await panel.locator('[data-turn="agent"]').last().innerText())) && fs.readFileSync(path.join(lab, "menu.csv"), "utf8").includes("1.80"), "No leaves the file as it was");
await box().fill("Raise the price of kopi");
await box().press("Enter");
await ask.waitFor();
await ask.getByRole("button", { name: "Replace" }).click();
check(await until(async () => /The price is changed/.test(await panel.locator('[data-turn="agent"]').last().innerText())) && fs.readFileSync(path.join(lab, "menu.csv"), "utf8").includes("2.00"), "Replace replaces it");

await app.close();
({ app, page } = await start());
panel = page.locator("aside[data-assistant]");
check(await until(async () => (await chips()).join() === "kopi-kaki" && (await panel.locator("[data-saved]").count()) === 2), "after a restart the folder is still attached and the chat still shows what was saved");
await panel.getByRole("button", { name: "New chat" }).click();
check(await until(async () => (await panel.locator("[data-attached]").count()) === 0 && (await panel.locator("[data-turn]").count()) === 0) && fs.existsSync(page1), "New chat takes the folder off, and its files stay");

// A drop goes through the page with real files; a pasted picture has no file of its own.
await page.evaluate(() => {
  const data = new DataTransfer();
  data.items.add(new File(["x"], "made-up.md"));
  document.querySelector("aside[data-assistant]").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
});
await page.evaluate(async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 1500 });
  canvas.getContext("2d").fillRect(0, 0, 3000, 1500);
  const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
  const data = new DataTransfer();
  data.items.add(new File([blob], "image.png", { type: "image/png" }));
  document.querySelector("aside[data-assistant] textarea").dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
});
check(await until(async () => (await chips()).join() === "Pasted picture 1.png"), `a pasted picture is attached, and a file the page made up is not: ${await chips()}`);
check(!(await panel.getByRole("button", { name: "Send" }).isDisabled()), "with something attached, Send works without words");
await panel.getByRole("button", { name: "Send" }).click();
check(await until(async () => (await panel.locator('[data-turn="owner"]').innerText()).startsWith("Look at what I attached.")), "and it says: Look at what I attached.");
await until(async () => (await panel.locator('[data-turn="agent"]').count()) === 1);
check(problems.length === 0, `no errors in the window ${problems.join(" | ")}`);
await app.close();
await new Promise((r) => { stub.closeAllConnections(); stub.close(r); });
console.log(`Screenshots: ${shots}`);
console.log(failures ? `${failures} check(s) failed` : "All checks passed");
process.exit(failures ? 1 : 0);
