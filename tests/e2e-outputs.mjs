// End-to-end run of the real app for what an agent makes (spec section 58), skills from skills.sh (59), a group chat (60)
// and the memory as a file (48). Its own data folder, a mock keychain, a stub model and a stub for GitHub: no real
// provider or site is called. The deck, the picture and the videos are really made, and checked here.
//   npm run e2e   (runs last; what was made is copied to $LAHLAH_OPC_E2E_PROOF when that is set)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const JSZip = createRequire(import.meta.url)("jszip");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Tests run the built app from another folder too, to show that it needs nothing beside its own files.
const appRoot = process.env.LAHLAH_OPC_E2E_APP || root;
const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-e2e-outputs-")));
const shots = process.env.LAHLAH_OPC_E2E_OUT || path.join(work, "shots");
const dataDir = path.join(work, "data"), lab = path.join(work, "kopi-kaki");
for (const dir of [shots, dataDir, lab]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(lab, "brief.md"), "# Kopi Kaki\nLaunch on 1 Feb 2027.");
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

// ---- GitHub, and a place a page must never reach ----
const skillFile = (name, description, body) => `---\n${name ? `name: ${name}\n` : ""}description: ${description}\n---\n${body}\n`;
const repo = new JSZip();
repo.file("repo-main/skills/web-design/SKILL.md", skillFile("Web design", "Lay out a page that sells", "Start with the grid."));
repo.file("repo-main/skills/copy/SKILL.md", skillFile("", "Write short copy", "Short words first."));
repo.file("repo-main/skills/copy/install.sh", "touch /tmp/never");
repo.file("repo-main/README.md", "# Skills");
const repoZip = await repo.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
const reached = [];
const web = http.createServer((req, res) => {
  reached.push(req.url);
  if (req.url === "/acme/repo/zip/HEAD") return void res.writeHead(200, { "Content-Type": "application/zip" }).end(repoZip);
  res.writeHead(404).end("Not found");
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const webUrl = `http://127.0.0.1:${web.address().port}`;

// ---- the model ----
const seen = [];
const say = (content) => ({ choices: [{ message: { role: "assistant", content } }] });
const call = (name, args) => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${seen.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
const scene = (words, colour) => `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:${colour};color:#fff;font:700 96px Arial">${words}</div>`;
// A page that tries everything a page could use to reach the network, or to run something.
const POST = `<style>@import url("${webUrl}/leak.css"); body { background: #E8743B url("${webUrl}/leak-bg.png"); }</style><link rel="stylesheet" href="${webUrl}/leak-link.css">
<div style="width:1080px;height:1080px;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;font:700 120px Arial">Kopi Kaki<small style="font-size:48px">Opens 1 Feb 2027</small></div>
<script>fetch("${webUrl}/leak-script"); document.body.style.background = "#00ff00";</script><iframe src="${webUrl}/leak-frame"></iframe>`;
const long = `Three ideas from Nova. ${"Pandan latte, kaya toast set, cold brew. ".repeat(20)}`;
const answer = ({ messages }) => {
  const system = messages[0].content, user = messages.find((m) => m.role === "user").content, results = messages.filter((m) => m.role === "tool");
  if (user.startsWith("This is a review")) return say("Nothing to save.");
  if (user.startsWith("Make the launch kit")) return [
    call("picture_write", { path: "outputs/social/post.png", html: POST }),
    call("slides_write", { path: "outputs/deck/kopi-kaki.pptx", title: "Kopi Kaki & friends", subtitle: "Launch on 1 Feb 2027", slides: [{ title: "Why now", bullets: ["Kopi at S$2.50", "Open 7 to 7"], notes: "Say hello first.", picture: "outputs/social/post.png" }, { title: "The ask", text: "Two shops by June." }] }),
    call("video_write", { path: "outputs/video/launch.mp4", scenes: [{ html: scene("Kopi Kaki", "#E8743B"), seconds: 2, voice: "Kopi Kaki." }, { html: scene("1 Feb 2027", "#17171A"), seconds: 2 }], music: "upbeat", width: 720, height: 1280 }),
    call("file_open", { path: "outputs/deck/kopi-kaki.pptx" }),
  ][results.length] ?? say("The post, the deck and the video are in outputs.");
  if (user.startsWith("Use a picture from the web")) return results.length ? say(results[0].content) : call("picture_write", { path: "outputs/social/web.png", html: '<img src="https://example.com/logo.png">' });
  if (user.startsWith("Make a short video")) return results.length ? say(results[0].content) : call("video_write", { path: "outputs/video/short.mp4", scenes: [{ html: scene("Kopi", "#1D4ED8"), seconds: 1 }], width: 400, height: 400 });
  if (user.startsWith("Add the web design skill")) return results.length ? say(results[0].content) : call("skill_install", { source: "npx skills add acme/repo --skill web-design" });
  if (user.includes("Give three ideas") && system.startsWith("You are Nova")) return say(long);
  if (user.startsWith("Plan the launch")) return results.length ? say("Here is the plan, with Nova's ideas in it.") : call("delegate_task", { to: "Nova", task: "Give three ideas for the launch" });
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
fs.writeFileSync(path.join(dataDir, "device.json"), JSON.stringify({ consent: true, consentAt: "2026-12-30T00:00:00Z", agentsLearn: false, baseUrls: { openai: `http://127.0.0.1:${stub.address().port}/v1` }, defaultModel: { provider: "openai", model: "stub-small" } }));

// ---- the app ----
const env = { ...process.env, LAHLAH_OPC_USER_DATA: dataDir, LAHLAH_OPC_NO_FIRST_DEFAULTS: "1", LAHLAH_OPC_SKILLS_API: webUrl, LAHLAH_OPC_CLI: JSON.stringify({ "claude-code": null, codex: null }) };
delete env.ELECTRON_RUN_AS_NODE;
const problems = [];
const start = async (more = {}) => {
  const app = await electron.launch({ args: [appRoot, "--use-mock-keychain"], cwd: appRoot, env: { ...env, ...more }, ...(appRoot === root ? {} : { executablePath: createRequire(import.meta.url)("electron") }) });
  const page = await app.firstWindow();
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.locator("nav").getByRole("button", { name: /^Tasks/ }).waitFor();
  await app.evaluate(({ dialog, shell, Notification }, saveTo) => {
    globalThis.opened = [];
    globalThis.picks = [];
    dialog.showOpenDialog = async () => { const filePaths = globalThis.picks.shift() ?? []; return { canceled: !filePaths.length, filePaths }; };
    dialog.showSaveDialog = async (_win, options) => ({ canceled: false, filePath: `${saveTo}/${options.defaultPath}` });
    shell.openPath = async (file) => { globalThis.opened.push(file); return ""; };
    shell.showItemInFolder = (file) => { globalThis.opened.push(`folder of ${file}`); };
    Notification.prototype.show = () => {};
  }, work);
  return { app, page };
};
let { app, page } = await start();
const shot = (name) => page.screenshot({ path: path.join(shots, name), scale: "css" });
const state = () => page.evaluate(() => window.workforce.state());
await page.evaluate(() => window.workforce.setSecret("provider:openai", "e2e-dummy-key-openai-0123456789"));
await page.evaluate(() => window.workforce.edit({ type: "team.start" }));
await page.locator("[data-assistant-button]").click();
let panel = page.locator("aside[data-assistant]");
await panel.waitFor();
const box = () => panel.getByRole("textbox"), lastAnswer = () => panel.locator('[data-turn="agent"]').last().innerText();
const ask = page.locator(".ask-box"), dialog = page.locator("dialog[open]");
const sendChat = async (text) => { await box().fill(text); await box().press("Enter"); };
await app.evaluate((_e, p) => { globalThis.picks.push(p); }, [lab]);
await panel.locator("[data-assistant-attach]").click();
await panel.locator('[data-attach="folder"]').click();
await until(async () => (await panel.locator("[data-attached] li").count()) === 1);

// ---- section 58: a picture, a deck and a video ----
const be32 = (b, i) => b.readUInt32BE(i);
const probe = (file) => {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,width,height,r_frame_rate,nb_read_frames,pix_fmt:format=duration,format_name", "-of", "json", file], { encoding: "utf8" });
  if (r.error || r.status !== 0) return null;
  const { streams: [s], format } = JSON.parse(r.stdout);
  return { ...s, duration: Number(format.duration), format: format.format_name };
};
const decodes = (file) => { const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-f", "null", "-"], { encoding: "utf8" }); return !r.error && r.status === 0 && !r.stderr.trim(); };
const hasFfmpeg = !spawnSync("ffprobe", ["-version"]).error;

await sendChat("Make the launch kit");
check(await until(async () => /are in outputs/.test(await lastAnswer()), 120_000), "the agent makes a post, a deck and a video, and answers");
const post = path.join(lab, "outputs", "social", "post.png"), deck = path.join(lab, "outputs", "deck", "kopi-kaki.pptx"), film = path.join(lab, "outputs", "video", "launch.mp4");
const said = seen.at(-1).messages.filter((m) => m.role === "tool").map((m) => m.content);
check(/^Saved kopi-kaki\/outputs\/social\/post\.png \(1080 × 1080, [\d.]+ (KB|MB)\)\.$/.test(said[0]) && /^Saved kopi-kaki\/outputs\/deck\/kopi-kaki\.pptx \(3 slides, [\d.]+ (KB|MB)\)\.$/.test(said[1]) && /^Saved kopi-kaki\/outputs\/video\/launch\.mp4 \(720 × 1280, 4 seconds, with a voice, [\d.]+ (KB|MB)\)\.$/.test(said[2]) && said[3] === "Opened kopi-kaki/outputs/deck/kopi-kaki.pptx.", `each tool says what it saved: ${said.join(" | ")}`);

const png = fs.readFileSync(post);
const scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
check(be32(png, 0) === 0x89504e47 && be32(png, 16) === 1080 && be32(png, 20) === 1080, `the picture is a PNG of exactly 1080 × 1080 pixels on a screen of scale ${scale}: ${be32(png, 16)} × ${be32(png, 20)}`);
// The middle of the top edge is the page's own background colour: the page was drawn, and no script changed it.
const pixel = await app.evaluate(({ nativeImage }, file) => { const b = nativeImage.createFromPath(file).crop({ x: 540, y: 10, width: 1, height: 1 }).toBitmap(); return [b[2], b[1], b[0]]; }, post);
check(Math.abs(pixel[0] - 232) <= 3 && Math.abs(pixel[1] - 116) <= 3 && Math.abs(pixel[2] - 59) <= 3, `it shows the page's own colours (${pixel}), so its script did not run`);
check(reached.length === 0, `the page reached nothing on the network: ${reached.join(", ") || "no request"}`);

const zip = await JSZip.loadAsync(fs.readFileSync(deck));
const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
const slide = (n) => zip.file(`ppt/slides/slide${n}.xml`).async("string");
check(slides.length === 3 && (await slide(1)).includes("Kopi Kaki &amp; friends") && (await slide(2)).includes("Kopi at S$2.50") && (await slide(3)).includes("Two shops by June."), "the deck is a zip of 3 slides with the words it was given");
check((await zip.file("ppt/notesSlides/notesSlide2.xml").async("string")).includes("Say hello first.") && Object.keys(zip.files).some((n) => /^ppt\/media\/.+\.png$/.test(n)) && (await slide(2)).includes("<p:pic>"), "with the speaker notes, and the picture the agent made on slide 2");

const mp4 = fs.readFileSync(film);
check(mp4.subarray(4, 8).toString("latin1") === "ftyp" && mp4.includes("avc1") && mp4.includes("moov"), "the video is an MP4 file with an H.264 track");
if (hasFfmpeg) {
  const v = probe(film);
  check(v && v.codec_name === "h264" && v.width === 720 && v.height === 1280 && v.r_frame_rate === "30/1" && Number(v.nb_read_frames) === 120 && Math.abs(v.duration - 4) < 0.15, `ffprobe reads it: ${JSON.stringify(v)}`);
  check(decodes(film), "and ffmpeg decodes every picture of it without an error");
  // The sound: a second track of AAC, as long as the pictures, and not silent (a voice over music).
  const heard = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name,sample_rate,channels,duration", "-of", "json", film], { encoding: "utf8" });
  const a = JSON.parse(heard.stdout || "{}").streams?.[0];
  check(a && a.codec_name === "aac" && a.sample_rate === "48000" && a.channels === 2 && Math.abs(Number(a.duration) - 4) < 0.15, `the video has a sound track: ${JSON.stringify(a)}`);
  const loud = spawnSync("ffmpeg", ["-v", "info", "-i", film, "-af", "volumedetect", "-vn", "-f", "null", "-"], { encoding: "utf8" });
  const mean = Number(/mean_volume: (-?[\d.]+) dB/.exec(loud.stderr)?.[1] ?? -99);
  check(mean > -40, `and the sound is heard (mean ${mean} dB)`);
} else console.log("SKIP  ffprobe is not installed: the video was checked by its boxes only");
check(/, 4 seconds, with (a voice|music), /.test(said[2]), `the answer says the video has sound: ${said[2]}`);

check(await until(async () => (await app.evaluate(() => globalThis.opened)).join() === deck), "file_open opens the deck for the CEO (here: noted, nothing is opened in a test)");
const thumb = panel.locator('[data-saved="kopi-kaki/outputs/social/post.png"][data-thumb] img');
check(await until(async () => (await thumb.count()) === 1 && (await thumb.evaluate((img) => img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().height <= 96 && img.getBoundingClientRect().height > 40))), "the saved picture is shown under the answer, at most 96 pixels high");
check((await panel.locator('[data-saved="kopi-kaki/outputs/deck/kopi-kaki.pptx"].as-chip').count()) === 1 && (await panel.locator('[data-saved="kopi-kaki/outputs/video/launch.mp4"].as-chip').count()) === 1, "the deck and the video keep their chips");
await thumb.click();
check(await until(async () => (await app.evaluate(() => globalThis.opened)).at(-1) === post), "a press on the picture opens it");
const first = seen.find((b) => b.messages[1].content.startsWith("Make the launch kit"));
check(["slides_write", "picture_write", "video_write", "file_open", "file_write"].every((n) => first.tools.some((t) => t.function.name === n)) && first.messages[0].content.includes("Make a presentation with slides_write") && !JSON.stringify(seen).includes(work), "the model was offered the four tools and told of them, and saw no path of this computer");
await shot("58-made.png");

await sendChat("Use a picture from the web");
check(await until(async () => /A page cannot load anything from the web: "https:\/\/example\.com\/logo\.png"/.test(await lastAnswer())) && !fs.existsSync(path.join(lab, "outputs", "social", "web.png")), "a page that names a picture on the web is refused, and nothing is saved");

// ---- section 59: skills from skills.sh ----
await page.locator("nav").getByRole("button", { name: /^Skills/ }).click();
check((await page.locator(".wf-bar button").allInnerTexts()).join("|").includes("Add from library|Add from skills.sh…"), "the Skills page has Add from skills.sh… beside Add from library");
await page.locator("[data-skills-shop]").click();
await dialog.waitFor();
const field = dialog.getByRole("textbox", { name: "Skill or repository" });
await field.fill("not a skill");
await dialog.getByRole("button", { name: "Find skills" }).click();
check(await until(async () => (await dialog.getByRole("alert").innerText()) === "Give a skill as owner/repo, a skills.sh or GitHub link, or the npx skills add line."), "what names no skill is refused with the forms it takes");
await field.fill("acme/gone");
await dialog.getByRole("button", { name: "Find skills" }).click();
check(await until(async () => (await dialog.getByRole("alert").innerText()) === "No public repository acme/gone was found on GitHub. Check the name."), "a repository that is not there says so");
await field.fill("npx skills add acme/repo");
await dialog.getByRole("button", { name: "Find skills" }).click();
check(await until(async () => (await dialog.locator("[data-found-skill]").count()) === 2) && (await dialog.locator("[data-found-skill] b").allInnerTexts()).join() === "copy,Web design" && /2 skills in github\.com\/acme\/repo/.test(await dialog.locator("[data-found]").innerText()), "Find skills lists the skills of the repository, by name");
await shot("59-skills-found.png");
await dialog.getByRole("button", { name: "Add copy" }).click();
check(await until(async () => (await state()).team.skills.some((s) => s.name === "copy" && s.source === "imported" && s.instructions === "Short words first.")) && (await dialog.locator('[data-found-skill="copy"] .tag').innerText()) === "Added", "Add makes it a company skill, marked Imported, and shows Added");
await dialog.getByRole("button", { name: "Add all" }).click();
check(await until(async () => (await state()).team.skills.filter((s) => s.source === "imported").length === 2) && (await dialog.locator("[data-add-all]").isDisabled()), "Add all adds the rest, each once");
await dialog.getByRole("button", { name: "Done" }).click();
check(reached.join() === "/acme/gone/zip/HEAD,/acme/repo/zip/HEAD" && !fs.existsSync("/tmp/never"), "only the zip was fetched, and nothing in it was run");
const webDesign = (await state()).team.skills.find((s) => s.name === "Web design");
await page.evaluate((id) => window.workforce.edit({ type: "skill.delete", id }), webDesign.id);

await sendChat("Add the web design skill from acme/repo");
await ask.waitFor();
check(/Atlas wants to add the skill Web design/.test(await ask.innerText()) && /Lay out a page that sells/.test(await ask.innerText()) && /github\.com\/acme\/repo/.test(await ask.innerText()) && (await ask.getByRole("button").allInnerTexts()).join() === "Add skill,No", "skill_install asks the CEO first, with what the skill is for and where it is from, and no Always");
await shot("59-skill-ask.png");
await ask.getByRole("button", { name: "Add skill" }).click();
check(await until(async () => /Added the skill Web design and switched it on for you/.test(await lastAnswer())), "after the yes the agent is told it has the skill");
const after = await state(), added = after.team.skills.find((s) => s.name === "Web design"), atlas = after.team.members.find((m) => m.name === "Atlas");
check(added?.source === "imported" && added.instructions === "Start with the grid." && atlas.skillIds.includes(added.id), "it is a company skill, and switched on for that agent");

// ---- section 60: a group chat ----
await panel.getByRole("button", { name: "New chat" }).click();
const menu = panel.getByRole("combobox", { name: "Agent that answers" });
check((await menu.locator("option").allInnerTexts()).at(-1) === "New group chat…", "the menu ends with New group chat…");
await menu.selectOption({ label: "New group chat…" });
await dialog.waitFor();
check((await dialog.getByRole("textbox", { name: "Name" }).inputValue()) === "Group chat" && (await dialog.locator("h2").innerText()) === "New group chat", "it opens the dialog New group chat, with the name Group chat");
await dialog.getByRole("checkbox", { name: /Atlas/ }).check();
await dialog.getByRole("button", { name: "Start chat" }).click();
check(await until(async () => (await dialog.getByRole("alert").innerText()) === "Choose at least two agents."), "one agent is not a group: Choose at least two agents.");
await dialog.getByRole("checkbox", { name: /Nova/ }).check();
const lead = dialog.getByRole("combobox", { name: "Lead" });
check((await lead.inputValue()) === (await state()).team.members.find((m) => m.name === "Atlas").id && (await lead.locator("option").allInnerTexts()).join() === "Atlas,Nova", "the first one ticked is the lead, and the menu holds the ticked ones");
await shot("60-new-group-chat.png");
await dialog.getByRole("button", { name: "Start chat" }).click();
check(await until(async () => (await menu.locator("option:checked").innerText()) === "Team: Group chat") && (await state()).team.teams.some((t) => t.name === "Group chat" && t.mode === "hub" && t.memberIds.length === 2), "Start chat makes a hub and spoke team, and the panel opens on Team: Group chat");
await sendChat("Plan the launch with the team");
check(await until(async () => /Here is the plan/.test(await lastAnswer())), "the lead hands a part to the other agent and answers");
const part = panel.locator('[data-turn="part"]');
check((await part.count()) === 1 && (await part.locator("[data-turn-by]").innerText()) === "Nova" && (await part.locator(".avatar, img, svg").count()) > 0, "what Nova answered is a bubble of its own, with its avatar and name, before the lead's answer");
const shownPart = (await part.locator(".md").innerText()).replace(/\s+/g, " ");
check(shownPart.length <= 602 && shownPart.endsWith("…") && (await part.locator("[data-more]").innerText()) === "Show more", `the bubble shows the first 600 characters and Show more (${shownPart.length})`);
await part.locator("[data-more]").click();
check((await part.locator(".md").innerText()).replace(/\s+/g, " ").trim().length > 700 && (await part.locator("[data-more]").innerText()) === "Show less", "Show more shows all of it");
check((await panel.locator('[data-turn="agent"]').last().locator("[data-turn-by]").innerText()) === "Atlas", "the lead's answer has the lead's name");
await shot("60-group-chat.png");
await sendChat("And then?");
await until(async () => (await panel.locator('[data-turn="agent"]').count()) === 2);
const next = seen.findLast((b) => b.messages[1].content.startsWith("And then?"));
check(next.messages[1].content.includes("Here is the plan") && !next.messages[1].content.includes("Three ideas from Nova"), "the bubble is not sent again with the next message");

// ---- section 48: the memory as a file ----
await page.locator("nav").getByRole("button", { name: /^Org Chart/ }).click();
await page.getByRole("button", { name: "Edit Nova" }).click();
await dialog.waitFor();
await dialog.getByRole("tab", { name: "Memory", exact: true }).click();
const own = dialog.locator("[data-own]");
check((await own.locator("[data-memory-import]").innerText()) === "Import memory.md…" && (await own.locator("[data-memory-export]").innerText()) === "Export memory.md…" && (await own.locator("[data-memory-export]").isDisabled()), "the agent's own memory has Import memory.md… and Export memory.md…");
const memoryFile = path.join(work, "in.md");
fs.writeFileSync(memoryFile, "# Memory of someone\n\n## Instructions\n- Keep reports to one page (Why: The CEO reads on a phone)\n\n## Facts\n- The office is in Singapore\n\n## Preferences\n- Short emails\n\n## Commitments\n- Send the quote by Friday\n");
await own.locator("[data-memory-file]").setInputFiles(memoryFile);
check(await until(async () => (await own.locator("[data-memory-said]").innerText()) === "Added 4 entries."), "an import adds the entries of the file");
await own.locator("[data-memory-file]").setInputFiles(memoryFile);
check(await until(async () => (await own.locator("[data-memory-said]").innerText()) === "Nothing new was added. 4 were there already."), "a second import adds nothing");
const nova = (await state()).team.members.find((m) => m.name === "Nova");
check(nova.memory.length === 4 && nova.memory.some((n) => n.kind === "instruction" && n.why === "The CEO reads on a phone") && nova.memory.some((n) => n.section === "commitment") && nova.memory.every((n) => !n.by), "each is in its part, as the CEO's own");
await own.locator("[data-memory-export]").click();
const exported = path.join(work, "Nova-memory.md");
check(await until(() => fs.existsSync(exported)) && fs.readFileSync(exported, "utf8") === "# Memory of Nova\n\n## Instructions\n- Keep reports to one page (Why: The CEO reads on a phone)\n\n## Facts\n- The office is in Singapore\n\n## Preferences\n- Short emails\n\n## Commitments\n- Send the quote by Friday\n", "Export memory.md… saves the four parts as a file");
await dialog.getByRole("tab", { name: "Profile", exact: true }).click();
check((await dialog.getByRole("textbox", { name: "System prompt" }).count()) === 1, "the instructions box is called System prompt");
await shot("48-memory-file.png");
await page.keyboard.press("Escape");
check(problems.length === 0, `no errors in the window ${problems.join(" | ")}`);
await app.close();

// ---- a computer without H.264 ----
({ app, page } = await start({ LAHLAH_OPC_NO_H264: "1" }));
panel = page.locator("aside[data-assistant]");
await panel.waitFor();
await panel.getByRole("combobox", { name: "Agent that answers" }).selectOption({ index: 0 });
await app.evaluate((_e, p) => { globalThis.picks.push(p); }, [lab]);
await panel.locator("[data-assistant-attach]").click();
await panel.locator('[data-attach="folder"]').click();
await until(async () => (await panel.locator("[data-attached] li").count()) === 1);
await sendChat("Make a short video");
const short = path.join(lab, "outputs", "video", "short.webm");
check(await until(async () => /^This computer cannot make H\.264 video, so it is a WebM file\. Saved kopi-kaki\/outputs\/video\/short\.webm \(400 × 400, 1 seconds, with music, /.test(await lastAnswer()), 60_000) && fs.existsSync(short) && !fs.existsSync(short.replace(/webm$/, "mp4")), "without H.264 the video is a WebM file with the same name, and the answer says so");
if (hasFfmpeg) {
  const v = fs.existsSync(short) ? probe(short) : null;
  check(v && v.codec_name === "vp9" && v.width === 400 && v.height === 400 && Number(v.nb_read_frames) === 30 && decodes(short), `it is VP9, and decodes: ${JSON.stringify(v)}`);
  const o = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", short], { encoding: "utf8" }).stdout.trim();
  check(o === "opus", `and its sound is Opus: ${o}`);
}
check((await panel.locator('[data-saved="kopi-kaki/outputs/video/short.webm"]').count()) === 1, "and its chip has the name it was saved with");
check(problems.length === 0, `no errors in the window ${problems.join(" | ")}`);
await app.close();

const proof = process.env.LAHLAH_OPC_E2E_PROOF;
if (proof) {
  fs.mkdirSync(proof, { recursive: true });
  for (const file of [post, deck, film, short, exported]) if (fs.existsSync(file)) fs.copyFileSync(file, path.join(proof, path.basename(file)));
  console.log(`What was made: ${proof}`);
}
await new Promise((r) => { stub.closeAllConnections(); stub.close(r); });
await new Promise((r) => { web.closeAllConnections(); web.close(r); });
console.log(`Screenshots: ${shots}`);
console.log(failures ? `${failures} check(s) failed` : "All checks passed");
process.exit(failures ? 1 : 0);
